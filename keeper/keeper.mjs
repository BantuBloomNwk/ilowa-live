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
const token = (fs.readFileSync(process.env.TXLINE_TOKEN_FILE || `${process.env.HOME}/.txline-activate.out`, 'utf8').match(/txoracle_api_[0-9a-f]+/) || [])[0];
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
  return { reason, clock, homeIsP1, score, event, started, raw: ev, final: fin ? { p1: goals('Participant1'), p2: goals('Participant2') } : null };
}

async function send(ixs, label) {
  if (DRY) { log('[dry-run]', label); return; }
  const { value: blockhash } = await rpc.getLatestBlockhash({ commitment: 'confirmed' }).send();
  const msg = pipe(createTransactionMessage({ version: 0 }), (m) => setTransactionMessageFeePayerSigner(keeper, m),
    (m) => setTransactionMessageLifetimeUsingBlockhash(blockhash, m), (m) => appendTransactionMessageInstructions(ixs, m));
  const signed = await signTransactionMessageWithSigners(msg);
  await rpc.sendTransaction(getBase64EncodedWireTransaction(signed), { encoding: 'base64', preflightCommitment: 'confirmed' }).send();
  const sig = getSignatureFromTransaction(signed);
  log(label, sig.slice(0, 12));
  return sig;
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
const STATE_FILE = process.env.STATE_FILE || (process.env.DATA_DIR && `${process.env.DATA_DIR}/live.json`);
const live = {};
if (STATE_FILE && fs.existsSync(STATE_FILE)) { try { for (const f of JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'))) live[f.fixtureId] = f; } catch { /* start clean */ } }
let stateSavedAt = 0;
// ---- results: every finished match, kept for good in DATA_DIR/history.json, compact enough to send whole
const HISTORY_FILE = process.env.DATA_DIR && `${process.env.DATA_DIR}/history.json`;
const history = (HISTORY_FILE && fs.existsSync(HISTORY_FILE)) ? JSON.parse(fs.readFileSync(HISTORY_FILE, 'utf8')) : [];
/* TxLINE withdraws a goal (VAR, offside) with action_discarded, but the goal event stays in its history. So goals
   are squared with the score: per side, drop the ones nobody was credited with first, then the latest, until the
   count matches. Cards and the rest are left alone. */
function reconcileGoals(timeline, score) {
  if (!score || !Array.isArray(timeline)) return timeline;
  let out = [...timeline];
  for (const side of ['home', 'away']) {
    const want = Number(score[side] ?? 0);
    let goals = out.filter((e) => e.kind === 'goal' && e.side === side);
    while (goals.length > want) {
      const drop = goals.find((g) => !g.player) ?? goals[goals.length - 1];
      out = out.filter((e) => e !== drop);
      goals = goals.filter((g) => g !== drop);
    }
  }
  return out;
}
function archive(f) {
  if (!f?.final || history.some((h) => h.fixtureId === f.fixtureId)) return;
  const h = f.history || [], step = Math.max(1, Math.ceil(h.length / 160));
  const line = h.filter((_, i) => i % step === 0 || i === h.length - 1).map((p) => ({ t: p.t, clock: p.clock, home: p.home, draw: p.draw, away: p.away, reason: p.reason }));
  history.push({ fixtureId: f.fixtureId, home: f.home, away: f.away, kickoff: f.kickoff, competition: f.competition, final: f.final, result: f.result,
    score: { home: f.final.home, away: f.final.away }, timeline: reconcileGoals(f.timeline || [], f.final), stats: f.stats || null, feed: f.feed || [], lineups: f.lineups || null,
    settleSig: f.settleSig ?? stats.settleSig?.[f.fixtureId] ?? null, closing: f.closing ?? stats.closing?.[f.fixtureId] ?? null, elder: f.elder ?? stats.elder?.[f.fixtureId] ?? null, momentum: f.momentum || [], history: line, archivedAt: Date.now() });
  history.sort((a, b) => (b.kickoff || 0) - (a.kickoff || 0));
  if (HISTORY_FILE) { fs.writeFileSync(HISTORY_FILE + '.tmp', JSON.stringify(history)); fs.renameSync(HISTORY_FILE + '.tmp', HISTORY_FILE); }
  log(`archived ${f.home} ${f.final.home}-${f.final.away} ${f.away}`);
}

function remember(fixtureId, entry) {
  const f = (live[fixtureId] ||= { fixtureId, history: [] });
  Object.assign(f, meta.get(fixtureId) || {}, entry, { closing: stats.closing[fixtureId] ?? null, elder: stats.elder?.[fixtureId] ?? null, updated: Date.now() });
  if (f.score || f.final) f.timeline = reconcileGoals(f.timeline, f.final ?? f.score);
  if (f.final) archive(f);
  if (entry.prices) { f.history.push({ t: Date.now(), clock: entry.clock, home: entry.prices[HOME].price, draw: entry.prices[DRAW].price, away: entry.prices[AWAY].price, reason: entry.reason }); if (f.history.length > 1500) f.history.shift(); }
  if (!STATE_FILE || Date.now() - stateSavedAt < 15e3) return;
  stateSavedAt = Date.now();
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
    if (ixs.length) { const sig = await send(ixs, `fixture ${fixtureId}: settled ${home}-${away}, ${['home win', 'draw', 'away win'][result]}`); if (sig) { (stats.settleSig ||= {})[fixtureId] = sig; saveStats(); } }
    remember(fixtureId, { final: { home, away }, result, settleSig: stats.settleSig?.[fixtureId] ?? null });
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
  if (!s.started) preKick.set(fixtureId, { [HOME]: pr[HOME].price, [DRAW]: pr[DRAW].price, [AWAY]: pr[AWAY].price });
  else if (!stats.closing[fixtureId]) {
    const line = preKick.get(fixtureId) ?? { [HOME]: pr[HOME].price, [DRAW]: pr[DRAW].price, [AWAY]: pr[AWAY].price };
    stats.closing[fixtureId] = line; saveStats();
    log(`fixture ${fixtureId}: closing line ${(line[HOME] * 100).toFixed(1)} / ${(line[DRAW] * 100).toFixed(1)} / ${(line[AWAY] * 100).toFixed(1)}`);
  }
  remember(fixtureId, { prices: { [HOME]: pr[HOME], [DRAW]: pr[DRAW], [AWAY]: pr[AWAY] }, clock: s.clock, reason: s.reason, score: s.score, event: s.event, started: s.started, ...absorb(fixtureId, s.raw ?? [], s.homeIsP1) });
  const why = ['', ' SUSPENDED (goal)', ' SUSPENDED (incident)', ' SUSPENDED (VAR)', ' SUSPENDED (withdrawn event)'][s.reason];
  await send(ixs, `fixture ${fixtureId} ${Math.floor(s.clock / 60)}' home ${(pr[HOME].price * 100).toFixed(1)}% draw ${(pr[DRAW].price * 100).toFixed(1)}% away ${(pr[AWAY].price * 100).toFixed(1)}%${why}`);
}

// ---- public match log: every trade the app sends through /rpc is read back once from its own on-chain events
// (Opened / Closed), so the numbers are what the program recorded, not what the app claims. Kept in DATA_DIR.
const DATA_DIR = process.env.DATA_DIR;
const STATS_FILE = DATA_DIR && `${DATA_DIR}/stats.json`;
const stats = (STATS_FILE && fs.existsSync(STATS_FILE)) ? JSON.parse(fs.readFileSync(STATS_FILE, 'utf8'))
  : { traders: [], trades: 0, opens: 0, closes: 0, claims: 0, volume: 0, pnlPaid: 0, pauses: [], log: [] };
stats.closing ||= {};   // fixtureId -> { 0: home, 1: draw, 2: away } price at kickoff (the closing line)
for (const f of Object.values(live)) archive(f);   // anything that finished before this start
for (const h of history) h.timeline = reconcileGoals(h.timeline, h.score);
for (const f of Object.values(live)) if (f.final) f.timeline = reconcileGoals(f.timeline, f.final);
const crowdAddrs = new Set();   // the practice traders' addresses, so their trades are labelled in the log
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
    const practice = crowdAddrs.has(owner) ? { practice: true } : {};
    stats.trades++;
    if (tag === EV.opened) {
      const entry = b.readUInt32LE(58) / 1e6, margin = Number(b.readBigUInt64LE(62)) / 1e6;
      stats.opens++; stats.volume += size * entry;
      stats.log.push({ t, sig, kind: 'open', who: owner.slice(0, 4), fixtureId, outcome, side, size, price: entry, margin, ...practice });
    } else {
      const exit = b.readUInt32LE(58) / 1e6, paid = Number(b.readBigUInt64LE(62)) / 1e6, liquidated = b[70] === 1;
      stats.volume += size * exit; stats.pnlPaid += paid;
      liquidated ? null : (exit === 0 || exit === 1 ? stats.claims++ : stats.closes++);
      stats.log.push({ ...practice, t, sig, kind: liquidated ? 'liquidated' : (exit === 0 || exit === 1) ? 'claim' : 'close', who: owner.slice(0, 4), fixtureId, outcome, side, size, price: exit, paid });
    }
  }
  if (stats.log.length > 2000) stats.log.splice(0, stats.log.length - 2000);
  saveStats();
}
// ---- the match's story, built up as it's played. TxLINE's score snapshot keeps the latest event of each kind, so
// every poll takes the events it hasn't seen (by sequence number) and adds them: per-minute momentum for each side
// (weighted by how dangerous the moment was), the current phase (who has the ball, how dangerous), and the events
// that get an icon on the chart.
const WEIGHT = { safe_possession: 0, possession: 0.5, attack_possession: 1, danger_possession: 2, high_danger_possession: 3, corner: 2, free_kick: 1, shot: 4, goal: 6 };
const PHASES = ['safe_possession', 'attack_possession', 'danger_possession', 'high_danger_possession'];
const ICONS = new Set(['goal', 'yellow_card', 'red_card', 'var', 'var_end', 'action_discarded', 'substitution']);
// TxLINE's 'lineups' event: both squads with shirt numbers and positions (G, D, M, F). The app draws the starters
// in formation, and a goal's PlayerId names the scorer.
function readLineups(st, ev, homeIsP1) {
  const l = ev.find((e) => Array.isArray(e.Lineups) && e.Lineups.length);
  if (!l || st.players.size) return;
  const p1 = Number(l.Participant1Id), out = { home: [], away: [] };
  for (const team of l.Lineups) {
    const side = (Number(team.normativeId) === p1) === homeIsP1 ? 'home' : 'away';
    for (const x of team.lineups || []) {
      const raw = String(x.player?.preferredName || '');
      const [last, first] = raw.split(', ');
      const name = first ? `${first.split(' ')[0]} ${last}` : raw;
      const row = { number: String(x.rosterNumber ?? ''), name, short: last || raw, pos: x.position?.shortName || '', starter: !!x.starter };
      st.players.set(Number(x.player?.normativeId), { ...row, side });
      out[side].push(row);
    }
  }
  st.lineups = { home: out.home.filter((x) => x.starter), away: out.away.filter((x) => x.starter) };
}
const story = new Map();   // fixtureId -> { seen: Set, momentum: Map(minute -> {h, a}), events: [], phase }
function absorb(fixtureId, ev, homeIsP1) {
  if (!story.has(fixtureId)) {
    // carry on from the saved state, so a restart doesn't forget the goals and pressure so far
    const saved = live[fixtureId] || {};
    story.set(fixtureId, { seen: new Set((saved.timeline || []).map((e) => `seed:${e.kind}:${e.at}`)), momentum: new Map((saved.momentum || []).map((x) => [x.m, { h: x.h, a: x.a }])),
      events: (saved.timeline || []).filter((e, i, all) => e.kind === 'substitution' || all.findIndex((x) => x.kind === e.kind && x.side === e.side && Math.abs(x.minute - e.minute) <= 1) === i), phase: saved.phase || null, lineups: saved.lineups || null, players: new Map(),
      stats: saved.stats || null, feed: (saved.feed || []).filter((e, i, all) => ['substitution', 'shot_on'].includes(e.kind) || all.findIndex((x) => x.kind === e.kind && x.side === e.side && Math.abs(x.minute - e.minute) <= 1) === i), match: saved.match || {} });
  }
  const st = story.get(fixtureId);
  st.stats ||= { shots: [0, 0], onTarget: [0, 0], corners: [0, 0], yellows: [0, 0], reds: [0, 0], dangerKicks: [0, 0], subs: [0, 0], possSecs: [0, 0], xg: [0, 0] };
  st.match ||= {};
  readLineups(st, ev, homeIsP1);
  const sideOf = (e) => { const p = e.Participant ?? e.Possession; return p == null ? null : (Number(p) === 1) === homeIsP1 ? 'home' : 'away'; };
  for (const e of [...ev].sort((a, b) => (a.Seq ?? 0) - (b.Seq ?? 0))) {
    const id = `${e.Action}:${e.Id ?? ''}:${e.Seq ?? e.Ts}`;
    if (st.seen.has(id)) continue;
    st.seen.add(id);
    const minute = Math.floor((Number(e.Clock?.Seconds) || 0) / 60);
    const side = sideOf(e);
    const k = side === 'home' ? 0 : side === 'away' ? 1 : -1;
    const twin = ICONS.has(e.Action) ? st.events.find((x) => x.kind === e.Action && x.side === side && Math.abs(x.minute - minute) <= 1 && e.Action !== 'substitution') : null;
    const S = st.stats, secs = Number(e.Clock?.Seconds) || 0;
    // possession: the time since the last on-the-ball event goes to whoever had it
    if (PHASES.includes(e.Action) || e.Action === 'possession') {
      if (st.match.ballSide != null && st.match.ballAt != null) { const d = secs - st.match.ballAt; if (d > 0 && d < 90) S.possSecs[st.match.ballSide] += d; }
      if (k >= 0) { st.match.ballSide = k; st.match.ballAt = secs; }
    }
    if (e.Action === 'shot' && k >= 0) {
      S.shots[k]++; const on = /^On/i.test(String(e.Data?.Outcome || ''));
      if (on) S.onTarget[k]++;
      // an estimate, not a model: a shot is worth more the more dangerous the attack it came from
      const from = st.phase?.side === side ? st.phase.kind : '';
      S.xg[k] = Math.round((S.xg[k] + (from === 'high_danger_possession' ? 0.22 : from === 'danger_possession' ? 0.1 : 0.04) * (on ? 1.4 : 1)) * 100) / 100;
    }
    if (e.Action === 'goal' && k >= 0 && !twin) { S.shots[k]++; S.onTarget[k]++; }
    if (e.Action === 'free_kick' && k >= 0 && e.Data?.FreeKickType === 'Danger') S.dangerKicks[k]++;
    if (e.Action === 'substitution' && k >= 0) S.subs[k]++;
    if (e.Action === 'corner' && k >= 0) S.corners[k]++;
    if (e.Action === 'yellow_card' && k >= 0 && !twin) S.yellows[k]++;
    if (e.Action === 'red_card' && k >= 0 && !twin) S.reds[k]++;
    if (e.Action === 'additional_time') st.match.added = { minutes: Number(e.Data?.Minutes) || 0, half: secs > 45 * 60 ? 2 : 1 };
    if (e.Action === 'status') st.match.status = Number(e.Data?.StatusId);
    if (e.Action === 'halftime_finalised') st.match.htDone = true;
    if (e.Action === 'possible') st.match.possible = { goal: !!e.Data?.Goal, penalty: !!e.Data?.Penalty, corner: !!e.Data?.Corner, side, at: Number(e.Ts) };
    if (e.Action === 'weather') st.match.weather = e.Data?.Conditions || [];
    if (e.Action === 'pitch') st.match.pitch = e.Data?.Conditions || [];
    // the play-by-play feed: the moments a fan would want read out
    const nameOf = (id) => (id != null ? st.players.get(Number(id)) : null);
    const line = (() => {
      const who = nameOf(e.Data?.PlayerId);
      const tag = who ? { player: { name: who.name, number: who.number } } : {};
      switch (e.Action) {
        case 'goal': return { kind: 'goal', detail: e.Data?.GoalType === 'Penalty' ? 'penalty' : e.Data?.GoalType === 'OwnGoal' ? 'own goal' : '', ...tag };
        case 'yellow_card': return { kind: 'yellow_card', ...tag };
        case 'red_card': return { kind: 'red_card', ...tag };
        case 'substitution': { const i = nameOf(e.Data?.PlayerInId), o = nameOf(e.Data?.PlayerOutId); return { kind: 'substitution', on: i ? { name: i.name, number: i.number } : null, off: o ? { name: o.name, number: o.number } : null }; }
        case 'var': return { kind: 'var', detail: String(e.Data?.Type || '') };
        case 'var_end': return { kind: 'var_end', detail: String(e.Data?.Outcome || '') };
        case 'action_discarded': return { kind: 'discarded' };
        case 'shot': return /^On/i.test(String(e.Data?.Outcome || '')) ? { kind: 'shot_on' } : null;
        case 'additional_time': return { kind: 'added', detail: `+${e.Data?.Minutes ?? '?'}` };
        case 'kickoff': return { kind: 'kickoff' };
        case 'halftime_finalised': return { kind: 'halftime' };
        default: return null;
      }
    })();
    const ftwin = line && line.kind !== 'substitution' && line.kind !== 'shot_on' ? st.feed.find((x) => x.kind === line.kind && x.side === side && Math.abs(x.minute - minute) <= 1) : null;
    if (ftwin) { if (line.player) ftwin.player = line.player; }
    else if (line) { st.feed.push({ minute, side, at: Number(e.Ts), ...line }); if (st.feed.length > 120) st.feed.shift(); }
    const w = WEIGHT[e.Action];
    if (w && side) { const m = st.momentum.get(minute) ?? { h: 0, a: 0 }; m[side === 'home' ? 'h' : 'a'] += w; st.momentum.set(minute, m); }
    if (PHASES.includes(e.Action) && side && (!st.phase || Number(e.Ts) >= st.phase.at)) st.phase = { kind: e.Action, side, at: Number(e.Ts) };
    // an amended event (TxLINE re-sends a goal or card, often adding the player) updates the one already shown
    const amended = e.Action === 'action_amend' && ICONS.has(e.Data?.Action) ? e.Data : null;
    if (amended) {
      const id = amended.New?.PlayerId ?? amended.PlayerId;
      const who = id != null ? st.players.get(Number(id)) : null;
      const hit = [...st.events].reverse().find((x) => x.kind === amended.Action && Math.abs(x.minute - minute) <= 2);
      if (hit && who) hit.player = { name: who.name, number: who.number };
      const fhit = [...st.feed].reverse().find((x) => x.kind === amended.Action && Math.abs(x.minute - minute) <= 2);
      if (fhit && who) fhit.player = { name: who.name, number: who.number };
    }
    if (twin) { const who = e.Data?.PlayerId != null ? st.players.get(Number(e.Data.PlayerId)) : null; if (who) twin.player = { name: who.name, number: who.number }; }
    else if (ICONS.has(e.Action) && !st.events.some((x) => x.kind === e.Action && x.at === Number(e.Ts))) { const who = e.Data?.PlayerId != null ? st.players.get(Number(e.Data.PlayerId)) : null; st.events.push({ minute, kind: e.Action, side, at: Number(e.Ts), ...(who ? { player: { name: who.name, number: who.number } } : {}) }); if (st.events.length > 200) st.events.shift(); }
  }
  if (st.seen.size > 5000) st.seen = new Set([...st.seen].slice(-2000));
  return {
    momentum: [...st.momentum.entries()].sort((a, b) => a[0] - b[0]).map(([m, v]) => ({ m, h: Math.round(v.h * 10) / 10, a: Math.round(v.a * 10) / 10 })),
    phase: st.phase, timeline: st.events.slice(-60), lineups: st.lineups, stats: st.stats, feed: st.feed.slice(-60), match: st.match,
  };
}
const pauseOpen = new Map();
const preKick = new Map();   // fixtureId -> the latest pre-match prices
function notePause(fixtureId, reason, clock) {
  const was = pauseOpen.get(fixtureId) || 0;
  if (reason && !was) { stats.pauses.push({ t: Date.now(), fixtureId, reason, minute: Math.floor((clock || 0) / 60) }); saveStats(); }
  pauseOpen.set(fixtureId, reason);
}
// CLV against the kickoff line: a long bought below the closing price, or a short sold above it, beat the line.
// Points are probability points (0.042 = 4.2 points). Only opens on matches whose line is known count.
function clvBoard() {
  const by = {};
  for (const l of stats.log) {
    if (l.kind !== 'open') continue;
    const line = stats.closing[l.fixtureId]?.[l.outcome];
    if (line == null) continue;
    const pts = l.side === 0 ? line - l.price : l.price - line;
    const k = `${l.fixtureId}:${l.who}`;
    (by[k] ||= { fixtureId: l.fixtureId, who: l.who, sum: 0, n: 0 });
    by[k].sum += pts * 100; by[k].n++;
  }
  return Object.values(by).map((x) => ({ fixtureId: x.fixtureId, who: x.who, trades: x.n, points: Math.round((x.sum / x.n) * 10) / 10 }))
    .sort((a, b) => b.points - a.points).slice(0, 100);
}
const publicStats = () => ({
  traders: stats.traders.length, trades: stats.trades, opens: stats.opens, closes: stats.closes, claims: stats.claims,
  volume: Math.round(stats.volume * 100) / 100, pauses: stats.pauses.slice(-50), recent: stats.log.slice(-150).reverse(),
  closing: stats.closing, clv: clvBoard(), practiceTraders: crowdAddrs.size,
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
      if (req.url === '/live.json') { lastView = Date.now(); return reply(200, Object.values(live).filter((f) => f.final ? Date.now() - (f.kickoff || 0) < 5 * 3600e3 : FIXTURES.includes(f.fixtureId))); }
      if (req.url === '/history.json') return reply(200, history.slice(0, 100));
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

// ---- the Elder's call: before kickoff the keeper asks Ilowa's Elder board (free, TxLINE's de-margined prices) for
// each match, and keeps the last read before kickoff as the Elder's call. After kickoff it's frozen, so it can be
// graded against the closing line and the result like everyone else's trade.
const ELDER_API = process.env.ELDER_API || '';
stats.elder ||= {};   // fixtureId -> { outcome, probability, probs: {0,1,2}, at, source }
async function refreshElder() {
  if (!ELDER_API) return;
  let got = 0, tried = 0;
  for (const f of FIXTURES) {
    const m = meta.get(f);
    if (!m || Date.now() > m.kickoff - 5 * 60e3) continue;   // frozen from five minutes before kickoff
    try {
      const r = await fetch(`${ELDER_API}/api/paybox/board?q=${encodeURIComponent(m.home)}&hours=336&limit=4`, { signal: AbortSignal.timeout(20e3) });
      const b = await r.json();
      const hit = (b.matches || []).find((x) => Number(x.fixtureId) === Number(f));
      tried++;
      if (!hit) continue;
      const p = (k) => hit.markets.find((x) => x.kind === k)?.probability;
      const home = p('home_win'), away = p('away_win');
      if (home == null || away == null) continue;
      const draw = p('draw') ?? Math.max(0, 1 - home - away);
      const probs = { [HOME]: home, [DRAW]: draw, [AWAY]: away };
      const outcome = [HOME, DRAW, AWAY].reduce((a, c) => (probs[c] > probs[a] ? c : a), HOME);
      got++;
      stats.elder[f] = { outcome, probability: probs[outcome], probs, at: Date.now(), source: hit.markets.find((x) => x.kind === 'home_win')?.source ?? 'TxLINE' };
    } catch (e) { log(`elder ${f}: ${e.message}`); }
  }
  log(`elder: asked about ${tried} upcoming matches, ${got} calls read`);
  saveStats();
}

// ---- practice traders: a handful of keeper-made devnet wallets that trade small amounts of test dollars during live
// matches, each with its own habit, so the market moves like a market. Every one of their trades is real and on
// chain, and every one is labelled 'practice' in the public log and in the app. Off unless CROWD=on.
const CROWD = process.env.CROWD === 'on' && !DRY && !!process.env.DATA_DIR && !!process.env.USDC_MINT;
const HABITS = ['follows the move', 'fades the move', 'backs the Elder', 'backs the home side', 'backs the away side', 'likes the draw late',
  'backs the favourite', 'backs the underdog', 'fades the Elder', 'follows the move', 'backs the home side', 'backs the away side'];
let crowd = [];
async function crowdSetup() {
  if (!CROWD) return;
  const { generateKeyPairSync } = await import('node:crypto');
  const { address: toAddress, lamports } = await import('@solana/kit');
  const file = `${process.env.DATA_DIR}/crowd.json`;
  let keys = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : [];
  while (keys.length < HABITS.length) {
    const { privateKey, publicKey } = generateKeyPairSync('ed25519');
    keys.push([...privateKey.export({ format: 'der', type: 'pkcs8' }).subarray(16), ...publicKey.export({ format: 'der', type: 'spki' }).subarray(12)]);
  }
  fs.writeFileSync(file, JSON.stringify(keys), { mode: 0o600 });
  const { getCreateAssociatedTokenIdempotentInstructionAsync, findAssociatedTokenPda, getMintToInstruction, TOKEN_PROGRAM_ADDRESS } = await import('@solana-program/token');
  const { getTransferSolInstruction } = await import('@solana-program/system');
  const { depositIx } = await import('../client/live.mjs');
  const MINT = toAddress(process.env.USDC_MINT);
  stats.crowdFunded ||= [];
  crowd = [];
  for (let i = 0; i < keys.length; i++) {
    const w = await createKeyPairSignerFromBytes(Uint8Array.from(keys[i]));
    crowdAddrs.add(w.address);
    const member = { w, habit: HABITS[i], open: new Map(), next: Date.now() + 15e3 + i * 20e3 + Math.random() * 20e3 };
    if (stats.crowdFunded.includes(w.address)) { crowd.push(member); continue; }
    try {
    const [ata] = await findAssociatedTokenPda({ mint: MINT, owner: w.address, tokenProgram: TOKEN_PROGRAM_ADDRESS });
    await send([getTransferSolInstruction({ source: keeper, destination: w.address, amount: lamports(40_000_000n) }),
      await getCreateAssociatedTokenIdempotentInstructionAsync({ payer: keeper, owner: w.address, mint: MINT }),
      getMintToInstruction({ mint: MINT, token: ata, mintAuthority: keeper, amount: 400_000_000n })], `crowd: funded ${w.address.slice(0, 4)}`);
    await new Promise((r) => setTimeout(r, 4000));
    await send([await depositIx({ owner: w, usdcMint: MINT, ownerUsdc: ata, amount: 300_000_000n })], `crowd: ${w.address.slice(0, 4)} deposits $300`);
    stats.crowdFunded.push(w.address); saveStats(); crowd.push(member);
    } catch (e) { log(`crowd: ${w.address.slice(0, 4)} not funded yet: ${mask(e.message).slice(0, 140)}`); }
  }
  log(`crowd: ${crowd.length} practice traders ready`);
}
async function crowdTick() {
  if (!CROWD || !crowd.length) return;
  const { openIx, closeIx } = await import('../client/live.mjs');
  const now = Date.now();
  const inPlay = Object.values(live).filter((f) => !f.final && !f.reason && f.prices && now - f.updated < 15 * 60e3 && (f.started || (f.kickoff && f.kickoff - now < 2 * 3600e3)));
  if (!inPlay.length) return;
  for (const c of crowd) {
    if (now < c.next) continue;
    c.next = now + (90 + Math.random() * 330) * 1e3;   // every 1.5 to 7 minutes, never in step
    const f = inPlay[Math.floor(Math.random() * inPlay.length)];
    const key = (o) => `${f.fixtureId}:${o}`;
    // cash out something held long enough, sometimes
    const held = [...c.open.entries()].find(([k, v]) => k.startsWith(`${f.fixtureId}:`) && now - v > (6 + Math.random() * 14) * 60e3);
    if (held && Math.random() < 0.7) {
      const outcome = Number(held[0].split(':')[1]);
      try { const sig = await send([await closeIx({ signer: c.w, fixtureId: f.fixtureId, outcome })], `crowd: ${c.w.address.slice(0, 4)} cashes out`); c.open.delete(held[0]); if (sig) setTimeout(() => recordTrade(sig).catch(() => {}), 3000); } catch (e) { log(`crowd close: ${mask(e.message)}`); c.open.delete(held[0]); }
      continue;
    }
    // what moved in the last five minutes
    const h = f.history || [], back = h.find((x) => x.t > now - 5 * 60e3) || h[0];
    const cur = { [HOME]: f.prices[HOME].price, [DRAW]: f.prices[DRAW].price, [AWAY]: f.prices[AWAY].price };
    const moved = back ? [HOME, DRAW, AWAY].map((o) => cur[o] - back[['home', 'draw', 'away'][o]]) : [0, 0, 0];
    const big = [HOME, DRAW, AWAY].reduce((a, o) => (Math.abs(moved[o]) > Math.abs(moved[a]) ? o : a), HOME);
    let outcome, side;
    switch (c.habit) {
      case 'follows the move': outcome = big; side = moved[big] >= 0 ? 0 : 1; break;
      case 'fades the move': outcome = big; side = moved[big] >= 0 ? 1 : 0; break;
      case 'backs the Elder': outcome = f.elder?.outcome ?? HOME; side = 0; break;
      case 'fades the Elder': outcome = f.elder?.outcome ?? HOME; side = 1; break;
      case 'backs the favourite': outcome = [HOME, AWAY].reduce((a, o) => (cur[o] > cur[a] ? o : a), HOME); side = 0; break;
      case 'backs the underdog': outcome = [HOME, AWAY].reduce((a, o) => (cur[o] < cur[a] ? o : a), HOME); side = 0; break;
      case 'backs the home side': outcome = HOME; side = 0; break;
      case 'backs the away side': outcome = AWAY; side = 0; break;
      default: outcome = DRAW; side = (f.clock || 0) > 60 * 60 ? 0 : 1;
    }
    if (c.open.has(key(outcome))) continue;
    const price = side === 0 ? f.prices[outcome].high : f.prices[outcome].low;
    if (!(price > 0.03 && price < 0.97)) continue;
    const stake = 4 + Math.random() * 14, lev = 1 + Math.floor(Math.random() * 2);
    const risk = side === 0 ? price : 1 - price;
    const size = BigInt(Math.round((stake * lev / risk) * 1e6));
    try {
      const sig = await send([await openIx({ signer: c.w, fixtureId: f.fixtureId, outcome, side, size, leverage: lev })], `crowd: ${c.w.address.slice(0, 4)} (${c.habit}) ${side ? 'short' : 'long'} ${outcome}`);
      c.open.set(key(outcome), now);
      if (sig) setTimeout(() => recordTrade(sig).catch(() => {}), 3000);
    } catch (e) { log(`crowd open: ${mask(e.message)}`); }
  }
}

log(`Live Line keeper${DRY ? ' (dry run)' : ''}: fixtures ${FIXTURES.join(', ')}, every ${EVERY_MS / 1000}s`);
let discoveredAt = 0, crowdTried = 0;
for (;;) {
  if (Date.now() - discoveredAt > 300e3) {
    await discover().catch((e) => log(`discover: ${e.message}`));
    await refreshMeta().catch((e) => log(`fixtures: ${e.message}`));
    await refreshElder().catch((e) => log(`elder: ${e.message}`));
    discoveredAt = Date.now();
    log(`tending ${FIXTURES.length} matches`);
  }
  for (const f of FIXTURES) if (ONCE || DRY || due(f)) await tend(f).catch((e) => log(`fixture ${f}: ${e.message}`));
  if (CROWD && (!crowd.length || (stats.crowdFunded?.length ?? 0) < HABITS.length) && Date.now() - crowdTried > 600e3) { crowdTried = Date.now(); await crowdSetup().catch((e) => log(`crowd setup: ${mask(e.message)}`)); }
  await crowdTick().catch((e) => log(`crowd: ${mask(e.message)}`));
  if (ONCE) break;
  await new Promise((r) => setTimeout(r, EVERY_MS));
}
