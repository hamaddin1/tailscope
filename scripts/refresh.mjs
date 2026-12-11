#!/usr/bin/env node
/**
 * TailScope — snapshot refresh script.
 *
 * Fetches real market data from the CoinGecko API and writes data/snapshot.json.
 * The static site reads ONLY that snapshot; the browser never calls the API.
 *
 * API key handling:
 *   - Optional. If COINGECKO_API_KEY is set in a local .env file (project root),
 *     the Pro API base is used and the key is sent as the x-cg-pro-api-key header.
 *   - Without a key, the free public API base is used (rate limits are lower,
 *     so calls are spaced out and retried on HTTP 429).
 *   - The key is NEVER printed, logged, or written into the snapshot.
 *
 * Honesty rules:
 *   - No number is ever fabricated. A failed endpoint is recorded in the
 *     snapshot (section status + errors list) and the script continues.
 *   - CoinGecko's /coins/categories endpoint does not publish a native 7d
 *     category change, so market_cap_change_7d_est_pct is a clearly-labelled
 *     estimate: the market-cap-weighted average 7d price change of the
 *     category's top-10 coins by market cap.
 *   - The categories endpoint returns null aggregates for solana-ecosystem,
 *     so its market cap is the summed market cap of the top-100 coins fetched
 *     for the movers section (labelled in the snapshot), and its 24h change
 *     uses the same top-10 weighted estimate as the 7d figure.
 */

import { readFileSync, writeFileSync, renameSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DATA_DIR = join(ROOT, 'data');
const SNAPSHOT_PATH = join(DATA_DIR, 'snapshot.json');

// ---------------------------------------------------------------- .env ----
function loadEnv() {
  const envPath = join(ROOT, '.env');
  if (!existsSync(envPath)) return;
  for (const line of readFileSync(envPath, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/i);
    if (m && !process.env[m[1]]) {
      process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
    }
  }
}
loadEnv();

const API_KEY = process.env.COINGECKO_API_KEY || '';
const BASE = API_KEY
  ? 'https://pro-api.coingecko.com/api/v3'
  : 'https://api.coingecko.com/api/v3';
const HEADERS = API_KEY
  ? { 'x-cg-pro-api-key': API_KEY, accept: 'application/json' }
  : { accept: 'application/json' };
// Public API from shared IPs is rate-limited (~5-15 calls/min). Space calls
// out generously without a key; Pro plans allow a much faster cadence.
const CALL_GAP_MS = API_KEY ? 1500 : 6500;

console.log(API_KEY
  ? 'Using CoinGecko Pro API (key loaded from .env; value not shown).'
  : 'Using CoinGecko public API (no key).');

// ------------------------------------------------------------- fetching ----
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let lastCallAt = 0;

async function apiGet(path, { retries = 3 } = {}) {
  const url = BASE + path;
  let lastErr;
  for (let attempt = 1; attempt <= retries; attempt++) {
    const wait = lastCallAt + CALL_GAP_MS - Date.now();
    if (wait > 0) await sleep(wait);
    lastCallAt = Date.now();
    try {
      const res = await fetch(url, { headers: HEADERS });
      if (res.status === 429 || res.status >= 500) {
        const backoff = 5000 * attempt;
        console.warn(`  ${path} -> HTTP ${res.status}; retrying in ${backoff / 1000}s (attempt ${attempt}/${retries})`);
        lastErr = new Error(`HTTP ${res.status}`);
        await sleep(backoff);
        continue;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    } catch (err) {
      lastErr = err;
      if (attempt < retries) await sleep(3000 * attempt);
    }
  }
  throw lastErr;
}

// ------------------------------------------------------------ categories ---
// Narratives we track. Ids are verified against the live /coins/categories
// response at runtime; any id missing from the response is dropped and the
// drop is recorded in the snapshot notes.
const WANTED_CATEGORIES = [
  { id: 'solana-ecosystem', label: 'Solana Ecosystem' },
  { id: 'artificial-intelligence', label: 'Artificial Intelligence (AI)' },
  { id: 'meme-token', label: 'Memecoins' },
  { id: 'solana-meme-coins', label: 'Solana Meme Coins' },
  { id: 'real-world-assets-rwa', label: 'Real World Assets (RWA)' },
  { id: 'depin', label: 'DePIN' },
  { id: 'gaming', label: 'Gaming (GameFi)' },
];

const STABLE_OR_WRAPPED = new Set([
  'tether', 'usd-coin', 'wrapped-solana', 'wrapped-bitcoin', 'weth',
  'staked-ether', 'jito-staked-sol', 'marinade-staked-sol', 'wrapped-steth',
  'dai', 'first-digital-usd', 'ethena-usde', 'paypal-usd', 'usds',
  'binance-bridged-usdc-bnb-smart-chain', 'coinbase-wrapped-btc',
  'lido-staked-sol', 'jupiter-staked-sol', 'sanctum-infinity',
]);

// Outlier guard (added 11 Dec 2026): CoinGecko occasionally returns a
// feed artefact for one constituent — e.g. super-cat at +6,176,125% in 7d
// on 11 Dec 2026, which alone dragged the Meme weighted average to
// +142,901%. A weekly move beyond ±1000% for a top-10 coin by market cap
// is not a real market move, it is a bad feed. Such constituents are
// excluded from the weighted average and the exclusion is recorded in
// the snapshot notes, so the estimate stays honest and auditable.
const OUTLIER_LIMIT_PCT = 1000;

function weightedChange(coins, field) {
  let num = 0, den = 0, used = 0, excluded = 0, excludedIds = [];
  for (const c of coins) {
    const chg = c[field];
    const cap = c.market_cap;
    if (typeof chg === 'number' && typeof cap === 'number' && cap > 0) {
      if (Math.abs(chg) > OUTLIER_LIMIT_PCT) {
        excluded++;
        excludedIds.push(`${c.id} (${chg.toFixed(1)}%)`);
        continue;
      }
      num += chg * cap;
      den += cap;
      used++;
    }
  }
  return used > 0
    ? { value: num / den, constituents_used: used, outliers_excluded: excluded, outliers_excluded_ids: excludedIds }
    : { value: null, constituents_used: 0, outliers_excluded: excluded, outliers_excluded_ids: excludedIds };
}

function slimCoin(c) {
  return {
    id: c.id,
    symbol: (c.symbol || '').toUpperCase(),
    name: c.name,
    price_usd: c.current_price,
    market_cap_usd: c.market_cap,
    change_24h_pct: c.price_change_percentage_24h_in_currency ?? c.price_change_percentage_24h ?? null,
    change_7d_pct: c.price_change_percentage_7d_in_currency ?? null,
  };
}

// ----------------------------------------------------------------- main ----
const snapshot = {
  project: 'TailScope',
  generated_at: new Date().toISOString(),
  source: `CoinGecko API (${BASE})`,
  attribution: 'Data by CoinGecko API',
  sections: {},
  errors: [],
};

function recordError(section, endpoint, err) {
  const entry = { section, endpoint, message: String(err && err.message || err), at: new Date().toISOString() };
  snapshot.errors.push(entry);
  console.error(`  ERROR [${section}] ${endpoint}: ${entry.message}`);
  return entry;
}

async function main() {
  // ---- 1. Global market data -------------------------------------------
  try {
    console.log('Fetching /global ...');
    const g = await apiGet('/global');
    const d = g.data || {};
    snapshot.sections.global = {
      fetched_at: new Date().toISOString(),
      status: 'ok',
      endpoint: '/global',
      total_market_cap_usd: d.total_market_cap?.usd ?? null,
      total_volume_24h_usd: d.total_volume?.usd ?? null,
      market_cap_change_24h_pct: d.market_cap_change_percentage_24h_usd ?? null,
      btc_dominance_pct: d.market_cap_percentage?.btc ?? null,
      eth_dominance_pct: d.market_cap_percentage?.eth ?? null,
      sol_dominance_pct: d.market_cap_percentage?.sol ?? null,
      active_cryptocurrencies: d.active_cryptocurrencies ?? null,
      markets: d.markets ?? null,
    };
    console.log('  ok');
  } catch (err) {
    snapshot.sections.global = { fetched_at: new Date().toISOString(), status: 'error', endpoint: '/global' };
    recordError('global', '/global', err);
  }

  // ---- 2. Solana-ecosystem markets (movers + solana category inputs) ----
  let solanaMarkets = null;
  try {
    console.log('Fetching /coins/markets (category=solana-ecosystem, top 100) ...');
    solanaMarkets = await apiGet(
      '/coins/markets?vs_currency=usd&category=solana-ecosystem&order=market_cap_desc&per_page=100&page=1&price_change_percentage=24h,7d'
    );
    if (!Array.isArray(solanaMarkets)) throw new Error('Unexpected response shape (not an array)');

    const universe = solanaMarkets.filter((c) =>
      !STABLE_OR_WRAPPED.has(c.id) &&
      typeof c.price_change_percentage_24h_in_currency === 'number' &&
      (c.market_cap ?? 0) >= 1_000_000
    );
    const byChange = [...universe].sort(
      (a, b) => b.price_change_percentage_24h_in_currency - a.price_change_percentage_24h_in_currency
    );
    snapshot.sections.solana_movers = {
      fetched_at: new Date().toISOString(),
      status: 'ok',
      endpoint: '/coins/markets?category=solana-ecosystem',
      universe_note: `Top 100 Solana-ecosystem coins by market cap (CoinGecko category), excluding stablecoins/wrapped assets and coins under $1M market cap; ${universe.length} coins ranked.`,
      universe_size: universe.length,
      gainers: byChange.slice(0, 8).map(slimCoin),
      losers: byChange.slice(-8).reverse().map(slimCoin),
    };
    console.log(`  ok (${universe.length} coins in ranked universe)`);
  } catch (err) {
    snapshot.sections.solana_movers = { fetched_at: new Date().toISOString(), status: 'error', endpoint: '/coins/markets?category=solana-ecosystem' };
    recordError('solana_movers', '/coins/markets?category=solana-ecosystem', err);
  }

  // ---- 3. Narrative categories ------------------------------------------
  try {
    console.log('Fetching /coins/categories ...');
    const cats = await apiGet('/coins/categories');
    if (!Array.isArray(cats)) throw new Error('Unexpected response shape (not an array)');
    const byId = new Map(cats.map((c) => [c.id, c]));
    const notes = [];
    const items = [];

    for (const want of WANTED_CATEGORIES) {
      const cat = byId.get(want.id);
      if (!cat) {
        notes.push(`Category id "${want.id}" was not present in the /coins/categories response and was dropped.`);
        continue;
      }

      // Top-10 constituents for the 7d estimate (and 24h fallback).
      let top10 = null;
      if (want.id === 'solana-ecosystem' && Array.isArray(solanaMarkets)) {
        top10 = solanaMarkets.slice(0, 10);
      } else {
        try {
          top10 = await apiGet(
            `/coins/markets?vs_currency=usd&category=${encodeURIComponent(want.id)}&order=market_cap_desc&per_page=10&page=1&price_change_percentage=24h,7d`
          );
          if (!Array.isArray(top10)) top10 = null;
        } catch (err) {
          recordError('narratives', `/coins/markets?category=${want.id} (top 10)`, err);
        }
      }

      const est7 = top10 ? weightedChange(top10, 'price_change_percentage_7d_in_currency') : { value: null, constituents_used: 0, outliers_excluded: 0, outliers_excluded_ids: [] };
      if (est7.outliers_excluded > 0) {
        notes.push(`Category "${want.id}": excluded ${est7.outliers_excluded} outlier constituent(s) from the 7d estimate (|7d change| > ${OUTLIER_LIMIT_PCT}%): ${est7.outliers_excluded_ids.join(', ')}.`);
      }
      let change24 = typeof cat.market_cap_change_24h === 'number' ? cat.market_cap_change_24h : null;
      let change24Derived = false;
      if (change24 === null && top10) {
        change24 = weightedChange(top10, 'price_change_percentage_24h_in_currency').value;
        change24Derived = change24 !== null;
      }

      let marketCap = typeof cat.market_cap === 'number' ? cat.market_cap : null;
      let marketCapDerived = false;
      if (marketCap === null && want.id === 'solana-ecosystem' && Array.isArray(solanaMarkets)) {
        marketCap = solanaMarkets.reduce((s, c) => s + (c.market_cap || 0), 0);
        marketCapDerived = true;
      }

      items.push({
        id: cat.id,
        name: cat.name || want.label,
        market_cap_usd: marketCap,
        market_cap_derived_from_top100: marketCapDerived,
        market_cap_change_24h_pct: change24,
        market_cap_change_24h_derived: change24Derived,
        market_cap_change_7d_est_pct: est7.value,
        market_cap_change_7d_est_constituents: est7.constituents_used,
        market_cap_change_7d_est_outliers_excluded: est7.outliers_excluded || 0,
        volume_24h_usd: typeof cat.volume_24h === 'number' ? cat.volume_24h : null,
        top_3_coins_id: Array.isArray(cat.top_3_coins_id) ? cat.top_3_coins_id : [],
        source_updated_at: cat.updated_at || null,
      });
      console.log(`  category ${want.id}: ok (7d est from ${est7.constituents_used} constituents)`);
    }

    items.sort((a, b) => (b.market_cap_change_7d_est_pct ?? -Infinity) - (a.market_cap_change_7d_est_pct ?? -Infinity));
    snapshot.sections.narratives = {
      fetched_at: new Date().toISOString(),
      status: items.length ? 'ok' : 'error',
      endpoint: '/coins/categories + /coins/markets (top-10 per category)',
      method_note:
        'CoinGecko does not publish a native 7d category change. market_cap_change_7d_est_pct is the market-cap-weighted average 7d price change of each category\'s top-10 coins by market cap — an estimate, labelled as such. Constituents with a |7d change| over 1000% are excluded as feed artefacts and the exclusion is recorded in notes. market_cap_usd and market_cap_change_24h_pct are native /coins/categories values except where flagged derived (solana-ecosystem, whose aggregates CoinGecko returns as null).',
      notes,
      items,
    };
  } catch (err) {
    snapshot.sections.narratives = { fetched_at: new Date().toISOString(), status: 'error', endpoint: '/coins/categories' };
    recordError('narratives', '/coins/categories', err);
  }

  // ---- write -------------------------------------------------------------
  snapshot.generated_at = new Date().toISOString();
  mkdirSync(DATA_DIR, { recursive: true });
  const tmp = SNAPSHOT_PATH + '.tmp';
  writeFileSync(tmp, JSON.stringify(snapshot, null, 2) + '\n');
  renameSync(tmp, SNAPSHOT_PATH);

  const okCount = Object.values(snapshot.sections).filter((s) => s.status === 'ok').length;
  console.log(`\nSnapshot written to ${SNAPSHOT_PATH}`);
  console.log(`Sections OK: ${okCount}/${Object.keys(snapshot.sections).length}; errors recorded: ${snapshot.errors.length}`);
  if (okCount === 0) process.exit(1);
}

main().catch((err) => {
  console.error('Fatal:', err);
  process.exit(1);
});
