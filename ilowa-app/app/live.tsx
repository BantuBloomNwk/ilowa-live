// Live: trade the match while it's on. Each outcome (home win, draw, away win) is priced at its live
// probability from TxLINE. Go long or short with up to 3x leverage, cash out any minute, and every position
// settles at 1 or 0 at the final whistle. Trading pauses on its own while a goal or VAR decision is being
// confirmed, so nobody can be liquidated by a goal that doesn't stand. See /live-line for the program.
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, ScrollView, StyleSheet, Pressable, ActivityIndicator } from 'react-native';
import { Linking, Platform } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { LinearGradient } from 'expo-linear-gradient';
import { ArrowLeft } from 'lucide-react-native';
import { ILOWA_COLORS } from '../theme/colors';
import { SP, RAD, TYPE } from '../theme/tokens';
import { ErrorBoundary } from '../components/ErrorBoundary';
import { RegionalBackdrop } from '../components/RegionalBackdrop';
import { safeBack } from '../lib/nav';
import { useMarketGate } from '../hooks/useMarketGate';
import { useRegion } from '../hooks/useRegion';
import { GeoBlockCard } from '../components/markets/GeoBlockCard';
import {
  LONG, PAUSE_REASON, explorerProgram, explorerTx, account, cashOut, faucet, kickoffLabel, liveMatches, liveStats, open, results as loadResults, teamsOf,
  type Account, type LiveMatch, type Stats,
} from '../lib/liveline/client';
import { clubOf, inkOn } from '../lib/liveline/clubs';
import {
  AccentContext, ClubBadge, Confirmed, ElderCall, ElderWatching, MARK, Metal, Moments, Press, Scoreboard, ScrubChart, Segmented, Tick, UP, DOWN, WISDOM,
  useReducedMotion, type Moment,
} from '../components/live/LiveParts';
import { MomentumStrip, TradeBubbles, sideColours } from '../components/live/MatchStory';
import { Pitch3D } from '../components/live/Pitch3D';
import { LiveChart } from '../components/live/LiveChart';
import { FullTime, GoalShow, type GoalInfo } from '../components/live/Spectacle';
import { ResultView, ResultsList } from '../components/live/Results';
import { MatchBar, PlayByPlay, PossibleBanner, PreMatch, StatsPanel, feedText, periodOf } from '../components/live/MatchPanels';

const INK = '#F1EEF7', MUTED = 'rgba(241,238,247,0.55)';
const pct = (p: number) => `${(p * 100).toFixed(1)}%`;
const usd = (n: number) => `$${n.toFixed(2)}`;
const usdMicro = (n: bigint) => `$${(Number(n) / 1e6).toFixed(2)}`;
const STAKES = [10, 20, 50, 100];

type LiveExtra = LiveMatch & { score?: { home: number; away: number }; event?: Moment; started?: boolean };

export default function LiveScreen() {
  return <ErrorBoundary><Inner /></ErrorBoundary>;
}

function Inner() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  // the same jurisdiction gate as Markets (owner and bypass wallets pass): Live is leveraged trading, so it
  // is never open where prediction markets aren't
  const gate = useMarketGate();
  const { elderColors, activeElder } = useRegion();
  const accent = elderColors?.primary || ILOWA_COLORS.gold;
  const reduced = useReducedMotion();

  const [matches, setMatches] = useState<LiveExtra[] | null>(null);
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
  const [following, setFollowing] = useState<number | null>(null);
  const [goalShow, setGoalShow] = useState<GoalInfo | null>(null);
  const [lastSig, setLastSig] = useState<{ sig: string; what: string } | null>(null);
  const openLink = (url: string) => { if (Platform.OS === 'web') window.open(url, '_blank', 'noopener'); else Linking.openURL(url); };
  const [tab, setTab] = useState<'live' | 'results'>('live');
  const [results, setResults] = useState<LiveMatch[] | null>(null);
  const [openResult, setOpenResult] = useState<LiveMatch | null>(null);
  useEffect(() => { if (tab === 'results') loadResults().then(setResults).catch(() => setResults([])); }, [tab]);
  const seenGoals = useRef<Set<string> | null>(null);
  // web alerts while the tab is in the background: goals, red cards and VAR decisions
  const [alerts, setAlerts] = useState(Platform.OS === 'web' && typeof Notification !== 'undefined' && Notification.permission === 'granted');
  const seenFeed = useRef<Set<string> | null>(null);
  const [confirmed, setConfirmed] = useState<{ text: string; tint: string } | null>(null);

  // live prices every 3s, the public match log every 10s
  useEffect(() => {
    let alive = true;
    const tick = async () => {
      try { const m = await liveMatches(); if (alive) { setMatches(m as LiveExtra[]); setFeedError(''); } }
      catch (e: any) { if (alive) setFeedError(e.message); }
    };
    tick();
    const t = setInterval(tick, 3000);
    return () => { alive = false; clearInterval(t); };
  }, []);
  useEffect(() => { let alive = true; const tick = async () => { const s = await liveStats(); if (alive && s) setStats(s); }; tick(); const t = setInterval(tick, 10000); return () => { alive = false; clearInterval(t); }; }, []);

  const match = useMemo(() => matches?.find((m) => m.fixtureId === fixtureId) ?? matches?.[0] ?? null, [matches, fixtureId]);
  // a goal that lands while the screen is open gets the full moment; goals from before you arrived don't replay
  useEffect(() => {
    if (!matches) return;
    const goals = matches.flatMap((m) => (m.timeline ?? []).filter((e) => e.kind === 'goal').map((e) => ({ id: `${m.fixtureId}:${e.at}`, m, e })));
    if (!seenGoals.current) { seenGoals.current = new Set(goals.map((g) => g.id)); return; }
    const fresh = goals.filter((g) => !seenGoals.current!.has(g.id));
    for (const g of fresh) seenGoals.current.add(g.id);
    const mine = fresh.find((g) => g.m.fixtureId === match?.fixtureId);
    if (mine && mine.e.side) setGoalShow({ side: mine.e.side, minute: mine.e.minute, player: mine.e.player });
    // background alerts
    const big = matches.flatMap((m) => (m.feed ?? []).filter((f) => ['goal', 'red_card', 'var_end'].includes(f.kind)).map((f) => ({ id: `${m.fixtureId}:${f.at}:${f.kind}`, m, f })));
    if (!seenFeed.current) { seenFeed.current = new Set(big.map((b) => b.id)); return; }
    for (const b of big) {
      if (seenFeed.current.has(b.id)) continue;
      seenFeed.current.add(b.id);
      if (alerts && typeof document !== 'undefined' && document.hidden) {
        const [h, a] = teamsOf(b.m);
        try { new Notification(`${h} ${b.m.score?.home ?? ''}-${b.m.score?.away ?? ''} ${a}`, { body: feedText(b.f, h, a), tag: b.id, icon: '/icon-192.png' }); } catch { /* not allowed */ }
      }
    }
  }, [matches]);

  // balances and the open position every 6s, and straight after any action
  const refresh = useCallback(async () => {
    try { setAcct(await account(match?.fixtureId, outcome)); } catch { /* shown as dashes */ }
  }, [match?.fixtureId, outcome]);
  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;
  useEffect(() => { refresh(); const t = setInterval(() => refreshRef.current(), 6000); return () => clearInterval(t); }, [refresh]);

  const act = async (kind: 'open' | 'out' | 'faucet', fn: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(kind); setMsg(''); setConfirmed(null);
    try { await fn(); } catch (e: any) { setMsg(e.message); }
    setBusy('');
    await refresh();
  };

  const shell = (children: React.ReactNode) => <Shell insets={insets} onBack={() => safeBack(router)}><AccentContext.Provider value={accent}>{children}</AccentContext.Provider></Shell>;
  if (gate.loading) return shell(<View style={s.center}><ActivityIndicator color={accent} /></View>);
  if (gate.blocked) return shell(<GeoBlockCard country={gate.country} accent={accent} />);
  if (!matches) return shell(<View style={s.center}>{feedError ? <Text style={s.muted}>{feedError}</Text> : <ActivityIndicator color={accent} />}</View>);
  if (!match) return shell(<Text style={[s.muted, { textAlign: 'center', marginTop: SP[8] }]}>No matches open right now.</Text>);

  const [home, away] = teamsOf(match);
  const names = [`${home} win`, 'Draw', `${away} win`];
  const codes = [clubOf(home).code, 'DRAW', clubOf(away).code];
  const reason = match.reason ?? 0;
  const paused = reason > 0;
  const varOpen = reason === 3;
  const final = match.final;
  const upcoming = !final && !!match.kickoff && match.kickoff > Date.now();
  const inPlay = !final && !upcoming && (!!match.started || (match.clock ?? 0) > 0);
  const period = periodOf(match.match, match.clock ?? 0, !!final);
  const status = final ? 'FULL TIME' : upcoming ? kickoffLabel(match.kickoff!) : period === 'HT' ? 'HALF-TIME' : inPlay ? `${Math.floor((match.clock ?? 0) / 60)}'` : 'KICKOFF SOON';
  const score = final ? { home: final.home, away: final.away } : inPlay ? (match.score ?? { home: 0, away: 0 }) : null;

  const band = match.prices?.[String(outcome)];
  const entry = band ? (side === LONG ? band.high : band.low) : 0;
  const perUnitRisk = side === LONG ? entry : 1 - entry;
  const units = band && perUnitRisk > 0 ? (stake * lev) / perUnitRisk : 0;
  const winIf = side === LONG ? units * (1 - entry) : units * entry;


  const key = (['home', 'draw', 'away'] as const)[outcome];
  const points = (match.history ?? []).map((h) => ({ t: h.t, clock: h.clock, v: h[key], paused: !!h.reason }));
  const elderLine = activeElder?.wisdom?.length ? activeElder.wisdom[match.fixtureId % activeElder.wisdom.length] : '';
  const sideTint = side === LONG ? UP : DOWN;
  const kit = sideColours(home, away);
  const lineColours: [string, string, string] = [kit.home, '#A9A2BE', kit.away];
  const goals = (match.timeline ?? []).filter((e) => e.kind === 'goal' && e.side).map((e) => ({ side: e.side as 'home' | 'away', minute: e.minute, player: e.player }));
  const mine = acct?.positions ?? [];
  const chartEntry = mine[outcome] ? { price: mine[outcome]!.entry / 1e6, long: mine[outcome]!.side === LONG } : null;
  const toKick = upcoming ? match.kickoff! - Date.now() : 0;
  const kickNote = upcoming ? `Kickoff in ${Math.floor(toKick / 3600e3) ? `${Math.floor(toKick / 3600e3)}h ` : ''}${Math.floor((toKick % 3600e3) / 60e3)}m. Prices move most once the match starts.` : '';
  const canTrade = !!band && !paused && !final && !busy;

  const tabs = (
    <View style={s.tabs}>
      {(['live', 'results'] as const).map((k) => (
        <Press key={k} onPress={() => { setTab(k); setOpenResult(null); }} label={k === 'live' ? 'Live and upcoming' : 'Results'}>
          <View style={[s.tab, tab === k && { backgroundColor: accent + '26', borderColor: accent + 'AA' }]}><Text style={[s.tabText, tab === k && { color: INK }]}>{k === 'live' ? 'Live & upcoming' : 'Results'}</Text></View>
        </Press>
      ))}
    </View>
  );
  if (tab === 'results') return shell(
    <>
      {tabs}
      {openResult ? (
        <>
          <Press onPress={() => setOpenResult(null)} label="Back to results"><Text style={s.backLink}>‹ All results</Text></Press>
          <ResultView m={openResult} reduced={reduced} elderName={activeElder?.name} />
        </>
      ) : <ResultsList results={results} onOpen={setOpenResult} />}
    </>
  );
  // a match that has just finished shows its result in full instead of vanishing
  if (final) return shell(
    <>
      {tabs}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: SP[2], paddingRight: SP[4] }} style={{ marginBottom: SP[3] }}>
        {matches.map((m) => { const [h, a] = teamsOf(m); const on = m.fixtureId === match.fixtureId; return (
          <Press key={m.fixtureId} onPress={() => { setFixtureId(m.fixtureId); setMsg(''); }} label={`${h} v ${a}`}>
            <View style={[s.chip, on && { borderColor: accent + 'AA', backgroundColor: accent + '1F' }]}><ClubBadge name={h} size={26} /><Text style={[s.chipText, on && { color: INK }]}>{clubOf(h).code} v {clubOf(a).code}</Text><ClubBadge name={a} size={26} /><Text style={s.chipTag}>{m.final ? 'FT' : m.started ? 'LIVE' : ''}</Text></View>
          </Press>
        ); })}
      </ScrollView>
      <Scoreboard home={home} away={away} score={score} status={status} live={false} reduced={reduced} />
      <ResultView m={match} reduced={reduced} elderName={activeElder?.name} />
      <GoalShow goal={goalShow} home={home} away={away} score={score} onDone={() => setGoalShow(null)} reduced={reduced} />
    </>
  );

  return shell(
    <>
      {tabs}
      {/* the matches */}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: SP[2], paddingRight: SP[4] }} style={{ marginBottom: SP[3] }}>
        {matches.map((m) => {
          const [h, a] = teamsOf(m);
          const on = m.fixtureId === match.fixtureId;
          const isLive = !m.final && !!m.kickoff && m.kickoff <= Date.now();
          const tag = m.final ? 'FT' : isLive ? 'LIVE' : m.kickoff ? new Date(m.kickoff).toLocaleDateString(undefined, { weekday: 'short' }) : '';
          return (
            <Press key={m.fixtureId} onPress={() => { setFixtureId(m.fixtureId); setMsg(''); }} label={`${h} v ${a}`}>
              <View style={[s.chip, on && { borderColor: accent + 'AA', backgroundColor: accent + '1F' }]}>
                <ClubBadge name={h} size={26} />
                <Text style={[s.chipText, on && { color: INK }]}>{clubOf(h).code} v {clubOf(a).code}</Text>
                <ClubBadge name={a} size={26} />
                <Text style={[s.chipTag, isLive && { color: DOWN }]}>{tag}</Text>
              </View>
            </Press>
          );
        })}
      </ScrollView>

      <Scoreboard home={home} away={away} score={score} status={status} live={inPlay} reduced={reduced} />
      {(inPlay || final) && (
        <MatchBar competition={match.competition} period={period} added={match.match?.added ?? null} stats={match.stats ?? null}
          last={[...(match.feed ?? [])].reverse().find((f) => ['goal', 'yellow_card', 'red_card', 'substitution', 'var', 'var_end'].includes(f.kind)) ?? null} home={home} away={away} />
      )}
      {inPlay && <PossibleBanner possible={match.match?.possible} home={home} away={away} reduced={reduced} />}
      {inPlay && Platform.OS === 'web' && typeof Notification !== 'undefined' && !alerts && Notification.permission !== 'denied' && (
        <Press onPress={() => Notification.requestPermission().then((p) => setAlerts(p === 'granted'))} label="Alert me of goals, red cards and VAR decisions">
          <Text style={s.alertLink}>Alert me of goals, red cards and VAR decisions when I'm on another tab</Text>
        </Press>
      )}
      {upcoming && <PreMatch kickoff={match.kickoff} weather={match.match?.weather} pitch={match.match?.pitch} lineups={match.lineups ?? null} home={home} away={away} />}
      {/* the scorers, under each side; tap one to watch it again */}
      {goals.length > 0 && !final && (
        <View style={s.scorers}>
          {(['home', 'away'] as const).map((sd) => (
            <View key={sd} style={[s.scorerCol, sd === 'away' && { alignItems: 'flex-end' }]}>
              {goals.filter((g) => g.side === sd).map((g, i) => (
                <Press key={i} onPress={() => setGoalShow({ side: sd, minute: g.minute, player: g.player })} label={`Replay the ${g.minute}' goal`}>
                  <Text style={s.scorer}>{g.player ? `${g.player.number}  ${g.player.name}` : 'Goal'}  {g.minute}'</Text>
                </Press>
              ))}
            </View>
          ))}
        </View>
      )}
      {!!activeElder && match.elder ? (
        <ElderCall name={activeElder.name} region={activeElder.regionLabel} line={elderLine} avatar={activeElder.avatar} accent={accent}
          pick={match.elder.outcome === 1 ? 'Draw' : `${match.elder.outcome === 0 ? home : away} to win`} probability={match.elder.probability}
          now={match.prices?.[String(match.elder.outcome)]?.price ?? null} closing={match.closing?.[String(match.elder.outcome)] ?? null}
          settled={!!final} right={match.result === match.elder.outcome} following={following === match.fixtureId}
          onFollow={() => { setOutcome(match.elder!.outcome); setSide(LONG); setFollowing(match.fixtureId); setMsg(''); }} />
      ) : !!activeElder && !!elderLine && (
        <ElderWatching name={activeElder.name} region={activeElder.regionLabel} line={elderLine} avatar={activeElder.avatar} accent={accent} />
      )}

      {final && !match.prices ? null : (
        <>
          {/* the three outcomes */}
          <View style={s.outcomes}>
            {names.map((n, i) => {
              const p = match.prices?.[String(i)];
              const on = i === outcome;
              return (
                <View key={n} style={{ flex: 1 }}>
                  <Press onPress={() => { setOutcome(i); setMsg(''); }} label={n}>
                    <Metal accent={accent} selected={on} style={s.outcome as any}>
                      <Text style={[s.outcomeCode, on && { color: accent }]}>{codes[i]}</Text>
                      {p ? <Tick value={p.price} text={pct(p.price)} style={s.outcomePct} reduced={reduced} /> : <Text style={s.outcomePct}>–</Text>}
                    </Metal>
                  </Press>
                </View>
              );
            })}
          </View>

          {band && (
            <View style={s.priceRow}>
              <Tick value={band.price} text={pct(band.price)} style={s.big} reduced={reduced} />
              <View style={{ flex: 1 }}>
                <Text style={s.bigLabel}>{names[outcome]}</Text>
                <Text style={s.band}>Buy {pct(band.high)}  ·  Sell {pct(band.low)}</Text>
              </View>
            </View>
          )}

          {/* the line, with the match's moments drawn over it */}
          <Metal style={{ marginTop: SP[4], padding: SP[3], paddingTop: SP[1], borderRadius: 18 } as any} interactive={false}>
            <LiveChart history={match.history ?? []} colours={lineColours} names={names} codes={codes} selected={outcome} onSelect={(i) => { setOutcome(i); setMsg(''); }}
              trades={(stats?.recent ?? []).filter((r) => r.fixtureId === match.fixtureId)} mine={chartEntry} frozen={paused}
              marks={(match.timeline ?? []).filter((e) => ['goal', 'yellow_card', 'red_card', 'var', 'substitution'].includes(e.kind))}
              onGoalTap={(m) => m.side && setGoalShow({ side: m.side, minute: m.minute, player: m.player })} />
            <TradeBubbles recent={stats?.recent ?? []} fixtureId={match.fixtureId} names={codes} reduced={reduced} />
            <Moments event={match.event ?? null} varOpen={varOpen} home={home} away={away} reduced={reduced} />
          </Metal>
          <View style={s.chartFoot}>
            <Text style={[s.foot, { flex: 1 }]}>{paused && !varOpen ? `Paused: ${PAUSE_REASON[reason]}` : kickNote || 'Drag along the line to read any minute'}</Text>
            {stats && stats.trades > 0 && <Text style={s.foot}>{stats.traders} trading  ·  {stats.trades} {stats.trades === 1 ? "trade" : "trades"}</Text>}
          </View>

          {/* the story under the price: who is pushing, and where the ball is right now */}
          <Pitch3D lineups={match.lineups ?? null} phase={paused ? null : match.phase ?? null} home={home} away={away} live={inPlay} paused={paused ? PAUSE_REASON[reason].toLowerCase() : undefined} reduced={reduced} />
          <MomentumStrip momentum={match.momentum ?? []} minute={Math.floor((match.clock ?? 0) / 60)} home={home} away={away} reduced={reduced} />
          <StatsPanel stats={match.stats ?? null} home={home} away={away} />
          <PlayByPlay feed={match.feed} home={home} away={away} />

          {/* the ticket */}
          <Metal accent={accent} style={s.ticket as any}>
            <Segmented options={['Long', 'Short']} index={side} onChange={setSide} tint={[UP, DOWN]} reduced={reduced} />
            <Text style={s.label}>Stake</Text>
            <Segmented options={STAKES.map((v) => `$${v}`)} index={Math.max(0, STAKES.indexOf(stake))} onChange={(i) => setStake(STAKES[i])} tint={accent} reduced={reduced} />
            <Text style={s.label}>Leverage</Text>
            <Segmented options={['1x', '2x', '3x']} index={lev - 1} onChange={(i) => setLev(i + 1)} tint={accent} reduced={reduced} />

            <View style={s.rows}>
              <Row k="Entry" v={band ? pct(entry) : '–'} />
              <Row k="Units" v={units.toFixed(1)} />
              <Row k="If you're right at full time" v={`+${usd(winIf)}`} color={UP} />
              <Row k="Most you can lose" v={usd(stake)} />
            </View>

            <Press disabled={!canTrade} label={`Open ${side === LONG ? 'long' : 'short'}`}
              onPress={() => act('open', async () => {
                const sig = await open({
                  fixtureId: match.fixtureId, outcome, side, leverage: lev, stake: BigInt(stake * 1e6),
                  size: BigInt(Math.floor(units * 1e6)), balance: acct?.balance ?? 0n, wallet: acct?.wallet ?? 0n,
                });
                if (typeof sig === 'string') setLastSig({ sig, what: 'Your trade' });
                setConfirmed({ tint: sideTint, text: `You're ${side === LONG ? 'long' : 'short'} ${codes[outcome] === 'DRAW' ? 'the draw' : codes[outcome]}: ${units.toFixed(1)} units at ${pct(entry)}, $${stake} at ${lev}x. It's on the line above and in your positions below.` });
              })}
              style={s.cta}>
              <LinearGradient colors={[sideTint, sideTint + 'C8']} style={StyleSheet.absoluteFill} />
              <LinearGradient colors={['rgba(255,255,255,0.3)', 'rgba(255,255,255,0)']} locations={[0, 0.55]} style={StyleSheet.absoluteFill} />
              <Text style={[s.ctaText, { color: inkOn(sideTint) }]}>
                {busy === 'open' ? 'Opening…' : varOpen ? 'Waiting for VAR' : paused ? 'Paused' : `${side === LONG ? 'Long' : 'Short'} ${codes[outcome] === 'DRAW' ? 'the draw' : codes[outcome]}  ·  $${stake} at ${lev}x`}
              </Text>
            </Press>
            {!!msg && <Text style={s.err}>{msg}</Text>}
            {confirmed && <Confirmed text={confirmed.text} tint={confirmed.tint} reduced={reduced} />}
            {lastSig && (
              <Press onPress={() => openLink(explorerTx(lastSig.sig))} label={`${lastSig.what} on Solana Explorer`}>
                <View style={s.proof}><View style={s.proofDot} /><Text style={s.proofText}>{lastSig.what} is on Solana: {lastSig.sig.slice(0, 6)}…{lastSig.sig.slice(-4)}</Text><Text style={s.proofGo}>View  ›</Text></View>
              </Press>
            )}
            <Text style={s.note}>Cash out any minute. Below 40% of your stake, anyone can close you out, but never while play is under review.</Text>
          </Metal>
        </>
      )}

      {/* your positions on this match */}
      {mine.some(Boolean) && (
        <View style={{ marginTop: SP[5] }}>
          <Text style={s.overline}>YOUR POSITIONS</Text>
          {mine.map((p, i) => {
            if (!p) return null;
            const b = match.prices?.[String(i)];
            const exit = final ? (match.result === i ? 1 : 0) : b ? (p.side === LONG ? b.low : b.high) : p.entry / 1e6;
            const gain = (Number(p.size) / 1e6) * (exit - p.entry / 1e6) * (p.side === LONG ? 1 : -1);
            const tint = gain >= 0 ? UP : DOWN;
            return (
              <Press key={i} onPress={() => setOutcome(i)} label={`Your ${p.side === LONG ? 'long' : 'short'} on ${names[i]}`}>
                <Metal accent={tint} selected={i === outcome} style={s.card as any}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                    <Text style={s.cardTitle}>{p.side === LONG ? 'Long' : 'Short'} {codes[i] === 'DRAW' ? 'the draw' : codes[i]}</Text>
                    <Tick value={gain} text={`${gain >= 0 ? '+' : '−'}${usd(Math.abs(gain))}`} style={[s.pnl, { color: tint }]} reduced={reduced} />
                  </View>
                  <Text style={s.muted}>{(Number(p.size) / 1e6).toFixed(1)} units from {pct(p.entry / 1e6)}  ·  {final ? 'settles at' : 'cash out at'} {pct(exit)}</Text>
                  {(() => {
                    const line = match.closing?.[String(i)];
                    if (line == null) return upcoming ? <Text style={s.clvNote}>Your line vs the kickoff line shows once the match starts.</Text> : null;
                    const pts = ((p.side === LONG ? line - p.entry / 1e6 : p.entry / 1e6 - line) * 100);
                    return <Text style={[s.clvNote, { color: pts >= 0 ? UP : DOWN }]}>{pts >= 0 ? 'Beat' : 'Behind'} the kickoff line by {Math.abs(pts).toFixed(1)} points (kickoff {pct(line)})</Text>;
                  })()}
                  <Press disabled={(paused && !final) || !!busy} onPress={() => act('out', async () => { const sig = await cashOut(match.fixtureId, i, !!final); if (typeof sig === 'string') setLastSig({ sig, what: final ? 'Your claim' : 'Your cash-out' }); })} style={s.ghost} label="Cash out">
                    <Text style={[s.ghostText, { color: accent }]}>{busy === 'out' ? 'Cashing out…' : final ? 'Claim' : `Cash out ${gain >= 0 ? '+' : '−'}${usd(Math.abs(gain))}`}</Text>
                  </Press>
                </Metal>
              </Press>
            );
          })}
        </View>
      )}

      {/* who beat the kickoff line on this match */}
      {stats?.clv && (() => {
        const rows = stats.clv.filter((r) => r.fixtureId === match.fixtureId).slice(0, 5);
        if (!rows.length) return null;
        return (
          <View style={s.log}>
            <Text style={s.overline}>BEAT THE KICKOFF LINE</Text>
            <Text style={[s.note, { marginTop: 2, marginBottom: SP[2] }]}>Average points each trader bought better (or worse) than the price at kickoff. The same closing-line test Ilowa's Elders are graded on.</Text>
            {rows.map((r, k) => (
              <View key={r.who} style={s.logRow}>
                <Text style={s.logTime}>{k + 1}</Text>
                <Text style={[s.logText, { flex: 1 }]}>{r.who}…  ·  {r.trades} {r.trades === 1 ? 'trade' : 'trades'}</Text>
                <Text style={[s.logText, { flex: 0, color: r.points >= 0 ? UP : DOWN, fontWeight: '700' }]}>{r.points >= 0 ? '+' : ''}{r.points.toFixed(1)}</Text>
              </View>
            ))}
          </View>
        );
      })()}

      {/* the public match log */}
      {stats && (() => {
        const rows = [
          ...stats.recent.filter((r) => r.fixtureId === match.fixtureId).map((r) => ({ t: r.t, key: r.sig + r.kind, sig: r.sig as string | null, pause: false, up: r.kind === 'open' ? r.side === LONG : null, text: `${r.who}…  ${r.kind === 'open' ? (r.side === LONG ? 'long' : 'short') : r.kind === 'claim' ? 'claimed' : r.kind === 'liquidated' ? 'closed out' : 'cashed out'}  ${codes[r.outcome]}  ·  ${r.size.toFixed(1)} @ ${pct(r.price)}${r.practice ? '  ·  practice' : ''}` })),
          ...stats.pauses.filter((p) => p.fixtureId === match.fixtureId).map((p) => ({ t: p.t, key: 'p' + p.t, sig: null as string | null, pause: true, up: null as boolean | null, text: `${p.minute}'  Paused: ${PAUSE_REASON[p.reason]}` })),
        ].sort((a, b) => b.t - a.t).slice(0, 12);
        if (!rows.length) return null;
        return (
          <View style={s.log}>
            <Text style={s.overline}>MATCH LOG</Text>
            <Text style={[s.note, { marginTop: 2, marginBottom: SP[2] }]}>Every trade here is read back from the Live program on Solana. Trades marked practice come from Ilowa's own test traders, on devnet test dollars.</Text>
            {rows.map((r) => {
              const row = (
                <View style={s.logRow}>
                  <Text style={s.logTime}>{new Date(r.t).toISOString().slice(11, 16)}</Text>
                  <View style={[s.logDot, { backgroundColor: r.pause ? WISDOM : r.up == null ? MUTED : r.up ? UP : DOWN }]} />
                  <Text style={[s.logText, r.pause && { color: '#C9B8FF' }]} numberOfLines={1}>{r.text}</Text>
                  {!!r.sig && <Text style={s.proofGo}>›</Text>}
                </View>
              );
              return r.sig ? <Press key={r.key} onPress={() => openLink(explorerTx(r.sig!))} label={`${r.text}, on Solana Explorer`}>{row}</Press> : <View key={r.key}>{row}</View>;
            })}
            <Press onPress={() => openLink(explorerProgram())} label="The Live program on Solana Explorer">
              <Text style={[s.proofText, { marginTop: SP[3], textDecorationLine: 'underline' }]}>Every price, pause and trade on the Live program  ›</Text>
            </Press>
          </View>
        );
      })()}

      {/* test dollars */}
      <View style={s.wallet}>
        <View style={{ flex: 1 }}>
          <Text style={s.overline}>TEST DOLLARS</Text>
          <Text style={s.walletLine}>{acct ? usdMicro(acct.balance) : '–'} in Live  ·  {acct ? usdMicro(acct.wallet) : '–'} on this device</Text>
        </View>
        <Press disabled={!!busy} onPress={() => act('faucet', () => faucet())} style={s.ghostSmall} label="Get 100 test dollars">
          <Text style={[s.ghostText, { color: accent }]}>{busy === 'faucet' ? 'Sending…' : '+ $100'}</Text>
        </Press>
      </View>
      <Text style={[s.note, { textAlign: 'center' }]}>Devnet test money. Your trading key stays on this device, so trades need no wallet popup.</Text>
      <GoalShow goal={goalShow} home={home} away={away} score={score} onDone={() => setGoalShow(null)} reduced={reduced} />
    </>
  );
}

function Shell({ children, insets, onBack }: { children: React.ReactNode; insets: { top: number; bottom: number }; onBack: () => void }) {
  return (
    <View style={[s.root, { paddingTop: insets.top }]}>
      <RegionalBackdrop />
      <View style={s.header}>
        <Pressable onPress={onBack} style={s.iconBtn} hitSlop={8} accessibilityLabel="Back"><ArrowLeft size={22} color={INK} /></Pressable>
        <Text style={s.headerTitle}>Live</Text>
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

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: ILOWA_COLORS.cosmicPurple },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: SP[4], paddingVertical: SP[3] },
  iconBtn: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
  headerTitle: { ...TYPE.h3, color: INK, fontWeight: '700', letterSpacing: 0.4 },
  scroll: { flex: 1, paddingHorizontal: SP[4] },
  center: { paddingVertical: SP[12], alignItems: 'center' },
  muted: { ...TYPE.bodySm, color: MUTED },

  chip: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingLeft: 6, paddingRight: SP[3], paddingVertical: 6, borderRadius: RAD.pill, borderWidth: 1, borderColor: 'rgba(255,255,255,0.08)', backgroundColor: 'rgba(14,11,26,0.7)' },
  chipText: { fontFamily: 'Sora', fontWeight: '700', fontSize: 12, letterSpacing: 0.4, color: MUTED },
  chipTag: { ...TYPE.caption, color: MUTED, marginLeft: 2 },

  outcomes: { flexDirection: 'row', gap: SP[2], marginTop: SP[5] },
  outcome: { paddingVertical: SP[3], paddingHorizontal: SP[3] },
  outcomeCode: { fontFamily: 'Sora', fontWeight: '700', fontSize: 11, letterSpacing: 1.2, color: MUTED },
  outcomePct: { fontFamily: 'Sora', fontWeight: '700', fontSize: 20, color: INK, fontVariant: ['tabular-nums'], marginTop: 2 },

  priceRow: { flexDirection: 'row', alignItems: 'center', gap: SP[3], marginTop: SP[5] },
  big: { fontFamily: 'Sora', fontWeight: '800', fontSize: 48, lineHeight: 54, letterSpacing: -1.5, color: INK, fontVariant: ['tabular-nums'] },
  bigLabel: { ...TYPE.body, color: INK, fontWeight: '600' },
  band: { ...TYPE.caption, color: MUTED, fontVariant: ['tabular-nums'], marginTop: 2 },

  chartFoot: { flexDirection: 'row', justifyContent: 'space-between', marginTop: SP[1] },
  foot: { ...TYPE.caption, color: MUTED, fontVariant: ['tabular-nums'] },

  ticket: { padding: SP[4], marginTop: SP[5] },
  label: { ...TYPE.overline, color: MUTED, marginTop: SP[4], marginBottom: SP[2] },
  rows: { marginTop: SP[4], paddingTop: SP[2], borderTopWidth: 1, borderTopColor: 'rgba(255,255,255,0.06)' },
  row: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 5 },
  rowK: { ...TYPE.bodySm, color: MUTED },
  rowV: { ...TYPE.bodySm, color: INK, fontWeight: '700', fontVariant: ['tabular-nums'] },
  cta: { marginTop: SP[4], borderRadius: RAD.md, paddingVertical: SP[4], alignItems: 'center', overflow: 'hidden' },
  ctaText: { fontFamily: 'Sora', fontWeight: '800', fontSize: 15, letterSpacing: 0.3 },
  err: { ...TYPE.bodySm, color: DOWN, marginTop: SP[2] },
  note: { ...TYPE.caption, color: MUTED, marginTop: SP[3], lineHeight: 16 },

  card: { padding: SP[4], marginTop: SP[4] },
  cardTitle: { ...TYPE.h3, color: INK },
  pnlRow: { flexDirection: 'row', alignItems: 'baseline', gap: SP[3], marginVertical: SP[2] },
  pnl: { fontFamily: 'Sora', fontWeight: '800', fontSize: 30, fontVariant: ['tabular-nums'] },
  ghost: { marginTop: SP[3], borderRadius: RAD.md, paddingVertical: SP[3], alignItems: 'center', borderWidth: 1, borderColor: 'rgba(255,255,255,0.14)', backgroundColor: 'rgba(255,255,255,0.04)' },
  ghostSmall: { borderRadius: RAD.pill, paddingVertical: SP[2], paddingHorizontal: SP[4], borderWidth: 1, borderColor: 'rgba(255,255,255,0.14)', backgroundColor: 'rgba(255,255,255,0.04)' },
  ghostText: { fontFamily: 'Sora', fontWeight: '700', fontSize: 14 },

  log: { marginTop: SP[6] },
  overline: { ...TYPE.overline, color: MUTED },
  logRow: { flexDirection: 'row', alignItems: 'center', gap: SP[2], paddingVertical: 6 },
  logTime: { ...TYPE.caption, color: MUTED, fontVariant: ['tabular-nums'], width: 38 },
  logDot: { width: 6, height: 6, borderRadius: 3 },
  logText: { ...TYPE.caption, color: 'rgba(241,238,247,0.85)', flex: 1 },
  tabs: { flexDirection: 'row', gap: SP[2], marginBottom: SP[3] },
  tab: { paddingHorizontal: SP[4], paddingVertical: SP[2], borderRadius: 999, borderWidth: 1, borderColor: 'rgba(255,255,255,0.14)' },
  tabText: { ...TYPE.bodySm, color: MUTED, fontWeight: '700' },
  backLink: { ...TYPE.bodySm, color: INK, fontWeight: '700', marginBottom: SP[3] },
  proof: { flexDirection: 'row', alignItems: 'center', gap: SP[2], marginTop: SP[3], paddingVertical: SP[2], paddingHorizontal: SP[3], borderRadius: 999, backgroundColor: 'rgba(43,182,115,0.12)', borderWidth: 1, borderColor: 'rgba(43,182,115,0.45)' },
  proofDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: '#2BB673' },
  proofText: { ...TYPE.caption, color: 'rgba(241,238,247,0.9)', fontWeight: '700', flex: 1 },
  proofGo: { ...TYPE.caption, color: '#7FE3B0', fontWeight: '800' },
  alertLink: { ...TYPE.caption, color: 'rgba(241,238,247,0.75)', textDecorationLine: 'underline', textAlign: 'center', marginTop: SP[2] },
  scorers: { flexDirection: 'row', justifyContent: 'space-between', marginTop: SP[2], paddingHorizontal: SP[2] },
  scorerCol: { flex: 1, gap: 2 },
  scorer: { ...TYPE.caption, color: 'rgba(241,238,247,0.85)', fontWeight: '600' },
  clvNote: { ...TYPE.caption, color: MUTED, marginTop: 4 },

  wallet: { flexDirection: 'row', alignItems: 'center', gap: SP[3], marginTop: SP[6], paddingTop: SP[4], borderTopWidth: 1, borderTopColor: 'rgba(255,255,255,0.06)' },
  walletLine: { ...TYPE.bodySm, color: INK, marginTop: 2, fontVariant: ['tabular-nums'] },
});
