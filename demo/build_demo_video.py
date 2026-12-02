"""Build a polished 1920x1080 ~1m50s narrated Hackathon demo video for DeltaShield pm-AMM.

Captures genuine live screenshots from DeltaShield's built UI + Micro-Gas Relay connected
to Solana Devnet (GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y) and 4-venue Perps feeds
via Playwright, narrates with edge_tts, composites 1080p presentation frames via Pillow,
and encodes H.264 MP4 via ffmpeg.
"""

from __future__ import annotations

import asyncio
import json
import os
import subprocess
import sys
import time
from pathlib import Path

import edge_tts
from PIL import Image, ImageDraw, ImageFont
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
DEMO_DIR = ROOT / "demo"
FRAMES_DIR = DEMO_DIR / "frames"
AUDIO_DIR = DEMO_DIR / "audio"
OUTPUT_MP4 = DEMO_DIR / "deltashield_demo_1080p.mp4"

VOICE = "en-US-AndrewNeural"
W, H = 1920, 1080
PORT = 4179
BASE_URL = f"http://127.0.0.1:{PORT}"

SCENES = [
    {
        "id": "01_intro",
        "tag": "01 / 06  •  PERPS + PM-AMM COHERENCE PROTOCOL ON SOLANA",
        "title": "DeltaShield: Perps-Hedged Prediction Markets & pm-AMM Coherence Engine",
        "subtitle": "Live on Solana Devnet (GV1FMGHRY...TwN16y) + Binance, Bybit, OKX & Coinbase Perps Feeds",
        "narration": (
            "On Solana prediction markets powered by Paradigm's Gaussian pm-AMM, liquidity providers "
            "and traders face two core structural challenges: multi-outcome pools drift away from "
            "one-hundred-percent probability coherence, and crypto price-strike pools expose LPs to "
            "unhedged directional delta and LVR. Meet DeltaShield — a live Devnet terminal unifying "
            "four-venue Perpetual Futures hedging with autonomous pm-AMM coherence arbitrage."
        ),
    },
    {
        "id": "02_burner_faucet",
        "tag": "02 / 06  •  ZERO-FRICTION DEVNET ONBOARDING",
        "title": "Zero-Popup Burner Wallet + 0.01 SOL Micro-Gas Relay + 1,000 mUSDC Faucet",
        "subtitle": "Visitors receive Devnet gas & 1,000 mUSDC automatically in seconds — zero wallet setup.",
        "narration": (
            "Onboarding onto Devnet shouldn't stall behind browser popups or broken SOL faucets. "
            "DeltaShield automatically generates an isolated local Devnet burner keypair, funds "
            "zero-point-zero-one SOL gas from the protocol micro-gas relay, and claims one thousand "
            "test mUSDC directly from PREDICT's Devnet faucet — all in one click inside the browser."
        ),
    },
    {
        "id": "03_perps_swap",
        "tag": "03 / 06  •  PERPS DELTA-HEDGER & LIVE BINARY PM-AMM SWAP",
        "title": "Black-Scholes Fair Pricing vs. Pool Odds + Real On-Chain Devnet Swap",
        "subtitle": "4-venue SOL mark & realized volatility compute LP delta, daily LVR, and optimal PERP hedge.",
        "narration": (
            "Next, DeltaShield streams live SOL mark and funding rates across Binance Futures, Bybit, "
            "OKX, and Coinbase Spot. Using realized hourly volatility and Black-Scholes N of d2, it "
            "computes fair YES probability, Gaussian LP inventory sensitivity, daily LVR, and the exact "
            "perpetual hedge ratio — while executing a verified on-chain swap on our Devnet SOL strike market."
        ),
    },
    {
        "id": "04_coherence_curve",
        "tag": "04 / 06  •  MULTI-OUTCOME COHERENCE ARB & GAUSSIAN V(P)",
        "title": "Autonomous Multi-Leg Group Rebalancing & Dynamic L_eff Curve Tracking",
        "subtitle": "Detects Sigma P_i != 1.00 across 3-leg GroupMarket 18550556296039 and executes arb swap.",
        "narration": (
            "In multi-outcome GroupMarkets, individual binary pools frequently drift out of sum "
            "coherence. DeltaShield scans all legs simultaneously, accounts for the two-percent USDC fee "
            "and time-decaying L effective curve, executes a corrective coherence arbitrage swap on "
            "Solana Devnet, and renders the live Gaussian V of P curve alongside verified Solscan links."
        ),
    },
    {
        "id": "05_protocol_scanner",
        "tag": "05 / 06  •  PROTOCOL-WIDE LIVE DEVNET GROUP SCANNER",
        "title": "Real-Time Cohort Telemetry: Scanning Every Active pm-AMM GroupMarket",
        "subtitle": "Inspects live unexpired GroupMarkets on GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y.",
        "narration": (
            "Beyond our own pools, DeltaShield's Protocol-Wide Devnet Scanner audits every live, "
            "unexpired GroupMarket deployed on PREDICT's pm-AMM program directly from the browser — "
            "surfacing probability-sum skews and positive-expected-value arbitrage opportunities "
            "across the entire Devnet ecosystem."
        ),
    },
    {
        "id": "06_outro",
        "tag": "06 / 06  •  VERIFIED ON-CHAIN TRACTION & OPEN-SOURCE SUITE",
        "title": "DeltaShield — Tested, Live on GitHub Pages, Multi-Burner Devnet Verified",
        "subtitle": "github.com/briantrivo/deltashield-pm-amm  •  briantrivo.github.io/deltashield-pm-amm",
        "narration": (
            "DeltaShield is open-source, backed by five passing automated unit tests, seven distinct "
            "verified Devnet trader addresses executing nine real on-chain swaps totaling one hundred "
            "thirty-eight mUSDC in volume, and a live browser terminal ready to test right now at "
            "briantrivo.github.io/deltashield-pm-amm. Thank you for watching!"
        ),
    },
]


def load_font(size: int, bold: bool = False) -> ImageFont.FreeTypeFont:
    candidates = (
        ["C:/Windows/Fonts/segoeuib.ttf", "C:/Windows/Fonts/arialbd.ttf"]
        if bold
        else ["C:/Windows/Fonts/segoeui.ttf", "C:/Windows/Fonts/arial.ttf"]
    )
    for path in candidates:
        if Path(path).exists():
            return ImageFont.truetype(path, size=size)
    return ImageFont.load_default()


def capture_live_screenshots() -> dict[str, Path]:
    FRAMES_DIR.mkdir(parents=True, exist_ok=True)
    shots: dict[str, Path] = {}
    with sync_playwright() as p:
        browser = None
        for ch in ("chrome", "msedge", None):
            try:
                browser = p.chromium.launch(headless=True, **({"channel": ch} if ch else {}))
                break
            except Exception:
                continue
        if browser is None:
            raise RuntimeError("No Chromium/Chrome/Edge browser available for Playwright.")
        page = browser.new_page(viewport={"width": 1440, "height": 900}, device_scale_factor=1.25)
        page.goto(BASE_URL, wait_until="domcontentloaded")
        # Wait for live 4-venue Perps & Devnet market reads
        for _ in range(30):
            txt = page.locator("#perpsPrice").inner_text()
            sum_t = page.locator("#sumProb").inner_text()
            if "$" in txt and "Loading" not in sum_t:
                break
            page.wait_for_timeout(500)
        page.wait_for_timeout(1000)

        # Scene 1: Fresh live terminal overview
        p1 = FRAMES_DIR / "raw_01_intro.png"
        page.screenshot(path=str(p1), full_page=False)
        shots["01_intro"] = p1

        # Scene 2: Claim 0.01 SOL Gas + 1,000 mUSDC Faucet in Card 1
        page.locator("#gasBtn").click()
        for _ in range(30):
            if float(page.locator("#solBal").inner_text() or "0") >= 0.005:
                break
            page.wait_for_timeout(500)
        page.locator("#faucetBtn").click()
        for _ in range(30):
            if float(page.locator("#usdcBal").inner_text() or "0") >= 100.0:
                break
            page.wait_for_timeout(500)
        page.wait_for_timeout(700)
        p2 = FRAMES_DIR / "raw_02_burner_faucet.png"
        page.screenshot(path=str(p2), full_page=False)
        shots["02_burner_faucet"] = p2

        # Scene 3: Run Binary Swap + inspect Perps Delta-Hedge calculation
        page.locator("#swapNoBtn").click()
        for _ in range(30):
            if int(page.locator("#txCountStat").inner_text() or "0") >= 1:
                break
            page.wait_for_timeout(500)
        page.wait_for_timeout(800)
        p3 = FRAMES_DIR / "raw_03_perps_swap.png"
        page.screenshot(path=str(p3), full_page=False)
        shots["03_perps_swap"] = p3

        # Scene 4: Scroll to Cards 3 & 4, run Coherence Arb if enabled, capture curve + tx proof
        page.evaluate("window.scrollTo(0, 320)")
        page.wait_for_timeout(400)
        if page.locator("#arbBtn").is_enabled():
            page.locator("#arbBtn").click()
            for _ in range(30):
                if int(page.locator("#txCountStat").inner_text() or "0") >= 2:
                    break
                page.wait_for_timeout(500)
        page.wait_for_timeout(800)
        p4 = FRAMES_DIR / "raw_04_coherence_curve.png"
        page.screenshot(path=str(p4), full_page=False)
        shots["04_coherence_curve"] = p4

        # Scene 5: Protocol-Wide Devnet Group Scanner (Card 5)
        page.evaluate("window.scrollTo(0, 680)")
        page.wait_for_timeout(300)
        page.locator("#scanAllBtn").click()
        for _ in range(30):
            if page.locator("#scanBody tr").count() >= 1:
                break
            page.wait_for_timeout(500)
        page.wait_for_timeout(800)
        p5 = FRAMES_DIR / "raw_05_protocol_scanner.png"
        page.screenshot(path=str(p5), full_page=False)
        shots["05_protocol_scanner"] = p5

        browser.close()
    return shots


def compose_slide(scene: dict[str, str], screenshot_path: Path | None, out_path: Path) -> None:
    img = Image.new("RGB", (W, H), (8, 13, 26))
    draw = ImageDraw.Draw(img)

    draw.rectangle([0, 0, W, 118], fill=(16, 24, 45))
    draw.line([0, 118, W, 118], fill=(35, 50, 88), width=2)

    f_tag = load_font(20, bold=True)
    f_title = load_font(33, bold=True)
    f_sub = load_font(22, bold=False)
    f_big = load_font(46, bold=True)
    f_med = load_font(27, bold=True)
    f_mono = load_font(23, bold=False)

    draw.text((54, 18), scene["tag"], fill=(20, 241, 149), font=f_tag)
    draw.text((54, 52), scene["title"], fill=(237, 242, 255), font=f_title)

    if screenshot_path and screenshot_path.exists():
        shot = Image.open(screenshot_path).convert("RGB")
        max_w = W - 108
        max_h = H - 252
        scale = min(max_w / shot.width, max_h / shot.height)
        nw, nh = int(shot.width * scale), int(shot.height * scale)
        shot_resized = shot.resize((nw, nh), Image.Resampling.LANCZOS)
        x0 = (W - nw) // 2
        y0 = 136 + (max_h - nh) // 2
        draw.rounded_rectangle([x0 - 4, y0 - 4, x0 + nw + 4, y0 + nh + 4], radius=14, outline=(153, 69, 255), width=3)
        img.paste(shot_resized, (x0, y0))
    else:
        draw.rounded_rectangle([80, 155, W - 80, H - 135], radius=24, fill=(16, 24, 45), outline=(35, 50, 88), width=3)
        draw.text((130, 198), "DeltaShield — Perps + pm-AMM Protocol Verified", fill=(20, 241, 149), font=f_big)

        bullets = [
            "1. Live Devnet Pools: GroupMarket 18550556296039 (3 legs) + Binary SOL >= $77 (89162559393711)",
            "2. Multi-Venue Oracle: Binance Futures, Bybit, OKX, Coinbase Spot + Black-Scholes Perps Hedge",
            "3. Zero-Popup Burner UX: Auto 0.01 SOL Micro-Gas Relay + 1,000 mUSDC Faucet in Browser",
            "4. Real On-Chain Traction: 7 Distinct Devnet Wallets  •  9 Swaps  •  138 mUSDC Cumulative Volume",
            "5. Full Verification: 5 / 5 Automated Unit Tests PASSING  •  Protocol-Wide Group Scanner",
        ]
        y = 292
        for b in bullets:
            draw.rounded_rectangle([130, y, W - 130, y + 68], radius=12, fill=(10, 16, 32), outline=(45, 65, 110), width=2)
            draw.text((158, y + 18), b, fill=(232, 238, 255), font=f_med)
            y += 86

        draw.rounded_rectangle([130, 748, W - 130, 892], radius=16, fill=(22, 18, 46), outline=(153, 69, 255), width=3)
        draw.text((160, 772), "GitHub Repo:   https://github.com/briantrivo/deltashield-pm-amm", fill=(238, 242, 255), font=f_mono)
        draw.text((160, 824), "Live Terminal: https://briantrivo.github.io/deltashield-pm-amm/", fill=(20, 241, 149), font=f_mono)

    draw.rectangle([0, H - 96, W, H], fill=(13, 18, 33))
    draw.line([0, H - 96, W, H - 96], fill=(35, 50, 88), width=2)
    draw.text((54, H - 64), scene["subtitle"], fill=(215, 224, 248), font=f_sub)
    img.save(out_path)


async def generate_audio_segments() -> dict[str, Path]:
    AUDIO_DIR.mkdir(parents=True, exist_ok=True)
    paths: dict[str, Path] = {}
    for sc in SCENES:
        out_mp3 = AUDIO_DIR / f"{sc['id']}.mp3"
        comm = edge_tts.Communicate(sc["narration"], VOICE, rate="+3%")
        await comm.save(str(out_mp3))
        paths[sc["id"]] = out_mp3
    return paths


def probe_duration(media_path: Path) -> float:
    out = subprocess.check_output(
        [
            "ffprobe",
            "-v",
            "error",
            "-show_entries",
            "format=duration",
            "-of",
            "default=noprint_wrappers=1:nokey=1",
            str(media_path),
        ],
        text=True,
    ).strip()
    return float(out)


def render_video(slide_paths: dict[str, Path], audio_paths: dict[str, Path]) -> dict[str, float]:
    segment_mp4s: list[Path] = []
    durations: dict[str, float] = {}
    for sc in SCENES:
        sid = sc["id"]
        dur = probe_duration(audio_paths[sid]) + 0.65
        durations[sid] = round(dur, 2)
        seg = FRAMES_DIR / f"seg_{sid}.mp4"
        subprocess.run(
            [
                "ffmpeg",
                "-y",
                "-loop",
                "1",
                "-i",
                str(slide_paths[sid]),
                "-i",
                str(audio_paths[sid]),
                "-c:v",
                "libx264",
                "-tune",
                "stillimage",
                "-r",
                "30",
                "-pix_fmt",
                "yuv420p",
                "-c:a",
                "aac",
                "-b:a",
                "192k",
                "-t",
                f"{dur:.2f}",
                "-shortest",
                str(seg),
            ],
            check=True,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        segment_mp4s.append(seg)

    concat_txt = FRAMES_DIR / "concat.txt"
    concat_txt.write_text("\n".join(f"file '{p.as_posix()}'" for p in segment_mp4s), encoding="utf-8")
    subprocess.run(
        [
            "ffmpeg",
            "-y",
            "-f",
            "concat",
            "-safe",
            "0",
            "-i",
            str(concat_txt),
            "-c",
            "copy",
            "-movflags",
            "+faststart",
            str(OUTPUT_MP4),
        ],
        check=True,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    return durations


def main() -> None:
    DEMO_DIR.mkdir(parents=True, exist_ok=True)
    env = dict(os.environ)
    env["PORT"] = str(PORT)
    srv_proc = subprocess.Popen(
        ["node", str(ROOT / "server" / "burner-gas-relay.cjs")],
        cwd=str(ROOT),
        env=env,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
    )
    time.sleep(1.5)
    try:
        print("1. Capturing live Playwright screenshots against real Solana Devnet...")
        shots = capture_live_screenshots()
    finally:
        srv_proc.terminate()
        srv_proc.wait(timeout=5)

    print("2. Compositing 1920x1080 presentation slides...")
    slides: dict[str, Path] = {}
    for sc in SCENES:
        sid = sc["id"]
        out_slide = FRAMES_DIR / f"slide_{sid}.png"
        compose_slide(sc, shots.get(sid), out_slide)
        slides[sid] = out_slide

    print("3. Generating English voiceover tracks with edge_tts...")
    audio_paths = asyncio.run(generate_audio_segments())

    print("4. Rendering 1080p MP4 with ffmpeg...")
    durations = render_video(slides, audio_paths)
    total_dur = probe_duration(OUTPUT_MP4)
    size_mb = round(OUTPUT_MP4.stat().st_size / (1024 * 1024), 2)
    print(
        json.dumps(
            {
                "output": str(OUTPUT_MP4),
                "total_duration_sec": round(total_dur, 2),
                "size_mb": size_mb,
                "scene_durations": durations,
            },
            indent=2,
        )
    )


if __name__ == "__main__":
    main()
