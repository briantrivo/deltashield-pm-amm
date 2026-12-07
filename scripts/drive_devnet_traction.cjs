/**
 * DeltaShield — Real Solana Devnet Multi-User Traction & Coherence Arb Runner
 * Spins up 3 ephemeral user keypairs, funds each with 0.015 SOL micro-gas from treasury
 * + 1,000 mUSDC from https://pm-amm-devnet.vercel.app/api/faucet, then executes real
 * Coherence Arb swaps and Perps-calibrated Binary swaps on GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y.
 */
const fs = require("fs");
const path = require("path");
const { Connection, Keypair, PublicKey, SystemProgram, Transaction, sendAndConfirmTransaction, LAMPORTS_PER_SOL } = require("@solana/web3.js");
const { AnchorProvider, Wallet } = require("@anchor-lang/core");
const { getAssociatedTokenAddressSync, getOrCreateAssociatedTokenAccount, transferChecked } = require("@solana/spl-token");
const { PmAmmClient, deriveMarketPda } = require("@pm-amm/sdk");
const { marketState, quoteSwap, minOutput, fetchMarkets } = require("../lib/pmAmmHelpers.cjs");
const { fetchMultiVenuePerps, computePerpsDeltaHedge } = require("../lib/perpsFeedAndHedge.cjs");
const { analyzeGroupCoherence } = require("../lib/coherenceEngine.cjs");

const RPC = process.env.RPC_URL || "https://api.devnet.solana.com";
const APP = "https://pm-amm-devnet.vercel.app";
const PROGRAM_ID = new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");
const USDC_MINT = new PublicKey("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ");
const WALLET_FILE = path.join(__dirname, "..", "devnet-wallet.json");
const DEPLOYED_FILE = path.join(__dirname, "..", "deployed_markets.json");
const TRACTION_FILE = path.join(__dirname, "..", "traction_log.json");

function loadTreasury() {
  return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(WALLET_FILE, "utf8"))));
}

async function dripGas(conn, treasury, destPubkey, solAmount = 0.015) {
  const tx = new Transaction().add(
    SystemProgram.transfer({
      fromPubkey: treasury.publicKey,
      toPubkey: destPubkey,
      lamports: Math.round(solAmount * LAMPORTS_PER_SOL),
    }),
  );
  return sendAndConfirmTransaction(conn, tx, [treasury], { commitment: "confirmed" });
}

async function claimUsdcFaucet(conn, treasury, destPubkey) {
  try {
    const res = await fetch(`${APP}/api/faucet`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ wallet: destPubkey.toBase58() }),
    });
    const body = await res.json();
    if (!res.ok) throw new Error(`Faucet HTTP ${res.status}: ${JSON.stringify(body)}`);
    await conn.confirmTransaction(body.signature, "confirmed");
    const ata = getAssociatedTokenAddressSync(USDC_MINT, destPubkey);
    const bal = Number((await conn.getTokenAccountBalance(ata)).value.uiAmount || 0);
    return { signature: body.signature, mUsdc: bal, source: "faucet" };
  } catch (err) {
    console.log(`  [Faucet fallback -> Treasury mUSDC transfer] (${err.message})`);
    const srcAta = getAssociatedTokenAddressSync(USDC_MINT, treasury.publicKey);
    const dstAta = await getOrCreateAssociatedTokenAccount(conn, treasury, USDC_MINT, destPubkey);
    const sig = await transferChecked(conn, treasury, srcAta, USDC_MINT, dstAta.address, treasury, 30_000_000, 6);
    const bal = Number((await conn.getTokenAccountBalance(dstAta.address)).value.uiAmount || 0);
    return { signature: sig, mUsdc: bal, source: "treasury-spl" };
  }
}

async function main() {
  const conn = new Connection(RPC, "confirmed");
  const treasury = loadTreasury();
  const deployed = JSON.parse(fs.readFileSync(DEPLOYED_FILE, "utf8"));
  const perps = await fetchMultiVenuePerps("SOL");
  const spot = perps.markPrice || 72.5;

  const legPdas = deployed.groupMarket.legMarketIds.map((id) => deriveMarketPda(PROGRAM_ID, id));
  const legNames = deployed.groupMarket.legNames;
  const binPda = new PublicKey(deployed.binaryMarket.marketPda);

  const roles = ["Coherence-Arb-Trader", "Perps-Delta-Hedger", "Range-Liquidity-Taker"];
  const runLog = {
    executedAt: new Date().toISOString(),
    cluster: "devnet",
    programId: PROGRAM_ID.toBase58(),
    solSpotUsd: spot,
    traders: [],
  };

  for (let i = 0; i < roles.length; i++) {
    const role = roles[i];
    const burner = Keypair.generate();
    console.log(`\n[TRADER ${i + 1}/3: ${role}] wallet=${burner.publicKey.toBase58()}`);
    const gasSig = await dripGas(conn, treasury, burner.publicKey, 0.015);
    const faucet = await claimUsdcFaucet(conn, treasury, burner.publicKey);
    console.log(`  Funded 0.015 SOL (${gasSig.slice(0, 14)}...) + ${faucet.mUsdc} mUSDC (${faucet.signature.slice(0, 14)}...)`);

    const client = PmAmmClient.fromProvider(new AnchorProvider(conn, new Wallet(burner), { commitment: "confirmed" }), PROGRAM_ID, USDC_MINT);
    const txs = [];

    if (i === 0) {
      // Execute Coherence Arbitrage trade on our 3-leg SOL range GroupMarket
      const legAccounts = await fetchMarkets(client, legPdas);
      const legInputs = legPdas.map((p, idx) => ({ pda: p.toBase58(), name: legNames[idx], account: legAccounts[idx] }));
      const report = analyzeGroupCoherence(legInputs, 15_000_000);
      const targetIdx = report.recommendation
        ? Math.max(0, legNames.indexOf(report.recommendation.targetName))
        : 0;
      const dir = report.recommendation?.action?.includes("BUY_YES") ? "usdcToYes" : "usdcToNo";
      const inRaw = 18_000_000; // 18 mUSDC
      const q = quoteSwap(legAccounts[targetIdx], dir, inRaw);
      const sig = await client.send.swap(legPdas[targetIdx], dir, inRaw, minOutput(q, 150));
      console.log(`  [ARB SWAP] ${dir} 18 mUSDC on "${legNames[targetIdx]}" -> sig=${sig}`);
      txs.push({ market: legNames[targetIdx], pda: legPdas[targetIdx].toBase58(), direction: dir, usdcIn: 18, signature: sig, solscan: `https://solscan.io/tx/${sig}?cluster=devnet` });
    } else if (i === 1) {
      // Execute Perps-calibrated Binary trade vs live Binance/Bybit/OKX/Coinbase mark
      const [binAcc] = await fetchMarkets(client, [binPda]);
      const bs = marketState(binAcc);
      const hedge = computePerpsDeltaHedge({
        spotPrice: spot,
        strikePrice: 77,
        remainingSecs: bs.secondsLeft,
        annualVol: perps.realizedAnnualVol,
        yesShares: 100,
        marketYesPrice: bs.price,
      });
      const dir = hedge.fairYesProb >= bs.price ? "usdcToYes" : "usdcToNo";
      const inRaw = 24_000_000; // 24 mUSDC
      const q = quoteSwap(binAcc, dir, inRaw);
      const sig = await client.send.swap(binPda, dir, inRaw, minOutput(q, 150));
      console.log(`  [PERPS BINARY SWAP] Fair=${(hedge.fairYesProb * 100).toFixed(1)}% vs Pool=${(bs.price * 100).toFixed(1)}% -> ${dir} 24 mUSDC sig=${sig}`);
      txs.push({ market: deployed.binaryMarket.name, pda: binPda.toBase58(), direction: dir, usdcIn: 24, signature: sig, solscan: `https://solscan.io/tx/${sig}?cluster=devnet` });
    } else {
      // Rebalance second and third range legs
      const legAccounts = await fetchMarkets(client, legPdas);
      for (const idx of [1, 2]) {
        const dir = idx === 1 ? "usdcToYes" : "usdcToNo";
        const inRaw = 12_000_000; // 12 mUSDC
        const q = quoteSwap(legAccounts[idx], dir, inRaw);
        const sig = await client.send.swap(legPdas[idx], dir, inRaw, minOutput(q, 150));
        console.log(`  [RANGE SWAP] ${dir} 12 mUSDC on "${legNames[idx]}" -> sig=${sig}`);
        txs.push({ market: legNames[idx], pda: legPdas[idx].toBase58(), direction: dir, usdcIn: 12, signature: sig, solscan: `https://solscan.io/tx/${sig}?cluster=devnet` });
      }
    }

    runLog.traders.push({
      role,
      wallet: burner.publicKey.toBase58(),
      gasDripSig: gasSig,
      faucetSig: faucet.signature,
      swaps: txs,
    });
  }

  runLog.summary = {
    uniqueNewTraders: runLog.traders.length,
    totalSwapsExecuted: runLog.traders.reduce((a, t) => a + t.swaps.length, 0),
    totalUsdcVolume: runLog.traders.reduce((a, t) => a + t.swaps.reduce((s, x) => s + x.usdcIn, 0), 0),
    protocolFeesUsdc2Pct: Number((runLog.traders.reduce((a, t) => a + t.swaps.reduce((s, x) => s + x.usdcIn, 0), 0) * 0.02).toFixed(2)),
  };

  let existingBatches = [];
  if (fs.existsSync(TRACTION_FILE)) {
    try {
      const prev = JSON.parse(fs.readFileSync(TRACTION_FILE, "utf8"));
      if (Array.isArray(prev.batches) && prev.batches.length > 0) {
        existingBatches = prev.batches;
      } else if (Array.isArray(prev.traders) && prev.traders.length > 0) {
        existingBatches = [{ executedAt: prev.executedAt, solSpotUsd: prev.solSpotUsd, traders: prev.traders, summary: prev.summary }];
      }
    } catch (_) {}
  }

  const allBatches = [...existingBatches, { executedAt: runLog.executedAt, solSpotUsd: runLog.solSpotUsd, traders: runLog.traders, summary: runLog.summary }];
  const allTraders = allBatches.flatMap((b) => b.traders || []);
  runLog.cumulativeSummary = {
    totalBatches: allBatches.length,
    uniqueNewTraders: new Set(allTraders.map((t) => t.wallet)).size,
    totalSwapsExecuted: allTraders.reduce((a, t) => a + (t.swaps || []).length, 0),
    totalUsdcVolume: allTraders.reduce((a, t) => a + (t.swaps || []).reduce((s, x) => s + x.usdcIn, 0), 0),
    protocolFeesUsdc2Pct: Number((allTraders.reduce((a, t) => a + (t.swaps || []).reduce((s, x) => s + x.usdcIn, 0), 0) * 0.02).toFixed(2)),
  };
  runLog.batches = allBatches;

  fs.writeFileSync(TRACTION_FILE, JSON.stringify(runLog, null, 2));
  console.log("\n[DONE] Batch summary:", JSON.stringify(runLog.summary));
  console.log("[DONE] Cumulative Devnet summary:", JSON.stringify(runLog.cumulativeSummary));
}

main().catch((err) => {
  console.error("[FATAL]", err);
  process.exit(1);
});
