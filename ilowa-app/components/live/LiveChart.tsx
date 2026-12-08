// The match's price chart, the way the big prediction markets draw multi-outcome markets: every outcome is its own
// line in its own colour with its live price at the end, the one you're trading is lifted and filled, and you can
// drag across to read all three at any minute. On top: each trade as a dot in that trader's colour, each open
// position as a line at its entry, your own position labelled, and the match's moments as drawn icons in a lane.
import React, { useMemo, useState } from 'react';
import { PanResponder, Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, Defs, G, Line, LinearGradient as SvgLinear, Path, Polygon, Rect, Stop, Text as SvgText } from 'react-native-svg';
import { RAD, SP, TYPE } from '../../theme/tokens';
import type { LogEntry } from '../../lib/liveline/client';
import { DOWN, UP, WISDOM } from './LiveParts';

const INK = '#F1EEF7';
const MUTED = 'rgba(241,238,247,0.55)';
const KEYS = ['home', 'draw', 'away'] as const;

export type Hist = { t: number; clock: number; home: number; draw: number; away: number; reason: number };
export type StoryMark = { minute: number; kind: string; side: 'home' | 'away' | null; player?: { name: string; number: string } };

/** A trader's own colour: the same wallet always gets the same hue, spread so neighbours don't clash. */
const TRADER = ['#4CC9F0', '#F72585', '#B5E48C', '#FF9F1C', '#9B5DE5', '#00F5D4', '#F15BB5', '#FEE440', '#56CFE1', '#FF6B6B'];
export function traderColour(who: string) {
  let h = 0; for (const c of who) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return TRADER[h % TRADER.length];
}

// smooth a polyline into a curve (Catmull-Rom as cubic Béziers)
function curve(p: { x: number; y: number }[]) {
  if (p.length < 2) return '';
  let d = `M${p[0].x.toFixed(1)},${p[0].y.toFixed(1)}`;
  for (let i = 0; i < p.length - 1; i++) {
    const a = p[i - 1] ?? p[i], b = p[i], c = p[i + 1], e = p[i + 2] ?? c;
    const c1 = { x: b.x + (c.x - a.x) / 6, y: b.y + (c.y - a.y) / 6 }, c2 = { x: c.x - (e.x - b.x) / 6, y: c.y - (e.y - b.y) / 6 };
    d += ` C${c1.x.toFixed(1)},${c1.y.toFixed(1)} ${c2.x.toFixed(1)},${c2.y.toFixed(1)} ${c.x.toFixed(1)},${c.y.toFixed(1)}`;
  }
  return d;
}

export function LiveChart({ history, colours, names, codes, selected, onSelect, trades, mine, marks, frozen, onGoalTap, height = 210 }: {
  history: Hist[]; colours: [string, string, string]; names: string[]; codes: string[]; selected: number; onSelect: (i: number) => void;
  trades: LogEntry[]; mine: { price: number; long: boolean } | null; marks: StoryMark[]; frozen?: boolean; onGoalTap?: (m: StoryMark) => void; height?: number;
}) {
  const [w, setW] = useState(0);
  const [at, setAt] = useState<number | null>(null);
  // thin the history to a readable number of points
  const pts = useMemo(() => { const step = Math.max(1, Math.ceil(history.length / 160)); return history.filter((_, i) => i % step === 0 || i === history.length - 1); }, [history]);
  const n = pts.length;
  const lane = 26, padR = 52, padB = 18;
  const plotW = Math.max(1, w - padR), plotH = height - lane - padB;
  const t0 = pts[0]?.t ?? 0, t1 = pts[n - 1]?.t ?? 1;
  const X = (t: number) => (t1 === t0 ? plotW : ((t - t0) / (t1 - t0)) * plotW);
  const Y = (v: number) => lane + (1 - v) * plotH;
  const pan = useMemo(() => PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponder: (_, g) => Math.abs(g.dx) > Math.abs(g.dy),
    onPanResponderGrant: (e) => setAt(e.nativeEvent.locationX),
    onPanResponderMove: (e) => setAt(e.nativeEvent.locationX),
    onPanResponderRelease: () => setAt(null),
    onPanResponderTerminate: () => setAt(null),
  }), []);

  if (n < 2) return <View style={{ height, justifyContent: 'center' }}><Text style={{ ...TYPE.caption, color: MUTED, textAlign: 'center' }}>The lines draw themselves as prices move.</Text></View>;

  const lines = KEYS.map((k) => pts.map((p) => ({ x: X(p.t), y: Y(p[k]) })));
  const last = pts[n - 1];
  // end labels, pushed apart so they never overlap
  const ends = KEYS.map((k, i) => ({ i, y: Y(last[k]), v: last[k] })).sort((a, b) => a.y - b.y);
  for (let j = 1; j < ends.length; j++) if (ends[j].y - ends[j - 1].y < 16) ends[j].y = ends[j - 1].y + 16;
  // paused stretches
  const bands: { a: number; b: number }[] = [];
  pts.forEach((p) => { if (p.reason) { const l = bands[bands.length - 1]; const x = X(p.t); if (l && x - l.b < 8) l.b = x; else bands.push({ a: x, b: x }); } });
  // minute -> x, from the history's match clock
  const xOfMinute = (m: number) => { const p = pts.find((q) => q.clock >= m * 60 && q.clock > 0); return p ? Math.max(12, Math.min(plotW - 12, X(p.t))) : null; };
  // trades on this match, and open positions (an open without a later close by the same trader on that outcome)
  const dots = trades.filter((r) => r.t >= t0 - 60e3).slice(-60);
  const open = new Map<string, LogEntry>();
  for (const r of [...trades].sort((a, b) => a.t - b.t)) { const k = `${r.who}:${r.outcome}`; if (r.kind === 'open') open.set(k, r); else open.delete(k); }
  const openSel = [...open.values()].filter((r) => r.outcome === selected).slice(-5);
  // each open position's name tag, pushed apart so none overlap
  const tags = openSel.map((r) => ({ r, y: Y(r.price) })).sort((a, b) => a.y - b.y);
  for (let j = 1; j < tags.length; j++) if (tags[j].y - tags[j - 1].y < 16) tags[j].y = tags[j - 1].y + 16;
  const tagY = new Map(tags.map((x) => [x.r.sig, x.y]));
  // scrub
  const sx = at == null ? null : Math.max(0, Math.min(plotW, at));
  const si = sx == null ? -1 : pts.reduce((b, p, i) => (Math.abs(X(p.t) - sx) < Math.abs(X(pts[b].t) - sx) ? i : b), 0);
  const sp = si >= 0 ? pts[si] : null;
  const sMinute = sp && sp.clock > 0 ? Math.floor(sp.clock / 60) : null;
  const sMarks = sMinute == null ? [] : marks.filter((m) => Math.abs(m.minute - sMinute) <= 1);
  const sTrades = sp ? dots.filter((d) => Math.abs(X(d.t) - X(sp.t)) < 6) : [];
  const c = colours[selected];

  return (
    <View>
      {/* the legend: tap an outcome to trade it */}
      <View style={s.legend}>
        {names.map((nm, i) => (
          <Pressable key={i} onPress={() => onSelect(i)} style={[s.chip, i === selected && { borderColor: colours[i], backgroundColor: colours[i] + '22' }]} accessibilityRole="button" accessibilityLabel={`Show ${nm}`}>
            <View style={[s.swatch, { backgroundColor: colours[i] }]} />
            <Text style={[s.chipText, i === selected && { color: INK }]}>{codes[i]}</Text>
            <Text style={[s.chipPct, { color: colours[i] }]}>{(last[KEYS[i]] * 100).toFixed(1)}%</Text>
          </Pressable>
        ))}
      </View>
      <View style={{ height, marginTop: SP[2] }} onLayout={(e) => setW(e.nativeEvent.layout.width)} {...pan.panHandlers}>
        {w > 0 && (
          <Svg width={w} height={height}>
            <Defs>
              <SvgLinear id="selFill" x1="0" y1="0" x2="0" y2="1"><Stop offset="0" stopColor={c} stopOpacity={0.32} /><Stop offset="1" stopColor={c} stopOpacity={0} /></SvgLinear>
            </Defs>
            {/* grid with probability labels */}
            {[0, 0.25, 0.5, 0.75, 1].map((g) => (
              <G key={g}>
                <Line x1={0} x2={plotW} y1={Y(g)} y2={Y(g)} stroke="rgba(255,255,255,0.07)" strokeWidth={1} strokeDasharray={g === 0 || g === 1 ? undefined : '2,6'} />
                <SvgText x={plotW + padR - 4} y={Y(g) + 4} fontSize={10} fill={MUTED} textAnchor="end">{Math.round(g * 100)}%</SvgText>
              </G>
            ))}
            {[45, 90].map((m) => { const x = xOfMinute(m); return x == null ? null : <G key={m}><Line x1={x} x2={x} y1={lane} y2={lane + plotH} stroke="rgba(255,255,255,0.1)" strokeWidth={1} /><SvgText x={x} y={height - 4} fontSize={10} fill={MUTED} textAnchor="middle">{m === 45 ? 'HT' : "90'"}</SvgText></G>; })}
            {bands.map((b, i) => <Rect key={i} x={b.a - 3} y={lane} width={Math.max(6, b.b - b.a + 6)} height={plotH} fill={WISDOM} opacity={0.16} />)}
            {/* the area under the outcome being traded */}
            <Path d={`${curve(lines[selected])} L${lines[selected][n - 1].x},${lane + plotH} L${lines[selected][0].x},${lane + plotH} Z`} fill="url(#selFill)" />
            {/* the other two lines, then the traded one with a glow */}
            {KEYS.map((_, i) => i === selected ? null : <Path key={i} d={curve(lines[i])} fill="none" stroke={colours[i]} strokeWidth={1.7} strokeOpacity={0.7} strokeLinecap="round" />)}
            <Path d={curve(lines[selected])} fill="none" stroke={c} strokeWidth={8} strokeOpacity={0.16} strokeLinecap="round" />
            <Path d={curve(lines[selected])} fill="none" stroke={c} strokeWidth={2.8} strokeLinecap="round" />
            {/* open positions on this outcome: each trader's entry, in their colour */}
            {openSel.map((r) => { const col = traderColour(r.who); const x0 = Math.max(0, X(r.t)); return (
              <G key={r.sig}>
                <Line x1={x0} x2={plotW} y1={Y(r.price)} y2={Y(r.price)} stroke={col} strokeWidth={1.2} strokeDasharray="5,4" opacity={0.85} />
                <Line x1={plotW - 40} x2={plotW - 46} y1={tagY.get(r.sig)!} y2={Y(r.price)} stroke={col} strokeWidth={1} />
                <Rect x={plotW - 40} y={tagY.get(r.sig)! - 7} width={38} height={14} rx={7} fill="#0E0B1A" stroke={col} strokeWidth={1} />
                <SvgText x={plotW - 21} y={tagY.get(r.sig)! + 3.5} fontSize={9} fontWeight="700" fill={col} textAnchor="middle">{r.who}</SvgText>
              </G>
            ); })}
            {/* your own position */}
            {mine && (
              <G>
                <Line x1={0} x2={plotW} y1={Y(mine.price)} y2={Y(mine.price)} stroke={mine.long ? UP : DOWN} strokeWidth={2} strokeDasharray="8,4" />
                <Rect x={4} y={Y(mine.price) - 9} width={92} height={18} rx={9} fill={mine.long ? UP : DOWN} />
                <SvgText x={50} y={Y(mine.price) + 4} fontSize={10} fontWeight="800" fill="#0E0B1A" textAnchor="middle">YOU {mine.long ? 'LONG' : 'SHORT'} {(mine.price * 100).toFixed(1)}</SvgText>
              </G>
            )}
            {/* every trade, as a dot in its trader's colour: up-pointing for a long, down for a short, ring for a cash-out */}
            {dots.map((d) => {
              const x = X(d.t), y = Y(d.price), col = traderColour(d.who);
              if (d.kind !== 'open') return <Circle key={d.sig} cx={x} cy={y} r={4.5} fill="#0E0B1A" stroke={col} strokeWidth={2} />;
              const up = d.side === 0;
              return (
                <G key={d.sig} opacity={d.outcome === selected ? 1 : 0.55}>
                  <Circle cx={x} cy={y} r={6} fill={col} stroke="#0E0B1A" strokeWidth={2} />
                  <Polygon points={up ? `${x - 2.6},${y + 1.6} ${x + 2.6},${y + 1.6} ${x},${y - 2.4}` : `${x - 2.6},${y - 1.6} ${x + 2.6},${y - 1.6} ${x},${y + 2.4}`} fill="#0E0B1A" />
                </G>
              );
            })}
            {/* live ends with their prices */}
            {KEYS.map((k, i) => <Circle key={k} cx={lines[i][n - 1].x} cy={Y(last[k])} r={i === selected ? 4.5 : 3} fill={colours[i]} stroke="#0E0B1A" strokeWidth={1.5} />)}
            {ends.map((e) => (
              <G key={e.i}>
                <Rect x={plotW + 4} y={e.y - 8} width={padR - 26} height={16} rx={4} fill={colours[e.i]} opacity={e.i === selected ? 1 : 0.8} />
                <SvgText x={plotW + 4 + (padR - 26) / 2} y={e.y + 4} fontSize={9.5} fontWeight="800" fill="#0E0B1A" textAnchor="middle">{Math.round(e.v * 100)}</SvgText>
              </G>
            ))}
            {/* the moments lane */}
            <Line x1={0} x2={plotW} y1={lane - 3} y2={lane - 3} stroke="rgba(255,255,255,0.08)" strokeWidth={1} />
            {marks.map((m, i) => { const x = xOfMinute(m.minute); return x == null ? null : <MomentIcon key={i} kind={m.kind} x={x} y={11} side={m.side} colours={colours} stemTo={lane + plotH} />; })}
            {/* the scrub line */}
            {sx != null && <Line x1={sx} x2={sx} y1={lane} y2={lane + plotH} stroke="rgba(255,255,255,0.5)" strokeWidth={1} />}
            {sp && KEYS.map((k, i) => <Circle key={k} cx={X(sp.t)} cy={Y(sp[k])} r={4} fill={colours[i]} stroke="#0E0B1A" strokeWidth={1.5} />)}
          </Svg>
        )}
        {sp && (
          <View pointerEvents="none" style={[s.tip, { left: Math.max(0, Math.min(w - 150, X(sp.t) - 75)) }]}>
            <Text style={s.tipHead}>{sp.clock > 0 ? `${Math.floor(sp.clock / 60)}'` : 'Before kickoff'}{sp.reason ? '  ·  paused' : ''}</Text>
            {KEYS.map((k, i) => (
              <View key={k} style={s.tipRow}><View style={[s.swatch, { backgroundColor: colours[i] }]} /><Text style={s.tipText}>{codes[i]}</Text><Text style={[s.tipText, { marginLeft: 'auto', fontWeight: '800' }]}>{(sp[k] * 100).toFixed(1)}%</Text></View>
            ))}
            {sMarks.map((m, i) => <Text key={i} style={[s.tipText, { color: INK, fontWeight: '700', marginTop: 2 }]}>{MOMENT_WORD[m.kind] ?? m.kind}{m.player ? `: ${m.player.name}` : ''}</Text>)}
            {sTrades.slice(0, 3).map((d) => <Text key={d.sig} style={[s.tipText, { color: traderColour(d.who) }]}>{d.who}… {d.kind === 'open' ? (d.side === 0 ? 'long' : 'short') : 'cashed out'} {codes[d.outcome]}{d.practice ? ' (practice)' : ''}</Text>)}
          </View>
        )}
        {/* goals are tappable: replay the moment */}
        {w > 0 && onGoalTap && marks.filter((m) => m.kind === 'goal').map((m, i) => { const x = xOfMinute(m.minute); return x == null ? null : (
          <Pressable key={`g${i}`} onPress={() => onGoalTap(m)} style={[s.goalHit, { left: x - 13 }]} accessibilityLabel={`Replay the ${m.minute}' goal`} />
        ); })}
      </View>
    </View>
  );
}

export const MOMENT_WORD: Record<string, string> = { goal: 'Goal', yellow_card: 'Yellow card', red_card: 'Red card', var: 'VAR check', substitution: 'Substitution' };

/** The moments, drawn: a football for a goal, a tilted card for a booking, a monitor for VAR, each in a disc of the
 *  team's colour, with a thin stem down the chart to show the minute. */
function MomentIcon({ kind, x, y, side, colours, stemTo }: { kind: string; x: number; y: number; side: 'home' | 'away' | null; colours: [string, string, string]; stemTo: number }) {
  if (!MOMENT_WORD[kind]) return null;
  const ring = side === 'home' ? colours[0] : side === 'away' ? colours[2] : WISDOM;
  return (
    <G>
      <Line x1={x} x2={x} y1={y + 10} y2={stemTo} stroke={ring} strokeWidth={1} strokeDasharray="1,3" opacity={0.7} />
      <Circle cx={x} cy={y} r={10} fill="#15121F" stroke={ring} strokeWidth={1.6} />
      {kind === 'goal' && (
        <G>
          <Circle cx={x} cy={y} r={6.2} fill="#F7F7F9" stroke="#1A1820" strokeWidth={0.8} />
          <Polygon points={[0, 1, 2, 3, 4].map((k) => { const a = -Math.PI / 2 + (k * 2 * Math.PI) / 5; return `${x + 2.4 * Math.cos(a)},${y + 2.4 * Math.sin(a)}`; }).join(' ')} fill="#1A1820" />
          {[0, 1, 2, 3, 4].map((k) => { const a = -Math.PI / 2 + (k * 2 * Math.PI) / 5; return <Line key={k} x1={x + 2.4 * Math.cos(a)} y1={y + 2.4 * Math.sin(a)} x2={x + 6 * Math.cos(a)} y2={y + 6 * Math.sin(a)} stroke="#1A1820" strokeWidth={0.8} />; })}
        </G>
      )}
      {(kind === 'yellow_card' || kind === 'red_card') && (
        <G rotation={12} origin={`${x}, ${y}`}>
          <Rect x={x - 3.6} y={y - 5.4} width={7.2} height={10.8} rx={1.4} fill="#000" opacity={0.35} transform={`translate(1,1)`} />
          <Rect x={x - 3.6} y={y - 5.4} width={7.2} height={10.8} rx={1.4} fill={kind === 'yellow_card' ? '#F5C518' : '#E5484D'} />
          <Rect x={x - 3.6} y={y - 5.4} width={7.2} height={3.4} rx={1.4} fill="#FFFFFF" opacity={0.3} />
        </G>
      )}
      {kind === 'substitution' && (
        <G>
          <Polygon points={`${x - 5},${y - 1.5} ${x + 1},${y - 1.5} ${x + 1},${y - 4} ${x + 5.5},${y - 0.2} ${x + 1},${y - 0.2}`} fill="#2BB673" />
          <Polygon points={`${x + 5},${y + 1.5} ${x - 1},${y + 1.5} ${x - 1},${y + 4} ${x - 5.5},${y + 0.2} ${x - 1},${y + 0.2}`} fill="#E5484D" />
        </G>
      )}
      {kind === 'var' && (
        <G>
          <Rect x={x - 6.5} y={y - 4.8} width={13} height={8.6} rx={1.6} fill="#2A2440" stroke="#CFC8FF" strokeWidth={1} />
          <SvgText x={x} y={y + 1.9} fontSize={5.4} fontWeight="900" fill="#CFC8FF" textAnchor="middle">VAR</SvgText>
          <Line x1={x} x2={x} y1={y + 3.8} y2={y + 6.2} stroke="#CFC8FF" strokeWidth={1} />
        </G>
      )}
    </G>
  );
}

const s = StyleSheet.create({
  legend: { flexDirection: 'row', gap: SP[2], marginTop: SP[3] },
  chip: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 10, paddingVertical: 7, borderRadius: 999, borderWidth: 1, borderColor: 'rgba(255,255,255,0.12)' },
  swatch: { width: 8, height: 8, borderRadius: 4 },
  chipText: { ...TYPE.caption, color: MUTED, fontWeight: '700' },
  chipPct: { ...TYPE.caption, fontWeight: '800', marginLeft: 'auto', fontVariant: ['tabular-nums'] },
  tip: { position: 'absolute', top: 30, width: 150, padding: 8, borderRadius: RAD.md, backgroundColor: 'rgba(14,11,26,0.94)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.16)' },
  tipHead: { ...TYPE.caption, color: INK, fontWeight: '800', marginBottom: 4 },
  tipRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  tipText: { ...TYPE.caption, color: 'rgba(241,238,247,0.85)', fontVariant: ['tabular-nums'] },
  goalHit: { position: 'absolute', top: 0, width: 26, height: 24 },
});
