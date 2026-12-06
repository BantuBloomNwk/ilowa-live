// The way into Live from Markets: a brushed-metal plate showing the match that's on (or next), with both
// crests, the clock or kickoff, and the three live prices, so the card itself is a reason to tap.
import React, { useEffect, useRef, useState } from 'react';
import { Animated, Easing, Platform, StyleSheet, Text, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { RAD, SP, TYPE } from '../../theme/tokens';
import { clubOf } from '../../lib/liveline/clubs';
import { liveMatches, teamsOf, kickoffLabel, type LiveMatch } from '../../lib/liveline/client';
import { ClubBadge, Press, Tick, DOWN, useReducedMotion } from './LiveParts';

const INK = '#F1EEF7', MUTED = 'rgba(241,238,247,0.55)';
const ND = Platform.OS !== 'web';

export function LiveEntryCard({ accent, onPress }: { accent: string; onPress: () => void }) {
  const reduced = useReducedMotion();
  const [m, setM] = useState<LiveMatch | null>(null);
  const [count, setCount] = useState(0);
  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const list = (await liveMatches()).filter((x) => !x.final);
        if (!alive) return;
        setCount(list.length);
        // the match in play if there is one, otherwise the next to kick off
        setM(list.find((x) => x.kickoff && x.kickoff <= Date.now()) ?? list[0] ?? null);
      } catch { /* the card still works as a link */ }
    };
    load();
    const t = setInterval(load, 15000);
    return () => { alive = false; clearInterval(t); };
  }, []);

  const pulse = useRef(new Animated.Value(0)).current;
  const live = !!m?.kickoff && m.kickoff <= Date.now();
  useEffect(() => {
    if (reduced || !live) return;
    const loop = Animated.loop(Animated.sequence([
      Animated.timing(pulse, { toValue: 1, duration: 900, easing: Easing.bezier(0.22, 1, 0.36, 1), useNativeDriver: ND }),
      Animated.timing(pulse, { toValue: 0, duration: 600, easing: Easing.linear, useNativeDriver: ND }),
    ]));
    loop.start();
    return () => loop.stop();
  }, [reduced, live]);

  const [home, away] = m ? teamsOf(m) : ['', ''];
  const prices = m?.prices;
  const when = !m ? '' : live ? `${Math.floor((m.clock ?? 0) / 60)}'` : m.kickoff ? kickoffLabel(m.kickoff) : '';

  return (
    <Press onPress={onPress} style={s.wrap} label="Live: trade the match while it's on">
      {/* brushed gunmetal, lit from the top, with the region's colour rising from one corner */}
      <LinearGradient colors={['#2B2740', '#16131F', '#0C0A13']} locations={[0, 0.55, 1]} style={StyleSheet.absoluteFill} />
      <LinearGradient colors={[accent + '38', accent + '00']} start={{ x: 0, y: 1 }} end={{ x: 0.7, y: 0 }} style={StyleSheet.absoluteFill} />
      <LinearGradient colors={['rgba(255,255,255,0.18)', 'rgba(255,255,255,0)']} locations={[0, 0.35]} style={StyleSheet.absoluteFill} />
      <View style={[s.edge, { backgroundColor: accent + '66' }]} />

      <View style={s.top}>
        <View style={s.pill}>
          <Animated.View style={[s.dot, live && { opacity: pulse.interpolate({ inputRange: [0, 1], outputRange: [1, 0.3] }) }]} />
          <Text style={s.pillText}>{live ? 'LIVE NOW' : 'LIVE'}</Text>
        </View>
        {count > 1 && <Text style={s.count}>{count} matches open</Text>}
      </View>

      <Text style={s.title}>Trade the match while it's on</Text>
      <Text style={s.sub}>Long or short a team's chance to win, up to 3x. Cash out any minute. Trading pauses itself for VAR.</Text>

      {m && (
        <View style={s.match}>
          <ClubBadge name={home} size={46} />
          <View style={{ flex: 1, alignItems: 'center' }}>
            <View style={s.prices}>
              {[0, 1, 2].map((i) => {
                const p = prices?.[String(i)];
                return (
                  <View key={i} style={s.priceCell}>
                    <Text style={s.priceCode}>{i === 0 ? clubOf(home).code : i === 1 ? 'DRAW' : clubOf(away).code}</Text>
                    {p ? <Tick value={p.price} text={`${Math.round(p.price * 100)}%`} style={s.price} reduced={reduced} /> : <Text style={s.price}>–</Text>}
                  </View>
                );
              })}
            </View>
            <Text style={s.when}>{when}</Text>
          </View>
          <ClubBadge name={away} size={46} />
        </View>
      )}
    </Press>
  );
}

const s = StyleSheet.create({
  wrap: { borderRadius: RAD.lg, overflow: 'hidden', padding: SP[4], marginBottom: SP[4], borderWidth: 1, borderColor: 'rgba(255,255,255,0.12)' },
  edge: { position: 'absolute', top: 0, left: SP[4], right: SP[4], height: 1 },
  top: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  pill: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: SP[2], paddingVertical: 3, borderRadius: RAD.pill, backgroundColor: 'rgba(239,68,68,0.14)', borderWidth: 1, borderColor: 'rgba(239,68,68,0.35)' },
  dot: { width: 6, height: 6, borderRadius: 3, backgroundColor: DOWN },
  pillText: { fontFamily: 'Sora', fontWeight: '800', fontSize: 10, letterSpacing: 1.4, color: '#FCA5A5' },
  count: { ...TYPE.caption, color: MUTED },
  title: { fontFamily: 'Sora', fontWeight: '700', fontSize: 20, letterSpacing: -0.3, color: INK, marginTop: SP[3] },
  sub: { ...TYPE.bodySm, color: 'rgba(241,238,247,0.7)', marginTop: SP[1] },
  match: { flexDirection: 'row', alignItems: 'center', gap: SP[3], marginTop: SP[4], paddingTop: SP[3], borderTopWidth: 1, borderTopColor: 'rgba(255,255,255,0.07)' },
  prices: { flexDirection: 'row', gap: SP[4] },
  priceCell: { alignItems: 'center' },
  priceCode: { fontFamily: 'Sora', fontWeight: '700', fontSize: 10, letterSpacing: 1, color: MUTED },
  price: { fontFamily: 'Sora', fontWeight: '700', fontSize: 17, color: INK, fontVariant: ['tabular-nums'] },
  when: { ...TYPE.caption, color: MUTED, marginTop: 4 },
});
