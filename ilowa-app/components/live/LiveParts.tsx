// The moving parts of the Live screen: club badges, the broadcast scoreboard, odometer prices, sliding segmented
// controls, the scrubbable probability chart, and the match moments (VAR check, the decision, a goal).
// Motion is transform and opacity only, eases out (quint), and stands still when the device asks for reduced motion.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, Easing, Image, PanResponder, Platform, Pressable, StyleSheet, Text, View, type ViewStyle } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import Svg, { Defs, LinearGradient as SvgGradient, Line, Path, Polyline, Rect, Stop } from 'react-native-svg';
import { ILOWA_COLORS } from '../../theme/colors';
import { RAD, SP, TYPE } from '../../theme/tokens';
import { clubOf, crestOf, inkOn } from '../../lib/liveline/clubs';

const ND = Platform.OS !== 'web';
export const EASE = Easing.bezier(0.22, 1, 0.36, 1);
const INK = '#F1EEF7';
const MUTED = 'rgba(241,238,247,0.55)';
export const UP = ILOWA_COLORS.truth, DOWN = ILOWA_COLORS.doubt, WISDOM = ILOWA_COLORS.purple;

export function useReducedMotion() {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    AccessibilityInfo.isReduceMotionEnabled().then(setReduced).catch(() => {});
    const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduced);
    return () => sub?.remove?.();
  }, []);
  return reduced;
}

async function buzz(kind: 'light' | 'heavy') {
  if (Platform.OS === 'web') return;
  try {
    const H = await import('expo-haptics');
    if (kind === 'heavy') await H.notificationAsync(H.NotificationFeedbackType.Success);
    else await H.impactAsync(H.ImpactFeedbackStyle.Light);
  } catch { /* no haptics on this device */ }
}

/** A pressable that dips to 0.97 under the finger. */
export function Press({ onPress, disabled, style, children, label }: { onPress?: () => void; disabled?: boolean; style?: any; children: React.ReactNode; label?: string }) {
  const s = useRef(new Animated.Value(1)).current;
  const to = (v: number, d: number) => Animated.timing(s, { toValue: v, duration: d, easing: EASE, useNativeDriver: ND }).start();
  return (
    <Pressable onPress={onPress} disabled={disabled} onPressIn={() => to(0.97, 110)} onPressOut={() => to(1, 180)} accessibilityRole="button" accessibilityLabel={label}>
      <Animated.View style={[style, { transform: [{ scale: s }] }, disabled && { opacity: 0.38 }]}>{children}</Animated.View>
    </Pressable>
  );
}

/** A metallic badge in the club's colours with its broadcast code. */
export function ClubBadge({ name, size = 44 }: { name: string; size?: number }) {
  const c = clubOf(name);
  const crest = crestOf(name);
  const [failed, setFailed] = useState(false);
  if (crest && !failed) {
    // the crest on a brushed-silver plate, like a medal: every crest reads on it, dark or light
    return (
      <View style={{ width: size, height: size, borderRadius: size / 2, overflow: 'hidden', alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: 'rgba(255,255,255,0.16)' }}>
        <LinearGradient colors={['#FBFAFD', '#DEDAE8', '#B4AEC6']} locations={[0, 0.55, 1]} start={{ x: 0.2, y: 0 }} end={{ x: 0.8, y: 1 }} style={StyleSheet.absoluteFill} />
        <LinearGradient colors={['rgba(255,255,255,0.7)', 'rgba(255,255,255,0)']} locations={[0, 0.45]} style={StyleSheet.absoluteFill} />
        {/* the club's code sits behind the crest, so a slow or missing image never leaves a blank plate */}
        <Text style={{ position: 'absolute', fontFamily: 'Sora', fontWeight: '800', fontSize: size * 0.26, color: '#4A4560' }}>{c.code}</Text>
        {Platform.OS === 'web'
          // a plain <img> on the web: React Native Web paints <Image> as a CSS background, which iOS Safari can
          // drop inside a rounded, clipped plate under a transformed parent (the pressable chips and the Markets
          // card), leaving only the code. A real image element paints everywhere.
          ? React.createElement('img', {
              src: crest, alt: `${name} crest`, width: Math.round(size * 0.74), height: Math.round(size * 0.74),
              decoding: 'async', draggable: false, onError: () => setFailed(true),
              style: { width: size * 0.74, height: size * 0.74, objectFit: 'contain', display: 'block', position: 'relative', zIndex: 1 },
            })
          : <Image source={{ uri: crest }} onError={() => setFailed(true)} style={{ width: size * 0.74, height: size * 0.74 }} resizeMode="contain" accessibilityLabel={`${name} crest`} />}
      </View>
    );
  }
  return (
    <View style={{ width: size, height: size, borderRadius: size * 0.28, overflow: 'hidden', borderWidth: 1, borderColor: 'rgba(255,255,255,0.22)' }}>
      <LinearGradient colors={[c.primary, c.primary, c.secondary]} locations={[0, 0.62, 1]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFill} />
      {/* the sheen: a soft highlight across the top third, like brushed metal under stadium light */}
      <LinearGradient colors={['rgba(255,255,255,0.38)', 'rgba(255,255,255,0.06)', 'rgba(255,255,255,0)']} locations={[0, 0.35, 0.6]} style={StyleSheet.absoluteFill} />
      <View style={[StyleSheet.absoluteFill, { alignItems: 'center', justifyContent: 'center' }]}>
        <Text style={{ fontFamily: 'Sora', fontWeight: '800', fontSize: size * 0.3, letterSpacing: 0.5, color: inkOn(c.primary) }}>{c.code}</Text>
      </View>
    </View>
  );
}

/** A number that ticks: slides in from the direction it moved and flashes green or red. */
export function Tick({ value, text, style, reduced }: { value: number; text: string; style?: any; reduced?: boolean }) {
  const prev = useRef(value);
  const y = useRef(new Animated.Value(0)).current;
  const flash = useRef(new Animated.Value(0)).current;
  const [dir, setDir] = useState(0);
  useEffect(() => {
    const d = Math.sign(value - prev.current);
    prev.current = value;
    if (!d || reduced) return;
    setDir(d);
    y.setValue(d > 0 ? 8 : -8);
    flash.setValue(1);
    Animated.parallel([
      Animated.timing(y, { toValue: 0, duration: 240, easing: EASE, useNativeDriver: ND }),
      Animated.timing(flash, { toValue: 0, duration: 900, easing: EASE, useNativeDriver: false }),
    ]).start();
  }, [value]);
  const color = flash.interpolate({ inputRange: [0, 1], outputRange: [StyleSheet.flatten(style)?.color ?? INK, dir > 0 ? UP : DOWN] });
  return <Animated.Text style={[style, { color, transform: [{ translateY: y }] }]}>{text}</Animated.Text>;
}

/** The broadcast score bug: badges, score, and the match clock or kickoff. */
export function Scoreboard({ home, away, score, status, live, reduced }: {
  home: string; away: string; score: { home: number; away: number } | null; status: string; live: boolean; reduced: boolean;
}) {
  const pulse = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (!live || reduced) return;
    const loop = Animated.loop(Animated.sequence([
      Animated.timing(pulse, { toValue: 1, duration: 900, easing: EASE, useNativeDriver: ND }),
      Animated.timing(pulse, { toValue: 0, duration: 600, easing: Easing.linear, useNativeDriver: ND }),
    ]));
    loop.start();
    return () => loop.stop();
  }, [live, reduced]);
  return (
    <View style={sb.wrap}>
      <LinearGradient colors={['rgba(255,255,255,0.09)', 'rgba(255,255,255,0.02)']} style={StyleSheet.absoluteFill} />
      <View style={sb.side}>
        <ClubBadge name={home} />
        <Text style={sb.name} numberOfLines={1}>{home}</Text>
      </View>
      <View style={sb.mid}>
        {score ? (
          <View style={sb.scoreRow}>
            <Tick value={score.home} text={String(score.home)} style={sb.score} reduced={reduced} />
            <Text style={sb.colon}>:</Text>
            <Tick value={score.away} text={String(score.away)} style={sb.score} reduced={reduced} />
          </View>
        ) : <Text style={sb.vs}>v</Text>}
        <View style={sb.statusRow}>
          {live && <Animated.View style={[sb.dot, { opacity: pulse.interpolate({ inputRange: [0, 1], outputRange: [1, 0.35] }) }]} />}
          <Text style={[sb.status, live && { color: INK }]}>{status}</Text>
        </View>
      </View>
      <View style={[sb.side, { alignItems: 'flex-end' }]}>
        <ClubBadge name={away} />
        <Text style={[sb.name, { textAlign: 'right' }]} numberOfLines={1}>{away}</Text>
      </View>
    </View>
  );
}
const sb = StyleSheet.create({
  wrap: { flexDirection: 'row', alignItems: 'center', padding: SP[3], borderRadius: RAD.lg, overflow: 'hidden', borderWidth: 1, borderColor: 'rgba(255,255,255,0.08)', backgroundColor: 'rgba(14,11,26,0.82)' },
  side: { flex: 1, gap: SP[2] },
  name: { ...TYPE.bodySm, color: INK, fontWeight: '600' },
  mid: { alignItems: 'center', paddingHorizontal: SP[2], minWidth: 96 },
  scoreRow: { flexDirection: 'row', alignItems: 'center', gap: SP[2] },
  score: { fontFamily: 'Sora', fontWeight: '800', fontSize: 34, lineHeight: 40, color: INK, fontVariant: ['tabular-nums'] },
  colon: { fontFamily: 'Sora', fontWeight: '600', fontSize: 26, color: MUTED, marginTop: -4 },
  vs: { fontFamily: 'Sora', fontWeight: '600', fontSize: 20, color: MUTED },
  statusRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 2 },
  dot: { width: 7, height: 7, borderRadius: 4, backgroundColor: DOWN },
  status: { ...TYPE.caption, color: MUTED, fontVariant: ['tabular-nums'], letterSpacing: 0.6 },
});

/** A segmented control whose metallic thumb slides to the chosen option. */
export function Segmented({ options, index, onChange, tint, reduced }: { options: string[]; index: number; onChange: (i: number) => void; tint: string | string[]; reduced?: boolean }) {
  const [w, setW] = useState(0);
  const x = useRef(new Animated.Value(index)).current;
  useEffect(() => {
    if (reduced) { x.setValue(index); return; }
    Animated.timing(x, { toValue: index, duration: 220, easing: EASE, useNativeDriver: ND }).start();
  }, [index, reduced]);
  const seg = w / options.length;
  const tints = Array.isArray(tint) ? tint : options.map(() => tint);
  return (
    <View style={sg.track} onLayout={(e) => setW(e.nativeEvent.layout.width - 6)}>
      {w > 0 && (
        <Animated.View style={[sg.thumb, { width: seg, transform: [{ translateX: x.interpolate({ inputRange: [0, Math.max(1, options.length - 1)], outputRange: [0, seg * Math.max(1, options.length - 1)] }) }] }]}>
          <LinearGradient colors={[tints[index] + 'F2', tints[index] + 'B8']} style={[StyleSheet.absoluteFill, { borderRadius: RAD.sm }]} />
          <LinearGradient colors={['rgba(255,255,255,0.32)', 'rgba(255,255,255,0)']} locations={[0, 0.55]} style={[StyleSheet.absoluteFill, { borderRadius: RAD.sm }]} />
        </Animated.View>
      )}
      {options.map((o, i) => (
        <Pressable key={o} style={sg.opt} onPress={() => { onChange(i); buzz('light'); }} accessibilityRole="button" accessibilityState={{ selected: i === index }}>
          <Text style={[sg.text, i === index && { color: inkOn(tints[i]) }]}>{o}</Text>
        </Pressable>
      ))}
    </View>
  );
}
const sg = StyleSheet.create({
  track: { flexDirection: 'row', padding: 3, borderRadius: RAD.md, backgroundColor: 'rgba(8,6,16,0.7)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.07)' },
  thumb: { position: 'absolute', top: 3, bottom: 3, left: 3, borderRadius: RAD.sm, overflow: 'hidden' },
  opt: { flex: 1, paddingVertical: SP[3], alignItems: 'center', justifyContent: 'center' },
  text: { fontFamily: 'Sora', fontWeight: '700', fontSize: 14, color: MUTED },
});

/** A metallic surface in the region's colour: dark at the base, lit across the top edge. */
/** The region's colour, shared down the Live screen so every metal surface wears it. */
export const AccentContext = React.createContext<string>(ILOWA_COLORS.gold);
const mixHex = (c: string, to: number, a: number) => {
  if (!c.startsWith('#') || c.length < 7) return c;
  return '#' + [1, 3, 5].map((i) => Math.round(parseInt(c.slice(i, i + 2), 16) + (to - parseInt(c.slice(i, i + 2), 16)) * a).toString(16).padStart(2, '0')).join('');
};

/** Premium metal in the region's colour: a brushed rim that catches the light, a fine brushed grain on a deep face,
 *  a specular top edge and an engraved inner bevel. On the web, the light follows your finger or pointer across
 *  the card and it tilts a touch toward you; it presses in when tapped. */
export function Metal({ accent: given, selected, style, children, interactive = true }: { accent?: string; selected?: boolean; style?: ViewStyle | ViewStyle[]; children: React.ReactNode; interactive?: boolean }) {
  const ctx = React.useContext(AccentContext);
  const accent = given || ctx;
  const [light, setLight] = useState<{ x: number; y: number } | null>(null);
  const [tilt, setTilt] = useState({ x: 0, y: 0 });
  const [down, setDown] = useState(false);
  const size = useRef({ w: 1, h: 1 });
  const web = Platform.OS === 'web' && interactive;
  const move = (e: any) => {
    const ne = e.nativeEvent; const x = ne.offsetX ?? ne.locationX, y = ne.offsetY ?? ne.locationY;
    if (x == null) return;
    setLight({ x, y });
    setTilt({ x: ((y / size.current.h) - 0.5) * -3, y: ((x / size.current.w) - 0.5) * 3 });
  };
  const flat = StyleSheet.flatten(style as any) || {};
  const radius = (flat.borderRadius as number) ?? RAD.md;
  const rim = selected
    ? [mixHex(accent, 255, 0.65), accent, mixHex(accent, 0, 0.45), mixHex(accent, 255, 0.4)]
    : [mixHex(accent, 255, 0.35) + 'AA', accent + '55', 'rgba(255,255,255,0.06)', mixHex(accent, 255, 0.2) + '66'];
  const pointer: any = web ? {
    onPointerMove: move, onPointerLeave: () => { setLight(null); setTilt({ x: 0, y: 0 }); setDown(false); },
    onPointerDown: () => setDown(true), onPointerUp: () => setDown(false),
  } : {};
  return (
    <View {...pointer} onLayout={(e) => { size.current = { w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height }; }}
      style={[{ borderRadius: radius, padding: 1.5, ...(Platform.OS === 'web' ? { transition: 'transform 180ms cubic-bezier(0.23,1,0.32,1)', boxShadow: `0 10px 30px rgba(0,0,0,0.45), 0 0 0 0.5px rgba(0,0,0,0.6)${selected ? `, 0 0 22px ${accent}33` : ''}` } as any : {}) },
        web && { transform: [{ perspective: 900 }, { rotateX: `${tilt.x}deg` }, { rotateY: `${tilt.y}deg` }, { scale: down ? 0.985 : 1 }] } as any,
        { margin: flat.margin, marginTop: flat.marginTop, marginBottom: flat.marginBottom, flex: flat.flex, width: flat.width, alignSelf: flat.alignSelf } as any]}>
      {/* the brushed rim */}
      <LinearGradient colors={rim as any} locations={[0, 0.35, 0.7, 1]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={[StyleSheet.absoluteFill, { borderRadius: radius }]} />
      <View style={[style as any, { margin: 0, marginTop: 0, marginBottom: 0, flex: undefined, width: undefined, alignSelf: undefined, borderRadius: radius - 1.5, overflow: 'hidden', borderWidth: 0 }]}>
        {/* the face: the region's colour deep in the metal */}
        <LinearGradient colors={[mixHex(accent, 0, 0.55) + (selected ? 'F2' : 'E6'), 'rgba(20,16,34,0.97)', 'rgba(8,6,16,0.99)']} locations={[0, 0.55, 1]} start={{ x: 0.1, y: 0 }} end={{ x: 0.9, y: 1 }} style={StyleSheet.absoluteFill} />
        {/* brushed grain (web: a fine repeating line) */}
        {Platform.OS === 'web' && <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundImage: 'repeating-linear-gradient(90deg, rgba(255,255,255,0.018) 0px, rgba(255,255,255,0.018) 1px, transparent 1px, transparent 3px)', opacity: 0.9 } as any]} />}
        {/* specular top edge and the engraved inner bevel */}
        <LinearGradient colors={['rgba(255,255,255,0.2)', 'rgba(255,255,255,0)']} locations={[0, 1]} style={[StyleSheet.absoluteFill, { height: 22 }]} pointerEvents="none" />
        <View pointerEvents="none" style={[StyleSheet.absoluteFill, { borderRadius: radius - 1.5, borderWidth: 1, borderTopColor: 'rgba(255,255,255,0.12)', borderLeftColor: 'rgba(255,255,255,0.05)', borderRightColor: 'rgba(0,0,0,0.35)', borderBottomColor: 'rgba(0,0,0,0.5)' }]} />
        {/* the light that follows you */}
        {web && light && <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundImage: `radial-gradient(260px circle at ${light.x}px ${light.y}px, ${mixHex(accent, 255, 0.5)}33, transparent 60%)` } as any]} />}
        {children}
      </View>
    </View>
  );
}

type Point = { t: number; clock: number; v: number; paused: boolean };
/** The marks the chart draws at the minute they happened. */
export const MARK: Record<string, { glyph: string; word: string; bg: string; fg: string }> = {
  goal: { glyph: '●', word: 'Goal', bg: '#F1EEF7', fg: '#0E0B1A' },
  yellow_card: { glyph: '', word: 'Yellow card', bg: '#F5C518', fg: '#0E0B1A' },
  red_card: { glyph: '', word: 'Red card', bg: '#E5484D', fg: '#F1EEF7' },
  var: { glyph: 'V', word: 'VAR check', bg: '#7C5CFF', fg: '#F1EEF7' },
  corner: { glyph: '⚑', word: 'Corner', bg: 'rgba(241,238,247,0.18)', fg: '#F1EEF7' },
};

export type ChartMark = { minute: number; kind: string; label: string };


/** The probability over the match. Drag along it to read any minute; pauses are shaded. */
export function ScrubChart({ points, accent, height = 156, frozen, reduced, entry, marks = [] }: { points: Point[]; accent: string; height?: number; frozen?: boolean; reduced?: boolean; entry?: { price: number; long: boolean } | null; marks?: ChartMark[] }) {
  const [w, setW] = useState(0);
  const [at, setAt] = useState<number | null>(null);
  const ring = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (reduced || frozen) { ring.setValue(0); return; }
    const loop = Animated.loop(Animated.timing(ring, { toValue: 1, duration: 1600, easing: EASE, useNativeDriver: ND }));
    loop.start();
    return () => loop.stop();
  }, [reduced, frozen]);
  const n = points.length;
  const pad = 6;
  const x = (i: number) => (n < 2 ? w : pad + (i / (n - 1)) * (w - pad * 2));
  const y = (v: number) => height - 8 - v * (height - 16);
  const pan = useMemo(() => PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponder: (_, g) => Math.abs(g.dx) > Math.abs(g.dy),
    onPanResponderGrant: (e) => setAt(Math.round(((e.nativeEvent.locationX - pad) / Math.max(1, w - pad * 2)) * (n - 1))),
    onPanResponderMove: (e) => setAt(Math.max(0, Math.min(n - 1, Math.round(((e.nativeEvent.locationX - pad) / Math.max(1, w - pad * 2)) * (n - 1))))),
    onPanResponderRelease: () => setAt(null),
    onPanResponderTerminate: () => setAt(null),
  }), [w, n]);
  if (n < 2) return <View style={{ height, justifyContent: 'center' }}><Text style={{ ...TYPE.caption, color: MUTED, textAlign: 'center' }}>The line draws itself as prices move.</Text></View>;
  const line = points.map((p, i) => `${x(i).toFixed(1)},${y(p.v).toFixed(1)}`).join(' ');
  const area = `M${x(0)},${height} L${points.map((p, i) => `${x(i).toFixed(1)},${y(p.v).toFixed(1)}`).join(' L')} L${x(n - 1)},${height} Z`;
  // shaded bands where trading was paused
  const bands: { a: number; b: number }[] = [];
  points.forEach((p, i) => { if (p.paused) { const last = bands[bands.length - 1]; if (last && last.b === i - 1) last.b = i; else bands.push({ a: i, b: i }); } });
  const sel = at != null ? points[Math.max(0, Math.min(n - 1, at))] : null;
  // each match moment sits over the first price taken at or after its minute
  const placed = marks.filter((m) => MARK[m.kind]).map((m) => {
    const i = points.findIndex((p) => p.clock >= m.minute * 60 && p.clock > 0);
    return i < 0 ? null : { ...m, i };
  }).filter(Boolean) as (ChartMark & { i: number })[];
  const selMinute = sel && sel.clock > 0 ? Math.floor(sel.clock / 60) : null;
  const atSel = selMinute == null ? [] : placed.filter((m) => Math.abs(m.minute - selMinute) <= 1);
  const lx = x(n - 1), ly = y(points[n - 1].v);
  return (
    <View style={{ height, marginTop: SP[3] }} onLayout={(e) => setW(e.nativeEvent.layout.width)} {...pan.panHandlers}>
      {w > 0 && (
        <Svg width={w} height={height}>
          <Defs>
            <SvgGradient id="fill" x1="0" y1="0" x2="0" y2="1">
              <Stop offset="0" stopColor={accent} stopOpacity={0.28} />
              <Stop offset="1" stopColor={accent} stopOpacity={0} />
            </SvgGradient>
          </Defs>
          {[0.25, 0.5, 0.75].map((g) => <Line key={g} x1={0} x2={w} y1={y(g)} y2={y(g)} stroke="rgba(255,255,255,0.06)" strokeWidth={1} strokeDasharray="2,5" />)}
          {bands.map((b) => <Rect key={b.a} x={x(b.a) - 2} y={0} width={Math.max(4, x(b.b) - x(b.a) + 4)} height={height} fill={WISDOM} opacity={0.18} />)}
          <Path d={area} fill="url(#fill)" />
          <Polyline points={line} fill="none" stroke={accent} strokeWidth={2.25} strokeLinejoin="round" strokeLinecap="round" />
          {entry && <Line x1={0} x2={w} y1={y(entry.price)} y2={y(entry.price)} stroke={entry.long ? UP : DOWN} strokeWidth={1.5} strokeDasharray="6,4" opacity={0.9} />}
          {sel && <Line x1={x(at!)} x2={x(at!)} y1={0} y2={height} stroke="rgba(255,255,255,0.35)" strokeWidth={1} />}
        </Svg>
      )}
      {w > 0 && !sel && (
        <View pointerEvents="none" style={{ position: 'absolute', left: lx - 9, top: ly - 9, width: 18, height: 18, alignItems: 'center', justifyContent: 'center' }}>
          <Animated.View style={{ position: 'absolute', width: 18, height: 18, borderRadius: 9, backgroundColor: accent, opacity: ring.interpolate({ inputRange: [0, 1], outputRange: [0.45, 0] }), transform: [{ scale: ring.interpolate({ inputRange: [0, 1], outputRange: [0.5, 1.8] }) }] }} />
          <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: accent, borderWidth: 1.5, borderColor: '#0E0B1A' }} />
        </View>
      )}
      {w > 0 && entry && (
        <View pointerEvents="none" style={[cs.entry, { top: Math.max(0, Math.min(height - 20, y(entry.price) - 20)), borderColor: (entry.long ? UP : DOWN) + '88' }]}>
          <Text style={[cs.entryText, { color: entry.long ? UP : DOWN }]}>YOUR {entry.long ? 'LONG' : 'SHORT'}  {(entry.price * 100).toFixed(1)}%</Text>
        </View>
      )}
      {w > 0 && placed.map((m, k) => {
        const g = MARK[m.kind];
        return (
          <View key={`${m.kind}${m.minute}${k}`} pointerEvents="none" style={[cs.mark, { left: x(m.i) - 8, backgroundColor: g.bg }, (m.kind === 'yellow_card' || m.kind === 'red_card') && cs.card]}>
            {!!g.glyph && <Text style={[cs.markText, { color: g.fg }]}>{g.glyph}</Text>}
          </View>
        );
      })}
      {sel && (
        <View pointerEvents="none" style={[cs.tip, { left: Math.max(0, Math.min(w - 112, x(at!) - 56)) }]}>
          <Text style={cs.tipBig}>{(sel.v * 100).toFixed(1)}%</Text>
          <Text style={cs.tipSmall}>{sel.clock > 0 ? `${Math.floor(sel.clock / 60)}'` : 'before kickoff'}{sel.paused ? '  ·  paused' : ''}</Text>
          {atSel.map((m, k) => <Text key={k} style={[cs.tipSmall, { color: INK, fontWeight: '700' }]}>{m.label}</Text>)}
        </View>
      )}
    </View>
  );
}
const cs = StyleSheet.create({
  mark: { position: 'absolute', top: 2, width: 16, height: 16, borderRadius: 8, alignItems: 'center', justifyContent: 'center', borderWidth: 1.5, borderColor: '#0E0B1A' },
  card: { width: 11, height: 15, borderRadius: 2, marginLeft: 2 },
  markText: { fontSize: 9, fontWeight: '900', lineHeight: 11 },
  tip: { position: 'absolute', top: 0, width: 112, paddingVertical: 6, borderRadius: RAD.sm, backgroundColor: 'rgba(14,11,26,0.94)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.12)', alignItems: 'center' },
  tipBig: { fontFamily: 'Sora', fontWeight: '700', fontSize: 15, color: INK, fontVariant: ['tabular-nums'] },
  tipSmall: { ...TYPE.caption, color: MUTED },
  entry: { position: 'absolute', left: 0, paddingHorizontal: 6, paddingVertical: 2, borderRadius: 4, borderWidth: 1, backgroundColor: 'rgba(10,8,20,0.85)' },
  entryText: { fontFamily: 'Sora', fontWeight: '700', fontSize: 10, letterSpacing: 0.8 },
});

export type Moment = { kind: string; at: number; minute: number; team: 'home' | 'away' | null; varType: string | null; outcome: string | null } | null;

/**
 * The match moments, drawn over the chart. While a VAR check is open: the referee's screen gesture traced in,
 * a scan line, and the price frozen behind it. When it's decided: the verdict stamp. On a goal: a band in the
 * scorer's colours sweeps in from their side.
 */
export function Moments({ event, varOpen, home, away, reduced, height = 156 }: {
  event: Moment; varOpen: boolean; home: string; away: string; reduced: boolean; height?: number;
}) {
  const [shown, setShown] = useState<Moment>(null);
  const seen = useRef<number>(0);
  const first = useRef(true);
  useEffect(() => {
    if (!event) return;
    // on first load, don't replay a moment from long ago
    if (first.current) { first.current = false; seen.current = event.at; if (Date.now() - event.at > 90e3) return; }
    else if (event.at === seen.current) return;
    seen.current = event.at;
    if (event.kind === 'var') return; // the open check is drawn from varOpen
    setShown(event);
    buzz(event.kind === 'goal' ? 'heavy' : 'light');
    const t = setTimeout(() => setShown(null), event.kind === 'goal' ? 3600 : 4600);
    return () => clearTimeout(t);
  }, [event?.at]);

  if (varOpen) return <VarCheck varType={event?.kind === 'var' ? event.varType : null} reduced={reduced} height={height} />;
  if (!shown) return null;
  if (shown.kind === 'goal') return <GoalBand side={shown.team ?? 'home'} club={shown.team === 'away' ? away : home} minute={shown.minute} reduced={reduced} height={height} />;
  const stands = shown.kind === 'var_end' && /stand/i.test(shown.outcome || '');
  const label = shown.kind === 'action_discarded' ? 'NO GOAL' : stands ? 'DECISION STANDS' : 'OVERTURNED';
  return <Verdict label={label} color={stands ? UP : DOWN} sub={shown.kind === 'action_discarded' ? 'The event was withdrawn. Trading resumes.' : 'VAR decision. Trading resumes.'} reduced={reduced} height={height} />;
}

function VarCheck({ varType, reduced, height }: { varType: string | null; reduced: boolean; height: number }) {
  // the four edges of the referee's "screen" gesture, traced one after another, then held, on a loop
  const edges = useRef([0, 1, 2, 3].map(() => new Animated.Value(reduced ? 1 : 0))).current;
  const scan = useRef(new Animated.Value(0)).current;
  const fade = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.timing(fade, { toValue: 1, duration: 220, easing: EASE, useNativeDriver: ND }).start();
    if (reduced) return;
    const draw = Animated.loop(Animated.sequence([
      ...edges.map((e) => Animated.timing(e, { toValue: 1, duration: 260, easing: EASE, useNativeDriver: ND })),
      Animated.delay(1400),
      Animated.parallel(edges.map((e) => Animated.timing(e, { toValue: 0, duration: 260, easing: EASE, useNativeDriver: ND }))),
      Animated.delay(200),
    ]));
    const sweep = Animated.loop(Animated.timing(scan, { toValue: 1, duration: 1800, easing: Easing.inOut(Easing.quad), useNativeDriver: ND }));
    draw.start(); sweep.start();
    return () => { draw.stop(); sweep.stop(); };
  }, [reduced]);
  const W = 132, H = 78, T = 3;
  return (
    <Animated.View pointerEvents="none" style={[mo.layer, { height, opacity: fade }]}>
      <LinearGradient colors={['rgba(40,22,84,0.9)', 'rgba(14,10,30,0.94)']} style={StyleSheet.absoluteFill} />
      {!reduced && (
        <Animated.View style={[mo.scan, { transform: [{ translateY: scan.interpolate({ inputRange: [0, 1], outputRange: [0, height - 2] }) }] }]} />
      )}
      <View style={{ width: W, height: H, marginBottom: SP[2] }}>
        <Animated.View style={[mo.edge, { top: 0, left: 0, width: W, height: T, transform: [{ scaleX: edges[0] }], transformOrigin: 'left' as any }]} />
        <Animated.View style={[mo.edge, { top: 0, right: 0, width: T, height: H, transform: [{ scaleY: edges[1] }], transformOrigin: 'top' as any }]} />
        <Animated.View style={[mo.edge, { bottom: 0, right: 0, width: W, height: T, transform: [{ scaleX: edges[2] }], transformOrigin: 'right' as any }]} />
        <Animated.View style={[mo.edge, { bottom: 0, left: 0, width: T, height: H, transform: [{ scaleY: edges[3] }], transformOrigin: 'bottom' as any }]} />
        <View style={[StyleSheet.absoluteFill, { alignItems: 'center', justifyContent: 'center' }]}>
          <Text style={mo.var}>VAR</Text>
        </View>
      </View>
      <Text style={mo.title}>CHECKING {varType ? varType.toUpperCase() : 'THE INCIDENT'}</Text>
      <Text style={mo.sub}>Trading is paused. Nobody can be closed out until it's decided.</Text>
    </Animated.View>
  );
}

function Verdict({ label, color, sub, reduced, height }: { label: string; color: string; sub: string; reduced: boolean; height: number }) {
  const s = useRef(new Animated.Value(reduced ? 1 : 1.14)).current;
  const o = useRef(new Animated.Value(reduced ? 1 : 0)).current;
  useEffect(() => {
    if (reduced) return;
    Animated.parallel([
      Animated.timing(s, { toValue: 1, duration: 260, easing: EASE, useNativeDriver: ND }),
      Animated.timing(o, { toValue: 1, duration: 200, easing: EASE, useNativeDriver: ND }),
    ]).start();
  }, []);
  return (
    <View pointerEvents="none" style={[mo.layer, { height, backgroundColor: 'rgba(10,8,20,0.72)' }]}>
      <Animated.View style={[mo.stamp, { borderColor: color, opacity: o, transform: [{ scale: s }, { rotate: '-4deg' }] }]}>
        <Text style={[mo.stampText, { color }]}>{label}</Text>
      </Animated.View>
      <Text style={[mo.sub, { marginTop: SP[3] }]}>{sub}</Text>
    </View>
  );
}

function GoalBand({ side, club, minute, reduced, height }: { side: 'home' | 'away'; club: string; minute: number; reduced: boolean; height: number }) {
  const c = clubOf(club);
  const x = useRef(new Animated.Value(reduced ? 0 : side === 'home' ? -1 : 1)).current;
  const word = useRef(new Animated.Value(reduced ? 1 : 0.9)).current;
  useEffect(() => {
    if (reduced) return;
    Animated.sequence([
      Animated.timing(x, { toValue: 0, duration: 420, easing: Easing.bezier(0.16, 1, 0.3, 1), useNativeDriver: ND }),
      Animated.timing(word, { toValue: 1, duration: 260, easing: EASE, useNativeDriver: ND }),
    ]).start();
  }, []);
  return (
    <View pointerEvents="none" style={[mo.layer, { height, overflow: 'hidden', backgroundColor: 'transparent' }]}>
      <Animated.View style={[StyleSheet.absoluteFill, { transform: [{ translateX: x.interpolate({ inputRange: [-1, 1], outputRange: [-420, 420] }) }] }]}>
        <LinearGradient colors={[c.primary, c.primary, c.secondary]} locations={[0, 0.78, 1]} start={{ x: side === 'home' ? 0 : 1, y: 0 }} end={{ x: side === 'home' ? 1 : 0, y: 0.4 }} style={StyleSheet.absoluteFill} />
        <LinearGradient colors={['rgba(255,255,255,0.28)', 'rgba(255,255,255,0)']} locations={[0, 0.5]} style={StyleSheet.absoluteFill} />
      </Animated.View>
      <Animated.Text style={[mo.goal, { color: inkOn(c.primary), transform: [{ scale: word }] }]}>GOAL</Animated.Text>
      <Text style={[mo.goalSub, { color: inkOn(c.primary) }]}>{c.code}  ·  {minute}'</Text>
    </View>
  );
}

const mo = StyleSheet.create({
  layer: { position: 'absolute', left: 0, right: 0, bottom: 0, borderRadius: RAD.md, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  scan: { position: 'absolute', left: 0, right: 0, top: 0, height: 2, backgroundColor: 'rgba(200,180,255,0.35)' },
  edge: { position: 'absolute', backgroundColor: '#E9E2FF', borderRadius: 2 },
  var: { fontFamily: 'Sora', fontWeight: '800', fontSize: 30, letterSpacing: 8, color: '#F1EEF7', marginLeft: 8 },
  title: { fontFamily: 'Sora', fontWeight: '700', fontSize: 13, letterSpacing: 2.4, color: '#E9E2FF' },
  sub: { ...TYPE.caption, color: 'rgba(241,238,247,0.7)', marginTop: 4, textAlign: 'center', paddingHorizontal: SP[4] },
  stamp: { borderWidth: 2.5, borderRadius: RAD.sm, paddingHorizontal: SP[4], paddingVertical: SP[2] },
  stampText: { fontFamily: 'Sora', fontWeight: '800', fontSize: 24, letterSpacing: 3 },
  goal: { fontFamily: 'Sora', fontWeight: '800', fontSize: 64, letterSpacing: 10, marginLeft: 10 },
  goalSub: { fontFamily: 'Sora', fontWeight: '700', fontSize: 14, letterSpacing: 2, marginTop: -4 },
});

/** The Elder for the user's region, watching the match with them. */
export function ElderWatching({ name, region, line, avatar, accent }: { name: string; region: string; line: string; avatar: any; accent: string }) {
  const src = typeof avatar === 'string' ? { uri: avatar } : avatar;
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: SP[3], marginTop: SP[3] }}>
      <View style={{ width: 34, height: 34, borderRadius: 17, overflow: 'hidden', borderWidth: 1.5, borderColor: accent + 'AA', backgroundColor: 'rgba(255,255,255,0.06)' }}>
        {src ? <Image source={src} style={{ width: 34, height: 34 }} /> : null}
      </View>
      <View style={{ flex: 1 }}>
        <Text style={{ ...TYPE.caption, color: accent, fontWeight: '700', letterSpacing: 0.6 }}>{name.toUpperCase()}  ·  {region}</Text>
        <Text style={{ ...TYPE.bodySm, color: 'rgba(241,238,247,0.8)', fontStyle: 'italic' }} numberOfLines={2}>{line}</Text>
      </View>
    </View>
  );
}

/** The Elder's call on this match: their side and number from before kickoff, how it stands now, and Follow. */
export function ElderCall({ name, region, line, avatar, accent, pick, probability, now, settled, right, closing, onFollow, following }: {
  name: string; region: string; line: string; avatar: any; accent: string; pick: string; probability: number; now?: number | null;
  settled: boolean; right?: boolean; closing?: number | null; onFollow: () => void; following: boolean;
}) {
  const src = typeof avatar === 'string' ? { uri: avatar } : avatar;
  const move = now != null ? (now - probability) * 100 : null;
  const clv = closing != null ? (closing - probability) * 100 : null;
  return (
    <Metal accent={accent} style={{ marginTop: SP[3], padding: SP[4] } as any}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: SP[3] }}>
        <View style={{ width: 40, height: 40, borderRadius: 20, overflow: 'hidden', borderWidth: 1.5, borderColor: accent + 'AA', backgroundColor: 'rgba(255,255,255,0.06)' }}>
          {src ? <Image source={src} style={{ width: 40, height: 40 }} /> : null}
        </View>
        <View style={{ flex: 1 }}>
          <Text style={{ ...TYPE.caption, color: accent, fontWeight: '700', letterSpacing: 0.6 }}>{name.toUpperCase()}'S CALL  ·  {region}</Text>
          <Text style={{ ...TYPE.h3, color: INK }}>{pick} <Text style={{ color: accent, fontVariant: ['tabular-nums'] }}>{(probability * 100).toFixed(0)}%</Text></Text>
        </View>
        {!settled && (
          <Press onPress={onFollow} label={`Follow ${name}: long ${pick}`}>
            <View style={{ paddingHorizontal: SP[4], paddingVertical: SP[2], borderRadius: 999, backgroundColor: following ? 'transparent' : accent, borderWidth: 1.5, borderColor: accent }}>
              <Text style={{ ...TYPE.bodySm, fontWeight: '800', color: following ? accent : inkOn(accent) }}>{following ? 'Following' : 'Follow'}</Text>
            </View>
          </Press>
        )}
      </View>
      <Text style={{ ...TYPE.bodySm, color: 'rgba(241,238,247,0.8)', fontStyle: 'italic', marginTop: SP[2] }} numberOfLines={2}>{line}</Text>
      <Text style={{ ...TYPE.caption, color: MUTED, marginTop: SP[2] }}>
        {settled ? (right ? 'Called it. ' : 'Missed this one; it stays on the record. ') : ''}
        {clv != null ? `Called at ${(probability * 100).toFixed(1)}%, closed at ${(closing! * 100).toFixed(1)}% (${clv >= 0 ? '+' : ''}${clv.toFixed(1)} vs the line). ` : 'Read from TxLINE prices before kickoff, frozen five minutes out. '}
        {!settled && move != null && Math.abs(move) >= 0.5 ? `Now ${(now! * 100).toFixed(1)}%.` : ''}
      </Text>
    </Metal>
  );
}

/** The receipt after a trade: slides up, holds, and stays until the next action. */
export function Confirmed({ text, tint, reduced }: { text: string; tint: string; reduced?: boolean }) {
  const y = useRef(new Animated.Value(reduced ? 0 : 14)).current;
  const o = useRef(new Animated.Value(reduced ? 1 : 0)).current;
  useEffect(() => {
    if (reduced) return;
    y.setValue(14); o.setValue(0);
    Animated.parallel([
      Animated.timing(y, { toValue: 0, duration: 280, easing: EASE, useNativeDriver: ND }),
      Animated.timing(o, { toValue: 1, duration: 220, easing: EASE, useNativeDriver: ND }),
    ]).start();
    buzz('heavy');
  }, [text]);
  return (
    <Animated.View style={{ marginTop: SP[3], borderRadius: RAD.md, overflow: 'hidden', borderWidth: 1, borderColor: tint + '88', opacity: o, transform: [{ translateY: y }] }}>
      <LinearGradient colors={[tint + '30', 'rgba(14,11,26,0.92)']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={StyleSheet.absoluteFill} />
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: SP[3], padding: SP[3] }}>
        <View style={{ width: 22, height: 22, borderRadius: 11, backgroundColor: tint, alignItems: 'center', justifyContent: 'center' }}>
          <Text style={{ color: inkOn(tint), fontWeight: '900', fontSize: 13 }}>✓</Text>
        </View>
        <Text style={{ ...TYPE.bodySm, color: INK, fontWeight: '600', flex: 1 }}>{text}</Text>
      </View>
    </Animated.View>
  );
}
