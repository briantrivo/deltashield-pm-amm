/**
 * DeltaShield — Autonomous Multi-Outcome Coherence Arb Engine
 * Evaluates a set of mutually exclusive pm-AMM leg markets, detects Sigma P_i != 1.00 drift,
 * and quotes fee-aware Dutch-book / coherence rebalancing swaps via quoteSwap().
 */
const { marketState, quoteSwap, minOutput } = require("./pmAmmHelpers.cjs");

/**
 * Inspect legs of a Multi-Outcome GroupMarket and compute exact coherence drift & best trade.
 * @param {Array<{ pda: string, name: string, account: object }>} legs
 * @param {number} tradeUsdcRaw - Swap probe notional in raw 6-dp units (default 5_000_000 = 5 mUSDC)
 * @param {number} [now]
 */
function analyzeGroupCoherence(legs, tradeUsdcRaw = 5_000_000, now = Math.floor(Date.now() / 1000)) {
  if (!Array.isArray(legs) || legs.length < 2) {
    throw new Error("Coherence engine requires at least 2 group legs");
  }

  const parsed = legs.map((leg) => {
    const st = marketState(leg.account, now);
    return {
      pda: leg.pda,
      name: leg.name,
      price: st.price,
      lEff: st.lEff,
      secondsLeft: st.secondsLeft,
      expired: st.expired,
      resolved: st.resolved,
      account: leg.account,
    };
  });

  const active = parsed.filter((l) => !l.expired && !l.resolved);
  const sumProb = parsed.reduce((acc, l) => acc + l.price, 0);
  const driftAbs = Math.abs(sumProb - 1.0);
  const driftPct = Number(((sumProb - 1.0) * 100).toFixed(2));

  let status = "COHERENT";
  if (driftAbs >= 0.04) status = "ARBITRAGEABLE_DRIFT";
  else if (driftAbs >= 0.015) status = "MILD_SKEW";

  let recommendation = null;
  if (active.length === parsed.length && driftAbs >= 0.015) {
    // If sumProb > 1.00: outcomes are collectively overpriced -> buy NO on the most overpriced leg (or sell YES).
    // If sumProb < 1.00: outcomes are collectively underpriced -> buy YES on the cheapest/highest-edge leg.
    const normalized = parsed.map((l) => ({ ...l, fairNormalized: sumProb > 0 ? l.price / sumProb : 1 / parsed.length }));

    if (sumProb > 1.0) {
      normalized.sort((a, b) => (b.price - b.fairNormalized) - (a.price - a.fairNormalized));
      const target = normalized[0];
      const q = quoteSwap(target.account, "usdcToNo", tradeUsdcRaw, now);
      const impliedEntryPrice = tradeUsdcRaw / Math.max(1, q.out);
      const estNoFairProb = 1 - target.fairNormalized;
      const expectedEvPct = ((estNoFairProb - impliedEntryPrice) / impliedEntryPrice) * 100;
      recommendation = {
        action: "OVERPRICED_GROUP_BUY_NO",
        targetPda: target.pda,
        targetName: target.name,
        direction: "usdcToNo",
        amountInRaw: tradeUsdcRaw,
        expectedOutRaw: q.out,
        minOutRaw: minOutput(q, 100),
        feeRaw: q.fee,
        impliedEntryPrice: Number(impliedEntryPrice.toFixed(4)),
        fairNoProb: Number(estNoFairProb.toFixed(4)),
        netEvAfter2PctFeePct: Number(expectedEvPct.toFixed(2)),
      };
    } else {
      normalized.sort((a, b) => (b.fairNormalized - b.price) - (a.fairNormalized - a.price));
      const target = normalized[0];
      const q = quoteSwap(target.account, "usdcToYes", tradeUsdcRaw, now);
      const impliedEntryPrice = tradeUsdcRaw / Math.max(1, q.out);
      const expectedEvPct = ((target.fairNormalized - impliedEntryPrice) / impliedEntryPrice) * 100;
      recommendation = {
        action: "UNDERPRICED_GROUP_BUY_YES",
        targetPda: target.pda,
        targetName: target.name,
        direction: "usdcToYes",
        amountInRaw: tradeUsdcRaw,
        expectedOutRaw: q.out,
        minOutRaw: minOutput(q, 100),
        feeRaw: q.fee,
        impliedEntryPrice: Number(impliedEntryPrice.toFixed(4)),
        fairYesProb: Number(target.fairNormalized.toFixed(4)),
        netEvAfter2PctFeePct: Number(expectedEvPct.toFixed(2)),
      };
    }
  }

  return {
    sumProbabilities: Number(sumProb.toFixed(4)),
    driftPct,
    status,
    legs: parsed.map(({ account, ...rest }) => rest),
    recommendation,
  };
}

module.exports = {
  analyzeGroupCoherence,
};
