/**
 * DeltaShield Day 1 Devnet Bootstrap:
 * 1. Creates/loads devnet keypair (never committed).
 * 2. Autofunds via https://pm-amm-devnet.vercel.app/api/faucet (1,000 mUSDC + devnet SOL).
 * 3. Creates 1 Multi-Outcome Group ("DeltaShield SOL Dec 8 Range": 3 legs) + 1 Binary Market.
 * 4. Executes real pm-AMM swaps using fee-aware quoteSwap() and saves artifacts to deployed_markets.json.
 */
const fs = require("fs");
const path = require("path");
const { Connection, Keypair, PublicKey, LAMPORTS_PER_SOL } = require("@solana/web3.js");
const { AnchorProvider, Wallet } = require("@anchor-lang/core");
const { getAssociatedTokenAddressSync } = require("@solana/spl-token");
const { PmAmmClient, deriveMarketPda } = require("@pm-amm/sdk");
const { marketState, quoteSwap, minOutput, fetchMarkets } = require("../lib/pmAmmHelpers.cjs");
const { fetchMultiVenuePerps, computePerpsDeltaHedge } = require("../lib/perpsFeedAndHedge.cjs");
const { analyzeGroupCoherence } = require("../lib/coherenceEngine.cjs");

const RPC = process.env.RPC_URL || "https://api.devnet.solana.com";
const APP = "https://pm-amm-devnet.vercel.app";
const PROGRAM_ID = new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");
const USDC_MINT = new PublicKey("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ");
const WALLET_FILE = path.join(__dirname, "..", "devnet-wallet.json");
const OUT_FILE = path.join(__dirname, "..", "deployed_markets.json");

function loadOrCreateWallet() {
  if (fs.existsSync(WALLET_FILE)) {
    return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(WALLET_FILE, "utf8"))));
  }
  const kp = Keypair.generate();
  fs.writeFileSync(WALLET_FILE, JSON.stringify(Array.from(kp.secretKey)));
  console.log(`[WALLET] Created devnet wallet: ${kp.publicKey.toBase58()}`);
  return kp;
}

async function usdcBalance(conn, owner) {
  const ata = getAssociatedTokenAddressSync(USDC_MINT, owner);
  try {
    return Number((await conn.getTokenAccountBalance(ata)).value.uiAmount || 0);
  } catch {
    return 0;
  }
}

async function ensureFunded(conn, owner) {
  let sol = (await conn.getBalance(owner)) / LAMPORTS_PER_SOL;
  let usdc = await usdcBalance(conn, owner);
  if (usdc < 120 || sol < 0.03) {
    console.log(`[FAUCET] Requesting 1,000 mUSDC + devnet SOL for ${owner.toBase58()}...`);
    const res = await fetch(`${APP}/api/faucet`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ wallet: owner.toBase58() }),
    });
    const body = await res.json();
    if (!res.ok) {
      console.warn(`[FAUCET] Faucet response ${res.status}: ${body.error || JSON.stringify(body)}`);
    } else {
      await conn.confirmTransaction(body.signature, "confirmed");
      console.log(`[FAUCET] Confirmed sig=${body.signature} (mUSDC=${body.amount}, sol=${body.sol || 0})`);
    }
    sol = (await conn.getBalance(owner)) / LAMPORTS_PER_SOL;
    usdc = await usdcBalance(conn, owner);
  }
  if (sol < 0.02) {
    console.log("[AIRDROP] Requesting fallback devnet SOL airdrop...");
    const sig = await conn.requestAirdrop(owner, 0.5 * LAMPORTS_PER_SOL);
    await conn.confirmTransaction(sig, "confirmed");
    sol = (await conn.getBalance(owner)) / LAMPORTS_PER_SOL;
  }
  return { sol, usdc };
}

async function main() {
  const conn = new Connection(RPC, "confirmed");
  const kp = loadOrCreateWallet();
  const bal = await ensureFunded(conn, kp.publicKey);
  console.log(`[BALANCE] pubkey=${kp.publicKey.toBase58()} SOL=${bal.sol.toFixed(4)} mUSDC=${bal.usdc}`);

  const provider = new AnchorProvider(conn, new Wallet(kp), { commitment: "confirmed" });
  const client = PmAmmClient.fromProvider(provider, PROGRAM_ID, USDC_MINT);

  const perps = await fetchMultiVenuePerps("SOL");
  const spot = perps.markPrice || 73.5;
  const strikeHi = Math.round(spot * 1.06);
  const strikeLo = Math.round(spot * 0.94);

  // Deploy 1 Multi-Outcome Group (3 legs, 30 mUSDC per leg) -> 90 mUSDC total
  const durationSecs = 7 * 86400; // Dec 8 hackathon close horizon
  const legNames = [
    `SOL > $${strikeHi}`,
    `SOL $${strikeLo}-$${strikeHi}`,
    `SOL < $${strikeLo}`,
  ];
  console.log(`[DEPLOY] Creating Multi-Outcome Group across strikes $${strikeLo}..$${strikeHi}...`);
  const groupRes = await client.flows.createGroup(
    {
      name: `DeltaShield SOL Range ${new Date().toISOString().slice(0, 10)}`,
      legNames,
      durationSecs,
      budgetPerLegUsdc: 30,
    },
    (label, step) => console.log(`  [group] step=${step}: ${label}`),
  );
  console.log(`[DEPLOY] Group created: id=${groupRes.groupId} pda=${groupRes.groupPda} legs=${groupRes.legMarketIds.join(",")}`);

  // Deploy 1 Binary Perps-Hedged Market (seeded with 50 mUSDC)
  const fair = computePerpsDeltaHedge({
    spotPrice: spot,
    strikePrice: strikeHi,
    remainingSecs: durationSecs,
    annualVol: perps.realizedAnnualVol,
  });
  const initBps = Math.max(1500, Math.min(8500, Math.round(fair.fairYesProb * 10000)));
  const binRes = await client.send.createMarket({
    name: `SOL >= $${strikeHi} by Dec 8`,
    durationSecs,
    initialPriceBps: initBps,
    depositUsdc: 50,
  });
  console.log(`[DEPLOY] Binary Market created: id=${binRes.marketId} pda=${binRes.marketPda} initYesBps=${initBps}`);

  // Execute 1 live Devnet swap on leg 0 to induce intentional coherence skew, then inspect!
  const legPdas = groupRes.legMarketIds.map((id) => deriveMarketPda(PROGRAM_ID, id));
  let legAccounts = await fetchMarkets(client, legPdas);
  const swapInRaw = 6_000_000; // 6 mUSDC
  const q0 = quoteSwap(legAccounts[0], "usdcToYes", swapInRaw);
  const txSwap = await client.send.swap(legPdas[0], "usdcToYes", swapInRaw, minOutput(q0, 100));
  console.log(`[SWAP] Executed 6 mUSDC -> YES on leg0 sig=${txSwap}`);

  // Refresh group state and run DeltaShield Coherence Engine + Perps Hedge calculation
  legAccounts = await fetchMarkets(client, legPdas);
  const legInputs = legPdas.map((p, idx) => ({ pda: p.toBase58(), name: legNames[idx], account: legAccounts[idx] }));
  const coherence = analyzeGroupCoherence(legInputs, 5_000_000);

  const binPda = new PublicKey(binRes.marketPda);
  const [binAcc] = await fetchMarkets(client, [binPda]);
  const binState = marketState(binAcc);
  const hedge = computePerpsDeltaHedge({
    spotPrice: spot,
    strikePrice: strikeHi,
    remainingSecs: binState.secondsLeft,
    annualVol: perps.realizedAnnualVol,
    yesShares: 100,
    lEff: binState.lEff,
    marketYesPrice: binState.price,
  });

  const artifact = {
    deployedAt: new Date().toISOString(),
    cluster: "devnet",
    programId: PROGRAM_ID.toBase58(),
    usdcMint: USDC_MINT.toBase58(),
    authority: kp.publicKey.toBase58(),
    perpsSnapshot: {
      asset: "SOL",
      markPrice: spot,
      venueCount: perps.venueCount,
      realizedAnnualVol: perps.realizedAnnualVol,
    },
    groupMarket: {
      groupId: groupRes.groupId,
      groupPda: groupRes.groupPda,
      legMarketIds: groupRes.legMarketIds,
      legNames,
      swapSig: txSwap,
      coherenceReport: coherence,
    },
    binaryMarket: {
      marketId: binRes.marketId,
      marketPda: binRes.marketPda,
      name: `SOL >= $${strikeHi} by Dec 8`,
      appUrl: `${APP}/market/${binRes.marketId}`,
      solscanUrl: `https://solscan.io/account/${binRes.marketPda}?cluster=devnet`,
      swapSigSolscan: `https://solscan.io/tx/${txSwap}?cluster=devnet`,
      hedgeAnalysis: hedge,
    },
  };

  fs.writeFileSync(OUT_FILE, JSON.stringify(artifact, null, 2));
  console.log(`[OK] Saved deployment summary to ${OUT_FILE}`);
  console.log(`Coherence sum=${coherence.sumProbabilities} drift=${coherence.driftPct}% status=${coherence.status}`);
  console.log(`Recommended Perps Hedge: ${hedge.recommendedHedge.side} $${hedge.recommendedHedge.notionalUsd} (${hedge.recommendedHedge.assetUnits} SOL)`);
}

main().catch((err) => {
  console.error("[FATAL]", err);
  process.exit(1);
});
