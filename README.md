# TailScope — Solana Narrative-Rotation Tracker & Daily Recap Generator

TailScope answers one question for Solana traders and writers: **which
narratives is capital rotating into this week — and which is it leaving?**

It ranks the major Solana-relevant narratives (Solana Ecosystem, AI,
memecoins, Solana meme coins, RWA/tokenized assets, DePIN, gaming) by 7-day
momentum, shows the top gaining and losing Solana-ecosystem tokens of the
last 24 hours, and turns all of it into a short, shareable **Daily Recap**
card that writes itself from the data.

Built for the **Long Tail hackathon** (CoinGecko API × Superteam), Analytics
track. Every number on the page comes from a real CoinGecko API call,
recorded in a snapshot file with its fetch time — nothing is fabricated,
and a failed API call shows as "unavailable", never as an invented figure.

## Architecture (key-safety first)

```
scripts/refresh.mjs ──► CoinGecko API ──► data/snapshot.json ──► index.html + app.js
   (server-side,             (real data)        (committed)          (browser reads
    key stays here)                                                  ONLY the snapshot)
```

- The site is a static single page: `index.html`, `app.js`, `styles.css`.
  No frameworks, no build step, no external/CDN resources, and **the browser
  never calls the API** — so no API key can ever leak client-side.
- `scripts/refresh.mjs` (plain Node, zero dependencies) fetches the API and
  rewrites `data/snapshot.json`. Run it on a schedule (e.g. cron) to keep
  the page fresh; each section of the snapshot carries its own `fetched_at`
  timestamp, which the page displays as "Last updated".

## Setup

Requirements: Node.js 18+ (for the refresh script). Nothing to install.

### 1. (Optional) Add an API key

The script works out of the box on the free **public** CoinGecko API
(lower rate limits; calls are spaced and retried automatically).

If you have a CoinGecko Pro/Analyst key, copy the template and add it:

```bash
cp .env.example .env
# edit .env and set COINGECKO_API_KEY=<your key>
```

The key is read from `.env` by the refresh script only. It is never
printed, never written into the snapshot, and `.env` is git-ignored.
**Never commit a real key — a leaked key also disqualifies a hackathon entry.**

### 2. Fetch a snapshot

```bash
node scripts/refresh.mjs
```

This writes `data/snapshot.json`. If an endpoint fails or is rate-limited,
the failure is recorded inside the snapshot (`errors` list + the section's
`status`) and the script continues with what worked.

### 3. Serve the site

Browsers block `fetch()` of local JSON from `file://` pages, so serve the
folder over HTTP with any static server, for example:

```bash
npx serve .            # or:
python3 -m http.server 8000
```

Then open `http://localhost:3000` (serve) or `http://localhost:8000`.
For deployment, publish this whole folder (including `data/snapshot.json`)
to any static host and re-run the refresh script wherever the snapshot is
produced.

## How CoinGecko API is used

All calls go to the CoinGecko API (`https://api.coingecko.com/api/v3`, or
the Pro base `https://pro-api.coingecko.com/api/v3` when a key is set):

| Endpoint | What TailScope does with it |
|---|---|
| `GET /global` | Market mood strip + recap context: total market cap, 24h market-cap change, BTC/ETH/SOL dominance, 24h volume. |
| `GET /coins/categories` | The narrative board's market caps, native 24h category changes and 24h volumes for the tracked narratives (Solana Ecosystem, AI, Meme, Solana Meme, RWA, DePIN, Gaming — ids verified against the live response). |
| `GET /coins/markets?category=solana-ecosystem&per_page=100` | Top Solana movers: the top-100 Solana-ecosystem coins by market cap, stablecoins/wrapped assets and sub-$1M coins excluded, ranked by 24h price change into gainers and losers. |
| `GET /coins/markets?category=<id>&per_page=10` (per narrative) | Constituents for the 7-day momentum estimate (below). |

### About the "7d momentum (est.)" figure — please read

CoinGecko's categories endpoint does **not** publish a native 7-day
category change, so TailScope computes a transparent estimate: the
**market-cap-weighted average 7-day price change of each category's top-10
coins by market cap**. It is labelled "est." everywhere it appears, and the
snapshot records how many constituents were used. One guard: a constituent
with a |7-day change| over 1000% is excluded as a CoinGecko feed artefact
(e.g. super-cat at +6,176,125% on 11 Dec 2026) and the exclusion is recorded
in the snapshot notes. Two related exceptions,
also flagged in the snapshot: CoinGecko returns `null` aggregates for the
Solana Ecosystem category, so its market cap is the summed market cap of
the top-100 coins fetched for the movers section, and its 24h change uses
the same top-10 weighted method. Everything else is a native API value.

### The Daily Recap

The recap card is generated in the browser from the snapshot only:
market mood (from the global 24h change), the week's leading and lagging
narratives (from the momentum board), and the biggest Solana gainer and
loser (from the movers tables). A "Copy recap text" button makes it
one-tap shareable into X/Telegram/Discord posts.

## Attribution

**Data by CoinGecko API.** This attribution appears in the page footer and
on the recap card, as required. TailScope is an analytics tool and is not
financial advice.

## Project layout

```
index.html          page structure
app.js              rendering + recap generation (reads snapshot.json only)
styles.css          styling (no external assets)
scripts/refresh.mjs CoinGecko fetch → data/snapshot.json
data/snapshot.json  latest fetched data, with per-section timestamps
.env.example        API-key template (no real values)
```
