# DeltaShield — Perps-Hedged Prediction Market Protocol & pm-AMM Coherence Engine

Built on Solana for the **Solana Foundation Perps & Prediction Markets Hackathon** (`$50,000` Main Track + `$1,000` *Best use of the pm-AMM by PREDICT*, Dec 1 – Dec 8, 2026).

## Architecture Overview
**DeltaShield** bridges **Perpetual Futures hedging** with **Paradigm's Gaussian `pm-AMM`** (`GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y` on Solana Devnet):
1. **Multi-Venue Perps Oracle & Volatility Engine (`lib/perpsFeedAndHedge.cjs`):**
   - Aggregates zero-auth mark/index/funding feeds from **Binance Futures**, **Bybit Linear**, **OKX Swap**, and **Coinbase Spot** alongside 1h realized volatility `σ`.
   - Prices digital crypto strikes via Black-Scholes `Φ(d₂)`, computes Gaussian LP inventory value `V(P) = L_t·φ(Φ⁻¹(P))` + expected daily LVR, and outputs the exact **Perpetual Futures hedge (`LONG_PERP` / `SHORT_PERP`)** notional with a `±15%` stress-test payoff matrix.
2. **Multi-Outcome Coherence Arb Engine (`lib/coherenceEngine.cjs`):**
   - Monitors mutually exclusive `GroupMarket` leg probabilities (`Σ P_i`), detects arbitrageable skew (`driftPct`), and quotes exact `2%` USDC fee-aware rebalancing swaps via `quoteSwap()` (`lib/pmAmmHelpers.cjs`) with `SlippageExceeded (6007)` protection (`L_eff = L₀·√(T - t)`).
3. **One-Command Solana Devnet Bootstrap (`scripts/bootstrap_markets.cjs`):**
   - Autofunds a fresh Devnet wallet via `https://pm-amm-devnet.vercel.app/api/faucet`, deploys a 3-leg `SOL Range` `GroupMarket` + a Perps-priced binary market, executes real on-chain swaps, and records verifiable Solscan links in `deployed_markets.json`.

## Quickstart & Verification
```bash
npm install
npm test
npm run smoke:feeds
npm run bootstrap:devnet
```
