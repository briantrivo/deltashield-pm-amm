# DeltaShield — Perps-Hedged Prediction Market Protocol & pm-AMM Coherence Engine

Built on Solana for the **Solana Foundation Perps & Prediction Markets Hackathon** (`$50,000` Main Track + `$1,000` *Best use of the pm-AMM by PREDICT*, Dec 1 – Dec 8, 2026).

- **Live Web Terminal:** `https://briantrivo.github.io/deltashield-pm-amm/`
- **GitHub Repository:** `https://github.com/briantrivo/deltashield-pm-amm`
- **Devnet Program (`pm-AMM`):** `GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y` | `mUSDC` Mint: `3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ`

## Architecture Overview
**DeltaShield** bridges **Perpetual Futures hedging** with **Paradigm's Gaussian `pm-AMM`** on Solana Devnet:
1. **Multi-Venue Perps Oracle & Volatility Engine (`lib/perpsFeedAndHedge.cjs`):**
   - Aggregates zero-auth mark/index/funding feeds from **Binance Futures**, **Bybit Linear**, **OKX Swap**, and **Coinbase Spot** alongside realized volatility `σ`.
   - Prices digital crypto strikes via Black-Scholes `Φ(d₂)`, computes Gaussian LP inventory value `V(P) = L_t·φ(Φ⁻¹(P))` + expected daily LVR, and outputs exact **Perpetual Futures delta hedges (`LONG_PERP` / `SHORT_PERP`)**.
2. **Multi-Outcome Coherence Arb Engine (`lib/coherenceEngine.cjs`):**
   - Scans live Devnet `GroupMarket` accounts (`scripts/live_devnet_monitor.cjs`), detects probability-sum skew (`Σ P_i ≠ 1.00`), and quotes exact `2%` USDC fee-aware rebalancing swaps via `quoteSwap()` (`lib/pmAmmHelpers.cjs`) with `SlippageExceeded (6007)` protection (`L_eff = L₀·√(T - t)`).
3. **Browser Burner Terminal + Micro-Gas Relay (`web/main.js`, `server/burner-gas-relay.cjs`):**
   - Zero-popup Devnet burner wallet + 1-click `1,000 mUSDC` faucet claim + optional local `0.01 SOL` treasury micro-gas relay (`POST /api/drip-gas`) + live Gaussian curve visualization (`V(P)`) + real-time Solscan transaction log.

## Verified Solana Devnet Deployments & Traction
- **Authority Wallet:** `B7c8i46FAKSH2yaamDvDdr4k28GS8cKmvZeiQTxYpkVf`
- **Multi-Outcome Group (`18550556296039`):** [`CQv46cMDbhjs8jVFx5o8sHvJY9EBeYvTCKjWMfXp3EmS`](https://solscan.io/account/CQv46cMDbhjs8jVFx5o8sHvJY9EBeYvTCKjWMfXp3EmS?cluster=devnet) (`SOL > $77`, `SOL $69-$77`, `SOL < $69`)
- **Binary Market (`89162559393711`, `SOL >= $77 by Dec 8`):** [`CwUSaoAsqtL4zFYJa1YvGJn2jkCBSSuezxPkELkWu8oy`](https://solscan.io/account/CwUSaoAsqtL4zFYJa1YvGJn2jkCBSSuezxPkELkWu8oy?cluster=devnet)
- **Live Multi-Burner Traction Proof ([`traction_log.json`](traction_log.json)):** `3` independent Devnet burner traders (`CSFc1dgb...`, `97Q3rzFT...`, `BFuqTHvY...`), **`5` real on-chain swaps (`6` mUSDC authority + `66` mUSDC multi-burner = `72` mUSDC volume)** across both Group and Binary pools:
  - [`3bqFPtXk...`](https://solscan.io/tx/3bqFPtXkQin2hZYmwLFWubvxLzKhfiZ1evtbcgnLWUFJU4mc2f1Up159oDC5bJo9Pna7fv2B5qQ99Egp9XNWMvP1?cluster=devnet) (Authority `usdcToYes` `6 mUSDC`)
  - [`36Qdm2cu...`](https://solscan.io/tx/36Qdm2cuPtV884L5Q6m4qP177DYd9YozNMU76T6N3nMJjJEZdqjYHxGa5KUApdyuosFsNQnUktKNvME8TiHNWa6o?cluster=devnet) (Coherence Arb `usdcToNo` `18 mUSDC`)
  - [`62ZqP8LQ...`](https://solscan.io/tx/62ZqP8LQyF5XxgSHPvXNwFzCZDeVQpV3c8ACNAgSYEPkt86dX46hYCsZesnZMPhA1PgVuAbYSpnUMYFmgCKdMmTG?cluster=devnet) (Perps Hedge `usdcToNo` `24 mUSDC`)
  - [`4trUynMa...`](https://solscan.io/tx/4trUynMa9HnojCVFR4iuqRYHnu3mxBrUBMTwnA55WsyQYhbT2KHyHo8niW28oqr8hCt2p81bxnnDvENppH3XU91Q?cluster=devnet) & [`33pBFat5...`](https://solscan.io/tx/33pBFat54cA277jhZWYEocpVNyftBh6RKCQXPPV3qctbDb82qqe9rxTFfNbmcJaAuKSXZ1wcFian5VXuNfQnp9sK?cluster=devnet) (Range Liquidity `12` + `12 mUSDC`)

## Quickstart & Verification
```bash
npm install
npm test
npm run build
npm run monitor:devnet
npm run serve
```
