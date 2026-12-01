const test = require("node:test");
const assert = require("node:assert/strict");
const { BN } = require("@anchor-lang/core");
const { marketState, quoteSwap, minOutput, gaussianLpRisk } = require("../lib/pmAmmHelpers.cjs");
const { computePerpsDeltaHedge } = require("../lib/perpsFeedAndHedge.cjs");
const { analyzeGroupCoherence } = require("../lib/coherenceEngine.cjs");

function toI80F48Bn(val) {
  const scaled = BigInt(Math.round(val * 1000));
  const fixed = (scaled * (1n << 48n)) / 1000n;
  return new BN(fixed.toString());
}

function mockMarket({ priceYes = 0.5, lZeroNum = 200_000, secsLeft = 3600, now = 1_796_130_000 } = {}) {
  const { capitalPhi, phi } = require("@pm-amm/sdk/math");
  const { inverseNormalCdf } = require("../lib/pmAmmHelpers.cjs");
  const lEff = lZeroNum * Math.sqrt(secsLeft);
  const u = inverseNormalCdf(priceYes);
  const base = u * capitalPhi(u) + phi(u);
  const y = base * lEff;
  const x = y - u * lEff;
  return {
    endTs: new BN(now + secsLeft),
    lastAccrualTs: new BN(now),
    lZero: toI80F48Bn(lZeroNum),
    reserveYes: toI80F48Bn(x),
    reserveNo: toI80F48Bn(y),
    winningSide: 0,
    resolved: false,
  };
}

test("marketState and quoteSwap match 50% baseline and include 2% USDC fee", () => {
  const now = 1_796_130_000;
  const m = mockMarket({ priceYes: 0.5, lZeroNum: 250_000, secsLeft: 3600, now });
  const st = marketState(m, now);
  assert.ok(Math.abs(st.price - 0.5) < 0.01, `expected ~0.50, got ${st.price}`);

  const q = quoteSwap(m, "usdcToYes", 5_000_000, now);
  assert.equal(q.fee, 100_000); // 2% of 5_000_000
  assert.ok(q.out > 5_000_000 && q.out < 11_000_000);
  assert.ok(minOutput(q, 100) < q.out);
});

test("gaussianLpRisk calculates finite positive pool value and daily LVR", () => {
  const risk = gaussianLpRisk(0.5, 50_000_000, 86400);
  assert.ok(risk.poolValueUsdc > 15 && risk.poolValueUsdc < 25);
  assert.ok(risk.expectedDailyLvrUsdc > 0);
});

test("computePerpsDeltaHedge recommends SHORT_PERP for net long YES binary position", () => {
  const hedge = computePerpsDeltaHedge({
    spotPrice: 73.5,
    strikePrice: 75.0,
    remainingSecs: 7 * 86400,
    annualVol: 0.65,
    yesShares: 500,
    noShares: 0,
    lpUsdcValue: 100,
    marketYesPrice: 0.42,
  });
  assert.equal(hedge.recommendedHedge.side, "SHORT_PERP");
  assert.ok(hedge.recommendedHedge.notionalUsd > 0);
  assert.equal(hedge.stressMatrix.length, 5);
  // Check hedge dampens upside spot spike pnl variance
  const up15 = hedge.stressMatrix[4];
  assert.ok(up15.unhedgedPnlUsd > 0);
  assert.ok(up15.perpHedgePnlUsd < 0);
});

test("analyzeGroupCoherence flags overpriced Multi-Outcome group (Sigma P > 1.00) and recommends usdcToNo", () => {
  const now = 1_796_130_000;
  const legs = [
    { pda: "Leg1", name: "SOL > $80", account: mockMarket({ priceYes: 0.42, secsLeft: 7200, now }) },
    { pda: "Leg2", name: "SOL $68 - $80", account: mockMarket({ priceYes: 0.48, secsLeft: 7200, now }) },
    { pda: "Leg3", name: "SOL < $68", account: mockMarket({ priceYes: 0.30, secsLeft: 7200, now }) },
  ];
  const report = analyzeGroupCoherence(legs, 5_000_000, now);
  assert.ok(report.sumProbabilities > 1.15);
  assert.equal(report.status, "ARBITRAGEABLE_DRIFT");
  assert.equal(report.recommendation.action, "OVERPRICED_GROUP_BUY_NO");
  assert.equal(report.recommendation.direction, "usdcToNo");
  assert.ok(report.recommendation.expectedOutRaw > 0);
});

test("analyzeGroupCoherence reports COHERENT when Sigma P ~ 1.00", () => {
  const now = 1_796_130_000;
  const legs = [
    { pda: "A", name: "High", account: mockMarket({ priceYes: 0.25, secsLeft: 7200, now }) },
    { pda: "B", name: "Mid", account: mockMarket({ priceYes: 0.50, secsLeft: 7200, now }) },
    { pda: "C", name: "Low", account: mockMarket({ priceYes: 0.25, secsLeft: 7200, now }) },
  ];
  const report = analyzeGroupCoherence(legs, 5_000_000, now);
  assert.ok(Math.abs(report.driftPct) < 1.0);
  assert.equal(report.status, "COHERENT");
  assert.equal(report.recommendation, null);
});
