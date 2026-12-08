// The broadcast furniture around the price: the scorebug strip (period, added time, men on the pitch, subs left,
// last incident), TxLINE's 'possible penalty' style alerts, the live stats panel, the play-by-play and the pre-match
// view. Everything here is counted by the keeper from TxLINE's own events as they happen.
import React, { useEffect, useRef, useState } from 'react';
import { Animated, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { RAD, SP, TYPE } from '../../theme/tokens';
import { clubOf } from '../../lib/liveline/clubs';
import { ClubBadge, EASE } from './LiveParts';
import { Metal } from './LiveParts';
import { sideColours } from './MatchStory';

const ND = Platform.OS !== 'web';
const INK = '#F1EEF7';
const MUTED = 'rgba(241,238,247,0.55)';
const LINE = 'rgba(255,255,255,0.1)';

export type MatchStats = { shots: number[]; onTarget: number[]; corners: number[]; yellows: number[]; reds: number[]; dangerKicks: number[]; subs: number[]; possSecs: number[]; xg: number[] };
export type MatchState = { added?: { minutes: number; half: number }; status?: number; htDone?: boolean; possible?: { goal: boolean; penalty: boolean; corner: boolean; side: 'home' | 'away' | null; at: number }; weather?: string[]; pitch?: string[] };
export type FeedLine = { minute: number; side: 'home' | 'away' | null; at: number; kind: string; detail?: string; player?: { name: string; number: string }; on?: { name: string; number: string } | null; off?: { name: string; number: string } | null };

/** The period, as the broadcast bug shows it. TxLINE's status ids: 2 first half, 3 half-time, 4 second half. */
export function periodOf(m: MatchState | undefined, clock: number, final: boolean) {
  if (final) return 'FT';
  if (m?.status === 3) return 'HT';
  if (m?.status === 4) return '2H';
  if (m?.status === 2) return '1H';
  if (m?.status != null && m.status >= 5 && m.status <= 9) return 'ET';
  return clock > 45 * 60 + 15 * 60 ? '2H' : clock > 0 ? '1H' : '';
}

/** Under the scoreboard: competition, period, added time, men on the pitch, subs used, and the last incident. */
export function MatchBar({ competition, period, added, stats, last, home, away }: {
  competition?: string; period: string; added?: { minutes: number; half: number } | null; stats?: MatchStats | null; last?: FeedLine | null; home: string; away: string;
}) {
  const SUBS = 5;
  const side = (i: 0 | 1) => {
    const reds = stats?.reds[i] ?? 0, used = stats?.subs[i] ?? 0;
    return (
      <View style={[st.sideBox, i === 1 && { alignItems: 'flex-end' }]}>
        <View style={{ flexDirection: 'row', gap: 3 }} accessibilityLabel={`${used} of ${SUBS} substitutions used`}>
          {Array.from({ length: SUBS }, (_, k) => <View key={k} style={[st.subDot, k < used && st.subUsed]} />)}
        </View>
        {reds > 0 && <View style={st.men}><View style={st.redChip} /><Text style={st.menText}>{11 - reds} men</Text></View>}
      </View>
    );
  };
  const lastText = last ? feedText(last, home, away) : '';
  return (
    <View style={st.bar}>
      <View style={st.barRow}>
        {side(0)}
        <View style={{ alignItems: 'center', gap: 4 }}>
          <View style={{ flexDirection: 'row', gap: 6, alignItems: 'center' }}>
            {!!period && <View style={[st.period, period === 'HT' && { backgroundColor: '#F5C518' }]}><Text style={[st.periodText, period === 'HT' && { color: '#141218' }]}>{period}</Text></View>}
            {!!added?.minutes && period !== 'FT' && period !== 'HT' && <View style={st.added}><Text style={st.addedText}>+{added.minutes}'</Text></View>}
          </View>
          {!!competition && <Text style={st.comp} numberOfLines={1}>{competition}</Text>}
        </View>
        {side(1)}
      </View>
      {!!lastText && <Text style={st.last} numberOfLines={1}>Last: {lastText}</Text>}
    </View>
  );
}

export function feedText(f: FeedLine, home: string, away: string) {
  const team = f.side === 'home' ? clubOf(home).code : f.side === 'away' ? clubOf(away).code : '';
  const who = f.player ? `${f.player.number ? `#${f.player.number} ` : ''}${f.player.name}` : team;
  switch (f.kind) {
    case 'goal': return `GOAL ${f.minute}', ${who}${f.detail ? ` (${f.detail})` : ''}`;
    case 'yellow_card': return `Yellow ${f.minute}', ${who}`;
    case 'red_card': return `RED ${f.minute}', ${who}`;
    case 'substitution': return `Sub ${f.minute}', ${team}: ${f.on ? `#${f.on.number} ${f.on.name}` : 'on'} for ${f.off ? `#${f.off.number} ${f.off.name}` : 'off'}`;
    case 'var': return `VAR check ${f.minute}'${f.detail ? `: ${f.detail.toLowerCase()}` : ''}`;
    case 'var_end': return `VAR ${f.minute}': decision ${f.detail ? f.detail.toLowerCase() : 'made'}`;
    case 'discarded': return `${f.minute}': the last call was withdrawn`;
    case 'shot_on': return `Shot on target ${f.minute}', ${team}`;
    case 'added': return `${f.detail} minutes added`;
    case 'kickoff': return 'Kick-off';
    case 'halftime': return 'Half-time';
    default: return f.kind;
  }
}

/** TxLINE flags a possible goal, penalty or corner before it's confirmed. Traders want to know first. */
export function PossibleBanner({ possible, home, away, reduced }: { possible?: MatchState['possible']; home: string; away: string; reduced?: boolean }) {
  const pulse = useRef(new Animated.Value(0)).current;
  const fresh = !!possible && Date.now() - possible.at < 60e3 && (possible.goal || possible.penalty || possible.corner);
  useEffect(() => {
    if (!fresh || reduced) return;
    const l = Animated.loop(Animated.sequence([Animated.timing(pulse, { toValue: 1, duration: 450, easing: EASE, useNativeDriver: ND }), Animated.timing(pulse, { toValue: 0, duration: 450, easing: EASE, useNativeDriver: ND })]));
    l.start(); return () => l.stop();
  }, [fresh, possible?.at]);
  if (!fresh) return null;
  const what = possible!.penalty ? 'Possible penalty' : possible!.goal ? 'Possible goal' : 'Possible corner';
  const team = possible!.side ? (possible!.side === 'home' ? home : away) : '';
  return (
    <Animated.View style={[st.possible, { opacity: pulse.interpolate({ inputRange: [0, 1], outputRange: [0.85, 1] }), transform: [{ scale: pulse.interpolate({ inputRange: [0, 1], outputRange: [1, 1.015] }) }] }]} accessibilityLiveRegion="polite">
      {!!team && <ClubBadge name={team} size={24} />}
      <Text style={st.possibleText}>{what}{team ? ` for ${team}` : ''}. Waiting for confirmation, prices may pause.</Text>
    </Animated.View>
  );
}

/** Head-to-head stat bars in each club's colour. */
export function StatsPanel({ stats, home, away }: { stats?: MatchStats | null; home: string; away: string }) {
  if (!stats) return null;
  const col = sideColours(home, away);
  const poss = stats.possSecs[0] + stats.possSecs[1];
  const rows: { label: string; h: number; a: number; fmt?: (n: number) => string; note?: string }[] = [
    ...(poss > 60 ? [{ label: 'Possession', h: stats.possSecs[0] / poss * 100, a: stats.possSecs[1] / poss * 100, fmt: (n: number) => `${Math.round(n)}%` }] : []),
    { label: 'xG (estimate)', h: stats.xg[0], a: stats.xg[1], fmt: (n) => n.toFixed(2) },
    { label: 'Shots', h: stats.shots[0], a: stats.shots[1] },
    { label: 'On target', h: stats.onTarget[0], a: stats.onTarget[1] },
    { label: 'Corners', h: stats.corners[0], a: stats.corners[1] },
    { label: 'Dangerous free kicks', h: stats.dangerKicks[0], a: stats.dangerKicks[1] },
    { label: 'Yellow cards', h: stats.yellows[0], a: stats.yellows[1] },
    ...(stats.reds[0] + stats.reds[1] ? [{ label: 'Red cards', h: stats.reds[0], a: stats.reds[1] }] : []),
  ];
  return (
    <Metal style={st.panel}>
      <View style={st.panelHead}>
        <ClubBadge name={home} size={22} />
        <Text style={st.panelTitle}>MATCH STATS</Text>
        <ClubBadge name={away} size={22} />
      </View>
      {rows.map((r) => {
        const tot = r.h + r.a, hp = tot > 0 ? r.h / tot : 0.5;
        const f = r.fmt ?? ((n: number) => String(Math.round(n)));
        return (
          <View key={r.label} style={{ marginTop: SP[3] }}>
            <View style={st.statRow}>
              <Text style={[st.statNum, r.h > r.a && { color: INK }]}>{f(r.h)}</Text>
              <Text style={st.statLabel}>{r.label}</Text>
              <Text style={[st.statNum, { textAlign: 'right' }, r.a > r.h && { color: INK }]}>{f(r.a)}</Text>
            </View>
            <View style={st.track}>
              <View style={{ flex: Math.max(0.001, hp), height: 6, borderRadius: 3, backgroundColor: col.home, opacity: r.h >= r.a ? 1 : 0.45 }} />
              <View style={{ width: 3 }} />
              <View style={{ flex: Math.max(0.001, 1 - hp), height: 6, borderRadius: 3, backgroundColor: col.away, opacity: r.a >= r.h ? 1 : 0.45 }} />
            </View>
          </View>
        );
      })}
      <Text style={st.foot}>Counted from TxLINE's live events since Ilowa started watching this match. xG here is an estimate from how dangerous each attack was, not a shot-location model.</Text>
    </Metal>
  );
}

const ICON: Record<string, { glyph: string; bg: string; fg: string }> = {
  goal: { glyph: '●', bg: '#F1EEF7', fg: '#141218' }, yellow_card: { glyph: '', bg: '#F5C518', fg: '#141218' }, red_card: { glyph: '', bg: '#E5484D', fg: '#fff' },
  substitution: { glyph: '⇄', bg: '#2BB673', fg: '#0E0B1A' }, var: { glyph: 'V', bg: '#7C5CFF', fg: '#fff' }, var_end: { glyph: 'V', bg: '#7C5CFF', fg: '#fff' },
  discarded: { glyph: '×', bg: '#5A5470', fg: '#fff' }, shot_on: { glyph: '◎', bg: 'rgba(255,255,255,0.14)', fg: INK }, added: { glyph: '+', bg: 'rgba(255,255,255,0.14)', fg: INK },
  kickoff: { glyph: '▶', bg: 'rgba(255,255,255,0.14)', fg: INK }, halftime: { glyph: 'HT', bg: 'rgba(255,255,255,0.14)', fg: INK },
};

/** Play-by-play, newest first. */
export function PlayByPlay({ feed, home, away }: { feed?: FeedLine[]; home: string; away: string }) {
  const [all, setAll] = useState(false);
  if (!feed?.length) return null;
  const list = [...feed].reverse().slice(0, all ? 60 : 8);
  return (
    <Metal style={st.panel}>
      <Text style={st.panelTitle}>PLAY BY PLAY</Text>
      {list.map((f, i) => {
        const ic = ICON[f.kind] ?? { glyph: '•', bg: 'rgba(255,255,255,0.14)', fg: INK };
        const card = f.kind === 'yellow_card' || f.kind === 'red_card';
        return (
          <View key={`${f.at}${i}`} style={st.pbp}>
            <Text style={st.pbpMin}>{f.minute}'</Text>
            <View style={[st.pbpIcon, { backgroundColor: ic.bg }, card && { width: 12, height: 16, borderRadius: 2, transform: [{ rotate: '10deg' }] }]}>{!!ic.glyph && <Text style={[st.pbpGlyph, { color: ic.fg }]}>{ic.glyph}</Text>}</View>
            {f.side ? <ClubBadge name={f.side === 'home' ? home : away} size={18} /> : <View style={{ width: 18 }} />}
            <Text style={[st.pbpText, f.kind === 'goal' && { color: INK, fontWeight: '800' }]} numberOfLines={2}>{feedText(f, home, away)}</Text>
          </View>
        );
      })}
      {feed.length > 8 && (
        <Pressable onPress={() => setAll((x) => !x)} accessibilityRole="button"><Text style={st.more}>{all ? 'Show less' : `Show all ${Math.min(60, feed.length)}`}</Text></Pressable>
      )}
    </Metal>
  );
}

/** Before kickoff: the countdown, conditions and both starting elevens. */
export function PreMatch({ kickoff, weather, pitch, lineups, home, away }: {
  kickoff?: number; weather?: string[]; pitch?: string[]; lineups?: { home: { number: string; name: string; pos: string }[]; away: { number: string; name: string; pos: string }[] } | null; home: string; away: string;
}) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  const left = Math.max(0, (kickoff ?? 0) - now);
  const hh = Math.floor(left / 3600e3), mm = Math.floor((left % 3600e3) / 60e3), ss = Math.floor((left % 60e3) / 1000);
  const order = { G: 0, D: 1, M: 2, F: 3 } as Record<string, number>;
  const col = (side: 'home' | 'away') => (lineups?.[side] ?? []).slice().sort((a, b) => (order[a.pos] ?? 9) - (order[b.pos] ?? 9));
  return (
    <Metal style={st.panel}>
      <Text style={st.panelTitle}>KICK-OFF IN</Text>
      <Text style={st.count}>{hh > 0 ? `${hh}:` : ''}{String(mm).padStart(2, '0')}:{String(ss).padStart(2, '0')}</Text>
      {!!(weather?.length || pitch?.length) && <Text style={st.cond}>{[...(weather ?? []), ...(pitch ?? []).map((p) => `${p.toLowerCase()} pitch`)].join(' · ')}</Text>}
      {!!lineups?.home?.length && (
        <View style={{ flexDirection: 'row', gap: SP[4], marginTop: SP[4] }}>
          {(['home', 'away'] as const).map((sd) => (
            <View key={sd} style={{ flex: 1 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 6 }}><ClubBadge name={sd === 'home' ? home : away} size={20} /><Text style={st.xiHead}>Starting XI</Text></View>
              {col(sd).map((p) => (
                <View key={p.number + p.name} style={st.xiRow}><Text style={st.xiNum}>{p.number}</Text><Text style={st.xiName} numberOfLines={1}>{p.name}</Text><Text style={st.xiPos}>{p.pos}</Text></View>
              ))}
            </View>
          ))}
        </View>
      )}
    </Metal>
  );
}

const st = StyleSheet.create({
  bar: { marginTop: SP[2], paddingHorizontal: SP[2] },
  barRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  sideBox: { flex: 1, gap: 4 },
  subDot: { width: 7, height: 7, borderRadius: 4, borderWidth: 1, borderColor: 'rgba(241,238,247,0.4)' },
  subUsed: { backgroundColor: '#2BB673', borderColor: '#2BB673' },
  men: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  redChip: { width: 8, height: 11, borderRadius: 1.5, backgroundColor: '#E5484D' },
  menText: { ...TYPE.caption, color: '#FF8A8D', fontWeight: '800' },
  period: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: 6, backgroundColor: 'rgba(255,255,255,0.14)' },
  periodText: { ...TYPE.caption, color: INK, fontWeight: '900', letterSpacing: 0.8 },
  added: { paddingHorizontal: 7, paddingVertical: 2, borderRadius: 999, backgroundColor: '#2BB673' },
  addedText: { ...TYPE.caption, color: '#0E0B1A', fontWeight: '900' },
  comp: { ...TYPE.caption, color: MUTED, fontSize: 11 },
  last: { ...TYPE.caption, color: 'rgba(241,238,247,0.8)', textAlign: 'center', marginTop: 6 },
  possible: { marginTop: SP[3], flexDirection: 'row', alignItems: 'center', gap: SP[2], padding: SP[3], borderRadius: RAD.md, backgroundColor: 'rgba(245,197,24,0.14)', borderWidth: 1, borderColor: 'rgba(245,197,24,0.6)' },
  possibleText: { ...TYPE.bodySm, color: INK, fontWeight: '700', flex: 1 },
  panel: { marginTop: SP[4], padding: SP[4], borderRadius: 18 },
  panelHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  panelTitle: { ...TYPE.caption, color: MUTED, fontWeight: '800', letterSpacing: 1.2, textAlign: 'center' },
  statRow: { flexDirection: 'row', alignItems: 'baseline' },
  statNum: { ...TYPE.bodySm, color: MUTED, fontWeight: '800', width: 48, fontVariant: ['tabular-nums'] },
  statLabel: { ...TYPE.caption, color: MUTED, flex: 1, textAlign: 'center' },
  track: { flexDirection: 'row', marginTop: 5 },
  foot: { ...TYPE.caption, color: MUTED, marginTop: SP[4], fontSize: 11 },
  pbp: { flexDirection: 'row', alignItems: 'center', gap: SP[2], paddingVertical: 7, borderBottomWidth: 1, borderBottomColor: LINE },
  pbpMin: { ...TYPE.caption, color: MUTED, width: 30, fontVariant: ['tabular-nums'], fontWeight: '700' },
  pbpIcon: { width: 18, height: 18, borderRadius: 9, alignItems: 'center', justifyContent: 'center' },
  pbpGlyph: { fontSize: 10, fontWeight: '900', lineHeight: 12 },
  pbpText: { ...TYPE.caption, color: 'rgba(241,238,247,0.85)', flex: 1 },
  more: { ...TYPE.caption, color: INK, fontWeight: '700', textAlign: 'center', marginTop: SP[3], textDecorationLine: 'underline' },
  count: { fontSize: 40, fontWeight: '800', color: INK, textAlign: 'center', fontVariant: ['tabular-nums'], marginTop: 4 },
  cond: { ...TYPE.caption, color: MUTED, textAlign: 'center', marginTop: 4, textTransform: 'capitalize' },
  xiHead: { ...TYPE.caption, color: MUTED, fontWeight: '800' },
  xiRow: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 2 },
  xiNum: { ...TYPE.caption, color: INK, fontWeight: '800', width: 22, fontVariant: ['tabular-nums'] },
  xiName: { ...TYPE.caption, color: 'rgba(241,238,247,0.85)', flex: 1 },
  xiPos: { ...TYPE.caption, color: MUTED, width: 14 },
});
