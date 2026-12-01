/**
 * DeltaShield — CommonJS port of verified pm-AMM curve helpers.
 * Mirrors on-chain L_eff = L_0 * sqrt(T - t) accrual & exact 2% USDC fee math
 * so devnet swaps never trip SlippageExceeded (6007).
 */
const { capitalPhi, i80f48ToNumber, phi } = require("@pm-amm/sdk/math");

const FEE_BPS = 200; // 2% fee on USDC leg; YES<->NO is fee-free
const Z_CLAMP = 5.9; // Program clamps sell-side z to +/- 5.9

function nowSecs() {
  return Math.floor(Date.now() / 1000);
}

/** Standard normal CDF/PDF helpers matching pm-amm curve math. */
function marketState(m, now = nowSecs()) {
  const endTs = m.endTs.toNumber();
  const lZero = i80f48ToNumber(m.lZero);
  const secondsLeft = Math.max(endTs - now, 0);
  const lEff = lZero * Math.sqrt(Math.max(endTs - now, 1));
  const lLast = lZero * Math.sqrt(Math.max(endTs - m.lastAccrualTs.toNumber(), 1));
  const scale = lLast > 0 ? lEff / lLast : 0;
  const x = i80f48ToNumber(m.reserveYes) * scale;
  const y = i80f48ToNumber(m.reserveNo) * scale;
  const winner = m.winningSide === 1 ? "yes" : m.winningSide === 2 ? "no" : null;
  const price = winner ? (winner === "yes" ? 1 : 0) : lEff > 0 ? capitalPhi((y - x) / lEff) : 0.5;
  return {
    x,
    y,
    lZero,
    lEff,
    price,
    secondsLeft,
    expired: secondsLeft === 0,
    resolved: Boolean(m.resolved),
    winner,
  };
}

const baseCurve = (u) => u * capitalPhi(u) + phi(u);

function solveU(fn, target, increasing) {
  let lo = -40;
  let hi = 40;
  for (let i = 0; i < 200; i++) {
    const mid = (lo + hi) / 2;
    const v = fn(mid);
    if (increasing ? v < target : v > target) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

const xFromY = (y, L) => y - L * solveU(baseCurve, y / L, true);
const yFromX = (x, L) => {
  const u = solveU((v) => baseCurve(v) - v, x / L, false);
  return x + u * L;
};

function curveOut(s, direction, dIn) {
  const { x, y, lEff: L } = s;
  const clampZ = (z) => Math.max(-Z_CLAMP, Math.min(Z_CLAMP, z));
  switch (direction) {
    case "usdcToYes":
      return dIn + (x - xFromY(y + dIn, L));
    case "usdcToNo":
      return dIn + (y - yFromX(x + dIn, L));
    case "yesToUsdc":
      return y - L * baseCurve(clampZ((y - x - dIn) / L));
    case "noToUsdc": {
      const z = clampZ((y - x + dIn) / L);
      return x - L * (baseCurve(z) - z);
    }
    case "yesToNo":
      return y - yFromX(x + dIn, L);
    case "noToYes":
      return x - xFromY(y + dIn, L);
    default:
      throw new Error(`Unsupported swap direction: ${direction}`);
  }
}

/**
 * Exact swap quote in raw 6-decimal units (1_000_000 = 1.0 mUSDC or outcome token).
 */
function quoteSwap(m, direction, amountIn, now = nowSecs()) {
  const s = marketState(m, now);
  if (s.resolved || s.expired) {
    throw new Error("Market is resolved or expired: no swaps available");
  }
  const usdcIn = direction === "usdcToYes" || direction === "usdcToNo";
  const usdcOut = direction === "yesToUsdc" || direction === "noToUsdc";
  const feeIn = usdcIn ? Math.floor((amountIn * FEE_BPS) / 10_000) : 0;
  const gross = Math.max(Math.floor(curveOut(s, direction, amountIn - feeIn)), 0);
  const feeOut = usdcOut ? Math.floor((gross * FEE_BPS) / 10_000) : 0;
  const out = gross - feeOut;
  return {
    out,
    fee: feeIn + feeOut,
    avgPrice: amountIn > 0 ? out / amountIn : 0,
    prePrice: s.price,
  };
}

function minOutput(quote, slippageBps = 100) {
  return Math.floor((quote.out * (10_000 - slippageBps)) / 10_000);
}

/**
 * Compute Gaussian LP inventory value V(P) = L_t * phi(Phi^-1(P)) and expected daily LVR.
 * Supports inverse-normal approximation accurate to ~1e-7 across P in (0.001, 0.999).
 */
function inverseNormalCdf(p) {
  const clamped = Math.min(0.9999, Math.max(0.0001, p));
  return solveU((z) => capitalPhi(z), clamped, true);
}

function gaussianLpRisk(price, lEff, remainingSecs) {
  const z = inverseNormalCdf(price);
  const poolValueUsdc = (lEff * phi(z)) / 1e6;
  const remainingDays = Math.max(remainingSecs / 86400, 1 / 86400);
  // Instantaneous dynamic LVR scale under uniform Gaussian invariant V(P)/(2*(T-t))
  const expectedDailyLvrUsdc = poolValueUsdc / (2 * remainingDays);
  return {
    zScore: Number(z.toFixed(6)),
    poolValueUsdc: Number(poolValueUsdc.toFixed(4)),
    expectedDailyLvrUsdc: Number(expectedDailyLvrUsdc.toFixed(4)),
  };
}

async function fetchMarkets(client, pdas) {
  return client.program.account.market.fetchMultiple(pdas);
}

module.exports = {
  FEE_BPS,
  marketState,
  quoteSwap,
  minOutput,
  inverseNormalCdf,
  gaussianLpRisk,
  fetchMarkets,
};
