// The match's story, drawn under the price: who is pushing minute by minute (momentum), where the ball is and how
// dangerous it is right now (the pitch), and other traders' moves landing live (bubbles). All of it comes from the
// keeper: TxLINE's own score events and the program's own trade events, nothing invented on the phone.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Platform, StyleSheet, Text, View } from 'react-native';
import { RAD, SP, TYPE } from '../../theme/tokens';
import { clubOf } from '../../lib/liveline/clubs';
import type { LogEntry } from '../../lib/liveline/client';
import { EASE, UP, DOWN } from './LiveParts';

const ND = Platform.OS !== 'web';
const INK = '#F1EEF7';
const MUTED = 'rgba(241,238,247,0.55)';

/** Each side's colour, with the away side falling back to its second colour when the two shirts would clash. */
export function sideColours(home: string, away: string) {
  const h = clubOf(home), a = clubOf(away);
  const rgb = (x: string) => [1, 3, 5].map((i) => parseInt(x.slice(i, i + 2), 16));
  const near = (x: string, y: string) => { const [p, q] = [rgb(x), rgb(y)]; return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) < 120; };
  // dark kits (navy, royal blue) vanish on the dark pitch, so they're lightened toward white until they read
  const lum = (x: string) => { const [r, g, b] = rgb(x).map((v) => { const c = v / 255; return c <= 0.04 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const hex = (v: number[]) => '#' + v.map((n) => Math.round(n).toString(16).padStart(2, '0')).join('');
  const lift = (c: { primary: string; secondary: string }) => {
    let v = rgb(c.primary);
    for (let k = 0; k < 8 && lum(hex(v)) < 0.16; k++) v = v.map((n) => n + (255 - n) * 0.18);
    return hex(v);
  };
  const hc = lift(h);
  let ac = lift(a);
  if (near(hc, ac)) ac = a.secondary === hc ? a.primary : a.secondary;
  return { home: hc, away: ac };
}

export type Momentum = { m: number; h: number; a: number }[];
export type Phase = { kind: string; side: 'home' | 'away'; at: number } | null;
export type StoryEvent = { minute: number; kind: string; side: 'home' | 'away' | null; at: number };

/** Minute-by-minute pressure: home bars rise, away bars fall, each in its team's colour. */
export function MomentumStrip({ momentum, minute, home, away, reduced }: { momentum: Momentum; minute: number; home: string; away: string; reduced?: boolean }) {
  const [w, setW] = useState(0);
  const col = sideColours(home, away);
  const last = Math.max(90, minute, ...momentum.map((x) => x.m));
  const peak = Math.max(4, ...momentum.map((x) => Math.max(x.h, x.a)));
  const H = 30;   // each half of the strip
  const grow = useRef(new Animated.Value(reduced ? 1 : 0)).current;
  const lastM = momentum[momentum.length - 1]?.m;
  useEffect(() => {
    if (reduced) return;
    grow.setValue(0.2);
    Animated.timing(grow, { toValue: 1, duration: 420, easing: EASE, useNativeDriver: ND }).start();
  }, [lastM, momentum[momentum.length - 1]?.h, momentum[momentum.length - 1]?.a]);
  const bw = w > 0 ? Math.max(1.5, w / (last + 1) - 1) : 0;
  // which side has had the better of the last ten minutes
  const recent = momentum.filter((x) => x.m > minute - 10);
  const rh = recent.reduce((s, x) => s + x.h, 0), ra = recent.reduce((s, x) => s + x.a, 0);
  const lead = rh === ra ? null : rh > ra ? home : away;
  return (
    <View style={st.wrap}>
      <View style={st.head}>
        <Text style={st.label}>MOMENTUM</Text>
        <Text style={st.sub}>{momentum.length ? (lead ? `${lead} on top for the last ten minutes` : 'Even for the last ten minutes') : 'Builds minute by minute once the ball rolls'}</Text>
      </View>
      <View style={{ height: H * 2 + 2 }} onLayout={(e) => setW(e.nativeEvent.layout.width)}>
        <View style={[st.mid, { top: H }]} />
        {[45, 90].map((m) => w > 0 && <View key={m} style={[st.tick, { left: (m / (last + 1)) * w }]} />)}
        {w > 0 && momentum.map((x, i) => {
          const isLast = i === momentum.length - 1;
          const left = (x.m / (last + 1)) * w;
          const hh = (x.h / peak) * H, ah = (x.a / peak) * H;
          return (
            <React.Fragment key={x.m}>
              {hh > 0 && <Animated.View style={[st.bar, { left, width: bw, height: hh, top: H - hh, backgroundColor: col.home, borderTopLeftRadius: 2, borderTopRightRadius: 2 },
                isLast && { transform: [{ translateY: hh / 2 }, { scaleY: grow }, { translateY: -hh / 2 }] }]} />}
              {ah > 0 && <Animated.View style={[st.bar, { left, width: bw, height: ah, top: H + 2, backgroundColor: col.away, borderBottomLeftRadius: 2, borderBottomRightRadius: 2 },
                isLast && { transform: [{ translateY: -ah / 2 }, { scaleY: grow }, { translateY: ah / 2 }] }]} />}
            </React.Fragment>
          );
        })}
        {w > 0 && minute > 0 && <View style={[st.now, { left: Math.min(w - 2, (minute / (last + 1)) * w) }]} />}
      </View>
      <View style={st.legend}>
        <View style={st.key}><View style={[st.swatch, { backgroundColor: col.home }]} /><Text style={st.keyText}>{clubOf(home).code} pushing</Text></View>

        <View style={st.key}><Text style={st.keyText}>{clubOf(away).code} pushing</Text><View style={[st.swatch, { backgroundColor: col.away }]} /></View>
      </View>
    </View>
  );
}

const PHASE_WORDS: Record<string, string> = {
  safe_possession: 'keeping the ball', attack_possession: 'attacking', danger_possession: 'dangerous attack', high_danger_possession: 'big chance',
};
// how far up the pitch each phase sits, as a share of the attacking side's length (0 = own goal line, 1 = the goal)
const DEPTH: Record<string, [number, number]> = {
  safe_possession: [0.15, 0.5], attack_possession: [0.45, 0.72], danger_possession: [0.68, 0.88], high_danger_possession: [0.84, 1],
};

/** A small pitch with the live phase glowing where it's happening: home attacks right, away attacks left. */
export function LivePitch({ phase, home, away, live, reduced }: { phase: Phase; home: string; away: string; live: boolean; reduced?: boolean }) {
  const [w, setW] = useState(0);
  const col = sideColours(home, away);
  const pulse = useRef(new Animated.Value(0)).current;
  const hot = !!phase && live && (phase.kind === 'danger_possession' || phase.kind === 'high_danger_possession');
  useEffect(() => {
    if (reduced || !live || !phase) { pulse.setValue(0.5); return; }
    const loop = Animated.loop(Animated.sequence([
      Animated.timing(pulse, { toValue: 1, duration: hot ? 520 : 1100, easing: EASE, useNativeDriver: ND }),
      Animated.timing(pulse, { toValue: 0.35, duration: hot ? 520 : 1100, easing: EASE, useNativeDriver: ND }),
    ]));
    loop.start();
    return () => loop.stop();
  }, [phase?.kind, phase?.side, live, reduced]);
  const H = 92;
  const zone = phase && DEPTH[phase.kind];
  const tint = phase ? (phase.side === 'home' ? col.home : col.away) : 'transparent';
  let zl = 0, zw = 0;
  if (zone && w > 0) {
    const [a, b] = phase!.side === 'home' ? zone : [1 - zone[1], 1 - zone[0]];
    zl = a * w; zw = (b - a) * w;
  }
  const who = phase ? (phase.side === 'home' ? home : away) : '';
  return (
    <View style={st.wrap}>
      <View style={st.head}>
        <Text style={st.label}>ON THE BALL</Text>
        <Text style={[st.sub, hot && { color: INK, fontWeight: '700' }]} numberOfLines={1}>
          {!live ? 'Lights up when the match is on' : phase ? `${who}: ${PHASE_WORDS[phase.kind] ?? 'on the ball'}` : 'Waiting for the first touch'}
        </Text>
      </View>
      <View style={[st.pitch, { height: H }]} onLayout={(e) => setW(e.nativeEvent.layout.width)}>
        {/* the markings */}
        <View style={[st.line, { left: '50%', top: 0, bottom: 0, width: 1 }]} />
        <View style={[st.circle, { left: w / 2 - 16, top: H / 2 - 16 }]} />
        <View style={[st.box, { left: -1, top: H * 0.22, height: H * 0.56, width: w * 0.14 }]} />
        <View style={[st.box, { right: -1, top: H * 0.22, height: H * 0.56, width: w * 0.14 }]} />
        <View style={[st.box, { left: -1, top: H * 0.38, height: H * 0.24, width: w * 0.05 }]} />
        <View style={[st.box, { right: -1, top: H * 0.38, height: H * 0.24, width: w * 0.05 }]} />
        {/* the live zone */}
        {zone && w > 0 && live && (
          <Animated.View pointerEvents="none" style={[st.zone, { left: zl, width: zw, backgroundColor: tint, opacity: pulse.interpolate({ inputRange: [0, 1], outputRange: [0.08, hot ? 0.55 : 0.3] }) }]} />
        )}
        {zone && w > 0 && live && (
          <Animated.View pointerEvents="none" style={[st.ball, {
            left: (phase!.side === 'home' ? zl + zw * 0.7 : zl + zw * 0.3) - 6, top: H / 2 - 6, borderColor: tint,
            transform: [{ scale: pulse.interpolate({ inputRange: [0, 1], outputRange: [0.85, hot ? 1.35 : 1.1] }) }],
          }]} />
        )}
        <Text style={[st.end, { left: 6, color: col.home }]}>{clubOf(home).code} →</Text>
        <Text style={[st.end, { right: 6, color: col.away }]}>← {clubOf(away).code}</Text>
      </View>
    </View>
  );
}

/** Other traders' moves rising over the chart as they land on chain. Only trades newer than the screen show. */
export function TradeBubbles({ recent, fixtureId, names, reduced }: { recent: LogEntry[]; fixtureId: number; names: string[]; reduced?: boolean }) {
  const seen = useRef<Set<string> | null>(null);
  const [live, setLive] = useState<{ id: string; text: string; tint: string; lane: number }[]>([]);
  useEffect(() => {
    const mine = recent.filter((r) => r.fixtureId === fixtureId);
    if (!seen.current) { seen.current = new Set(mine.map((r) => r.sig)); return; }   // what was there on arrival is history
    const fresh = mine.filter((r) => !seen.current!.has(r.sig)).slice(0, 3);
    for (const r of fresh) seen.current.add(r.sig);
    if (!fresh.length) return;
    const add = fresh.map((r, k) => ({
      id: r.sig, lane: (Date.now() / 1000 + k) % 3 | 0,
      tint: r.kind === 'open' ? (r.side === 0 ? UP : DOWN) : INK,
      text: r.kind === 'open' ? `${r.who}… went ${r.side === 0 ? 'long' : 'short'} ${names[r.outcome] ?? ''}`
        : r.kind === 'liquidated' ? `${r.who}… was liquidated` : `${r.who}… cashed out`,
    }));
    setLive((l) => [...l, ...add].slice(-4));
  }, [recent, fixtureId]);
  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      {live.map((b) => <Bubble key={b.id} {...b} reduced={reduced} onDone={() => setLive((l) => l.filter((x) => x.id !== b.id))} />)}
    </View>
  );
}
function Bubble({ text, tint, lane, reduced, onDone }: { text: string; tint: string; lane: number; reduced?: boolean; onDone: () => void }) {
  const t = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.timing(t, { toValue: 1, duration: reduced ? 2600 : 3400, easing: EASE, useNativeDriver: ND }).start(onDone);
  }, []);
  return (
    <Animated.View style={[st.bubble, { borderColor: tint + '99', left: `${8 + lane * 28}%` as any,
      opacity: t.interpolate({ inputRange: [0, 0.12, 0.75, 1], outputRange: [0, 1, 1, 0] }),
      transform: reduced ? [] : [{ translateY: t.interpolate({ inputRange: [0, 1], outputRange: [110, 10] }) }, { scale: t.interpolate({ inputRange: [0, 0.12, 1], outputRange: [0.94, 1, 1] }) }],
    }]}>
      <View style={[st.dot, { backgroundColor: tint }]} />
      <Text style={st.bubbleText} numberOfLines={1}>{text}</Text>
    </Animated.View>
  );
}

const st = StyleSheet.create({
  wrap: { marginTop: SP[4] },
  head: { flexDirection: 'row', alignItems: 'baseline', gap: SP[3], marginBottom: SP[2] },
  label: { ...TYPE.caption, color: MUTED, fontWeight: '700', letterSpacing: 1.2 },
  sub: { ...TYPE.caption, color: MUTED, flex: 1 },
  mid: { position: 'absolute', left: 0, right: 0, height: 2, backgroundColor: 'rgba(241,238,247,0.12)' },
  tick: { position: 'absolute', top: 0, bottom: 0, width: 1, backgroundColor: 'rgba(241,238,247,0.08)' },
  bar: { position: 'absolute' },
  now: { position: 'absolute', top: -2, bottom: -2, width: 2, borderRadius: 1, backgroundColor: INK, opacity: 0.7 },
  legend: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: SP[2] },
  key: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  swatch: { width: 8, height: 8, borderRadius: 2 },
  keyText: { ...TYPE.caption, color: MUTED, fontVariant: ['tabular-nums'] },
  pitch: { borderRadius: RAD.md, overflow: 'hidden', backgroundColor: '#123A26', borderWidth: 1, borderColor: 'rgba(241,238,247,0.22)' },
  line: { position: 'absolute', backgroundColor: 'rgba(241,238,247,0.28)' },
  circle: { position: 'absolute', width: 32, height: 32, borderRadius: 16, borderWidth: 1, borderColor: 'rgba(241,238,247,0.28)' },
  box: { position: 'absolute', borderWidth: 1, borderColor: 'rgba(241,238,247,0.28)' },
  zone: { position: 'absolute', top: 0, bottom: 0, borderRadius: 6 },
  ball: { position: 'absolute', width: 12, height: 12, borderRadius: 6, backgroundColor: INK, borderWidth: 2 },
  end: { position: 'absolute', bottom: 4, ...TYPE.caption, fontWeight: '800', letterSpacing: 0.8 },
  bubble: { position: 'absolute', top: 0, flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999, borderWidth: 1, backgroundColor: 'rgba(14,11,26,0.88)', maxWidth: '62%' },
  dot: { width: 6, height: 6, borderRadius: 3 },
  bubbleText: { ...TYPE.caption, color: INK, fontWeight: '600' },
});
