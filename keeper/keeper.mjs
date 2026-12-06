// Live Line keeper: every few seconds, for each match, reads TxLINE's live probabilities and score events,
// posts each outcome's price and band, suspends around goals and VAR, and settles at the final whistle.
//
//   RPC_URL=<helius devnet> KEEPER_KEYPAIR=<path> TXLINE_TOKEN_FILE=<path> FIXTURES=18146972,18147071 \
//   node keeper/keeper.mjs [--once] [--dry-run]
//
// The TxLINE token is read from a file and never printed.
import fs from 'node:fs';
import {
  appendTransactionMessageInstructions, createKeyPairSignerFromBytes, createSolanaRpc, createTransactionMessage, pipe,
  setTransactionMessageFeePayerSigner, setTransactionMessageLifetimeUsingBlockhash, signTransactionMessageWithSigners,
  getBase64EncodedWireTransaction, getSignatureFromTransaction, generateKeyPairSigner,
} from '@solana/kit';
import { HOME, DRAW, AWAY, P, LIVE_PROGRAM, marketPda, postMarkIx, settleIx, readMarket } from '../client/live.mjs';

const TXLINE = process.env.TXLINE_BASE || 'https://txline-dev.txodds.com';
const EVERY_MS = Number(process.env.EVERY_MS || 4000);
const DRY = process.argv.includes('--dry-run'), ONCE = process.argv.includes('--once');
// FIXTURES pins a list (dry runs); otherwise the keeper finds every open market on chain
const PINNED = (process.env.FIXTURES || '').split(',').map((x) => Number(x.trim())).filter(Boolean);
let FIXTURES = [...PINNED];
const token = (fs.readFileSync(process.env.TXLINE_TOKEN_FILE, 'utf8').match(/txoracle_api_[0-9a-f]+/) || [])[0];
if (!token) throw new Error('no TxLINE token found in TXLINE_TOKEN_FILE');
if (DRY && !FIXTURES.length) throw new Error('a dry run needs FIXTURES');
const mask = (s) => String(s).replace(/api-key=[^&"\s)]*/g, 'api-key=***').replace(/txoracle_api_[0-9a-f]+/g, '<token>');
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a.map(mask));

const rpc = DRY ? null : createSolanaRpc(process.env.RPC_URL);
const keeper = DRY ? await generateKeyPairSigner() : await createKeyPairSignerFromBytes(Uint8Array.from(JSON.parse(fs.readFileSync(process.env.KEEPER_KEYPAIR, 'utf8'))));

let jwt = null, jwtAt = 0;
async function tx(path) {
  if (!jwt || Date.now() - jwtAt > 30 * 60_000) { jwt = (await (await fetch(`${TXLINE}/auth/guest/start`, { method: 'POST' })).json()).token; jwtAt = Date.now(); }
  const r = await fetch(TXLINE + path, { headers: { Authorization: `Bearer ${jwt}`, 'X-Api-Token': token }, cache: 'no-store' });
  if (!r.ok) throw new Error(`TxLINE ${path.split('?')[0]} ${r.status}`);
  return r.json();
}

/** The latest full-time match-result probabilities, mapped to home / draw / away, each with its band. */
async function probabilities(fixtureId, homeIsP1) {
  const rows = await tx(`/api/odds/snapshot/${fixtureId}?asOf=${Date.now()}`);
  const r = rows.filter((o) => o.SuperOddsType === '1X2_PARTICIPANT_RESULT' && o.MarketPeriod === 'fulltime').sort((a, b) => b.Ts - a.Ts)[0];
  if (!r || !r.Pct) return null;
  const at = (arr, name) => Number(arr[r.PriceNames.indexOf(name)]) / 100;
  const part = (name) => ({ price: at(r.Pct, name), low: at(r.PctLow, name), high: at(r.PctHigh, name) });
  const p1 = part('part1'), d = part('draw'), p2 = part('part2');
  return { ts: r.Ts, inRunning: r.InRunning, [HOME]: homeIsP1 ? p1 : p2, [DRAW]: d, [AWAY]: homeIsP1 ? p2 : p1 };
}

/**
 * Whether the score feed says a decision is pending, and why. The snapshot keeps the latest event of each kind,
 * so: a goal in the last 60s, an incident under review in the last 45s, a VAR review without a later var_end, or
 * an event withdrawn in the last 30s all suspend trading. Also returns the final score once the game is finalised.
 */
async function matchState(fixtureId) {
  const ev = await tx(`/api/scores/snapshot/${fixtureId}`);
  const last = (a) => ev.filter((e) => e.Action === a).reduce((m, e) => Math.max(m, Number(e.Ts) || 0), 0);
  const now = Date.now();
  const goal = last('goal'), possible = last('possible'), v = last('var'), vEnd = last('var_end'), discarded = last('action_discarded');
  let reason = 0;
  if (v && v > vEnd) reason = 3;
  else if (goal && now - goal < 60_000) reason = 1;
  else if (possible && now - possible < 45_000) reason = 2;
  else if (discarded && now - discarded < 30_000) reason = 4;
  const fin = ev.find((e) => e.Action === 'game_finalised');
  // the score carries H1, HT, H2 and Total; only Total is the full-time result
  const goals = (side) => Number(fin?.Score?.[side]?.Total?.Goals) || 0;
  const clock = ev.reduce((m, e) => Math.max(m, Number(e.Clock?.Seconds) || 0), 0);
  const homeIsP1 = ev.find((e) => e.Participant1IsHome !== undefined)?.Participant1IsHome ?? true;
  // the live score: the most recent event that carries a running total
  const scored = ev.filter((e) => e.Score?.Participant1?.Total || e.Score?.Participant2?.Total).sort((a, b) => b.Ts - a.Ts)[0];
  const tot = (side) => Number(scored?.Score?.[side]?.Total?.Goals) || 0;
  const score = scored ? (homeIsP1 ? { home: tot('Participant1'), away: tot('Participant2') } : { home: tot('Participant2'), away: tot('Participant1') }) : { home: 0, away: 0 };
  // the latest moment the app should show: a goal, a VAR check, its outcome, or a withdrawn event
  const moment = ev.filter((e) => ['goal', 'var', 'var_end', 'action_discarded'].includes(e.Action)).sort((a, b) => b.Ts - a.Ts)[0];
  const side = (p) => (p == null ? null : (p === 1) === homeIsP1 ? 'home' : 'away');
  const event = moment ? {
    kind: moment.Action, at: Number(moment.Ts), minute: Math.floor((Number(moment.Clock?.Seconds) || 0) / 60),
    team: moment.Action === 'goal' ? side(moment.Participant) : null,
    varType: moment.Action === 'var' ? (moment.Data?.Type || null) : null,
    outcome: moment.Action === 'var_end' ? (moment.Data?.Outcome || null) : null,
  } : null;
  const started = ev.some((e) => e.Action === 'kickoff');
  return { reason, clock, homeIsP1, score, event, started, final: fin ? { p1: goals('Participant1'), p2: goals('Participant2') } : null };
}

async function send(ixs, label) {
  if (DRY) { log('[dry-run]', label); return; }
  const { value: blockhash } = await rpc.getLatestBlockhash({ commitment: 'confirmed' }).send();
  const msg = pipe(createTransactionMessage({ version: 0 }), (m) => setTransactionMessageFeePayerSigner(keeper, m),
    (m) => setTransactionMessageLifetimeUsingBlockhash(blockhash, m), (m) => appendTransactionMessageInstructions(ixs, m));
  const signed = await signTransactionMessageWithSigners(msg);
  await rpc.sendTransaction(getBase64EncodedWireTransaction(signed), { encoding: 'base64', preflightCommitment: 'confirmed' }).send();
  log(label, getSignatureFromTransaction(signed).slice(0, 12));
}

// market accounts only change state at settlement, so read them once and again only when settling; re-reading
// all of them every tick burned ~200k RPC calls a day
const known = new Map();
async function marketState(fixtureId, outcome, fresh = false) {
  if (DRY) return { state: 'open' };
  const k = `${fixtureId}:${outcome}`;
  if (!fresh && known.has(k)) return known.get(k);
  const a = await rpc.getAccountInfo(await marketPda(fixtureId, outcome), { encoding: 'base64' }).send();
  const m = a.value ? readMarket(Buffer.from(a.value.data[0], 'base64')) : null;
  if (m) known.set(k, m);
  return m;
}

const settled = new Set();
const lastPost = new Map();
const HEARTBEAT_MS = Number(process.env.HEARTBEAT_MS || 20000);
// optional: a small live-state file the match screen polls (prices, band, suspension, history per fixture)
const STATE_FILE = process.env.STATE_FILE;
const live = {};
function remember(fixtureId, entry) {
  const f = (live[fixtureId] ||= { fixtureId, history: [] });
  Object.assign(f, meta.get(fixtureId) || {}, entry, { updated: Date.now() });
  if (entry.prices) { f.history.push({ t: Date.now(), clock: entry.clock, home: entry.prices[HOME].price, draw: entry.prices[DRAW].price, away: entry.prices[AWAY].price, reason: entry.reason }); if (f.history.length > 1500) f.history.shift(); }
  if (!STATE_FILE) return;
  fs.writeFileSync(STATE_FILE + '.tmp', JSON.stringify(Object.values(live)));
  fs.renameSync(STATE_FILE + '.tmp', STATE_FILE);
}
async function tend(fixtureId) {
  if (settled.has(fixtureId)) return;
  const s = await matchState(fixtureId);
  const outcomes = [HOME, DRAW, AWAY];
  const markets = await Promise.all(outcomes.map((o) => marketState(fixtureId, o)));
  if (markets.some((m) => !m)) { log(`fixture ${fixtureId}: markets not created yet`); return; }
  if (s.final) {
    for (const o of outcomes) markets[o] = await marketState(fixtureId, o, true);
    const home = s.homeIsP1 ? s.final.p1 : s.final.p2, away = s.homeIsP1 ? s.final.p2 : s.final.p1;
    const result = home > away ? HOME : away > home ? AWAY : DRAW;
    const ixs = [];
    for (const o of outcomes) if (markets[o].state !== 'settled') ixs.push(await settleIx({ keeper, fixtureId, outcome: o, happened: o === result }));
    if (ixs.length) await send(ixs, `fixture ${fixtureId}: settled ${home}-${away}, ${['home win', 'draw', 'away win'][result]}`);
    remember(fixtureId, { final: { home, away }, result });
    settled.add(fixtureId);
    return;
  }
  const pr = await probabilities(fixtureId, s.homeIsP1);
  if (!pr) { log(`fixture ${fixtureId}: no live prices yet`); return; }
  // post only when something changed, or every HEARTBEAT_MS so the price never goes stale (the program refuses
  // trades on a mark older than 30s); pre-match prices barely move, so this keeps a day's cost to cents
  const sig = [HOME, DRAW, AWAY].map((o) => [pr[o].price, pr[o].low, pr[o].high].join()).join('|') + '|' + s.reason;
  const prev = lastPost.get(fixtureId);
  if (prev && prev.sig === sig && Date.now() - prev.at < HEARTBEAT_MS) { remember(fixtureId, { prices: { [HOME]: pr[HOME], [DRAW]: pr[DRAW], [AWAY]: pr[AWAY] }, clock: s.clock, reason: s.reason }); return; }
  lastPost.set(fixtureId, { sig, at: Date.now() });
  const seq = BigInt(Date.now());
  const ixs = await Promise.all(outcomes.map((o) => postMarkIx({ keeper, fixtureId, outcome: o, price: P(pr[o].price), low: P(pr[o].low), high: P(pr[o].high),
    clockSecs: s.clock, seq, suspended: s.reason !== 0, reason: s.reason })));
  notePause(fixtureId, s.reason, s.clock);
  remember(fixtureId, { prices: { [HOME]: pr[HOME], [DRAW]: pr[DRAW], [AWAY]: pr[AWAY] }, clock: s.clock, reason: s.reason, score: s.score, event: s.event, started: s.started });
  const why = ['', ' SUSPENDED (goal)', ' SUSPENDED (incident)', ' SUSPENDED (VAR)', ' SUSPENDED (withdrawn event)'][s.reason];
  await send(ixs, `fixture ${fixtureId} ${Math.floor(s.clock / 60)}' home ${(pr[HOME].price * 100).toFixed(1)}% draw ${(pr[DRAW].price * 100).toFixed(1)}% away ${(pr[AWAY].price * 100).toFixed(1)}%${why}`);
}

// ---- public match log: every trade the app sends through /rpc is read back once from its own on-chain events
// (Opened / Closed), so the numbers are what the program recorded, not what the app claims. Kept in DATA_DIR.
const DATA_DIR = process.env.DATA_DIR;
const STATS_FILE = DATA_DIR && `${DATA_DIR}/stats.json`;
const stats = (STATS_FILE && fs.existsSync(STATS_FILE)) ? JSON.parse(fs.readFileSync(STATS_FILE, 'utf8'))
  : { traders: [], trades: 0, opens: 0, closes: 0, claims: 0, volume: 0, pnlPaid: 0, pauses: [], log: [] };
const EV = { opened: [166, 172, 97, 9, 77, 76, 189, 109].join(), closed: [50, 31, 87, 155, 135, 220, 195, 239].join() };
const seenSigs = new Set(stats.log.map((l) => l.sig));
const saveStats = () => { if (!STATS_FILE) return; fs.writeFileSync(STATS_FILE + '.tmp', JSON.stringify(stats)); fs.renameSync(STATS_FILE + '.tmp', STATS_FILE); };
async function recordTrade(sig, tries = 0) {
  if (seenSigs.has(sig)) return;
  const tx = await rpc.getTransaction(sig, { encoding: 'json', maxSupportedTransactionVersion: 0, commitment: 'confirmed' }).send().catch(() => null);
  if (!tx) { if (tries < 6) setTimeout(() => recordTrade(sig, tries + 1), 4000); return; }
  if (tx.meta?.err) return;
  seenSigs.add(sig);
  for (const line of tx.meta?.logMessages || []) {
    if (!line.startsWith('Program data: ')) continue;
    const b = Buffer.from(line.slice(14), 'base64');
    const tag = [...b.subarray(0, 8)].join();
    if (tag !== EV.opened && tag !== EV.closed) continue;
    const owner = (await import('@solana/kit')).getAddressDecoder().decode(b.subarray(8, 40));
    const fixtureId = Number(b.readBigUInt64LE(40)), outcome = b[48], side = b[49], size = Number(b.readBigUInt64LE(50)) / 1e6;
    const t = Number(tx.blockTime || Date.now() / 1000) * 1000;
    if (!stats.traders.includes(owner)) stats.traders.push(owner);
    stats.trades++;
    if (tag === EV.opened) {
      const entry = b.readUInt32LE(58) / 1e6, margin = Number(b.readBigUInt64LE(62)) / 1e6;
      stats.opens++; stats.volume += size * entry;
      stats.log.push({ t, sig, kind: 'open', who: owner.slice(0, 4), fixtureId, outcome, side, size, price: entry, margin });
    } else {
      const exit = b.readUInt32LE(58) / 1e6, paid = Number(b.readBigUInt64LE(62)) / 1e6, liquidated = b[70] === 1;
      stats.volume += size * exit; stats.pnlPaid += paid;
      liquidated ? null : (exit === 0 || exit === 1 ? stats.claims++ : stats.closes++);
      stats.log.push({ t, sig, kind: liquidated ? 'liquidated' : (exit === 0 || exit === 1) ? 'claim' : 'close', who: owner.slice(0, 4), fixtureId, outcome, side, size, price: exit, paid });
    }
  }
  if (stats.log.length > 2000) stats.log.splice(0, stats.log.length - 2000);
  saveStats();
}
const pauseOpen = new Map();
function notePause(fixtureId, reason, clock) {
  const was = pauseOpen.get(fixtureId) || 0;
  if (reason && !was) { stats.pauses.push({ t: Date.now(), fixtureId, reason, minute: Math.floor((clock || 0) / 60) }); saveStats(); }
  pauseOpen.set(fixtureId, reason);
}
const publicStats = () => ({
  traders: stats.traders.length, trades: stats.trades, opens: stats.opens, closes: stats.closes, claims: stats.claims,
  volume: Math.round(stats.volume * 100) / 100, pauses: stats.pauses.slice(-50), recent: stats.log.slice(-40).reverse(),
});

// ---- optional HTTP: the live prices, a test-dollar faucet, and an RPC pass-through that keeps the Helius key here
if (process.env.PORT) {
  const http = await import('node:http');
  const { getCreateAssociatedTokenIdempotentInstructionAsync, findAssociatedTokenPda, getMintToInstruction, TOKEN_PROGRAM_ADDRESS } = await import('@solana-program/token');
  const { getTransferSolInstruction } = await import('@solana-program/system');
  const { address: toAddress, lamports } = await import('@solana/kit');
  const MINT = process.env.USDC_MINT && toAddress(process.env.USDC_MINT);
  const ALLOWED = new Set(['getLatestBlockhash', 'sendTransaction', 'getAccountInfo', 'getMultipleAccounts', 'getSignatureStatuses', 'getBalance', 'getTokenAccountBalance', 'simulateTransaction']);
  const fauceted = new Map();
  const body = (req) => new Promise((ok, no) => { let b = ''; req.on('data', (c) => { b += c; if (b.length > 64_000) no(new Error('too big')); }); req.on('end', () => ok(b)); });
  http.createServer(async (req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*'); res.setHeader('Access-Control-Allow-Headers', 'content-type, solana-client');
    const reply = (code, obj) => { res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(obj)); };
    try {
      if (req.method === 'OPTIONS') return reply(204, {});
      if (req.url === '/live.json') { lastView = Date.now(); return reply(200, Object.values(live).filter((f) => FIXTURES.includes(f.fixtureId) || f.final)); }
      if (req.url === '/stats.json') return reply(200, publicStats());
      if (req.url === '/rpc' && req.method === 'POST') {
        const call = JSON.parse(await body(req));
        if (Array.isArray(call) || !ALLOWED.has(call.method)) return reply(403, { error: 'method not allowed' });
        const r = await fetch(process.env.RPC_URL, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(call) });
        const j = await r.json();
        // a trade the app just sent: read it back from chain in a few seconds for the public match log
        if (call.method === 'sendTransaction' && typeof j.result === 'string') setTimeout(() => recordTrade(j.result).catch(() => {}), 3000);
        return reply(r.status, j);
      }
      if (req.url === '/faucet' && req.method === 'POST') {
        // 100 test dollars and a little SOL for fees, once an hour per address
        const who = toAddress(JSON.parse(await body(req)).address);
        if (Date.now() - (fauceted.get(who) || 0) < 3_600_000) return reply(429, { error: 'once an hour' });
        if (!MINT) return reply(503, { error: 'faucet not set up' });
        fauceted.set(who, Date.now());
        const [ata] = await findAssociatedTokenPda({ mint: MINT, owner: who, tokenProgram: TOKEN_PROGRAM_ADDRESS });
        await send([getTransferSolInstruction({ source: keeper, destination: who, amount: lamports(20_000_000n) }),
          await getCreateAssociatedTokenIdempotentInstructionAsync({ payer: keeper, owner: who, mint: MINT }),
          getMintToInstruction({ mint: MINT, token: ata, mintAuthority: keeper, amount: 100_000_000n })], `faucet: 100 test dollars to ${who.slice(0, 6)}`);
        return reply(200, { ok: true, dollars: 100, usdcAccount: ata });
      }
      reply(404, { error: 'not found' });
    } catch (e) { reply(500, { error: mask(e.message) }); }
  }).listen(Number(process.env.PORT), () => log(`serving /live.json, /faucet and /rpc on :${process.env.PORT}`));
}

// ---- which matches to tend: every market on chain that hasn't settled, with names and kickoff from TxLINE
const meta = new Map();   // fixtureId -> { home, away, kickoff, competition }
let metaAt = 0;
async function refreshMeta() {
  if (Date.now() - metaAt < 3600e3 && meta.size) return;
  const rows = await tx(`/api/fixtures/snapshot?startEpochDay=${Math.floor(Date.now() / 86400000) - 1}`);
  for (const f of rows) {
    if (!FIXTURES.includes(f.FixtureId)) continue;   // keep only the matches being tended
    const [home, away] = f.Participant1IsHome ? [f.Participant1, f.Participant2] : [f.Participant2, f.Participant1];
    meta.set(f.FixtureId, { home, away, kickoff: f.StartTime, competition: f.Competition });
  }
  metaAt = Date.now();
}
async function discover() {
  if (DRY || PINNED.length) return;
  const r = await rpc.getProgramAccounts(LIVE_PROGRAM, { encoding: 'base64', filters: [{ dataSize: 127n }] }).send();
  const open = new Set();
  for (const a of r) {
    const m = readMarket(Buffer.from(a.account.data[0], 'base64'));
    known.set(`${m.fixtureId}:${m.outcome}`, m);
    if (m.state !== 'settled') open.add(Number(m.fixtureId));
    else settled.add(Number(m.fixtureId));
  }
  for (const f of open) settled.delete(f);
  FIXTURES = [...open];
}
// pacing: a match within 3 hours of kickoff (or in play) is tended every tick. Others are tended every 20s while
// someone has the app open (so their prices stay fresh enough to trade), and every 10 minutes otherwise.
let lastView = 0;
const lastTend = new Map();
function due(fixtureId) {
  const k = meta.get(fixtureId)?.kickoff;
  const hot = !k || Math.abs(Date.now() - k) < 3 * 3600e3 || Date.now() > k;
  const every = hot ? 0 : (Date.now() - lastView < 120e3 ? 18e3 : 600e3);
  if (Date.now() - (lastTend.get(fixtureId) || 0) < every) return false;
  lastTend.set(fixtureId, Date.now());
  return true;
}

log(`Live Line keeper${DRY ? ' (dry run)' : ''}: fixtures ${FIXTURES.join(', ')}, every ${EVERY_MS / 1000}s`);
let discoveredAt = 0;
for (;;) {
  if (Date.now() - discoveredAt > 300e3) {
    await discover().catch((e) => log(`discover: ${e.message}`));
    await refreshMeta().catch((e) => log(`fixtures: ${e.message}`));
    discoveredAt = Date.now();
    log(`tending ${FIXTURES.length} matches`);
  }
  for (const f of FIXTURES) if (ONCE || DRY || due(f)) await tend(f).catch((e) => log(`fixture ${f}: ${e.message}`));
  if (ONCE) break;
  await new Promise((r) => setTimeout(r, EVERY_MS));
}
