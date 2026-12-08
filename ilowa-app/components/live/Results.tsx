// Results: every finished match, kept by the keeper. The list shows crests, score, date and scorers; a result opens
// the full-time card (Replay, Share to your story), the price chart as it moved, momentum, stats and play-by-play.
// A match that has just finished in the Live tab uses the same view, so nothing vanishes at the whistle.
import React, { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { RAD, SP, TYPE } from '../../theme/tokens';
import { clubOf } from '../../lib/liveline/clubs';
import { explorerProgram, explorerTx, type LiveMatch } from '../../lib/liveline/client';
import { Linking, Platform } from 'react-native';
import { ClubBadge, Metal, UP, DOWN } from './LiveParts';
import { LiveChart } from './LiveChart';
import { MomentumStrip, sideColours } from './MatchStory';
import { PlayByPlay, StatsPanel } from './MatchPanels';
import { FullTime } from './Spectacle';

const INK = '#F1EEF7';
const MUTED = 'rgba(241,238,247,0.55)';

const teams = (m: LiveMatch) => [m.home ?? 'Home', m.away ?? 'Away'] as const;
const goalsOf = (m: LiveMatch) => (m.timeline ?? []).filter((e) => e.kind === 'goal' && e.side).map((e) => ({ side: e.side as 'home' | 'away', minute: e.minute, player: e.player }));
const dateOf = (ms?: number) => (ms ? new Date(ms).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' }) : '');

export function ResultsList({ results, onOpen }: { results: LiveMatch[] | null; onOpen: (m: LiveMatch) => void }) {
  if (!results) return <Text style={[st.muted, { textAlign: 'center', marginTop: SP[6] }]}>Loading results…</Text>;
  if (!results.length) return <Text style={[st.muted, { textAlign: 'center', marginTop: SP[6] }]}>Finished matches land here at the final whistle.</Text>;
  return (
    <View style={{ gap: SP[3] }}>
      {results.map((m) => {
        const [h, a] = teams(m), f = m.final!;
        const g = goalsOf(m);
        const win = f.home > f.away ? 'home' : f.away > f.home ? 'away' : null;
        return (
          <Pressable key={m.fixtureId} onPress={() => onOpen(m)} accessibilityRole="button" accessibilityLabel={`${h} ${f.home} ${a} ${f.away}. Open the result`}>
          <Metal style={st.card}>
            <Text style={st.meta}>{dateOf(m.kickoff)}  ·  {m.competition ?? 'Premier League'}  ·  FT</Text>
            <View style={st.row}>
              <View style={st.side}><ClubBadge name={h} size={40} /><Text style={[st.team, win === 'home' && { color: INK }]} numberOfLines={1}>{h}</Text></View>
              <Text style={st.score}>{f.home} - {f.away}</Text>
              <View style={[st.side, { alignItems: 'flex-end' }]}><ClubBadge name={a} size={40} /><Text style={[st.team, win === 'away' && { color: INK }, { textAlign: 'right' }]} numberOfLines={1}>{a}</Text></View>
            </View>
            {g.length > 0 && (
              <View style={st.row}>
                {(['home', 'away'] as const).map((sd) => (
                  <View key={sd} style={[{ flex: 1 }, sd === 'away' && { alignItems: 'flex-end' }]}>
                    {g.filter((x) => x.side === sd).map((x, i) => <Text key={i} style={st.scorer} numberOfLines={1}>{x.player ? `${x.player.number} ${x.player.name}` : 'Goal'} {x.minute}'</Text>)}
                  </View>
                ))}
              </View>
            )}
            <Text style={st.open}>Watch and share the story  ›</Text>
          </Metal>
          </Pressable>
        );
      })}
    </View>
  );
}

export function ResultView({ m, reduced, elderName }: { m: LiveMatch; reduced?: boolean; elderName?: string }) {
  const [h, a] = teams(m), f = m.final!;
  const res = m.result ?? (f.home > f.away ? 0 : f.away > f.home ? 2 : 1);
  const [outcome, setOutcome] = useState(res);
  const key = (['home', 'draw', 'away'] as const)[res];
  const hist = m.history ?? [], step = Math.max(1, Math.ceil(hist.length / 120));
  const line = hist.filter((_, i) => i % step === 0).map((p) => p[key]).concat([1]);
  const names = [`${h} win`, 'Draw', `${a} win`], codes = [clubOf(h).code, 'DRAW', clubOf(a).code];
  const kit = sideColours(h, a);
  const e = m.elder;
  return (
    <View>
      <FullTime home={h} away={a} score={{ home: f.home, away: f.away }} scorers={goalsOf(m)} reduced={reduced} line={line} lineLabel={names[res]} />
      <Pressable onPress={() => { const u = m.settleSig ? explorerTx(m.settleSig) : explorerProgram(); if (Platform.OS === 'web') window.open(u, '_blank', 'noopener'); else Linking.openURL(u); }}
        accessibilityRole="link" accessibilityLabel="Verify the settlement on Solana Explorer" style={st.verify}>
        <View style={st.verifyDot} />
        <Text style={st.verifyText}>{m.settleSig ? `Settled on Solana: ${m.settleSig.slice(0, 6)}…${m.settleSig.slice(-4)}` : 'Settled on the Live program on Solana'}</Text>
        <Text style={st.verifyGo}>Verify  ›</Text>
      </Pressable>
      {e && (
        <Metal style={st.elder}>
          <Text style={st.meta}>{(elderName ?? "The Elder").toUpperCase()}'S CALL</Text>
          <Text style={[st.team, { color: INK }]}>{e.outcome === 1 ? 'Draw' : `${e.outcome === 0 ? h : a} to win`} at {(e.probability * 100).toFixed(0)}%</Text>
          <Text style={[st.muted, { color: e.outcome === res ? UP : DOWN, fontWeight: '700' }]}>{e.outcome === res ? 'Called it.' : 'Missed this one. It stays on the record.'}</Text>
        </Metal>
      )}
      {hist.length > 2 && (
        <LiveChart history={hist as any} colours={[kit.home, '#A9A2BE', kit.away]} names={names} codes={codes} selected={outcome} onSelect={setOutcome}
          trades={[]} mine={null} marks={(m.timeline ?? []).filter((x) => ['goal', 'yellow_card', 'red_card', 'var', 'substitution'].includes(x.kind))} />
      )}
      {!!m.momentum?.length && <MomentumStrip momentum={m.momentum} minute={95} home={h} away={a} reduced />}
      <StatsPanel stats={m.stats ?? null} home={h} away={a} />
      <PlayByPlay feed={m.feed} home={h} away={a} />
    </View>
  );
}

const st = StyleSheet.create({
  card: { padding: SP[4], borderRadius: 18 },
  meta: { ...TYPE.caption, color: MUTED, fontWeight: '700', letterSpacing: 0.6 },
  row: { flexDirection: 'row', alignItems: 'center', marginTop: SP[3] },
  side: { flex: 1, gap: 6 },
  team: { ...TYPE.bodySm, color: 'rgba(241,238,247,0.8)', fontWeight: '700' },
  score: { fontSize: 30, fontWeight: '800', color: INK, fontVariant: ['tabular-nums'], paddingHorizontal: SP[3] },
  scorer: { ...TYPE.caption, color: 'rgba(241,238,247,0.75)' },
  open: { ...TYPE.caption, color: '#FFD23F', fontWeight: '800', marginTop: SP[3] },
  muted: { ...TYPE.bodySm, color: MUTED },
  verify: { flexDirection: 'row', alignItems: 'center', gap: SP[2], marginTop: SP[3], paddingVertical: SP[2], paddingHorizontal: SP[3], borderRadius: 999, backgroundColor: 'rgba(43,182,115,0.12)', borderWidth: 1, borderColor: 'rgba(43,182,115,0.45)' },
  verifyDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: '#2BB673' },
  verifyText: { ...TYPE.caption, color: 'rgba(241,238,247,0.9)', fontWeight: '700', flex: 1 },
  verifyGo: { ...TYPE.caption, color: '#7FE3B0', fontWeight: '800' },
  elder: { marginTop: SP[4], padding: SP[4], borderRadius: 18, gap: 4 },
});
