// The match's big moments. GOAL: the word in Suwe's lettering (Lilita One, extruded), a ball struck across the
// screen into a rippling net with a motion trail, a shake and confetti in the club's colours, then the scorer's
// number and name on a waving flag of the club's crest. Full time: both crests with their scorers underneath and,
// in the middle, the winner's crest on a polished 3D shield you can tilt with your finger.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Easing, Image, Modal, PanResponder, Platform, Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { useFonts } from 'expo-font';
import Svg, { Circle, Defs, G, Line, LinearGradient as SvgLinear, Path, Polygon, RadialGradient, Stop } from 'react-native-svg';
import { SP, TYPE } from '../../theme/tokens';
import { clubOf, crestOf } from '../../lib/liveline/clubs';
import { ClubBadge, EASE } from './LiveParts';
import { sideColours } from './MatchStory';
import { GoalScene } from './GoalScene';
import { ShieldRenderer, webglOK } from './Story3D';
import { shareStory, storyName, storyPlan, storyVideo, type StoryInput } from './StoryShare';

const ND = Platform.OS !== 'web';
const INK = '#F1EEF7';
const LANTERN = '#FFD23F';   // Suwe's lantern yellow
const SUWE_INK = '#1B1208';
const DISPLAY = 'LilitaOne';
const SHOUT = 'Bangers';   // Suwe's shout lettering

function useSuweFont() {
  const [ok] = useFonts({ [DISPLAY]: require('../../../assets/fonts/LilitaOne-Regular.ttf'), [SHOUT]: require('../../../assets/fonts/Bangers-Regular.ttf') });
  return ok;
}

/** A crest as a plain image (a real <img> on the web, for the same iOS reason as ClubBadge). */
function Crest({ name, size }: { name: string; size: number }) {
  const src = crestOf(name);
  if (!src) return <Text style={{ fontFamily: DISPLAY, fontSize: size * 0.4, color: INK }}>{clubOf(name).code}</Text>;
  return Platform.OS === 'web'
    ? React.createElement('img', { src, alt: `${name} crest`, draggable: false, style: { width: size, height: size, objectFit: 'contain', display: 'block' } })
    : <Image source={{ uri: src }} style={{ width: size, height: size }} resizeMode="contain" />;
}

/** A tiny shared clock for frame-driven pieces (the flag's wave). */
function useTime(on: boolean) {
  const [t, setT] = useState(0);
  useEffect(() => {
    if (!on) return;
    let raf = 0; const start = performance.now();
    const step = (now: number) => { setT((now - start) / 1000); raf = requestAnimationFrame(step); };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [on]);
  return t;
}

/** A banner in the club's colours with the crest on it, no pole: cut into strips that ripple along its whole
 *  length like cloth held up in the wind, with a hem stripe and light catching the folds. */
export function WavyFlag({ club, width = 280, height = 120, on = true }: { club: string; width?: number; height?: number; on?: boolean }) {
  const t = useTime(on);
  const c = clubOf(club);
  const N = 24, sw = width / N;
  return (
    <View style={{ width, height: height + 26, flexDirection: 'row', alignItems: 'center' }}>
      {Array.from({ length: N }, (_, i) => {
        const k = i / (N - 1);
        const phase = t * 4.6 - i * 0.42;
        const dy = Math.sin(phase) * 8 + Math.sin(k * Math.PI) * 3;    // a travelling wave over a gentle sag
        const sy = 1 - Math.abs(Math.cos(phase)) * 0.05;                // folds pinch the cloth a little
        const shade = Math.cos(phase) * 0.24;
        return (
          <View key={i} style={{ width: sw, height, overflow: 'hidden', transform: [{ translateY: dy }, { scaleY: sy }] }}>
            <View style={{ position: 'absolute', left: -i * sw, width, height }}>
              <View style={{ flex: 1, backgroundColor: c.primary }} />
              <View style={{ position: 'absolute', left: 0, right: 0, top: height * 0.08, height: height * 0.06, backgroundColor: c.secondary, opacity: 0.85 }} />
              <View style={{ position: 'absolute', left: 0, right: 0, bottom: height * 0.08, height: height * 0.06, backgroundColor: c.secondary, opacity: 0.85 }} />
              <View style={{ position: 'absolute', left: width / 2 - height * 0.36, top: height * 0.14, width: height * 0.72, height: height * 0.72, borderRadius: height, backgroundColor: 'rgba(255,255,255,0.94)', alignItems: 'center', justifyContent: 'center' }}>
                <Crest name={club} size={height * 0.54} />
              </View>
            </View>
            <View style={[StyleSheet.absoluteFill, { backgroundColor: shade > 0 ? '#FFFFFF' : '#000000', opacity: Math.abs(shade) }]} />
          </View>
        );
      })}
    </View>
  );
}

/** The football: a shaded sphere with its panels, spinning. */
function Football({ size, spin }: { size: number; spin: Animated.AnimatedInterpolation<string> | string }) {
  const r = size / 2;
  const pent = (cx: number, cy: number, rr: number) => [0, 1, 2, 3, 4].map((k) => { const a = -Math.PI / 2 + (k * 2 * Math.PI) / 5; return `${cx + rr * Math.cos(a)},${cy + rr * Math.sin(a)}`; }).join(' ');
  return (
    <View style={{ width: size, height: size }}>
      <Animated.View style={{ width: size, height: size, transform: [{ rotate: spin as any }] }}>
        <Svg width={size} height={size}>
          <Defs>
            <RadialGradient id="fb" cx="36%" cy="30%" r="72%"><Stop offset="0" stopColor="#FFFFFF" /><Stop offset="0.6" stopColor="#E9E9EF" /><Stop offset="1" stopColor="#7C7A88" /></RadialGradient>
          </Defs>
          <Circle cx={r} cy={r} r={r - 1} fill="url(#fb)" stroke="#1A1820" strokeWidth={1.2} />
          <Polygon points={pent(r, r, r * 0.3)} fill="#16141C" />
          {[0, 1, 2, 3, 4].map((k) => { const a = -Math.PI / 2 + (k * 2 * Math.PI) / 5; const px = r + r * 0.72 * Math.cos(a), py = r + r * 0.72 * Math.sin(a); return (
            <G key={k}>
              <Line x1={r + r * 0.3 * Math.cos(a)} y1={r + r * 0.3 * Math.sin(a)} x2={px} y2={py} stroke="#16141C" strokeWidth={1.4} />
              <Polygon points={pent(px, py, r * 0.2)} fill="#16141C" opacity={0.85} />
            </G>
          ); })}
        </Svg>
      </Animated.View>
      {/* the light stays put while the ball spins */}
      <View pointerEvents="none" style={{ position: 'absolute', left: size * 0.22, top: size * 0.16, width: size * 0.26, height: size * 0.18, borderRadius: size, backgroundColor: 'rgba(255,255,255,0.55)' }} />
    </View>
  );
}

/** Extruded lettering, Suwe-style: the front face in lantern yellow over a stack of ink layers for depth. */
function Letter({ ch, size, delay, reduced }: { ch: string; size: number; delay: number; reduced?: boolean }) {
  const a = useRef(new Animated.Value(reduced ? 1 : 0)).current;
  const wob = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (reduced) return;
    Animated.sequence([
      Animated.delay(delay),
      Animated.spring(a, { toValue: 1, friction: 4.2, tension: 120, useNativeDriver: ND }),
    ]).start();
    const loop = Animated.loop(Animated.sequence([
      Animated.timing(wob, { toValue: 1, duration: 520, easing: Easing.inOut(Easing.sin), useNativeDriver: ND }),
      Animated.timing(wob, { toValue: 0, duration: 520, easing: Easing.inOut(Easing.sin), useNativeDriver: ND }),
    ]));
    const t = setTimeout(() => loop.start(), delay + 500);
    return () => { clearTimeout(t); loop.stop(); };
  }, []);
  const depth = 7;
  const face = { fontFamily: DISPLAY, fontSize: size, lineHeight: size * 1.08, includeFontPadding: false } as const;
  return (
    <Animated.View style={{
      opacity: a.interpolate({ inputRange: [0, 0.2, 1], outputRange: [0, 1, 1] }),
      transform: [
        { translateY: Animated.add(a.interpolate({ inputRange: [0, 1], outputRange: [-size * 0.9, 0] }), wob.interpolate({ inputRange: [0, 1], outputRange: [0, -size * 0.06] })) },
        { scale: a.interpolate({ inputRange: [0, 1], outputRange: [2.6, 1] }) },
        { rotate: a.interpolate({ inputRange: [0, 1], outputRange: [`${delay % 2 ? -24 : 20}deg`, `${(delay / 70) % 2 ? -4 : 3}deg`] }) },
      ],
    }}>
      {Array.from({ length: depth }, (_, i) => (
        <Text key={i} style={[face, { position: 'absolute', left: (depth - i) * 1.1, top: (depth - i) * 1.4, color: i === 0 ? '#000000' : SUWE_INK, opacity: i === 0 ? 0.35 : 1 }]}>{ch}</Text>
      ))}
      <Text style={[face, { color: LANTERN, textShadowColor: '#FFF6C9', textShadowRadius: 0.1, textShadowOffset: { width: 0, height: -1.5 } }]}>{ch}</Text>
    </Animated.View>
  );
}

export type GoalInfo = { side: 'home' | 'away'; minute: number; player?: { name: string; number: string } };

/** The goal moment, full screen. Tap anywhere to close; it closes itself after seven seconds. */
export function GoalShow({ goal, home, away, score, onDone, reduced }: { goal: GoalInfo | null; home: string; away: string; score: { home: number; away: number } | null; onDone: () => void; reduced?: boolean }) {
  const fontOk = useSuweFont();
  const { width: W, height: H } = useWindowDimensions();
  const club = goal ? (goal.side === 'home' ? home : away) : home;
  const col = sideColours(home, away);
  const tint = goal?.side === 'home' ? col.home : col.away;
  const shot = useRef(new Animated.Value(0)).current;
  const net = useRef(new Animated.Value(0)).current;
  const shake = useRef(new Animated.Value(0)).current;
  const rays = useRef(new Animated.Value(0)).current;
  const card = useRef(new Animated.Value(0)).current;
  const fromLeft = goal?.side === 'home';   // home attacks right, so the ball flies left to right
  useEffect(() => {
    if (!goal) return;
    shot.setValue(0); net.setValue(0); shake.setValue(0); card.setValue(0); rays.setValue(0);
    if (Platform.OS !== 'web') import('expo-haptics').then((h) => h.notificationAsync(h.NotificationFeedbackType.Success)).catch(() => {});
    Animated.loop(Animated.timing(rays, { toValue: 1, duration: 9000, easing: Easing.linear, useNativeDriver: ND })).start();
    Animated.sequence([
      Animated.delay(450),
      Animated.timing(shot, { toValue: 1, duration: reduced ? 1 : 620, easing: Easing.bezier(0.2, 0.7, 0.3, 1), useNativeDriver: ND }),
      Animated.parallel([
        Animated.sequence([
          Animated.timing(net, { toValue: 1, duration: 140, useNativeDriver: ND }),
          Animated.spring(net, { toValue: 0, friction: 3, tension: 90, useNativeDriver: ND }),
        ]),
        reduced ? Animated.delay(1) : Animated.sequence([0, 1, 2, 3, 4, 5].map((i) => Animated.timing(shake, { toValue: i % 2 ? -1 : 1, duration: 45, useNativeDriver: ND })).concat([Animated.timing(shake, { toValue: 0, duration: 60, useNativeDriver: ND })]) as any),
      ]),
      Animated.delay(300),
      Animated.spring(card, { toValue: 1, friction: 6, tension: 70, useNativeDriver: ND }),
    ]).start();
    const t = setTimeout(onDone, 7500);
    return () => clearTimeout(t);
  }, [goal?.minute, goal?.side]);
  // confetti in both of the scoring club's colours
  const bits = useMemo(() => Array.from({ length: 46 }, (_, i) => ({ x: Math.random() * W, d: 1600 + Math.random() * 1800, s: 6 + Math.random() * 8, c: [tint, clubOf(club).secondary, LANTERN, '#FFFFFF'][i % 4], r: Math.random() * 720, delay: 900 + Math.random() * 900 })), [goal?.minute, W]);
  const web = Platform.OS === 'web';
  const [cardOn, setCardOn] = useState(false);
  useEffect(() => { setCardOn(false); }, [goal?.minute, goal?.side]);
  useEffect(() => { if (web && cardOn) Animated.spring(card, { toValue: 1, friction: 6, tension: 70, useNativeDriver: ND }).start(); }, [cardOn]);
  if (!goal) return null;
  const ballSize = 64;
  const startX = fromLeft ? -ballSize * 1.5 : W + ballSize * 0.5, endX = fromLeft ? W - ballSize * 1.6 : ballSize * 0.6;
  const bx = shot.interpolate({ inputRange: [0, 1], outputRange: [startX, endX] });
  const by = shot.interpolate({ inputRange: [0, 0.5, 1], outputRange: [H * 0.72, H * 0.5, H * 0.56] });
  const bs = shot.interpolate({ inputRange: [0, 1], outputRange: [1.35, 0.62] });
  const spin = shot.interpolate({ inputRange: [0, 1], outputRange: ['0deg', fromLeft ? '900deg' : '-900deg'] });
  const netX = fromLeft ? W - 150 : 0;
  return (
    <Modal transparent visible animationType="fade" onRequestClose={onDone}>
      <Pressable onPress={onDone} style={{ flex: 1 }} accessibilityLabel={`Goal, ${club}. Tap to close`}>
        <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(6,4,12,0.95)', transform: [{ translateX: shake.interpolate({ inputRange: [-1, 1], outputRange: [-9, 9] }) }, { translateY: shake.interpolate({ inputRange: [-1, 1], outputRange: [5, -5] }) }] }]}>
          {web && <GoalScene fromLeft={!!fromLeft} tint={tint} font={fontOk ? SHOUT : 'Impact, sans-serif'} onBubble={() => setTimeout(() => setCardOn(true), 450)} />}
          {!web && <>
          {/* the burst behind everything */}
          <Animated.View style={{ position: 'absolute', left: W / 2 - H, top: H * 0.3 - H, width: H * 2, height: H * 2, transform: [{ rotate: rays.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] }) }] }}>
            <Svg width={H * 2} height={H * 2}>
              <Defs><RadialGradient id="burst" cx="50%" cy="50%" r="50%"><Stop offset="0" stopColor={tint} stopOpacity={0.75} /><Stop offset="0.5" stopColor={tint} stopOpacity={0.12} /><Stop offset="1" stopColor={tint} stopOpacity={0} /></RadialGradient></Defs>
              <Circle cx={H} cy={H} r={H} fill="url(#burst)" />
              {Array.from({ length: 16 }, (_, i) => { const a = (i / 16) * Math.PI * 2, b = a + 0.09; return <Polygon key={i} points={`${H},${H} ${H + H * Math.cos(a)},${H + H * Math.sin(a)} ${H + H * Math.cos(b)},${H + H * Math.sin(b)}`} fill="#FFFFFF" opacity={0.06} />; })}
            </Svg>
          </Animated.View>

          {/* GOAL, in Suwe's letters */}
          {fontOk && (
            <View style={{ position: 'absolute', top: H * 0.16, left: 0, right: 0, flexDirection: 'row', justifyContent: 'center' }}>
              {'GOAL!'.split('').map((ch, i) => <Letter key={i} ch={ch} size={Math.min(110, W / 4.4)} delay={i * 70} reduced={reduced} />)}
            </View>
          )}

          {/* the net it hits */}
          <Animated.View style={{ position: 'absolute', left: netX, top: H * 0.43, width: 150, height: 150, opacity: Animated.multiply(shot.interpolate({ inputRange: [0, 0.6, 1], outputRange: [0, 0.4, 1] }), card.interpolate({ inputRange: [0, 0.5], outputRange: [1, 0], extrapolate: 'clamp' })), transform: [{ scaleX: net.interpolate({ inputRange: [0, 1], outputRange: [1, fromLeft ? 1.18 : 1.18] }) }, { translateX: net.interpolate({ inputRange: [0, 1], outputRange: [0, fromLeft ? 14 : -14] }) }] }}>
            <Svg width={150} height={150}>
              {Array.from({ length: 11 }, (_, i) => <Line key={`v${i}`} x1={i * 15} y1={0} x2={i * 15} y2={150} stroke="#FFFFFF" strokeOpacity={0.5} strokeWidth={1} />)}
              {Array.from({ length: 11 }, (_, i) => <Line key={`h${i}`} x1={0} y1={i * 15} x2={150} y2={i * 15} stroke="#FFFFFF" strokeOpacity={0.5} strokeWidth={1} />)}
              <Path d={fromLeft ? 'M0,0 L0,150' : 'M150,0 L150,150'} stroke="#FFFFFF" strokeWidth={6} />
              <Path d="M0,0 L150,0" stroke="#FFFFFF" strokeWidth={6} />
            </Svg>
          </Animated.View>

          {/* speed lines and the ball with its trail */}
          {[0.82, 0.64, 0.46, 0.28].map((lag, i) => (
            <Animated.View key={i} pointerEvents="none" style={{ position: 'absolute', left: 0, top: 0, opacity: shot.interpolate({ inputRange: [0, 0.15, 0.9, 1], outputRange: [0, 0.18 + i * 0.08, 0.18 + i * 0.08, 0] }), transform: [{ translateX: shot.interpolate({ inputRange: [0, 1], outputRange: [startX, endX - (fromLeft ? 1 : -1) * (4 - i) * 26] }) }, { translateY: by }, { scale: bs }] }}>
              <View style={{ width: ballSize, height: ballSize, borderRadius: ballSize, backgroundColor: '#FFFFFF', opacity: 0.5 * lag }} />
            </Animated.View>
          ))}
          {[0.4, 0.55, 0.7].map((y, i) => (
            <Animated.View key={`s${i}`} pointerEvents="none" style={{ position: 'absolute', top: H * y, left: 0, width: W * 0.6, height: 2, backgroundColor: '#FFFFFF', opacity: shot.interpolate({ inputRange: [0, 0.3, 0.8, 1], outputRange: [0, 0.35, 0.2, 0] }), transform: [{ translateX: shot.interpolate({ inputRange: [0, 1], outputRange: fromLeft ? [-W * 0.6, W] : [W, -W * 0.6] }) }] }} />
          ))}
          <Animated.View style={{ position: 'absolute', left: 0, top: 0, opacity: card.interpolate({ inputRange: [0, 0.5], outputRange: [1, 0], extrapolate: 'clamp' }), transform: [{ translateX: bx }, { translateY: by }, { scale: bs }] }}>
            <Football size={ballSize} spin={spin} />
          </Animated.View>

          {/* confetti */}
          {!reduced && bits.map((b, i) => <Confetti key={i} {...b} H={H} />)}

          </>}
          {/* the scorer on the club's banner */}
          <Animated.View style={{ position: 'absolute', left: 0, right: 0, top: H * (web ? 0.62 : 0.5), alignItems: 'center', opacity: card, transform: [{ translateY: card.interpolate({ inputRange: [0, 1], outputRange: [60, 0] }) }, { scale: card.interpolate({ inputRange: [0, 1], outputRange: [0.86, 1] }) }] }}>
            <WavyFlag club={club} width={Math.min(340, W * 0.84)} height={Math.min(130, W * 0.3)} />
            <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 14, marginTop: SP[3] }}>
              {!!goal.player?.number && <Text style={{ fontFamily: fontOk ? DISPLAY : undefined, fontSize: 64, lineHeight: 66, color: LANTERN, textShadowColor: SUWE_INK, textShadowOffset: { width: 3, height: 4 }, textShadowRadius: 0.1 }}>{goal.player.number}</Text>}
              <View>
                <Text style={{ fontFamily: fontOk ? DISPLAY : undefined, fontSize: 30, color: INK, textShadowColor: SUWE_INK, textShadowOffset: { width: 2, height: 3 }, textShadowRadius: 0.1 }}>{goal.player?.name ?? club}</Text>
                <Text style={{ ...TYPE.bodySm, color: 'rgba(241,238,247,0.8)', fontWeight: '700' }}>{club}  ·  {goal.minute}'{score ? `  ·  ${score.home}-${score.away}` : ''}</Text>
              </View>
            </View>
          </Animated.View>
        </Animated.View>
      </Pressable>
    </Modal>
  );
}

function Confetti({ x, d, s, c, r, delay, H }: { x: number; d: number; s: number; c: string; r: number; delay: number; H: number }) {
  const a = useRef(new Animated.Value(0)).current;
  useEffect(() => { Animated.sequence([Animated.delay(delay), Animated.timing(a, { toValue: 1, duration: d, easing: Easing.in(Easing.quad), useNativeDriver: ND })]).start(); }, []);
  return (
    <Animated.View pointerEvents="none" style={{ position: 'absolute', left: x, top: -20, width: s, height: s * 0.55, borderRadius: 1.5, backgroundColor: c,
      opacity: a.interpolate({ inputRange: [0, 0.05, 0.85, 1], outputRange: [0, 1, 1, 0] }),
      transform: [{ translateY: a.interpolate({ inputRange: [0, 1], outputRange: [0, H + 40] }) }, { translateX: a.interpolate({ inputRange: [0, 0.5, 1], outputRange: [0, 26, -14] }) }, { rotate: a.interpolate({ inputRange: [0, 1], outputRange: ['0deg', `${r}deg`] }) }] }} />
  );
}

/** A heater shield in polished metal with the crest set in it. Drag to tilt it; it springs back and sways. */
function Shield({ club, size, reduced }: { club: string; size: number; reduced?: boolean }) {
  const tilt = useRef(new Animated.ValueXY({ x: 0, y: 0 })).current;
  const sheen = useRef(new Animated.Value(0)).current;
  const pop = useRef(new Animated.Value(reduced ? 1 : 0)).current;
  useEffect(() => {
    if (reduced) return;
    Animated.spring(pop, { toValue: 1, friction: 5, tension: 60, useNativeDriver: ND }).start();
    const l = Animated.loop(Animated.sequence([Animated.delay(900), Animated.timing(sheen, { toValue: 1, duration: 1400, easing: EASE, useNativeDriver: ND }), Animated.timing(sheen, { toValue: 0, duration: 0, useNativeDriver: ND })]));
    l.start();
    const sway = Animated.loop(Animated.sequence([
      Animated.timing(tilt, { toValue: { x: 10, y: -4 }, duration: 2600, easing: Easing.inOut(Easing.sin), useNativeDriver: ND }),
      Animated.timing(tilt, { toValue: { x: -10, y: 4 }, duration: 2600, easing: Easing.inOut(Easing.sin), useNativeDriver: ND }),
    ]));
    sway.start();
    return () => { l.stop(); sway.stop(); };
  }, []);
  const pan = useMemo(() => PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onPanResponderGrant: () => tilt.stopAnimation(),
    onPanResponderMove: (_, g) => tilt.setValue({ x: Math.max(-35, Math.min(35, g.dx / 3)), y: Math.max(-30, Math.min(30, -g.dy / 3)) }),
    onPanResponderRelease: () => Animated.spring(tilt, { toValue: { x: 0, y: 0 }, friction: 4, useNativeDriver: ND }).start(),
  }), []);
  const w = size, h = size * 1.18;
  const d = `M${w * 0.5},${h * 0.02} L${w * 0.96},${h * 0.12} L${w * 0.94},${h * 0.5} C${w * 0.9},${h * 0.78} ${w * 0.68},${h * 0.92} ${w * 0.5},${h * 0.99} C${w * 0.32},${h * 0.92} ${w * 0.1},${h * 0.78} ${w * 0.06},${h * 0.5} L${w * 0.04},${h * 0.12} Z`;
  const inner = `M${w * 0.5},${h * 0.09} L${w * 0.87},${h * 0.17} L${w * 0.86},${h * 0.5} C${w * 0.82},${h * 0.72} ${w * 0.64},${h * 0.85} ${w * 0.5},${h * 0.91} C${w * 0.36},${h * 0.85} ${w * 0.18},${h * 0.72} ${w * 0.14},${h * 0.5} L${w * 0.13},${h * 0.17} Z`;
  return (
    <Animated.View {...pan.panHandlers} style={{ width: w, height: h, transform: [
      { perspective: 700 },
      { rotateY: tilt.x.interpolate({ inputRange: [-45, 45], outputRange: ['-45deg', '45deg'] }) },
      { rotateX: tilt.y.interpolate({ inputRange: [-45, 45], outputRange: ['-45deg', '45deg'] }) },
      { scale: pop.interpolate({ inputRange: [0, 1], outputRange: [0.4, 1] }) },
    ], opacity: pop }}>
      <Svg width={w} height={h} style={StyleSheet.absoluteFill as any}>
        <Defs>
          <SvgLinear id="rim" x1="0" y1="0" x2="1" y2="1"><Stop offset="0" stopColor="#FFF4C2" /><Stop offset="0.3" stopColor="#E3B53B" /><Stop offset="0.55" stopColor="#8E6514" /><Stop offset="0.8" stopColor="#F5D46B" /><Stop offset="1" stopColor="#7A560F" /></SvgLinear>
          <SvgLinear id="face" x1="0" y1="0" x2="0.4" y2="1"><Stop offset="0" stopColor="#FDFCFF" /><Stop offset="0.5" stopColor="#D9D4E6" /><Stop offset="1" stopColor="#9D97B4" /></SvgLinear>
        </Defs>
        <Path d={d} fill="#000" opacity={0.4} transform={`translate(4,8)`} />
        <Path d={d} fill="url(#rim)" />
        <Path d={inner} fill="url(#face)" />
        <Path d={`M${w * 0.14},${h * 0.18} L${w * 0.5},${h * 0.1} L${w * 0.86},${h * 0.18} L${w * 0.85},${h * 0.3} C${w * 0.6},${h * 0.24} ${w * 0.4},${h * 0.24} ${w * 0.15},${h * 0.3} Z`} fill="#FFFFFF" opacity={0.35} />
      </Svg>
      <View style={{ position: 'absolute', left: w * 0.2, top: h * 0.2, width: w * 0.6, height: w * 0.6, alignItems: 'center', justifyContent: 'center' }}>
        <Crest name={club} size={w * 0.56} />
      </View>
      {/* the sheen that sweeps across the metal */}
      <View pointerEvents="none" style={[StyleSheet.absoluteFill, { overflow: 'hidden', borderRadius: w * 0.12 }]}>
        <Animated.View style={{ position: 'absolute', top: -h * 0.2, width: w * 0.28, height: h * 1.4, backgroundColor: 'rgba(255,255,255,0.4)', transform: [{ translateX: sheen.interpolate({ inputRange: [0, 1], outputRange: [-w * 0.6, w * 1.3] }) }, { rotate: '18deg' }] }} />
      </View>
    </Animated.View>
  );
}

export type Scorer = { side: 'home' | 'away'; minute: number; player?: { name: string; number: string } };

/** Full time: the crests side by side with their scorers, and the winner's shield in the middle. */
export function FullTime({ home, away, score, scorers, reduced, line, lineLabel }: { home: string; away: string; score: { home: number; away: number }; scorers: Scorer[]; reduced?: boolean; line?: number[]; lineLabel?: string }) {
  const fontOk = useSuweFont();
  const winner = score.home > score.away ? home : score.away > score.home ? away : null;
  const [take, setTake] = useState(0);          // bump to replay the shield's entrance
  const [sharing, setSharing] = useState('');
  const [playing, setPlaying] = useState(false);
  // the finished story, made once and reused: Replay plays it, Share sends it
  const made = useRef<File | null>(null);
  const story = (): StoryInput => ({ home, away, score, scorers, colours: sideColours(home, away), shoutFont: fontOk ? SHOUT : 'Impact, sans-serif', displayFont: fontOk ? DISPLAY : 'sans-serif', line, lineLabel });
  const share = async () => {
    if (sharing && sharing !== 'Saved. Post it from your photos or downloads.') return;
    try {
      await shareStory(story(), setSharing, made.current);
    } catch { setSharing("Couldn't make the story on this browser."); }
  };
  const list = (side: 'home' | 'away') => scorers.filter((g) => g.side === side).sort((a, b) => a.minute - b.minute);
  const Side = ({ side, name }: { side: 'home' | 'away'; name: string }) => (
    <View style={{ flex: 1, alignItems: 'center' }}>
      <ClubBadge name={name} size={58} />
      <Text style={{ ...TYPE.bodySm, color: INK, fontWeight: '800', marginTop: 6 }} numberOfLines={1}>{name}</Text>
      {list(side).map((g, i) => (
        <View key={i} style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 4 }}>
          {!!g.player?.number && <View style={{ minWidth: 22, paddingHorizontal: 4, height: 20, borderRadius: 5, backgroundColor: 'rgba(255,255,255,0.12)', alignItems: 'center', justifyContent: 'center' }}><Text style={{ fontFamily: fontOk ? DISPLAY : undefined, fontSize: 13, color: LANTERN }}>{g.player.number}</Text></View>}
          <Text style={{ ...TYPE.caption, color: 'rgba(241,238,247,0.85)', flexShrink: 1 }} numberOfLines={2}>{g.player?.name ?? 'Goal'} {g.minute}'</Text>
        </View>
      ))}
    </View>
  );
  return (
    <View style={{ marginTop: SP[5], padding: SP[4], borderRadius: 18, backgroundColor: 'rgba(20,16,34,0.9)', borderWidth: 1, borderColor: 'rgba(255,215,90,0.35)' }}>
      <Text style={{ fontFamily: fontOk ? DISPLAY : undefined, fontSize: 22, color: LANTERN, textAlign: 'center', letterSpacing: 1, textShadowColor: SUWE_INK, textShadowOffset: { width: 2, height: 3 }, textShadowRadius: 0.1 }}>FULL TIME</Text>
      <View style={{ flexDirection: 'row', alignItems: 'flex-start', marginTop: SP[3] }}>
        <Side side="home" name={home} />
        <View style={{ alignItems: 'center', paddingHorizontal: SP[2] }}>
          <Text style={{ fontFamily: fontOk ? DISPLAY : undefined, fontSize: 40, color: INK }}>{score.home} - {score.away}</Text>
          {winner ? (Platform.OS === 'web' && webglOK() ? <Shield3D key={take} club={winner} home={home} away={away} score={score} size={150} /> : <Shield key={take} club={winner} size={112} reduced={reduced} />) : (
            <View key={take} style={{ flexDirection: 'row', gap: 6, marginTop: 8 }}>
              {Platform.OS === 'web' && webglOK()
                ? <><Shield3D club={home} home={home} away={away} score={score} size={64} /><Shield3D club={away} home={home} away={away} score={score} size={64} /></>
                : <><Shield club={home} size={62} reduced={reduced} /><Shield club={away} size={62} reduced={reduced} /></>}
            </View>
          )}
          <Text style={{ ...TYPE.caption, color: 'rgba(241,238,247,0.7)', marginTop: 6, textAlign: 'center' }}>{winner ? `${winner} win. Drag the shield.` : 'Honours even.'}</Text>
        </View>
        <Side side="away" name={away} />
      </View>
      <View style={{ flexDirection: 'row', gap: SP[2], justifyContent: 'center', marginTop: SP[4] }}>
        <Pressable onPress={() => { setTake((k) => k + 1); if (Platform.OS === 'web') setPlaying(true); }} accessibilityRole="button" accessibilityLabel="Replay the match story" style={({ pressed }) => [ft.btn, ft.ghost, pressed && { transform: [{ scale: 0.97 }] }]}>
          <Text style={[ft.btnText, { color: INK }]}>Replay</Text>
        </Pressable>
        {Platform.OS === 'web' && (
          <Pressable onPress={share} accessibilityRole="button" accessibilityLabel="Share to your story" style={({ pressed }) => [ft.btn, { backgroundColor: LANTERN }, pressed && { transform: [{ scale: 0.97 }] }]}>
            <Text style={[ft.btnText, { color: SUWE_INK }]}>{sharing && sharing.endsWith('…') ? sharing : 'Share to your story'}</Text>
          </Pressable>
        )}
      </View>
      {playing && <StoryPlayer story={story()} made={made} onClose={() => setPlaying(false)} onShare={() => { setPlaying(false); share(); }} />}
      {!!sharing && !sharing.endsWith('…') && <Text style={{ ...TYPE.caption, color: 'rgba(241,238,247,0.75)', textAlign: 'center', marginTop: SP[2] }}>{sharing}</Text>}
      <Text style={{ ...TYPE.caption, color: 'rgba(241,238,247,0.6)', textAlign: 'center', marginTop: SP[3] }}>{`Every position has settled at 1 or 0. The story is a ${storyPlan(story()).total}-second 9:16 video for Instagram, TikTok or WhatsApp.`}</Text>
    </View>
  );
}

const ft = StyleSheet.create({
  btn: { paddingHorizontal: SP[4], paddingVertical: SP[3], borderRadius: 999, alignItems: 'center' },
  ghost: { borderWidth: 1.5, borderColor: 'rgba(241,238,247,0.4)' },
  btnText: { ...TYPE.bodySm, fontWeight: '800' },
});

/** The match story, full screen: made once into a real video (frame by frame, so it never skips), then played
 *  smoothly with the phone's own video player. The same file is what Share sends. */
function StoryPlayer({ story, made, onClose, onShare }: { story: StoryInput; made: React.MutableRefObject<File | null>; onClose: () => void; onShare: () => void }) {
  const [progress, setProgress] = useState(made.current ? 1 : 0);
  const [url, setUrl] = useState<string | null>(null);
  const [err, setErr] = useState('');
  const { width: W, height: H } = useWindowDimensions();
  useEffect(() => {
    let alive = true, u: string | null = null;
    (async () => {
      try {
        if (!made.current) {
          const v = await storyVideo(story, (sec, total) => alive && setProgress(sec / total));
          made.current = new File([v.blob], `${storyName(story)}.${v.ext}`, { type: v.type });
        }
        if (!alive) return;
        u = URL.createObjectURL(made.current); setUrl(u); setProgress(1);
      } catch { if (alive) setErr("Couldn't make the replay on this browser."); }
    })();
    return () => { alive = false; if (u) URL.revokeObjectURL(u); };
  }, []);
  const h = Math.min(H * 0.8, (W * 0.94 * 16) / 9), w = (h * 9) / 16;
  return (
    <Modal transparent visible animationType="fade" onRequestClose={onClose}>
      <View style={{ flex: 1, backgroundColor: 'rgba(4,3,8,0.97)', alignItems: 'center', justifyContent: 'center' }}>
        <View style={{ width: w, height: h, borderRadius: 18, overflow: 'hidden', backgroundColor: '#0b0814', alignItems: 'center', justifyContent: 'center' }}>
          {url
            ? React.createElement('video', { src: url, autoPlay: true, controls: true, playsInline: true, loop: true, style: { width: '100%', height: '100%', objectFit: 'cover', background: '#0b0814' } })
            : (
              <View style={{ alignItems: 'center', gap: 14, paddingHorizontal: 30 }}>
                <Text style={{ fontFamily: DISPLAY, fontSize: 26, color: LANTERN }}>{err ? 'Replay' : 'Preparing your replay'}</Text>
                {!err && (
                  <View style={{ width: w * 0.7, height: 10, borderRadius: 5, backgroundColor: 'rgba(255,255,255,0.12)', overflow: 'hidden' }}>
                    <View style={{ width: `${Math.round(progress * 100)}%` as any, height: 10, backgroundColor: LANTERN }} />
                  </View>
                )}
                <Text style={{ ...TYPE.caption, color: 'rgba(241,238,247,0.75)', textAlign: 'center' }}>{err || `${Math.round(progress * 100)}%  ·  every frame drawn in full, so it plays smooth`}</Text>
              </View>
            )}
        </View>
        <View style={{ flexDirection: 'row', gap: SP[2], marginTop: SP[3] }}>
          <Pressable onPress={onClose} style={[ft.btn, ft.ghost]} accessibilityRole="button"><Text style={[ft.btnText, { color: INK }]}>Close</Text></Pressable>
          <Pressable onPress={onShare} disabled={!url} style={[ft.btn, { backgroundColor: LANTERN, opacity: url ? 1 : 0.5 }]} accessibilityRole="button"><Text style={[ft.btnText, { color: SUWE_INK }]}>Share to your story</Text></Pressable>
        </View>
      </View>
    </Modal>
  );
}

/** The winner's shield in real 3D (web): turns on its own; drag to spin it and see its sides and engraved back. */
function Shield3D({ club, home, away, score, size }: { club: string; home: string; away: string; score: { home: number; away: number }; size: number }) {
  const ref = useRef<HTMLCanvasElement | null>(null);
  const drag = useRef<{ x0: number; y0: number; ry: number; rx: number } | null>(null);
  const spin = useRef<{ y: number; x: number } | null>(null);
  useEffect(() => {
    const cv = ref.current; if (!cv) return;
    const w = Math.round(size * 2), h = Math.round(size * 2.36);
    const r = new ShieldRenderer(w, h);
    let raf = 0, alive = true;
    const img = new window.Image(); img.crossOrigin = 'anonymous';
    const src = crestOf(club);
    const go = () => {
      const tint = sideColours(home, away)[club === home ? 'home' : 'away'];
      r.setClub(img.complete && img.naturalWidth ? img : null, tint, ['ILOWA LIVE', `${clubOf(home).code} ${score.home}-${score.away} ${clubOf(away).code}`]);
      const x = cv.getContext('2d')!; const t0 = performance.now(); let base = 0;
      const step = (now: number) => {
        if (!alive) return;
        const t = (now - t0) / 1000;
        if (spin.current) base = spin.current.y - t * 1.15;
        const out = r.render(t, spin.current ?? (base ? { y: t * 1.15 + base, x: 0.12 * Math.sin(t * 0.8) } : null));
        x.clearRect(0, 0, cv.width, cv.height); x.drawImage(out, 0, 0, cv.width, cv.height);
        raf = requestAnimationFrame(step);
      };
      raf = requestAnimationFrame(step);
    };
    if (src) { img.onload = go; img.onerror = go; img.src = src; } else go();
    return () => { alive = false; cancelAnimationFrame(raf); };
  }, [club]);
  const down = (e: any) => { const ne = e.nativeEvent; drag.current = { x0: ne.clientX ?? ne.pageX, y0: ne.clientY ?? ne.pageY, ry: spin.current?.y ?? 0, rx: spin.current?.x ?? 0 }; spin.current = { y: drag.current.ry, x: drag.current.rx }; };
  const move = (e: any) => { if (!drag.current) return; const ne = e.nativeEvent; spin.current = { y: drag.current.ry + ((ne.clientX ?? ne.pageX) - drag.current.x0) / 60, x: Math.max(-0.6, Math.min(0.6, drag.current.rx + ((ne.clientY ?? ne.pageY) - drag.current.y0) / 120)) }; };
  const up = () => { drag.current = null; spin.current = null; };
  return (
    <View {...({ onPointerDown: down, onPointerMove: move, onPointerUp: up, onPointerLeave: up } as any)} style={{ width: size, height: size * 1.18, ...( { touchAction: 'none', cursor: 'grab' } as any) }}>
      {React.createElement('canvas', { ref, width: Math.round(size * 2), height: Math.round(size * 2.36), style: { width: size, height: size * 1.18 } })}
    </View>
  );
}
