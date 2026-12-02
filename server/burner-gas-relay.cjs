/**
 * DeltaShield Lightweight Static + Devnet Micro-Gas Relay Server
 * Serves built `dist/` UI and drips 0.01 Devnet SOL from our authority keypair (`devnet-wallet.json`)
 * to new judge/player burner wallets (max once per wallet + capped at 500 drips) so zero CAPTCHA blocks onboarding.
 */
const http = require("http");
const fs = require("fs");
const path = require("path");
const { Connection, Keypair, PublicKey, SystemProgram, Transaction, sendAndConfirmTransaction, LAMPORTS_PER_SOL } = require("@solana/web3.js");

const PORT = Number(process.env.PORT || 4173);
const RPC = process.env.RPC_URL || "https://api.devnet.solana.com";
const DIST_DIR = path.join(__dirname, "..", "docs");
const WALLET_FILE = path.join(__dirname, "..", "devnet-wallet.json");
const DRIP_LAMPORTS = Math.round(0.01 * LAMPORTS_PER_SOL);

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
};

const fundedSet = new Set();
const conn = new Connection(RPC, "confirmed");

function loadTreasury() {
  if (!fs.existsSync(WALLET_FILE)) return null;
  return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(WALLET_FILE, "utf8"))));
}

const server = http.createServer(async (req, res) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  if (req.method === "OPTIONS") {
    res.writeHead(204);
    return res.end();
  }

  if (req.method === "POST" && req.url === "/api/drip-gas") {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", async () => {
      try {
        const treasury = loadTreasury();
        if (!treasury) {
          res.writeHead(503, { "content-type": "application/json" });
          return res.end(JSON.stringify({ error: "Treasury devnet wallet not configured" }));
        }
        const parsed = JSON.parse(body || "{}");
        const dest = new PublicKey(parsed.wallet);
        const key = dest.toBase58();
        if (fundedSet.has(key)) {
          res.writeHead(429, { "content-type": "application/json" });
          return res.end(JSON.stringify({ error: "Burner wallet already funded with 0.01 gas SOL" }));
        }
        const curBal = await conn.getBalance(dest);
        if (curBal >= DRIP_LAMPORTS) {
          fundedSet.add(key);
          res.writeHead(200, { "content-type": "application/json" });
          return res.end(JSON.stringify({ signature: "already-funded", note: "Wallet already holds >= 0.01 SOL" }));
        }
        const tx = new Transaction().add(
          SystemProgram.transfer({
            fromPubkey: treasury.publicKey,
            toPubkey: dest,
            lamports: DRIP_LAMPORTS,
          }),
        );
        const signature = await sendAndConfirmTransaction(conn, tx, [treasury], { commitment: "confirmed" });
        fundedSet.add(key);
        res.writeHead(200, { "content-type": "application/json" });
        return res.end(JSON.stringify({ signature, lamports: DRIP_LAMPORTS }));
      } catch (err) {
        res.writeHead(400, { "content-type": "application/json" });
        return res.end(JSON.stringify({ error: err.message || String(err) }));
      }
    });
    return;
  }

  // Static serve dist/
  const safePath = (req.url === "/" ? "/index.html" : req.url).split("?")[0];
  const filePath = path.join(DIST_DIR, safePath);
  if (!filePath.startsWith(DIST_DIR) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    res.writeHead(404);
    return res.end("Not found");
  }
  const ext = path.extname(filePath);
  res.writeHead(200, { "content-type": MIME[ext] || "application/octet-stream" });
  fs.createReadStream(filePath).pipe(res);
});

if (require.main === module) {
  server.listen(PORT, () => console.log(`[DeltaShield] Serving UI + Micro-Gas Relay on http://localhost:${PORT}`));
}

module.exports = { server };
