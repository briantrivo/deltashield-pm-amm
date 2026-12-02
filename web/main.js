import "./polyfills.js";

import { Connection, Keypair, PublicKey, LAMPORTS_PER_SOL } from "@solana/web3.js";
import { AnchorProvider } from "@anchor-lang/core";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import { PmAmmClient, deriveMarketPda, decodeName } from "@pm-amm/sdk";
import { capitalPhi, i80f48ToNumber, phi } from "@pm-amm/sdk/math";
import bs58 from "bs58";

export const DEVNET_CONFIG = {
  rpc: "https://api.devnet.solana.com",
  programId: new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y"),
  usdcMint: new PublicKey("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ"),
  faucetUrl: "https://pm-amm-devnet.vercel.app/api/faucet",
  groupMarketId: 18550556296039,
  groupPda: "CQv46cMDbhjs8jVFx5o8sHvJY9EBeYvTCKjWMfXp3EmS",
  legMarketIds: [278310101428135, 86953219488613, 124339402017701],
  binaryMarketId: 89162559393711,
  binaryPda: "CwUSaoAsqtL4zFYJa1YvGJn2jkCBSSuezxPkELkWu8oy",
  binaryStrike: 77,
};

const FEE_BPS = 200;
const Z_CLAMP = 5.9;
const STORAGE_KEY = "deltashield_burner_v1";
const TX_LOG_KEY = "deltashield_tx_log_v1";

// ---- Burner wallet & zero-popup PmAmmClient --------------------------------
function loadOrCreateBurner() {
  const saved = localStorage.getItem(STORAGE_KEY);
  if (saved) {
    try {
      return Keypair.fromSecretKey(bs58.decode(saved));
    } catch {
      // ignore corrupted entry
    }
  }
  const kp = Keypair.generate();
  localStorage.setItem(STORAGE_KEY, bs58.encode(kp.secretKey));
  return kp;
}

function keypairWallet(kp) {
  const sign = (tx) => {
    if (typeof tx.sign === "function" && tx.version !== undefined) tx.sign([kp]);
    else tx.partialSign(kp);
    return tx;
  };
  return {
    publicKey: kp.publicKey,
    payer: kp,
    signTransaction: async (tx) => sign(tx),
    signAllTransactions: async (txs) => txs.map(sign),
  };
}

// ---- Exact pm-AMM curve math (rescaled L_eff + 2% USDC fee) -----------------
function marketState(m, now = Math.floor(Date.now() / 1000)) {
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
  return { x, y, lZero, lEff, price, secondsLeft, expired: secondsLeft === 0, resolved: Boolean(m.resolved), winner };
}

const baseCurve = (u) => u * capitalPhi(u) + phi(u);
function solveU(fn, target, inc) {
  let lo = -40;
  let hi = 40;
  for (let i = 0; i < 160; i++) {
    const mid = (lo + hi) / 2;
    const v = fn(mid);
    if (inc ? v < target : v > target) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}
const xFromY = (y, L) => y - L * solveU(baseCurve, y / L, true);
const yFromX = (x, L) => x + solveU((v) => baseCurve(v) - v, x / L, false) * L;

function quoteSwap(m, direction, amountIn) {
  const s = marketState(m);
  if (s.resolved || s.expired) throw new Error("Market closed");
  const usdcIn = direction === "usdcToYes" || direction === "usdcToNo";
  const usdcOut = direction === "yesToUsdc" || direction === "noToUsdc";
  const feeIn = usdcIn ? Math.floor((amountIn * FEE_BPS) / 10_000) : 0;
  const dIn = amountIn - feeIn;
  const L = s.lEff;
  let gross = 0;
  if (direction === "usdcToYes") gross = dIn + (s.x - xFromY(s.y + dIn, L));
  else if (direction === "usdcToNo") gross = dIn + (s.y - yFromX(s.x + dIn, L));
  else if (direction === "yesToUsdc") gross = s.y - L * baseCurve(Math.max(-Z_CLAMP, Math.min(Z_CLAMP, (s.y - s.x - dIn) / L)));
  else if (direction === "noToUsdc") {
    const z = Math.max(-Z_CLAMP, Math.min(Z_CLAMP, (s.y - s.x + dIn) / L));
    gross = s.x - L * (baseCurve(z) - z);
  }
  gross = Math.max(Math.floor(gross), 0);
  const feeOut = usdcOut ? Math.floor((gross * FEE_BPS) / 10_000) : 0;
  const out = gross - feeOut;
  return { out, fee: feeIn + feeOut, minOutput: Math.floor(out * 0.985) };
}

// ---- Multi-venue Perps oracle + Black-Scholes Digital Hedge ----------------
async function fetchLivePerps() {
  const endpoints = [
    { name: "Binance Futures", url: "https://fapi.binance.com/fapi/v1/premiumIndex?symbol=SOLUSDT", parse: (j) => Number(j.markPrice) },
    { name: "Bybit Linear", url: "https://api.bybit.com/v5/market/tickers?category=linear&symbol=SOLUSDT", parse: (j) => Number(j?.result?.list?.[0]?.markPrice) },
    { name: "OKX Swap", url: "https://www.okx.com/api/v5/market/ticker?instId=SOL-USDT-SWAP", parse: (j) => Number(j?.data?.[0]?.last) },
    { name: "Coinbase Spot", url: "https://api.exchange.coinbase.com/products/SOL-USD/ticker", parse: (j) => Number(j?.price) },
  ];
  const res = await Promise.allSettled(endpoints.map((e) => fetch(e.url).then((r) => r.json()).then((j) => ({ name: e.name, price: e.parse(j) }))));
  const venues = res.filter((r) => r.status === "fulfilled" && r.value.price > 0).map((r) => r.value);
  const sorted = venues.map((v) => v.price).sort((a, b) => a - b);
  const markPrice = sorted.length ? sorted[Math.floor(sorted.length / 2)] : 73.0;
  return { markPrice, venues };
}

function computeHedge(spot, strike, remainingSecs, yesShares, annualVol = 0.62) {
  const T = Math.max(remainingSecs / (365 * 86400), 1 / (365 * 86400));
  const vs = Math.max(0.005, annualVol * Math.sqrt(T));
  const d2 = (Math.log(spot / strike) - 0.5 * annualVol * annualVol * T) / vs;
  const fairProb = capitalPhi(d2);
  const deltaPerShare = phi(d2) / (spot * vs);
  const hedgeNotional = Math.abs(yesShares * deltaPerShare * spot);
  return { fairProb, hedgeSide: yesShares >= 0 ? "SHORT SOL-PERP" : "LONG SOL-PERP", hedgeNotional, solSize: hedgeNotional / spot };
}

function renderGaussianSvg(svgEl, priceNow) {
  const w = 480;
  const h = 150;
  const pts = [];
  for (let i = 1; i <= 99; i++) {
    const p = i / 100;
    const z = solveU((v) => capitalPhi(v), p, true);
    const val = phi(z); // peak ~0.3989 at p=0.5
    const x = (p * (w - 40)) + 20;
    const y = h - 22 - (val / 0.41) * (h - 42);
    pts.push(`${x.toFixed(1)},${y.toFixed(1)}`);
  }
  const zNow = solveU((v) => capitalPhi(v), Math.min(0.99, Math.max(0.01, priceNow)), true);
  const px = (priceNow * (w - 40)) + 20;
  const py = h - 22 - (phi(zNow) / 0.41) * (h - 42);
  svgEl.innerHTML = `
    <line x1="20" y1="${h - 22}" x2="${w - 20}" y2="${h - 22}" stroke="#273558" stroke-width="1"/>
    <polyline fill="none" stroke="#14f195" stroke-width="2.5" points="${pts.join(" ")}"/>
    <circle cx="${px.toFixed(1)}" cy="${py.toFixed(1)}" r="5" fill="#9945ff" stroke="#fff" stroke-width="1.5"/>
    <text x="${px.toFixed(1)}" y="${Math.max(14, py - 9).toFixed(1)}" fill="#e2e8f0" font-size="11" text-anchor="middle">P=${(priceNow * 100).toFixed(1)}%</text>
  `;
}

// ---- App State & UI Binding ------------------------------------------------
const conn = new Connection(DEVNET_CONFIG.rpc, "confirmed");
const burner = loadOrCreateBurner();
const client = PmAmmClient.fromProvider(new AnchorProvider(conn, keypairWallet(burner), { commitment: "confirmed" }), DEVNET_CONFIG.programId, DEVNET_CONFIG.usdcMint);

const els = {
  walletAddr: document.getElementById("walletAddr"),
  solBal: document.getElementById("solBal"),
  usdcBal: document.getElementById("usdcBal"),
  faucetBtn: document.getElementById("faucetBtn"),
  gasBtn: document.getElementById("gasBtn"),
  refreshBtn: document.getElementById("refreshBtn"),
  exportBtn: document.getElementById("exportBtn"),
  statusMsg: document.getElementById("statusMsg"),
  perpsPrice: document.getElementById("perpsPrice"),
  perpsVenues: document.getElementById("perpsVenues"),
  sumProb: document.getElementById("sumProb"),
  arbCard: document.getElementById("arbCard"),
  arbBtn: document.getElementById("arbBtn"),
  legsBody: document.getElementById("legsBody"),
  binProb: document.getElementById("binProb"),
  hedgeOut: document.getElementById("hedgeOut"),
  sharesInput: document.getElementById("sharesInput"),
  swapAmountInput: document.getElementById("swapAmountInput"),
  swapYesBtn: document.getElementById("swapYesBtn"),
  swapNoBtn: document.getElementById("swapNoBtn"),
  curveSvg: document.getElementById("curveSvg"),
  txLogList: document.getElementById("txLogList"),
  txCountStat: document.getElementById("txCountStat"),
  scanAllBtn: document.getElementById("scanAllBtn"),
  scanSummary: document.getElementById("scanSummary"),
  scanBody: document.getElementById("scanBody"),
};

let latestState = { binAcc: null, binPda: null, legs: [], recommendation: null, perps: { markPrice: 73.0, venues: [] } };

function logTx(label, sig) {
  const list = JSON.parse(localStorage.getItem(TX_LOG_KEY) || "[]");
  list.unshift({ label, sig, ts: new Date().toLocaleTimeString() });
  localStorage.setItem(TX_LOG_KEY, JSON.stringify(list.slice(0, 12)));
  renderTxLog();
}

function renderTxLog() {
  const list = JSON.parse(localStorage.getItem(TX_LOG_KEY) || "[]");
  els.txCountStat.textContent = String(list.length);
  els.txLogList.innerHTML = list.length
    ? list.map((x) => `<li><span>${x.ts} · <strong>${x.label}</strong></span> <a target="_blank" href="https://solscan.io/tx/${x.sig}?cluster=devnet">${x.sig.slice(0, 10)}...</a></li>`).join("")
    : `<li style="color:#8b9dc3">No burner swaps executed yet — click Claim mUSDC + Swap below!</li>`;
}

async function refreshAll() {
  els.walletAddr.textContent = burner.publicKey.toBase58();
  const ata = getAssociatedTokenAddressSync(DEVNET_CONFIG.usdcMint, burner.publicKey);
  const [lamports, usdc, perps] = await Promise.all([
    conn.getBalance(burner.publicKey),
    conn.getTokenAccountBalance(ata).then((b) => Number(b.value.uiAmount || 0)).catch(() => 0),
    fetchLivePerps(),
  ]);
  els.solBal.textContent = (lamports / LAMPORTS_PER_SOL).toFixed(4);
  els.usdcBal.textContent = usdc.toFixed(2);
  latestState.perps = perps;
  els.perpsPrice.textContent = `$${perps.markPrice.toFixed(2)}`;
  els.perpsVenues.textContent = perps.venues.map((v) => `${v.name}: $${v.price.toFixed(2)}`).join(" | ") || "Live fallback";

  const legPdas = DEVNET_CONFIG.legMarketIds.map((id) => deriveMarketPda(DEVNET_CONFIG.programId, id));
  const binPda = deriveMarketPda(DEVNET_CONFIG.programId, DEVNET_CONFIG.binaryMarketId);
  const fetched = await client.program.account.market.fetchMultiple([binPda, ...legPdas]);
  latestState.binPda = binPda;
  latestState.binAcc = fetched[0];

  const binState = latestState.binAcc ? marketState(latestState.binAcc) : { price: 0.5, secondsLeft: 86400 * 6 };
  els.binProb.textContent = `${(binState.price * 100).toFixed(2)}%`;
  renderGaussianSvg(els.curveSvg, binState.price);
  updateHedgePanel();

  const legRows = [];
  let sumP = 0;
  for (let i = 0; i < legPdas.length; i++) {
    const acc = fetched[i + 1];
    if (!acc) continue;
    const st = marketState(acc);
    sumP += st.price;
    legRows.push({ pda: legPdas[i], name: decodeName(acc.name), price: st.price, acc });
  }
  latestState.legs = legRows;
  const driftPct = ((sumP - 1) * 100).toFixed(2);
  els.sumProb.textContent = `${sumP.toFixed(4)} (${driftPct >= 0 ? "+" : ""}${driftPct}% drift)`;
  els.legsBody.innerHTML = legRows
    .map((l) => `<tr><td>${l.name}</td><td>${(l.price * 100).toFixed(2)}%</td><td><a target="_blank" href="https://solscan.io/account/${l.pda.toBase58()}?cluster=devnet">${l.pda.toBase58().slice(0, 8)}...</a></td></tr>`)
    .join("");

  if (legRows.length >= 2 && Math.abs(sumP - 1) >= 0.015) {
    const dir = sumP > 1 ? "usdcToNo" : "usdcToYes";
    const sorted = [...legRows].sort((a, b) => (sumP > 1 ? b.price - a.price : a.price - b.price));
    const target = sorted[0];
    latestState.recommendation = { target, dir, amountIn: 5_000_000 };
    els.arbCard.textContent = `Recommended Coherence Arb: ${dir === "usdcToNo" ? "Buy NO" : "Buy YES"} on "${target.name}" (5 mUSDC)`;
    els.arbBtn.disabled = false;
  } else {
    latestState.recommendation = null;
    els.arbCard.textContent = "Group coherent within +/-1.5%";
    els.arbBtn.disabled = true;
  }
}

function updateHedgePanel() {
  const shares = Number(els.sharesInput.value || 100);
  const secs = latestState.binAcc ? marketState(latestState.binAcc).secondsLeft : 5 * 86400;
  const h = computeHedge(latestState.perps.markPrice || 73.0, DEVNET_CONFIG.binaryStrike, secs, shares);
  els.hedgeOut.innerHTML = `Fair Prob (&Phi;(d2)): <strong>${(h.fairProb * 100).toFixed(2)}%</strong> · Hedge: <strong>${h.hedgeSide}</strong> <code>$${h.hedgeNotional.toFixed(2)}</code> (${h.solSize.toFixed(3)} SOL)`;
}

els.sharesInput.addEventListener("input", updateHedgePanel);
els.refreshBtn.addEventListener("click", () => {
  els.statusMsg.textContent = "Refreshing Devnet & 4-venue Perps feeds...";
  refreshAll().then(() => (els.statusMsg.textContent = "Synced live!")).catch((e) => (els.statusMsg.textContent = `Err: ${e.message}`));
});

els.faucetBtn.addEventListener("click", async () => {
  els.statusMsg.textContent = "Requesting 1,000 mUSDC from PREDICT faucet...";
  const res = await fetch(DEVNET_CONFIG.faucetUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ wallet: burner.publicKey.toBase58(), role: "player" }),
  });
  const body = await res.json();
  if (!res.ok) {
    els.statusMsg.textContent = `Faucet error: ${body.error || res.status}`;
    return;
  }
  await conn.confirmTransaction(body.signature, "confirmed");
  logTx("Faucet 1,000 mUSDC", body.signature);
  els.statusMsg.textContent = "Faucet confirmed! Checking balances...";
  await refreshAll();
});

els.gasBtn.addEventListener("click", async () => {
  els.statusMsg.textContent = "Requesting 0.01 Devnet SOL micro-gas from DeltaShield relay...";
  try {
    const res = await fetch("/api/drip-gas", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ wallet: burner.publicKey.toBase58() }),
    });
    const body = await res.json();
    if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
    await conn.confirmTransaction(body.signature, "confirmed");
    logTx("Micro-Gas 0.01 SOL", body.signature);
    els.statusMsg.textContent = "Micro-Gas 0.01 SOL received!";
    await refreshAll();
  } catch (e) {
    els.statusMsg.textContent = `Relay offline (${e.message}). Use local relay server or faucet.solana.com for ${burner.publicKey.toBase58()}`;
  }
});

async function executeSwap(marketPda, account, dir, usdcUi, label) {
  const rawIn = Math.floor(Number(usdcUi) * 1_000_000);
  const q = quoteSwap(account, dir, rawIn);
  els.statusMsg.textContent = `Signing ${label} (${usdcUi} mUSDC)...`;
  const sig = await client.send.swap(marketPda, dir, rawIn, q.minOutput);
  logTx(label, sig);
  els.statusMsg.textContent = `Confirmed ${label}: ${sig.slice(0, 12)}...`;
  await refreshAll();
}

els.swapYesBtn.addEventListener("click", () => {
  if (!latestState.binAcc) return;
  executeSwap(latestState.binPda, latestState.binAcc, "usdcToYes", els.swapAmountInput.value || 5, "Binary Buy YES")
    .catch((e) => (els.statusMsg.textContent = `Swap failed: ${e.message}`));
});

els.swapNoBtn.addEventListener("click", () => {
  if (!latestState.binAcc) return;
  executeSwap(latestState.binPda, latestState.binAcc, "usdcToNo", els.swapAmountInput.value || 5, "Binary Buy NO")
    .catch((e) => (els.statusMsg.textContent = `Swap failed: ${e.message}`));
});

els.arbBtn.addEventListener("click", () => {
  const rec = latestState.recommendation;
  if (!rec) return;
  executeSwap(rec.target.pda, rec.target.acc, rec.dir, 5, `Arb ${rec.target.name}`)
    .catch((e) => (els.statusMsg.textContent = `Arb failed: ${e.message}`));
});

els.exportBtn.addEventListener("click", async () => {
  const secret = localStorage.getItem(STORAGE_KEY) || "";
  await navigator.clipboard?.writeText(secret).catch(() => {});
  els.statusMsg.textContent = "Copied burner base58 key (DEVNET ONLY)!";
});

els.scanAllBtn.addEventListener("click", async () => {
  els.scanSummary.textContent = "Scanning live GroupMarkets on Devnet...";
  els.scanAllBtn.disabled = true;
  try {
    const now = Math.floor(Date.now() / 1000);
    const allGroups = await client.program.account.groupMarket.all();
    const liveGroups = allGroups.filter((g) => !g.account.resolved && g.account.endTs && g.account.endTs.toNumber() > now);
    const rows = [];
    for (const g of liveGroups.slice(0, 8)) {
      const legPdas = (g.account.legs || []).filter((pk) => pk && !pk.equals(PublicKey.default));
      if (legPdas.length < 2) continue;
      const legAccs = await client.program.account.market.fetchMultiple(legPdas);
      const valid = legAccs.filter(Boolean).map((acc) => ({ name: decodeName(acc.name), price: marketState(acc, now).price }));
      if (valid.length < 2) continue;
      const sumP = valid.reduce((a, b) => a + b.price, 0);
      const drift = (sumP - 1) * 100;
      const signal = Math.abs(drift) >= 2 ? (drift > 0 ? "ARBITRAGEABLE (BUY NO)" : "ARBITRAGEABLE (BUY YES)") : "COHERENT";
      rows.push({ title: decodeName(g.account.name), pda: g.publicKey.toBase58(), legs: valid.length, sumP, drift, signal });
    }
    els.scanSummary.textContent = `Scanned ${allGroups.length} GroupMarkets · ${liveGroups.length} live unexpired · displaying ${rows.length} multi-leg groups.`;
    els.scanBody.innerHTML = rows
      .map(
        (r) =>
          `<tr><td><a target="_blank" href="https://solscan.io/account/${r.pda}?cluster=devnet">${r.title}</a></td><td>${r.legs}</td><td>${r.sumP.toFixed(4)}</td><td>${r.drift >= 0 ? "+" : ""}${r.drift.toFixed(2)}%</td><td style="color:${r.signal === "COHERENT" ? "var(--teal)" : "#fbbf24"}">${r.signal}</td></tr>`,
      )
      .join("");
  } catch (e) {
    els.scanSummary.textContent = `Scanner error: ${e.message}`;
  } finally {
    els.scanAllBtn.disabled = false;
  }
});

renderTxLog();
refreshAll().catch((e) => (els.statusMsg.textContent = `Init err: ${e.message}`));
