/**
 * DeltaShield — Multi-Venue Zero-Auth Perps Feed & Gaussian Delta-Hedge Engine
 * Aggregates live Perps Mark/Index/Funding rates from Binance Futures, Bybit, OKX, and Coinbase
 * and computes optimal Perpetual Futures delta hedges for crypto-strike pm-AMM LPs & directional traders.
 */
const { capitalPhi, phi } = require("@pm-amm/sdk/math");
const { gaussianLpRisk } = require("./pmAmmHelpers.cjs");

const ASSET_MAP = {
  SOL: {
    binance: "SOLUSDT",
    bybit: "SOLUSDT",
    okx: "SOL-USDT-SWAP",
    coinbase: "SOL-USD",
  },
  BTC: {
    binance: "BTCUSDT",
    bybit: "BTCUSDT",
    okx: "BTC-USDT-SWAP",
    coinbase: "BTC-USD",
  },
  ETH: {
    binance: "ETHUSDT",
    bybit: "ETHUSDT",
    okx: "ETH-USDT-SWAP",
    coinbase: "ETH-USD",
  },
};

async function safeFetchJson(url, timeoutMs = 8000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { "User-Agent": "DeltaShield-Solana/0.1" },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

function median(nums) {
  if (!nums.length) return null;
  const sorted = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

/**
 * Fetch live Perps mark/index/funding + realized 1h volatility from zero-auth endpoints.
 */
async function fetchMultiVenuePerps(asset = "SOL") {
  const sym = ASSET_MAP[String(asset).toUpperCase()];
  if (!sym) throw new Error(`Unsupported asset: ${asset}`);

  const results = await Promise.allSettled([
    safeFetchJson(`https://fapi.binance.com/fapi/v1/premiumIndex?symbol=${sym.binance}`),
    safeFetchJson(`https://fapi.binance.com/fapi/v1/klines?symbol=${sym.binance}&interval=1h&limit=25`),
    safeFetchJson(`https://api.bybit.com/v5/market/tickers?category=linear&symbol=${sym.bybit}`),
    safeFetchJson(`https://www.okx.com/api/v5/market/ticker?instId=${sym.okx}`),
    safeFetchJson(`https://api.exchange.coinbase.com/products/${sym.coinbase}/ticker`),
  ]);

  const venues = [];
  let realizedAnnualVol = 0.65; // fallback annualized vol if klines blocked

  if (results[0].status === "fulfilled" && results[0].value?.markPrice) {
    venues.push({
      venue: "Binance Futures",
      markPrice: Number(results[0].value.markPrice),
      indexPrice: Number(results[0].value.indexPrice),
      fundingRate8h: Number(results[0].value.lastFundingRate),
    });
  }
  if (results[1].status === "fulfilled" && Array.isArray(results[1].value) && results[1].value.length > 4) {
    const closes = results[1].value.map((k) => Number(k[4])).filter((n) => n > 0);
    const rets = [];
    for (let i = 1; i < closes.length; i++) rets.push(Math.log(closes[i] / closes[i - 1]));
    const mean = rets.reduce((a, b) => a + b, 0) / rets.length;
    const variance = rets.reduce((acc, r) => acc + (r - mean) ** 2, 0) / Math.max(1, rets.length - 1);
    // Annualize 1h log-return volatility: sqrt(24 * 365)
    realizedAnnualVol = Math.max(0.15, Math.min(2.5, Math.sqrt(variance * 24 * 365)));
  }
  if (results[2].status === "fulfilled" && results[2].value?.result?.list?.[0]) {
    const t = results[2].value.result.list[0];
    venues.push({
      venue: "Bybit Linear",
      markPrice: Number(t.markPrice || t.lastPrice),
      indexPrice: Number(t.indexPrice || t.lastPrice),
      fundingRate8h: Number(t.fundingRate || 0),
    });
  }
  if (results[3].status === "fulfilled" && results[3].value?.data?.[0]) {
    const t = results[3].value.data[0];
    venues.push({
      venue: "OKX Swap",
      markPrice: Number(t.last),
      indexPrice: Number(t.last),
      fundingRate8h: null,
    });
  }
  if (results[4].status === "fulfilled" && results[4].value?.price) {
    venues.push({
      venue: "Coinbase Spot",
      markPrice: Number(results[4].value.price),
      indexPrice: Number(results[4].value.price),
      fundingRate8h: null,
    });
  }

  const prices = venues.map((v) => v.markPrice).filter((n) => Number.isFinite(n) && n > 0);
  const fundings = venues.map((v) => v.fundingRate8h).filter((n) => Number.isFinite(n));
  const markPrice = median(prices);

  return {
    asset: String(asset).toUpperCase(),
    timestamp: new Date().toISOString(),
    venueCount: venues.length,
    markPrice: markPrice ? Number(markPrice.toFixed(4)) : null,
    avgFundingRate8h: fundings.length ? Number((fundings.reduce((a, b) => a + b, 0) / fundings.length).toFixed(7)) : 0,
    realizedAnnualVol: Number(realizedAnnualVol.toFixed(4)),
    venues,
  };
}

/**
 * Price a digital crypto strike ("Will Asset close >= Strike at Expiry?") via risk-neutral Black-Scholes
 * and compute exact Perps Delta Hedge notional against a trader/LP's YES/NO or pm-AMM LP inventory.
 */
function computePerpsDeltaHedge({
  spotPrice,
  strikePrice,
  remainingSecs,
  annualVol = 0.65,
  yesShares = 0,
  noShares = 0,
  lpUsdcValue = 0,
  lEff = 0,
  marketYesPrice = 0.5,
}) {
  if (spotPrice <= 0 || strikePrice <= 0) throw new Error("spotPrice and strikePrice must be positive");
  const T = Math.max(remainingSecs / (365 * 24 * 3600), 1 / (365 * 24 * 3600));
  const volSqrtT = Math.max(0.005, annualVol * Math.sqrt(T));
  const d2 = (Math.log(spotPrice / strikePrice) - 0.5 * annualVol * annualVol * T) / volSqrtT;

  const fairYesProb = capitalPhi(d2);
  // Sensitivity of binary digital payoff $1 wrt underlying price S: dP/dS = phi(d2) / (S * sigma * sqrt(T))
  const binaryDeltaPerShare = phi(d2) / (spotPrice * volSqrtT);

  // Net directional binary exposure in $1-settlement contracts:
  // Long 1 YES pays $1 if S >= K (+delta), Long 1 NO pays $1 if S < K (-delta).
  // For LP inventory in pm-AMM (concavity around P -> negative gamma), track LVR + inventory delta!
  const netTokenDeltaUsd = (yesShares - noShares) * binaryDeltaPerShare * spotPrice;

  // Approximate LP exposure: pm-AMM holds x YES + y NO such that net inventory delta shifts with (P - 0.5)
  const lpRisk = lEff > 0 ? gaussianLpRisk(marketYesPrice, lEff, remainingSecs) : { poolValueUsdc: lpUsdcValue, expectedDailyLvrUsdc: 0, zScore: 0 };
  const lpSkewFactor = (0.5 - marketYesPrice) * 2; // when P < 0.5 pool holds excess YES, when P > 0.5 excess NO
  const estLpDeltaUsd = lpRisk.poolValueUsdc * lpSkewFactor * binaryDeltaPerShare * spotPrice;

  const totalDeltaNotionalUsd = netTokenDeltaUsd + estLpDeltaUsd;
  const hedgeDirection = totalDeltaNotionalUsd >= 0 ? "SHORT_PERP" : "LONG_PERP";
  const hedgeNotionalUsd = Math.abs(totalDeltaNotionalUsd);
  const hedgeAssetSize = hedgeNotionalUsd / spotPrice;

  // Stress-test +/- 10% spot shock comparison (unhedged binary vs Perps-hedged)
  const shockScenario = [-0.15, -0.05, 0, 0.05, 0.15].map((pct) => {
    const shockedSpot = spotPrice * (1 + pct);
    const shockedD2 = (Math.log(shockedSpot / strikePrice) - 0.5 * annualVol * annualVol * T) / volSqrtT;
    const shockedProb = capitalPhi(shockedD2);
    const binaryPnl = (yesShares - noShares) * (shockedProb - fairYesProb);
    const perpPnl = (hedgeDirection === "SHORT_PERP" ? -1 : 1) * hedgeAssetSize * (shockedSpot - spotPrice);
    return {
      spotMovePct: Math.round(pct * 100),
      shockedSpot: Number(shockedSpot.toFixed(2)),
      fairYesProb: Number(shockedProb.toFixed(4)),
      unhedgedPnlUsd: Number(binaryPnl.toFixed(2)),
      perpHedgePnlUsd: Number(perpPnl.toFixed(2)),
      netHedgedPnlUsd: Number((binaryPnl + perpPnl).toFixed(2)),
    };
  });

  return {
    fairYesProb: Number(fairYesProb.toFixed(4)),
    edgeVsMarket: Number((fairYesProb - marketYesPrice).toFixed(4)),
    binaryDeltaPerShare: Number(binaryDeltaPerShare.toFixed(6)),
    netTokenDeltaUsd: Number(netTokenDeltaUsd.toFixed(2)),
    estLpDeltaUsd: Number(estLpDeltaUsd.toFixed(2)),
    recommendedHedge: {
      side: hedgeNotionalUsd < 0.5 ? "NEUTRAL" : hedgeDirection,
      notionalUsd: Number(hedgeNotionalUsd.toFixed(2)),
      assetUnits: Number(hedgeAssetSize.toFixed(4)),
    },
    lpRisk,
    stressMatrix: shockScenario,
  };
}

module.exports = {
  fetchMultiVenuePerps,
  computePerpsDeltaHedge,
};
