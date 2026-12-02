# DeltaShield pm-AMM — 2-Minute Demo Day Video Script (Solana $51K)

**Target length:** 1m 50s | **Target URLs to show on screen:** `https://briantrivo.github.io/deltashield-pm-amm/` + Solscan Devnet tx tabs

- **0:00 – 0:20 | Problem & Core Innovation (Show Overview + Cohort Badge)**
  - Voiceover: *"On Solana prediction markets using PREDICT's pm-AMM, liquidity providers and traders face two pain points: binary outcomes drift out of coherence inside multi-outcome groups, and event directional exposure isn't hedged against continuous Perps. Meet DeltaShield — a live Devnet terminal combining pm-AMM dynamic Gaussian curve routing with 4-venue Perps delta-hedging."*
- **0:20 – 0:50 | Zero-Friction Devnet Onboarding & Live Swap (Click Card 1 Faucet + Gas Relay -> Card 2 Swap)**
  - Action: Generate/load an isolated Devnet burner wallet in Card 1, click **1-Click Drip Gas + 1,000 mUSDC Faucet**, verify Devnet SOL + mUSDC balance updates live, then execute a live pm-AMM swap on **GroupMarket `18550556296039`** and hover the Solscan signature link.
- **0:50 – 1:20 | Perps Delta Hedge + Multi-Outcome Coherence Arb (Show Cards 3 & 4)**
  - Action: Show live 4-venue Perps funding/mark feed (`SOL $72.24`), inspect the Gaussian curve `V(P)` SVG chart updating dynamically, and run **Coherence Arb Check** across all 3 outcome legs (`sum(p_i) vs 1.000`).
- **1:20 – 1:50 | Protocol-Wide Devnet Scanner & Verifiable Traction (Scroll to Card 5 + Terminal `npm run traction:devnet`)**
  - Action: Click **Scan All Live Devnet GroupMarkets** in Card 5 showing `8` active markets on-chain out of `76` Devnet groups, briefly show `traction_log.json` (`4` independent Devnet wallets, `72 mUSDC` volume), and close with GitHub repo + Pages URL.
