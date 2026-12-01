/**
 * DeltaShield — Live Solana Devnet pm-AMM & Multi-Venue Perps Monitor (Read-Only / Zero-Gas)
 * Scans active on-chain GroupMarkets & Market accounts on GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y,
 * detects Group coherence drift, and pairs SOL markets with live Binance/Bybit/OKX/Coinbase Perps feeds.
 */
const { Connection, Keypair, PublicKey } = require("@solana/web3.js");
const { AnchorProvider, Wallet } = require("@anchor-lang/core");
const { PmAmmClient, decodeName } = require("@pm-amm/sdk");
const { marketState, fetchMarkets } = require("../lib/pmAmmHelpers.cjs");
const { fetchMultiVenuePerps, computePerpsDeltaHedge } = require("../lib/perpsFeedAndHedge.cjs");
const { analyzeGroupCoherence } = require("../lib/coherenceEngine.cjs");

const RPC = process.env.RPC_URL || "https://api.devnet.solana.com";
const PROGRAM_ID = new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");
const USDC_MINT = new PublicKey("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ");

async function main() {
  const conn = new Connection(RPC, "confirmed");
  const dummyKp = Keypair.generate();
  const provider = new AnchorProvider(conn, new Wallet(dummyKp), { commitment: "confirmed" });
  const client = PmAmmClient.fromProvider(provider, PROGRAM_ID, USDC_MINT);

  const [perpsSol, allGroups] = await Promise.all([
    fetchMultiVenuePerps("SOL"),
    client.program.account.groupMarket.all(),
  ]);

  const now = Math.floor(Date.now() / 1000);
  const liveGroups = allGroups.filter((g) => {
    const endTs = g.account.endTs ? g.account.endTs.toNumber() : 0;
    return !g.account.resolved && endTs > now && Array.isArray(g.account.legMarkets);
  });

  console.log(`[PERPS] SOL mark=$${perpsSol.markPrice} (venues=${perpsSol.venueCount}, vol=${(perpsSol.realizedAnnualVol * 100).toFixed(1)}%)`);
  console.log(`[DEVNET] Total GroupMarkets=${allGroups.length}, Live Unexpired=${liveGroups.length}`);

  const analyzed = [];
  for (const g of liveGroups.slice(0, 5)) {
    const legPdas = (g.account.legMarkets || []).filter((pk) => pk && !pk.equals(PublicKey.default));
    if (legPdas.length < 2) continue;
    const legAccounts = await fetchMarkets(client, legPdas);
    const legs = [];
    for (let i = 0; i < legPdas.length; i++) {
      if (!legAccounts[i]) continue;
      legs.push({
        pda: legPdas[i].toBase58(),
        name: decodeName(legAccounts[i].name),
        account: legAccounts[i],
      });
    }
    if (legs.length < 2) continue;
    try {
      const report = analyzeGroupCoherence(legs, 5_000_000, now);
      const title = decodeName(g.account.name);
      analyzed.push({ title, pda: g.publicKey.toBase58(), ...report });
      console.log(`  GROUP "${title}" (${legs.length} legs): sum=${report.sumProbabilities} drift=${report.driftPct}% -> ${report.status}`);
      if (report.recommendation) {
        console.log(`    [ARB] ${report.recommendation.action} on "${report.recommendation.targetName}" | expectedEV=${report.recommendation.netEvAfter2PctFeePct}%`);
      }
    } catch (e) {
      // Skip partially initialized/expired groups gracefully
    }
  }

  // Also sample synthetic/live Perps Hedge calibration against current SOL price
  const hedgeSample = computePerpsDeltaHedge({
    spotPrice: perpsSol.markPrice || 73.5,
    strikePrice: Math.round((perpsSol.markPrice || 73.5) * 1.05),
    remainingSecs: 7 * 86400,
    annualVol: perpsSol.realizedAnnualVol,
    yesShares: 250,
    marketYesPrice: 0.42,
  });
  console.log(
    `[HEDGE] 250 YES @ strike $${Math.round((perpsSol.markPrice || 73.5) * 1.05)}: FairProb=${(hedgeSample.fairYesProb * 100).toFixed(1)}% -> ${hedgeSample.recommendedHedge.side} $${hedgeSample.recommendedHedge.notionalUsd} (${hedgeSample.recommendedHedge.assetUnits} SOL-PERP)`,
  );
}

main().catch((err) => {
  console.error("[ERROR]", err.message || err);
  process.exit(1);
});
