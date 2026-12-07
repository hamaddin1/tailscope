'use strict';
/* TailScope front end.
 * Reads ONLY data/snapshot.json (produced server-side by scripts/refresh.mjs).
 * No API calls, no keys, no external resources. */

const SNAPSHOT_URL = 'data/snapshot.json';

// ------------------------------------------------------------ formatting ---
function fmtUsd(n) {
  if (typeof n !== 'number' || !isFinite(n)) return '—';
  const abs = Math.abs(n);
  if (abs >= 1e12) return '$' + (n / 1e12).toFixed(2) + 'T';
  if (abs >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
  if (abs >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
  if (abs >= 1e3) return '$' + (n / 1e3).toFixed(1) + 'K';
  return '$' + n.toFixed(2);
}

function fmtPrice(n) {
  if (typeof n !== 'number' || !isFinite(n)) return '—';
  if (n >= 1000) return '$' + n.toLocaleString('en-US', { maximumFractionDigits: 2 });
  if (n >= 1) return '$' + n.toFixed(2);
  if (n >= 0.01) return '$' + n.toFixed(4);
  return '$' + n.toPrecision(3);
}

function fmtPct(n) {
  if (typeof n !== 'number' || !isFinite(n)) return '—';
  return (n >= 0 ? '+' : '') + n.toFixed(2) + '%';
}

function pctClass(n) {
  if (typeof n !== 'number' || !isFinite(n)) return 'flat';
  return n > 0 ? 'pos' : n < 0 ? 'neg' : 'flat';
}

function fmtTime(iso) {
  if (!iso) return 'unknown';
  const d = new Date(iso);
  return isNaN(d) ? 'unknown' : d.toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' });
}

// ------------------------------------------------------------------ DOM ----
function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function unavailable(container, msg) {
  container.replaceChildren(el('p', 'unavailable', msg));
}

// -------------------------------------------------------------- rendering --
function renderGlobal(snap) {
  const strip = document.getElementById('global-strip');
  const g = snap.sections && snap.sections.global;
  if (!g || g.status !== 'ok') {
    strip.replaceChildren(el('p', 'unavailable', 'Global market data is temporarily unavailable in the latest snapshot.'));
  } else {
    const stats = [
      ['Total market cap', fmtUsd(g.total_market_cap_usd)],
      ['Market 24h', fmtPct(g.market_cap_change_24h_pct)],
      ['BTC dominance', typeof g.btc_dominance_pct === 'number' ? g.btc_dominance_pct.toFixed(1) + '%' : '—'],
      ['SOL dominance', typeof g.sol_dominance_pct === 'number' ? g.sol_dominance_pct.toFixed(2) + '%' : '—'],
      ['24h volume', fmtUsd(g.total_volume_24h_usd)],
    ];
    const frag = document.createDocumentFragment();
    for (const [label, value] of stats) {
      const box = el('div', 'stat');
      box.append(el('span', 'stat-label', label), el('span', 'stat-value', value));
      frag.append(box);
    }
    strip.replaceChildren(frag);
  }
  document.getElementById('generated-line').textContent =
    'Snapshot generated ' + fmtTime(snap.generated_at) + ' · Data by CoinGecko API';
}

function renderNarratives(snap) {
  const body = document.getElementById('narratives-body');
  const sec = snap.sections && snap.sections.narratives;
  document.getElementById('narratives-updated').textContent =
    sec ? 'Last updated: ' + fmtTime(sec.fetched_at) : '';
  if (!sec || sec.status !== 'ok' || !Array.isArray(sec.items) || !sec.items.length) {
    unavailable(body, 'Narrative data is temporarily unavailable in the latest snapshot.');
    return;
  }
  document.getElementById('narratives-method').textContent = sec.method_note || '';

  const maxAbs = Math.max(...sec.items.map((i) => Math.abs(i.market_cap_change_7d_est_pct || 0)), 1);
  const table = el('table', 'data-table');
  const thead = el('thead');
  const hr = el('tr');
  for (const h of ['#', 'Narrative', 'Market cap', '24h', '7d momentum (est.)', 'Volume 24h']) {
    hr.append(el('th', null, h));
  }
  thead.append(hr);
  table.append(thead);

  const tbody = el('tbody');
  sec.items.forEach((item, idx) => {
    const tr = el('tr');
    tr.append(el('td', 'rank', String(idx + 1)));
    const nameCell = el('td', 'name');
    nameCell.append(el('span', null, item.name));
    if (item.market_cap_derived_from_top100) {
      nameCell.append(el('span', 'derived-tag', 'top-100 sum'));
    }
    tr.append(nameCell);
    tr.append(el('td', 'num', fmtUsd(item.market_cap_usd)));
    const c24 = el('td', 'num ' + pctClass(item.market_cap_change_24h_pct), fmtPct(item.market_cap_change_24h_pct));
    tr.append(c24);
    const c7 = el('td', 'num momentum ' + pctClass(item.market_cap_change_7d_est_pct));
    const barWrap = el('span', 'bar-wrap');
    const bar = el('span', 'bar ' + (item.market_cap_change_7d_est_pct >= 0 ? 'bar-pos' : 'bar-neg'));
    bar.style.width = Math.max(4, Math.round((Math.abs(item.market_cap_change_7d_est_pct || 0) / maxAbs) * 100)) + '%';
    barWrap.append(bar);
    c7.append(el('span', 'momentum-pct', fmtPct(item.market_cap_change_7d_est_pct)), barWrap);
    tr.append(c7);
    tr.append(el('td', 'num', fmtUsd(item.volume_24h_usd)));
    tbody.append(tr);
  });
  table.append(tbody);
  body.replaceChildren(table);
}

function moversTable(coins) {
  const table = el('table', 'data-table compact');
  const thead = el('thead');
  const hr = el('tr');
  for (const h of ['Coin', 'Price', '24h', '7d', 'Market cap']) hr.append(el('th', null, h));
  thead.append(hr);
  table.append(thead);
  const tbody = el('tbody');
  for (const c of coins) {
    const tr = el('tr');
    const nameCell = el('td', 'name');
    nameCell.append(el('span', null, c.name + ' '), el('span', 'symbol', c.symbol));
    tr.append(nameCell);
    tr.append(el('td', 'num', fmtPrice(c.price_usd)));
    tr.append(el('td', 'num ' + pctClass(c.change_24h_pct), fmtPct(c.change_24h_pct)));
    tr.append(el('td', 'num ' + pctClass(c.change_7d_pct), fmtPct(c.change_7d_pct)));
    tr.append(el('td', 'num', fmtUsd(c.market_cap_usd)));
    tbody.append(tr);
  }
  table.append(tbody);
  return table;
}

function renderMovers(snap) {
  const sec = snap.sections && snap.sections.solana_movers;
  document.getElementById('movers-updated').textContent =
    sec ? 'Last updated: ' + fmtTime(sec.fetched_at) : '';
  const gBody = document.getElementById('gainers-body');
  const lBody = document.getElementById('losers-body');
  if (!sec || sec.status !== 'ok') {
    unavailable(gBody, 'Movers data is temporarily unavailable in the latest snapshot.');
    unavailable(lBody, 'Movers data is temporarily unavailable in the latest snapshot.');
    return;
  }
  document.getElementById('movers-note').textContent = sec.universe_note || '';
  gBody.replaceChildren(moversTable(sec.gainers || []));
  lBody.replaceChildren(moversTable(sec.losers || []));
}

// ----------------------------------------------------------------- recap ---
function buildRecap(snap) {
  const g = snap.sections && snap.sections.global;
  const n = snap.sections && snap.sections.narratives;
  const m = snap.sections && snap.sections.solana_movers;
  if (!g || g.status !== 'ok' || !n || n.status !== 'ok' || !m || m.status !== 'ok') return null;

  const lines = [];
  const dateStr = new Date(snap.generated_at).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  lines.push('TailScope Daily Recap — ' + dateStr);

  const chg = g.market_cap_change_24h_pct;
  let mood;
  if (chg >= 2) mood = 'a broad risk-on rally';
  else if (chg >= 0.5) mood = 'a green day for crypto';
  else if (chg > -0.5) mood = 'a flat, sideways market';
  else if (chg > -2) mood = 'a soft pullback';
  else mood = 'a sharp risk-off sell-off';
  lines.push(
    'Market mood: ' + mood + ' — total crypto market cap is ' + fmtUsd(g.total_market_cap_usd) +
    ' (' + fmtPct(chg) + ' in 24h), with Bitcoin dominance at ' +
    (typeof g.btc_dominance_pct === 'number' ? g.btc_dominance_pct.toFixed(1) + '%' : '—') + '.'
  );

  const items = n.items;
  if (items.length) {
    const top = items[0];
    const bottom = items[items.length - 1];
    lines.push(
      'Narrative rotation: ' + top.name + ' leads the week with ' + fmtPct(top.market_cap_change_7d_est_pct) +
      ' 7d momentum (est., top-10 weighted) and ' + fmtPct(top.market_cap_change_24h_pct) + ' in the last 24h. ' +
      (bottom !== top
        ? (bottom.market_cap_change_7d_est_pct < 0
            ? 'Lagging most is ' + bottom.name + ' at ' + fmtPct(bottom.market_cap_change_7d_est_pct) + ' over 7d — capital is rotating away from it for now.'
            : 'The slowest climber on the board is ' + bottom.name + ' at ' + fmtPct(bottom.market_cap_change_7d_est_pct) + ' over 7d.')
        : '')
    );
    const sol = items.find((i) => i.id === 'solana-ecosystem');
    if (sol && sol !== top && sol !== bottom) {
      lines.push(
        'The Solana Ecosystem itself is at ' + fmtPct(sol.market_cap_change_7d_est_pct) +
        ' over 7d (est.), so the strongest Solana-linked stories right now are the narratives above it on the board.'
      );
    }
  }

  if (m.gainers && m.gainers.length && m.losers && m.losers.length) {
    const bg = m.gainers[0];
    const bl = m.losers[0];
    lines.push(
      'Solana movers: ' + bg.name + ' (' + bg.symbol + ') is the top gainer at ' + fmtPct(bg.change_24h_pct) +
      ' in 24h (' + fmtPrice(bg.price_usd) + '), while ' + bl.name + ' (' + bl.symbol + ') is the biggest loser at ' +
      fmtPct(bl.change_24h_pct) + ' (' + fmtPrice(bl.price_usd) + ').'
    );
  }

  lines.push('Data by CoinGecko API · Snapshot: ' + fmtTime(snap.generated_at) + ' · Not financial advice.');
  return lines;
}

function renderRecap(snap) {
  const body = document.getElementById('recap-body');
  const sec = snap.sections && snap.sections.narratives;
  document.getElementById('recap-updated').textContent =
    'Last updated: ' + fmtTime(snap.generated_at);
  const lines = buildRecap(snap);
  if (!lines) {
    unavailable(body, 'The recap needs global, narrative and movers data; at least one section is unavailable in the latest snapshot.');
    return;
  }
  const frag = document.createDocumentFragment();
  const title = el('p', 'recap-title', lines[0]);
  frag.append(title);
  for (const line of lines.slice(1, -1)) frag.append(el('p', 'recap-line', line));
  frag.append(el('p', 'recap-foot', lines[lines.length - 1]));
  body.replaceChildren(frag);
  body.dataset.recapText = lines.join('\n\n');
}

// ------------------------------------------------------------------- init ---
async function init() {
  let snap;
  try {
    const res = await fetch(SNAPSHOT_URL, { cache: 'no-store' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    snap = await res.json();
  } catch (err) {
    document.getElementById('global-strip').replaceChildren(
      el('p', 'unavailable', 'Could not load data/snapshot.json. Run "node scripts/refresh.mjs" first, and serve this folder over HTTP (see README) — browsers block JSON fetches from file:// pages.')
    );
    return;
  }
  renderGlobal(snap);
  renderNarratives(snap);
  renderMovers(snap);
  renderRecap(snap);

  const errs = Array.isArray(snap.errors) ? snap.errors.length : 0;
  document.getElementById('footer-status').textContent = errs
    ? 'Note: ' + errs + ' API call(s) failed during the last refresh and are recorded in the snapshot; affected sections show as unavailable rather than estimated.'
    : 'Last refresh completed with no API errors.';

  const btn = document.getElementById('copy-recap');
  btn.addEventListener('click', async () => {
    const text = document.getElementById('recap-body').dataset.recapText || '';
    const status = document.getElementById('copy-status');
    if (!text) { status.textContent = 'Nothing to copy yet.'; return; }
    try {
      await navigator.clipboard.writeText(text);
      status.textContent = 'Copied — paste it anywhere to share.';
    } catch (e) {
      status.textContent = 'Copy failed in this browser; select the recap text manually.';
    }
  });
}

document.addEventListener('DOMContentLoaded', init);
