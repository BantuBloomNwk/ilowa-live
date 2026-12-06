// Live: trade the match while it's on. Each outcome (home win, draw, away win) is priced at its live
// probability from TxLINE. Go long or short with up to 3x leverage, cash out any minute, and every position
// settles at 1 or 0 at the final whistle. Trading pauses on its own while a goal or VAR decision is being
// confirmed, so nobody can be liquidated by a goal that doesn't stand. See /live-line for the program.
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, ScrollView, StyleSheet, Pressable, ActivityIndicator, TextInput } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import Svg, { Polyline, Line, Rect } from 'react-native-svg';
import { ArrowLeft, PauseCircle, Wallet, Zap } from 'lucide-react-native';
import { ILOWA_COLORS } from '../theme/colors';
import { SP, RAD, TYPE, GLASS, STATE } from '../theme/tokens';
import { ErrorBoundary } from '../components/ErrorBoundary';
import { RegionalBackdrop } from '../components/RegionalBackdrop';
import { safeBack } from '../lib/nav';
import { useMarketGate } from '../hooks/useMarketGate';
import { GeoBlockCard } from '../components/markets/GeoBlockCard';
import {
  LONG, SHORT, TEAMS, PAUSE_REASON, account, cashOut, faucet, liveMatches, liveStats, open,
  type Account, type LiveMatch, type Stats,
} from '../lib/liveline/client';

const GOLD = ILOWA_COLORS.gold, UP = ILOWA_COLORS.truth, DOWN = ILOWA_COLORS.doubt, HOLD = STATE.pending.text;
const pct = (p: number) => `${(p * 100).toFixed(1)}%`;
const usd = (n: number) => `$${n.toFixed(2)}`;
const usdMicro = (n: bigint) => `$${(Number(n) / 1e6).toFixed(2)}`;
const STAKES = [10, 20, 50];

export default function LiveScreen() {
  return <ErrorBoundary><Inner /></ErrorBoundary>;
}

function Inner() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  // the same jurisdiction gate as Markets (owner and bypass wallets pass): Live is leveraged trading, so it
  // is never open where prediction markets aren't
  const gate = useMarketGate();
  const [matches, setMatches] = useState<LiveMatch[] | null>(null);
  const [feedError, setFeedError] = useState('');
  const [fixtureId, setFixtureId] = useState<number | null>(null);
  const [outcome, setOutcome] = useState(0);
  const [side, setSide] = useState(LONG);
  const [stake, setStake] = useState(20);
  const [lev, setLev] = useState(2);
  const [acct, setAcct] = useState<Account | null>(null);
  const [busy, setBusy] = useState<'' | 'open' | 'out' | 'faucet'>('');
  const [msg, setMsg] = useState('');
  const [stats, setStats] = useState<Stats | null>(null);

  // the public match log every 10s
  useEffect(() => { let alive = true; const tick = async () => { const s = await liveStats(); if (alive && s) setStats(s); }; tick(); const t = setInterval(tick, 10000); return () => { alive = false; clearInterval(t); }; }, []);

  // live prices every 3s
  useEffect(() => {
    let alive = true;
    const tick = async () => {
      try { const m = await liveMatches(); if (alive) { setMatches(m); setFeedError(''); } }
      catch (e: any) { if (alive) setFeedError(e.message); }
    };
    tick();
    const t = setInterval(tick, 3000);
    return () => { alive = false; clearInterval(t); };
  }, []);

  const match = useMemo(() => matches?.find((m) => m.fixtureId === fixtureId) ?? matches?.[0] ?? null, [matches, fixtureId]);

  // balances and the open position every 6s, and straight after any action
  const refresh = useCallback(async () => {
    try { setAcct(await account(match?.fixtureId, outcome)); } catch { /* shown as dashes */ }
  }, [match?.fixtureId, outcome]);
  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;
  useEffect(() => { refresh(); const t = setInterval(() => refreshRef.current(), 6000); return () => clearInterval(t); }, [refresh]);

  const act = async (kind: 'open' | 'out' | 'faucet', fn: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(kind); setMsg('');
    try { await fn(); } catch (e: any) { setMsg(e.message); }
    setBusy('');
    await refresh();
  };

  if (gate.loading) {
    return <Shell insets={insets} onBack={() => safeBack(router)}><View style={s.center}><ActivityIndicator color={GOLD} /></View></Shell>;
  }
  if (gate.blocked) {
    return <Shell insets={insets} onBack={() => safeBack(router)}><GeoBlockCard country={gate.country} accent={GOLD} /></Shell>;
  }
  if (!matches) {
    return (
      <Shell insets={insets} onBack={() => safeBack(router)}>
        <View style={s.center}>{feedError ? <Text style={s.muted}>{feedError}</Text> : <ActivityIndicator color={GOLD} />}</View>
      </Shell>
    );
  }
  if (!match) {
    return <Shell insets={insets} onBack={() => safeBack(router)}><Text style={[s.muted, { textAlign: 'center', marginTop: SP[8] }]}>No live matches right now.</Text></Shell>;
  }

  const [home, away] = TEAMS[match.fixtureId] ?? ['Home', 'Away'];
  const names = [`${home} win`, 'Draw', `${away} win`];
  const paused = (match.reason ?? 0) > 0;
  const final = match.final;
  const band = match.prices?.[String(outcome)];
  const entry = band ? (side === LONG ? band.high : band.low) : 0;
  const perUnitRisk = side === LONG ? entry : 1 - entry;
  const units = band && perUnitRisk > 0 ? (stake * lev) / perUnitRisk : 0;
  const winIf = side === LONG ? units * (1 - entry) : units * entry;

  const pos = acct?.position && acct.position.size > 0n ? acct.position : null;
  const exitP = final ? (match.result === outcome ? 1 : 0) : pos && band ? (pos.side === LONG ? band.low : band.high) : 0;
  const pnl = pos ? (Number(pos.size) / 1e6) * (exitP - pos.entry / 1e6) * (pos.side === LONG ? 1 : -1) : 0;
  const clock = final ? `FT  ${final.home}-${final.away}` : `${Math.floor((match.clock ?? 0) / 60)}'`;

  return (
    <Shell insets={insets} onBack={() => safeBack(router)}>
      {/* matches */}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: SP[2] }} style={{ marginBottom: SP[4] }}>
        {matches.map((m) => {
          const t = TEAMS[m.fixtureId] ?? ['Home', 'Away'];
          const on = m.fixtureId === match.fixtureId;
          return (
            <Pressable key={m.fixtureId} onPress={() => { setFixtureId(m.fixtureId); setMsg(''); }} style={[s.chip, on && s.chipOn]}>
              <Text style={[s.chipText, on && s.chipTextOn]}>{t[0]} v {t[1]}</Text>
              {m.final ? <Text style={s.chipSub}>FT</Text> : null}
            </Pressable>
          );
        })}
      </ScrollView>

      <View style={s.scoreRow}>
        <Text style={s.teams}>{home} <Text style={s.v}>v</Text> {away}</Text>
        <Text style={s.clock}>{clock}</Text>
      </View>

      {final && !match.prices ? (
        <View style={[s.card, { alignItems: 'center' }]}><Text style={s.muted}>Full time. Every position has settled at 1 or 0.</Text></View>
      ) : (
        <>
          {/* the three outcomes */}
          <View style={s.outcomes}>
            {names.map((n, i) => {
              const p = match.prices?.[String(i)];
              const on = i === outcome;
              return (
                <Pressable key={n} onPress={() => { setOutcome(i); setMsg(''); }} style={[s.outcome, on && s.outcomeOn]}>
                  <Text style={s.outcomeName} numberOfLines={1}>{n}</Text>
                  <Text style={[s.outcomePct, on && { color: GOLD }]}>{p ? pct(p.price) : '–'}</Text>
                </Pressable>
              );
            })}
          </View>

          {band && (
            <>
              <View style={s.bigRow}>
                <Text style={s.big}>{pct(band.price)}</Text>
                <Text style={s.bigLabel}>{names[outcome]}</Text>
              </View>
              <Text style={s.band}>Buy {pct(band.high)}  ·  Sell {pct(band.low)}  ·  TxLINE's own range</Text>
            </>
          )}

          {(paused || final) && (
            <View style={s.pause}>
              <PauseCircle size={16} color={HOLD} />
              <Text style={s.pauseText}>
                {final ? 'Full time. Positions settle at 1 or 0.' : `Trading paused: ${PAUSE_REASON[match.reason ?? 0]}. Nobody can trade or be liquidated until it's decided.`}
              </Text>
            </View>
          )}

          <Chart history={match.history} outcome={outcome} />
          {stats && stats.trades > 0 && (
            <Text style={s.statsLine}>{stats.traders} {stats.traders === 1 ? 'trader' : 'traders'}  ·  {stats.trades} trades  ·  ${Math.round(stats.volume).toLocaleString()} traded  ·  {stats.pauses.length} {stats.pauses.length === 1 ? 'pause' : 'pauses'}</Text>
          )}

          {/* the ticket */}
          <View style={s.card}>
            <View style={s.sides}>
              <Pressable onPress={() => setSide(LONG)} style={[s.side, side === LONG ? { backgroundColor: UP } : s.sideOff]}>
                <Text style={[s.sideText, side !== LONG && { color: ILOWA_COLORS.textMuted }]}>Long</Text>
              </Pressable>
              <Pressable onPress={() => setSide(SHORT)} style={[s.side, side === SHORT ? { backgroundColor: DOWN } : s.sideOff]}>
                <Text style={[s.sideText, side !== SHORT && { color: ILOWA_COLORS.textMuted }]}>Short</Text>
              </Pressable>
            </View>

            <Text style={s.label}>Stake</Text>
            <View style={s.pills}>
              {STAKES.map((v) => (
                <Pressable key={v} onPress={() => setStake(v)} style={[s.pill, stake === v && s.pillOn]}>
                  <Text style={[s.pillText, stake === v && s.pillTextOn]}>${v}</Text>
                </Pressable>
              ))}
              <TextInput
                value={STAKES.includes(stake) ? '' : String(stake)}
                onChangeText={(t) => { const n = Math.floor(Number(t.replace(/[^0-9]/g, ''))); if (n > 0) setStake(Math.min(n, 1000)); }}
                placeholder="Other" placeholderTextColor={ILOWA_COLORS.textMuted} keyboardType="number-pad"
                style={[s.pill, s.input, !STAKES.includes(stake) && s.pillOn]}
              />
            </View>

            <Text style={s.label}>Leverage</Text>
            <View style={s.pills}>
              {[1, 2, 3].map((l) => (
                <Pressable key={l} onPress={() => setLev(l)} style={[s.pill, { flex: 1 }, lev === l && s.pillOn]}>
                  <Text style={[s.pillText, lev === l && s.pillTextOn]}>{l}x</Text>
                </Pressable>
              ))}
            </View>

            <Row k="Entry" v={band ? pct(entry) : '–'} />
            <Row k="Units" v={units.toFixed(1)} />
            <Row k="If you're right at full time" v={`+${usd(winIf)}`} color={UP} />
            <Row k="Most you can lose" v={usd(stake)} />

            <Pressable
              disabled={!band || paused || !!final || !!busy}
              onPress={() => act('open', () => open({
                fixtureId: match.fixtureId, outcome, side, leverage: lev, stake: BigInt(stake * 1e6),
                size: BigInt(Math.floor(units * 1e6)), balance: acct?.balance ?? 0n, wallet: acct?.wallet ?? 0n,
              }))}
              style={[s.go, (!band || paused || !!final || !!busy) && s.goOff]}
            >
              <Text style={s.goText}>{busy === 'open' ? 'Opening…' : paused ? 'Paused' : `Open ${side === LONG ? 'long' : 'short'}`}</Text>
            </Pressable>
            {!!msg && <Text style={s.err}>{msg}</Text>}
            <Text style={s.note}>Cash out any minute. Below 40% of your stake, anyone can close you out, but never while play is under review.</Text>
          </View>
        </>
      )}

      {/* your position */}
      {pos && (
        <View style={s.card}>
          <Text style={s.cardTitle}>Your {pos.side === LONG ? 'long' : 'short'} on {names[outcome]}</Text>
          <Row k="Units" v={(Number(pos.size) / 1e6).toFixed(1)} />
          <Row k="Entry" v={pct(pos.entry / 1e6)} />
          <Row k={final ? 'Settles at' : 'Cash out now at'} v={pct(exitP)} />
          <Row k="Profit or loss" v={`${pnl >= 0 ? '+' : '−'}${usd(Math.abs(pnl))}`} color={pnl >= 0 ? UP : DOWN} />
          <Pressable disabled={(paused && !final) || !!busy} onPress={() => act('out', () => cashOut(match.fixtureId, outcome, !!final))}
            style={[s.goGhost, ((paused && !final) || !!busy) && s.goOff]}>
            <Text style={s.goGhostText}>{busy === 'out' ? 'Cashing out…' : final ? 'Claim' : 'Cash out'}</Text>
          </Pressable>
        </View>
      )}

      {/* the public match log for this match */}
      {stats && (() => {
        const rows = [
          ...stats.recent.filter((r) => r.fixtureId === match.fixtureId).map((r) => ({ t: r.t, key: r.sig + r.kind, pause: false, text: `${r.who}…  ${r.kind === 'open' ? (r.side === LONG ? 'went long' : 'went short') : r.kind === 'claim' ? 'claimed' : r.kind === 'liquidated' ? 'was closed out' : 'cashed out'}  ${names[r.outcome]}  ·  ${r.size.toFixed(1)} @ ${pct(r.price)}` })),
          ...stats.pauses.filter((p) => p.fixtureId === match.fixtureId).map((p) => ({ t: p.t, key: 'p' + p.t, pause: true, text: `${p.minute}'  Trading paused: ${PAUSE_REASON[p.reason]}` })),
        ].sort((a, b) => b.t - a.t).slice(0, 12);
        if (!rows.length) return null;
        return (
          <View style={s.card}>
            <Text style={s.cardTitle}>Match log</Text>
            <Text style={[s.note, { marginTop: SP[1] }]}>Every trade here is read back from the Live program on Solana.</Text>
            {rows.map((r) => (
              <View key={r.key} style={s.logRow}>
                <Text style={s.logTime}>{new Date(r.t).toISOString().slice(11, 16)}</Text>
                <Text style={[s.logText, r.pause && { color: HOLD }]} numberOfLines={1}>{r.text}</Text>
              </View>
            ))}
          </View>
        );
      })()}

      {/* test dollars */}
      <View style={s.card}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: SP[2], marginBottom: SP[2] }}>
          <Wallet size={16} color={GOLD} /><Text style={s.cardTitle}>Test dollars</Text>
        </View>
        <Row k="In your trading key" v={acct ? usdMicro(acct.wallet) : '–'} />
        <Row k="In Live" v={acct ? usdMicro(acct.balance) : '–'} />
        <Pressable disabled={!!busy} onPress={() => act('faucet', () => faucet())} style={[s.goGhost, !!busy && s.goOff]}>
          <Text style={s.goGhostText}>{busy === 'faucet' ? 'Sending…' : 'Get 100 test dollars'}</Text>
        </Pressable>
        <Text style={s.note}>Devnet test money. Your trading key stays on this device, so trades need no wallet popup.</Text>
      </View>
    </Shell>
  );
}

function Shell({ children, insets, onBack }: { children: React.ReactNode; insets: { top: number; bottom: number }; onBack: () => void }) {
  return (
    <View style={[s.root, { paddingTop: insets.top }]}>
      <RegionalBackdrop />
      <View style={s.header}>
        <Pressable onPress={onBack} style={s.iconBtn} hitSlop={8}><ArrowLeft size={22} color={ILOWA_COLORS.textPrimary} /></Pressable>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: SP[2] }}>
          <Text style={s.headerTitle}>Live</Text>
          <View style={s.livePill}><Zap size={10} color={ILOWA_COLORS.deepBlack} /><Text style={s.livePillText}>LIVE</Text></View>
        </View>
        <View style={{ width: 36 }} />
      </View>
      <ScrollView style={s.scroll} contentContainerStyle={{ paddingBottom: insets.bottom + SP[12] }} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
        {children}
      </ScrollView>
    </View>
  );
}

function Row({ k, v, color }: { k: string; v: string; color?: string }) {
  return (
    <View style={s.row}>
      <Text style={s.rowK}>{k}</Text>
      <Text style={[s.rowV, color ? { color } : null]}>{v}</Text>
    </View>
  );
}

/** The outcome's probability over the match, with pauses marked in amber. */
function Chart({ history, outcome }: { history: LiveMatch['history']; outcome: number }) {
  const [w, setW] = useState(0);
  const H = 140;
  const key = (['home', 'draw', 'away'] as const)[outcome];
  if (!history || history.length < 2) return <View style={[s.chart, { height: H, justifyContent: 'center' }]}><Text style={[s.muted, { textAlign: 'center' }]}>The chart fills in as prices move.</Text></View>;
  const t0 = history[0].t, t1 = history[history.length - 1].t || t0 + 1;
  const x = (t: number) => ((t - t0) / Math.max(1, t1 - t0)) * w;
  const y = (p: number) => H - p * H;
  const pts = history.map((h) => `${x(h.t).toFixed(1)},${y(h[key]).toFixed(1)}`).join(' ');
  return (
    <View style={[s.chart, { height: H }]} onLayout={(e) => setW(e.nativeEvent.layout.width)}>
      {w > 0 && (
        <Svg width={w} height={H}>
          {[0.25, 0.5, 0.75].map((g) => <Line key={g} x1={0} x2={w} y1={y(g)} y2={y(g)} stroke="rgba(255,255,255,0.06)" strokeWidth={1} />)}
          {history.filter((h) => h.reason).map((h) => <Rect key={h.t} x={x(h.t) - 1} y={0} width={2} height={H} fill={HOLD} opacity={0.35} />)}
          <Polyline points={pts} fill="none" stroke={GOLD} strokeWidth={2} strokeLinejoin="round" />
        </Svg>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: ILOWA_COLORS.deepBlack },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: SP[4], paddingVertical: SP[3] },
  iconBtn: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
  headerTitle: { ...TYPE.h3, color: ILOWA_COLORS.textPrimary, fontWeight: '700' },
  livePill: { flexDirection: 'row', alignItems: 'center', gap: 3, backgroundColor: GOLD, borderRadius: RAD.pill, paddingHorizontal: SP[2], paddingVertical: 2 },
  livePillText: { ...TYPE.caption, color: ILOWA_COLORS.deepBlack, fontWeight: '800', letterSpacing: 0.8 },
  scroll: { flex: 1, paddingHorizontal: SP[4] },
  center: { paddingVertical: SP[12], alignItems: 'center' },
  muted: { ...TYPE.bodySm, color: ILOWA_COLORS.textMuted },

  chip: { ...GLASS.subtle, paddingHorizontal: SP[4], paddingVertical: SP[2], borderRadius: RAD.pill, flexDirection: 'row', gap: SP[2], alignItems: 'center' },
  chipOn: { backgroundColor: GOLD + '22', borderColor: GOLD + '55' },
  chipText: { ...TYPE.bodySm, color: ILOWA_COLORS.textMuted, fontWeight: '600' },
  chipTextOn: { color: GOLD },
  chipSub: { ...TYPE.caption, color: ILOWA_COLORS.textMuted },

  scoreRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: SP[3] },
  teams: { ...TYPE.h2, color: ILOWA_COLORS.textPrimary },
  v: { color: ILOWA_COLORS.textMuted, fontWeight: '400' },
  clock: { ...TYPE.h3, color: ILOWA_COLORS.textSecondary, fontVariant: ['tabular-nums'] },

  outcomes: { flexDirection: 'row', gap: SP[2] },
  outcome: { flex: 1, ...GLASS.card, padding: SP[3] },
  outcomeOn: { borderColor: GOLD + '66' },
  outcomeName: { ...TYPE.caption, color: ILOWA_COLORS.textMuted },
  outcomePct: { ...TYPE.h2, color: ILOWA_COLORS.textPrimary, fontVariant: ['tabular-nums'], marginTop: 2 },

  bigRow: { flexDirection: 'row', alignItems: 'baseline', gap: SP[3], marginTop: SP[5] },
  big: { ...TYPE.display, fontSize: 52, lineHeight: 58, color: ILOWA_COLORS.textPrimary, fontVariant: ['tabular-nums'] },
  bigLabel: { ...TYPE.body, color: ILOWA_COLORS.textSecondary },
  band: { ...TYPE.caption, color: ILOWA_COLORS.textMuted, marginTop: SP[1] },

  pause: { flexDirection: 'row', gap: SP[2], alignItems: 'center', marginTop: SP[3], padding: SP[3], borderRadius: RAD.md, backgroundColor: STATE.pending.bg, borderWidth: 1, borderColor: STATE.pending.border },
  pauseText: { ...TYPE.bodySm, color: HOLD, fontWeight: '600', flex: 1 },

  chart: { marginTop: SP[4], marginBottom: SP[2] },
  statsLine: { ...TYPE.caption, color: ILOWA_COLORS.textSecondary, fontVariant: ['tabular-nums'] },
  logRow: { flexDirection: 'row', gap: SP[3], paddingVertical: 6, borderTopWidth: 1, borderTopColor: 'rgba(255,255,255,0.05)' },
  logTime: { ...TYPE.caption, color: ILOWA_COLORS.textMuted, fontVariant: ['tabular-nums'], width: 40 },
  logText: { ...TYPE.caption, color: ILOWA_COLORS.textSecondary, flex: 1 },

  card: { ...GLASS.elevated, padding: SP[4], marginTop: SP[4] },
  cardTitle: { ...TYPE.h3, color: ILOWA_COLORS.textPrimary },
  sides: { flexDirection: 'row', gap: SP[2] },
  side: { flex: 1, borderRadius: RAD.md, paddingVertical: SP[3], alignItems: 'center' },
  sideOff: { backgroundColor: 'rgba(255,255,255,0.04)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.06)' },
  sideText: { ...TYPE.h3, color: ILOWA_COLORS.deepBlack, fontWeight: '800' },
  label: { ...TYPE.overline, color: ILOWA_COLORS.textMuted, marginTop: SP[4], marginBottom: SP[2], textTransform: 'uppercase' },
  pills: { flexDirection: 'row', gap: SP[2] },
  pill: { ...GLASS.subtle, paddingVertical: SP[2], paddingHorizontal: SP[3], borderRadius: RAD.sm, alignItems: 'center', minWidth: 56 },
  pillOn: { backgroundColor: GOLD + '22', borderColor: GOLD + '55' },
  pillText: { ...TYPE.bodySm, color: ILOWA_COLORS.textSecondary, fontWeight: '700' },
  pillTextOn: { color: GOLD },
  input: { ...TYPE.bodySm, color: ILOWA_COLORS.textPrimary, flex: 1, fontSize: 16, textAlign: 'center' },

  row: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 5 },
  rowK: { ...TYPE.bodySm, color: ILOWA_COLORS.textMuted },
  rowV: { ...TYPE.bodySm, color: ILOWA_COLORS.textPrimary, fontWeight: '700', fontVariant: ['tabular-nums'] },
  go: { marginTop: SP[4], backgroundColor: GOLD, borderRadius: RAD.md, paddingVertical: SP[3] + 2, alignItems: 'center' },
  goOff: { opacity: 0.35 },
  goText: { ...TYPE.h3, color: ILOWA_COLORS.deepBlack, fontWeight: '800' },
  goGhost: { marginTop: SP[3], ...GLASS.subtle, borderColor: GOLD + '44', borderRadius: RAD.md, paddingVertical: SP[3], alignItems: 'center' },
  goGhostText: { ...TYPE.bodySm, color: GOLD, fontWeight: '800' },
  err: { ...TYPE.bodySm, color: DOWN, marginTop: SP[2] },
  note: { ...TYPE.caption, color: ILOWA_COLORS.textMuted, marginTop: SP[3], lineHeight: 16 },
});
