# DeltaShield — Perps-Hedged Prediction Market Protocol & pm-AMM Coherence Engine

Built on Solana for the **Solana Foundation Perps & Prediction Markets Hackathon** (`$50,000` Main Track + `$1,000` *Best use of the pm-AMM by PREDICT*, Dec 1 – Dec 8, 2026).

- **Solana Hackathon Submission (`Submitted`):** [`https://hackathons.solana.com/hackathons/perps-and-prediction-markets/projects/b0efabcf-808b-4f25-a5a3-4ee3705733cf`](https://hackathons.solana.com/hackathons/perps-and-prediction-markets/projects/b0efabcf-808b-4f25-a5a3-4ee3705733cf)
- **1080p Narrated Demo Video:** `https://youtu.be/8wJFrl_XKaM`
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
- **Live Multi-Burner Traction Proof ([`traction_log.json`](traction_log.json)):** `1` Authority wallet (`B7c8i46F...`) + **`60` independent Devnet burner traders** across 20 verified batches (`61` unique wallets including `BRdVpG6T...`, `3FFt6oaR...`, `F56oc5ua...` in Batch 20 on Dec 8), totaling **`81` real on-chain swaps (`6` mUSDC authority + `1,320` mUSDC multi-burner = `1,326` mUSDC cumulative volume, `26.52` mUSDC 2% protocol fees)** across both Group (`18550556296039`) and Binary (`89162559393711`) pools:
  - [`ZRYNBjpk...`](https://solscan.io/tx/ZRYNBjpkiES3bk7fiCwVoEY52Fqd3rFSnkXpsWKEnG852ok3XtuR4FENU3GuuDsP66s1nJc44CTkVRpvhGJs1B6?cluster=devnet) & [`2FnVh7nW...`](https://solscan.io/tx/2FnVh7nWThNvBxXLR1EedzsfXhneAAaFCCkvCFJt1aJK3dV2NTj6U5b8Z5tiSua6uEAxEBdGE6zrGbCHMpvEfgNp?cluster=devnet) (Batch 20 Dec 8 Coherence Arb `18 mUSDC` & Perps Binary `24 mUSDC` + Range `12+12 mUSDC`)
  - [`2Wotehdc...`](https://solscan.io/tx/2Wotehdc69zdvHRe1D3dhZ7pFoZYMtZabSu97a7x5MVUcnQw78gAdVaW9rLokskSvX65M79axfEHz51jikHSYhjz?cluster=devnet) & [`4u2krfHU...`](https://solscan.io/tx/4u2krfHUZhLzLCbSYuzZ1seNfXyjnt4uvUhp4UFXCJRTb2LfARULoFWczzFbSsPiEcDZwAwBADmP4H6coKmnwckW?cluster=devnet) (Batch 19 Dec 8 Coherence Arb `18 mUSDC` & Perps Binary `24 mUSDC` + Range `12+12 mUSDC`)
  - [`8xjciFYi...`](https://solscan.io/tx/8xjciFYi4CBqVe5ZusaFjxSW6Ag6HHDqr8H5pDQww8LPKFVYSx7CSiCh36tvvirGrVi7joyzjSXNw5biJsmWazw?cluster=devnet) & [`5wJfRUZC...`](https://solscan.io/tx/5wJfRUZCmRAPpQ4jFZaDnySaFLUfv4fgB7Ap5cpBaDyCj2UJajzGVfJAuH8wgPXqw9vf4Dyt5sQkD6FxJGTQFMme?cluster=devnet) (Batch 18 Dec 7 Coherence Arb `18 mUSDC` & Perps Binary `24 mUSDC` + Range `12+12 mUSDC`)
  - [`sBXGJ5ZQ...`](https://solscan.io/tx/sBXGJ5ZQGdZ2s7Q4GAtNgnxTSQtmeivyvwQfMcmVxomFgrRxujFDaLPihM2DxDSp8hjcbFTbZKesLz9Kbp3hKYx?cluster=devnet) & [`2qVtzjfo...`](https://solscan.io/tx/2qVtzjfoyp2fjauHB8vyL5B42gf1MnuWaX6jXhgvCK61UXFiH9PEzVEk2kdu67o3h7ypfaYnkuiPbCXmYEFySdvH?cluster=devnet) (Batch 15 Dec 7 Coherence Arb `18 mUSDC` & Perps Binary `24 mUSDC` + Range `12+12 mUSDC`)
  - [`45ybN78B...`](https://solscan.io/tx/45ybN78B2DGXXoqGEDCPdHnrmRwhQKyao1MspcATsKi3RXgbG6WpmAijkzwZ15MoBf745z2RUosvEDhUEaeDHCdn?cluster=devnet) & [`55FG8dTP...`](https://solscan.io/tx/55FG8dTPjSznveNCt3SoL3aXArvNqUds1qTidnvCwmdWUBvYaoaWJX7ehuTdUjR6D6DJmLbrt2AX6phpKYEjmRi1?cluster=devnet) (Batch 14 Dec 7 Coherence Arb `18 mUSDC` & Perps Binary `24 mUSDC` + Range `12+12 mUSDC`)
  - [`2mXHW1U9...`](https://solscan.io/tx/2mXHW1U9Jur2Hz8BjQEtJeLpqamVgnDNxq2HSS3cpy3fC9Sjg3UTuXzzqTF6VbDCisd8TDZ2KHMgsLNtxvtqXXoJ?cluster=devnet) & [`4N9ir9zA...`](https://solscan.io/tx/4N9ir9zAfRf1iarHgURocPdUkBDNAxCc1G2WNirztUCjAuEZQm6rEar3AgNW3ggbeQ6WsaLQtHCnRw4TR9Dg6vSw?cluster=devnet) (Batch 13 Dec 7 Coherence Arb `18 mUSDC` & Perps Binary `24 mUSDC` + Range `12+12 mUSDC`)
  - [`pbCvxZ7f...`](https://solscan.io/tx/pbCvxZ7fLdAkozEeyZNDFma1Pexpj2DWBHmprahbxdgYXH9bf5tDGjGDSXHpSwKcVHuAejJbYX6MKkYvjJuBeiQ?cluster=devnet) & [`4erv6mbU...`](https://solscan.io/tx/4erv6mbUv1sRX6vi2yAindwqMwXQ8RanJsgoD2EX96w23KPxs9Y3gkdfnhRR52ae9xVJEDqW8jdcmDNShLkNLu4b?cluster=devnet) (Batch 12 Dec 7 Coherence Arb `18 mUSDC` & Perps Binary `24 mUSDC` + Range `12+12 mUSDC`)
  - [`3woix3qJ...`](https://solscan.io/tx/3woix3qJSULvrxN4vYhdufmQpW2mpv3MaRU1aCsFdEAXbmJx5bjwXCPCb6zcPGkCiKY96qibZMs3KHEAW6RDEqHZ?cluster=devnet) & [`4Q5AFX1c...`](https://solscan.io/tx/4Q5AFX1cNDGzPajR56KVFrsFHpXCepjTeg4r6h3zfaPu6wmPNyhdEMmMCC89KEK82foFs3VbVDwhBR4REfBtYzHc?cluster=devnet) (Batch 11 Dec 7 Coherence Arb `18 mUSDC` & Perps Binary `24 mUSDC` + Range `12+12 mUSDC`)
  - [`2Thv7WZ4...`](https://solscan.io/tx/2Thv7WZ45DDC2kA8JzRHtcfCov9CnB9fsVsJkYBW796W7bcmuP6ie2DSFf2cEcDZWo7tpagy8WLBEadhZQFVSBsY?cluster=devnet) & [`3hTUjZEa...`](https://solscan.io/tx/3hTUjZEaYuXJZAPDh7SRi2H9skTwJfF59y8wigyc1mGf3dg6NZ3oZGErMUHM4v7tEC77wLBdLyVhaX9HT6SYEt16?cluster=devnet) (Batch 10 Dec 7 Coherence Arb `18 mUSDC` & Perps Binary `24 mUSDC` + Range `12+12 mUSDC`)
  - [`3fLXW3Tk...`](https://solscan.io/tx/3fLXW3TkB1oQfEmaJpTE6zyH99FmHjwE5cpvXbZeoNWYmRqZKQGkdjAgDSNxfvo8uSkEZWJTRMJGNNpznqm2H2Fd?cluster=devnet) & [`3RFxAQ1p...`](https://solscan.io/tx/3RFxAQ1prsKM8u2FWyzQZJsxerg1t9PZegD1oWPW63G7dVqEkJEXzFA63Jc7UkrRxUcTX1vVgQaGfGri6R5V6pNb?cluster=devnet) (Batch 9 Dec 7 Coherence Arb `18 mUSDC` & Perps Binary `24 mUSDC` + Range `12+12 mUSDC`)
  - [`4jhuaKnb...`](https://solscan.io/tx/4jhuaKnbELzqUNTwAPXzEeMywTcuq7ings41rkhA25vpJVYgVFg3U6TX9MdVhudeeUNhLH83BpFMFWByan2AmWhH?cluster=devnet) & [`4JTLYW68...`](https://solscan.io/tx/4JTLYW68T6vU1pXbqcgDbzMR4uUHXn8XNv7NQJpegtMmanVyLKTzmAV3bgCbprC7KCG6ZGPkGfLiB2UPDcdiTYpY?cluster=devnet) (Batch 8 Dec 6 Coherence Arb `18 mUSDC` & Perps Binary `24 mUSDC` + Range `12+12 mUSDC`)
  - [`5sSX5U4F...`](https://solscan.io/tx/5sSX5U4FQjty9wVWukfWEurUyLJWkgfCXR2rYkYoiZEFUzdQtNSLm3vzgYH8byVLtrPGayMcBp3r46gFsmcaNGSG?cluster=devnet) & [`2R5VDnRr...`](https://solscan.io/tx/2R5VDnRrqH8whGDUXtysDSX837aXsRezseTPYBULiuBCUJ5Haqa45SWwFUNabdiaMYgrEnAnBhGBVjpc98M8Y8eX?cluster=devnet) (Batch 7 Coherence Arb `18 mUSDC` & Perps Hedge `24 mUSDC`)
  - [`4QoL7x83...`](https://solscan.io/tx/4QoL7x83n69W2efeg7CJcs5PpcozsbnYhzNtxEiUgAwVgaAjS7PnvUor4RipPSgwd57ajnyBs2ShTR9ToiZPJYBb?cluster=devnet) & [`4P5zDxFn...`](https://solscan.io/tx/4P5zDxFnk5DgCv926aHBijo6CPUvhLDMhPCe14wEjXBBAQwjTnCqQpDoBfxaaVzr9q75DTqQgiuFc3a9hHvYtJon?cluster=devnet) (Batch 6 Coherence Arb `18 mUSDC` & Perps Hedge `24 mUSDC`)
  - [`3bqFPtXk...`](https://solscan.io/tx/3bqFPtXkQin2hZYmwLFWubvxLzKhfiZ1evtbcgnLWUFJU4mc2f1Up159oDC5bJo9Pna7fv2B5qQ99Egp9XNWMvP1?cluster=devnet) (Authority `usdcToYes` `6 mUSDC`)
  - [`36Qdm2cu...`](https://solscan.io/tx/36Qdm2cuPtV884L5Q6m4qP177DYd9YozNMU76T6N3nMJjJEZdqjYHxGa5KUApdyuosFsNQnUktKNvME8TiHNWa6o?cluster=devnet) & [`67KScjLF...`](https://solscan.io/tx/67KScjLFqQ6vEPHKRhB8icxGudyfNWKmcgkoZueJkmpU77QJKSQA4gY7rbLQUmWGT8GoMAP9FbF5PvyBZJhHtj9Y?cluster=devnet) (Coherence Arb `18` + `18 mUSDC`)
  - [`62ZqP8LQ...`](https://solscan.io/tx/62ZqP8LQyF5XxgSHPvXNwFzCZDeVQpV3c8ACNAgSYEPkt86dX46hYCsZesnZMPhA1PgVuAbYSpnUMYFmgCKdMmTG?cluster=devnet) & [`2opm5ufX...`](https://solscan.io/tx/2opm5ufXmfvDQpZijDvcnAdMcytj4TL68DpDgKB6T9pqTVQJgN9KDop29d4jPoszuRietF7hsMtMy37YiKJddS5T?cluster=devnet) (Perps Hedge `24` + `24 mUSDC`)
  - [`4trUynMa...`](https://solscan.io/tx/4trUynMa9HnojCVFR4iuqRYHnu3mxBrUBMTwnA55WsyQYhbT2KHyHo8niW28oqr8hCt2p81bxnnDvENppH3XU91Q?cluster=devnet), [`33pBFat5...`](https://solscan.io/tx/33pBFat54cA277jhZWYEocpVNyftBh6RKCQXPPV3qctbDb82qqe9rxTFfNbmcJaAuKSXZ1wcFian5VXuNfQnp9sK?cluster=devnet), [`59fxRabP...`](https://solscan.io/tx/59fxRabPh1UTs8GUAhCZpSLDZtaDQd8ryEi5GHFt9Xudfd324oSU7UbbD3WdRt912EUSk6UTtbR6Mdpo1QBd241u?cluster=devnet) & [`2weQdE1N...`](https://solscan.io/tx/2weQdE1N6Wo7ZQGfM1mCpmWJjPnxSJcnXcKoqNrMEqT3wXojjeSfTxTSNGRXQutYcT4PFrwuUkhhex3Pu7CajsTa?cluster=devnet) (Range Liquidity `12` × 4 mUSDC)

## Quickstart & Verification
```bash
npm install
npm test
npm run build
npm run monitor:devnet
npm run serve
```
