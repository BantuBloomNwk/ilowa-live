// The pitch, seen from the broadcast gantry: a perspective projection of a real 105 x 68 m pitch with mown stripes,
// floodlight, stands and goal frames, both clubs' crests at the ends they attack, and twenty-two shaded players.
// What is real: the line-ups and shirt numbers (TxLINE's line-up event), who has the ball and how dangerous the
// moment is (TxLINE's live phase). What is illustrated: where each player stands, which follows the phase.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, Defs, Ellipse, G, Line, LinearGradient as SvgLinear, Polygon, Polyline, RadialGradient, Rect, Stop, Text as SvgText } from 'react-native-svg';
import { SP, TYPE } from '../../theme/tokens';
import { clubOf } from '../../lib/liveline/clubs';
import { ClubBadge, Metal } from './LiveParts';
import { sideColours, type Phase } from './MatchStory';

const INK = '#F1EEF7';
const MUTED = 'rgba(241,238,247,0.55)';
const L = 105, Wd = 68;

export type Starter = { number: string; name: string; short: string; pos: string };
export type Lineups = { home: Starter[]; away: Starter[] } | null;

// ---- colour helpers
const rgb = (x: string) => [1, 3, 5].map((i) => parseInt(x.slice(i, i + 2), 16));
const hex = (v: number[]) => '#' + v.map((n) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0')).join('');
const mix = (c: string, to: number, a: number) => hex(rgb(c).map((n) => n + (to - n) * a));
const luma = (c: string) => { const [r, g, b] = rgb(c); return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255; };

// ---- the camera: far touchline narrower and higher than the near one, as from the main stand
function camera(w: number, h: number) {
  const top = h * 0.3, bottom = h - 16, margin = 14, k = 0.55;
  const scale = (z: number) => 1 / (1 + k * z);               // z: 0 near touchline, 1 far touchline
  const C = (bottom - top) / (1 - scale(1)), hy = bottom - C;
  const half = (w - margin * 2) / 2, cx = w / 2;
  const pxPerM = half / (L / 2);
  return {
    top, bottom,
    p: (x: number, y: number, up = 0) => {   // pitch metres -> screen; y = 0 far touchline, 68 near
      const z = 1 - y / Wd, s = scale(z);
      return { x: cx + (x - L / 2) * pxPerM * s, y: hy + C * s - up * pxPerM * s, s: s * pxPerM };
    },
  };
}
type Cam = ReturnType<typeof camera>;
const pts = (cam: Cam, list: [number, number][], up = 0) => list.map(([x, y]) => { const q = cam.p(x, y, up); return `${q.x.toFixed(1)},${q.y.toFixed(1)}`; }).join(' ');
const arc = (cx: number, cy: number, r: number, a0: number, a1: number, n = 32): [number, number][] =>
  Array.from({ length: n + 1 }, (_, i) => { const a = a0 + ((a1 - a0) * i) / n; return [cx + r * Math.cos(a), cy + r * Math.sin(a)]; });

/** The still parts: grass, light, stands, markings, goals. Drawn once per size. */
function Ground({ w, h, home, away }: { w: number; h: number; home: string; away: string }) {
  const cam = camera(w, h);
  const col = sideColours(home, away);
  const stripes = 14;
  const box = (x0: number, x1: number, y0: number, y1: number): [number, number][] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]];
  const goal = (x: number, dir: number) => {
    const y0 = Wd / 2 - 3.66, y1 = Wd / 2 + 3.66, back = x - dir * 2;
    const a = cam.p(x, y0), b = cam.p(x, y1), at = cam.p(x, y0, 2.44), bt = cam.p(x, y1, 2.44);
    const na = cam.p(back, y0), nb = cam.p(back, y1), nat = cam.p(back, y0, 2.1), nbt = cam.p(back, y1, 2.1);
    const netLines: React.ReactNode[] = [];
    for (let i = 1; i < 8; i++) { const t = i / 8; const yy = y0 + (y1 - y0) * t; const f = cam.p(x, yy, 2.44), r = cam.p(back, yy, 2.1), g = cam.p(back, yy); netLines.push(<Polyline key={`n${i}`} points={`${f.x},${f.y} ${r.x},${r.y} ${g.x},${g.y}`} fill="none" stroke="rgba(255,255,255,0.28)" strokeWidth={0.6} />); }
    for (let i = 1; i < 4; i++) { const u = (2.44 * i) / 4; const p1 = cam.p(back, y0, u * 0.86), p2 = cam.p(back, y1, u * 0.86); netLines.push(<Line key={`m${i}`} x1={p1.x} y1={p1.y} x2={p2.x} y2={p2.y} stroke="rgba(255,255,255,0.22)" strokeWidth={0.6} />); }
    return (
      <G key={`goal${x}`}>
        <Polygon points={`${na.x},${na.y} ${nb.x},${nb.y} ${nbt.x},${nbt.y} ${nat.x},${nat.y}`} fill="rgba(255,255,255,0.06)" />
        {netLines}
        <Line x1={na.x} y1={na.y} x2={nat.x} y2={nat.y} stroke="rgba(255,255,255,0.35)" strokeWidth={0.8} />
        <Line x1={nb.x} y1={nb.y} x2={nbt.x} y2={nbt.y} stroke="rgba(255,255,255,0.35)" strokeWidth={0.8} />
        <Line x1={nat.x} y1={nat.y} x2={at.x} y2={at.y} stroke="rgba(255,255,255,0.4)" strokeWidth={0.8} />
        <Line x1={nbt.x} y1={nbt.y} x2={bt.x} y2={bt.y} stroke="rgba(255,255,255,0.4)" strokeWidth={0.8} />
        <Polyline points={`${a.x},${a.y} ${at.x},${at.y} ${bt.x},${bt.y} ${b.x},${b.y}`} fill="none" stroke="#FAFAFA" strokeWidth={2.2} strokeLinejoin="round" />
      </G>
    );
  };
  // the crowd: a deterministic scatter of shirts in both clubs' colours and neutral tones
  const crowd = useMemo(() => {
    const out: { x: number; y: number; c: string }[] = [];
    let seed = 7;
    const rnd = () => ((seed = (seed * 9301 + 49297) % 233280) / 233280);
    for (let i = 0; i < 420; i++) out.push({ x: rnd() * w, y: 6 + rnd() * (cam.top - 26), c: [col.home, col.away, '#C9C2B8', '#3A3440', '#8A8296'][Math.floor(rnd() * 5)] });
    return out;
  }, [w, h, col.home, col.away]);
  const far0 = cam.p(-3, -3), far1 = cam.p(L + 3, -3), near0 = cam.p(-3, Wd + 3), near1 = cam.p(L + 3, Wd + 3);
  const boardL = cam.p(-3, -3), boardR = cam.p(L + 3, -3), boardLT = cam.p(-3, -3, 0.9), boardRT = cam.p(L + 3, -3, 0.9);
  return (
    <>
      <Defs>
        <SvgLinear id="stand" x1="0" y1="0" x2="0" y2="1"><Stop offset="0" stopColor="#07060C" /><Stop offset="1" stopColor="#1A1726" /></SvgLinear>
        <RadialGradient id="flood" cx="50%" cy="10%" rx="75%" ry="95%"><Stop offset="0" stopColor="#FFFFFF" stopOpacity={0.2} /><Stop offset="0.55" stopColor="#FFFFFF" stopOpacity={0.04} /><Stop offset="1" stopColor="#000000" stopOpacity={0.35} /></RadialGradient>
        <SvgLinear id="board" x1="0" y1="0" x2="1" y2="0"><Stop offset="0" stopColor={col.home} /><Stop offset="0.5" stopColor="#14121C" /><Stop offset="1" stopColor={col.away} /></SvgLinear>
      </Defs>
      {/* stands and crowd */}
      <Rect x={0} y={0} width={w} height={cam.top} fill="url(#stand)" />
      {crowd.map((d, i) => <Circle key={i} cx={d.x} cy={d.y} r={1.1 + (d.y / cam.top) * 0.9} fill={d.c} opacity={0.35 + (d.y / cam.top) * 0.35} />)}
      {/* the surround and the pitch */}
      <Polygon points={`${far0.x},${far0.y} ${far1.x},${far1.y} ${near1.x},${near1.y} ${near0.x},${near0.y}`} fill="#1E5A22" />
      {Array.from({ length: stripes }, (_, i) => {
        const x0 = (L / stripes) * i, x1 = (L / stripes) * (i + 1);
        return <Polygon key={i} points={pts(cam, [[x0, 0], [x1, 0], [x1, Wd], [x0, Wd]])} fill={i % 2 ? '#2F8A35' : '#2A7C30'} />;
      })}
      {/* advertising boards along the far touchline, in both clubs' colours */}
      <Polygon points={`${boardL.x},${boardL.y} ${boardR.x},${boardR.y} ${boardRT.x},${boardRT.y} ${boardLT.x},${boardLT.y}`} fill="url(#board)" opacity={0.9} />
      {/* markings */}
      <G stroke="rgba(250,250,250,0.86)" strokeWidth={1.3} fill="none" strokeLinejoin="round">
        <Polyline points={pts(cam, box(0, L, 0, Wd))} />
        <Polyline points={pts(cam, [[L / 2, 0], [L / 2, Wd]])} />
        <Polyline points={pts(cam, arc(L / 2, Wd / 2, 9.15, 0, Math.PI * 2, 48))} />
        <Polyline points={pts(cam, box(0, 16.5, Wd / 2 - 20.16, Wd / 2 + 20.16))} />
        <Polyline points={pts(cam, box(L - 16.5, L, Wd / 2 - 20.16, Wd / 2 + 20.16))} />
        <Polyline points={pts(cam, box(0, 5.5, Wd / 2 - 9.16, Wd / 2 + 9.16))} />
        <Polyline points={pts(cam, box(L - 5.5, L, Wd / 2 - 9.16, Wd / 2 + 9.16))} />
        <Polyline points={pts(cam, arc(11, Wd / 2, 9.15, -0.93, 0.93))} />
        <Polyline points={pts(cam, arc(L - 11, Wd / 2, 9.15, Math.PI - 0.93, Math.PI + 0.93))} />
        {[[0, 0, 0, Math.PI / 2], [L, 0, Math.PI / 2, Math.PI], [L, Wd, Math.PI, Math.PI * 1.5], [0, Wd, Math.PI * 1.5, Math.PI * 2]].map(([x, y, a, b], i) => <Polyline key={i} points={pts(cam, arc(x, y, 1, a, b, 6))} />)}
      </G>
      {[[11, Wd / 2], [L - 11, Wd / 2], [L / 2, Wd / 2]].map(([x, y], i) => { const q = cam.p(x, y); return <Ellipse key={i} cx={q.x} cy={q.y} rx={1.6} ry={0.9} fill="#FAFAFA" />; })}
      {goal(0, 1)}
      {goal(L, -1)}
      {/* floodlight and vignette over everything still */}
      <Rect x={0} y={0} width={w} height={h} fill="url(#flood)" />
    </>
  );
}

// ---- formations: the starters by line (G, D, M, F), placed for the home side attacking right
function formation(team: Starter[] | undefined): { number: string; short: string; pos: string; x: number; y: number }[] {
  const list = team && team.length >= 10 ? team : Array.from({ length: 11 }, (_, i) => ({ number: '', name: '', short: '', pos: i === 0 ? 'G' : i < 5 ? 'D' : i < 8 ? 'M' : 'F' }));
  const rows: Record<string, typeof list> = { G: [], D: [], M: [], F: [] };
  for (const p of list) (rows[p.pos] ?? rows.M).push(p);
  const X: Record<string, number> = { G: 4.5, D: 19, M: 34, F: 47 };
  const out: { number: string; short: string; pos: string; x: number; y: number }[] = [];
  for (const k of ['G', 'D', 'M', 'F']) rows[k].forEach((p, i, a) => out.push({ number: p.number, short: p.short, pos: k, x: X[k], y: a.length === 1 ? Wd / 2 : 8 + ((Wd - 16) * i) / (a.length - 1) }));
  return out;
}
const PUSH: Record<string, number> = { safe_possession: 6, attack_possession: 15, danger_possession: 24, high_danger_possession: 30 };
const DEPTH: Record<string, number> = { safe_possession: 40, attack_possession: 66, danger_possession: 84, high_danger_possession: 95 };

type Body = { key: string; side: 'home' | 'away'; gk: boolean; number: string; x: number; y: number; tx: number; ty: number; seed: number };

export function Pitch3D({ lineups, phase, home, away, live, paused, reduced }: { lineups: Lineups; phase: Phase; home: string; away: string; live: boolean; paused?: string; reduced?: boolean }) {
  const [w, setW] = useState(0);
  const H = 250;
  const col = sideColours(home, away);
  const bodies = useRef<Body[]>([]);
  const ball = useRef({ x: L / 2, y: Wd / 2, tx: L / 2, ty: Wd / 2 });
  const [, setFrame] = useState(0);

  // (re)seat the players whenever the line-ups arrive or change
  const sig = `${lineups?.home?.map((p) => p.number).join(',')}|${lineups?.away?.map((p) => p.number).join(',')}`;
  useEffect(() => {
    const seat = (side: 'home' | 'away') => formation(lineups?.[side]).map((p, i) => {
      const x = side === 'home' ? p.x : L - p.x, y = side === 'home' ? p.y : Wd - p.y;
      return { key: `${side}${i}`, side, gk: p.pos === 'G', number: p.number, x, y, tx: x, ty: y, seed: i * 1.7 + (side === 'home' ? 0 : 9) };
    });
    bodies.current = [...seat('home'), ...seat('away')];
  }, [sig]);

  // the motion: every frame each player eases toward a target set by the phase, plus a little wander
  useEffect(() => {
    let raf = 0, last = 0;
    const step = (now: number) => {
      raf = requestAnimationFrame(step);
      if (now - last < 33) return;   // about 30 frames a second is plenty for this
      last = now;
      const t = now / 1000;
      const on = phase && live ? phase.side : null;
      const push = on ? PUSH[phase!.kind] ?? 10 : 0;
      const depth = on ? DEPTH[phase!.kind] ?? 60 : L / 2;
      // the ball sits in the live zone, drifting across the width
      const bx = on === 'home' ? depth : on === 'away' ? L - depth : L / 2;
      const by = Wd / 2 + Math.sin(t * 0.37) * 18 + Math.sin(t * 1.3) * 4;
      ball.current.tx = bx + Math.sin(t * 0.9) * 3; ball.current.ty = by;
      for (const b of bodies.current) {
        const base = formation(lineups?.[b.side]).find((_, i) => `${b.side}${i}` === b.key);
        if (!base) continue;
        const dir = b.side === 'home' ? 1 : -1;
        const attacking = on === b.side, defending = on && on !== b.side;
        let x = base.x + (b.gk ? 0 : attacking ? push : defending ? -push * 0.55 : 0);
        let y = base.y;
        if (defending && !b.gk) y = Wd / 2 + (y - Wd / 2) * 0.78;   // the defending side narrows
        if (!b.gk) { x += Math.sin(t * 0.8 + b.seed) * 2.2; y += Math.cos(t * 0.6 + b.seed * 1.3) * 2.6; }
        b.tx = b.side === 'home' ? x : L - x; b.ty = b.side === 'home' ? y : Wd - y;
        void dir;
      }
      // the nearest attacker goes to the ball
      if (on) {
        let best: Body | null = null, bd = 1e9;
        for (const b of bodies.current) if (b.side === on && !b.gk) { const d = (b.x - ball.current.x) ** 2 + (b.y - ball.current.y) ** 2; if (d < bd) { bd = d; best = b; } }
        if (best) { best.tx = ball.current.x - (on === 'home' ? 1.2 : -1.2); best.ty = ball.current.y + 0.6; }
      }
      const ease = reduced ? 1 : 0.06;
      for (const b of bodies.current) { b.x += (b.tx - b.x) * ease; b.y += (b.ty - b.y) * ease; }
      ball.current.x += (ball.current.tx - ball.current.x) * (reduced ? 1 : 0.09);
      ball.current.y += (ball.current.ty - ball.current.y) * (reduced ? 1 : 0.09);
      setFrame((f) => (f + 1) % 1e6);
    };
    if (reduced) { step(performance.now()); cancelAnimationFrame(raf); return; }
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [phase?.kind, phase?.side, live, reduced, sig]);

  const cam = w > 0 ? camera(w, H) : null;
  const ground = useMemo(() => (w > 0 ? <Ground w={w} h={H} home={home} away={away} /> : null), [w, home, away]);
  const hot = !!phase && live && (phase.kind === 'danger_possession' || phase.kind === 'high_danger_possession');
  const who = phase ? (phase.side === 'home' ? home : away) : '';
  const words: Record<string, string> = { safe_possession: 'keeping the ball', attack_possession: 'attacking', danger_possession: 'dangerous attack', high_danger_possession: 'big chance' };

  // the live zone glow on the grass
  let zone: React.ReactNode = null;
  if (cam && phase && live) {
    const d = DEPTH[phase.kind] ?? 60, x0 = phase.side === 'home' ? d - 16 : L - d - 6, x1 = Math.min(L, Math.max(0, x0 + 22));
    const tint = phase.side === 'home' ? col.home : col.away;
    const pulse = 0.22 + 0.16 * Math.sin(performance.now() / (hot ? 140 : 320));
    zone = (
      <G>
        <Polygon points={pts(cam, [[Math.max(0, x0), 0], [x1, 0], [x1, Wd], [Math.max(0, x0), Wd]])} fill={mix(tint, 255, 0.55)} opacity={pulse * 0.75} />
        <Polyline points={pts(cam, [[Math.max(0, x0), 0], [Math.max(0, x0), Wd]])} stroke={mix(tint, 255, 0.3)} strokeWidth={1.4} opacity={0.7} />
        <Polyline points={pts(cam, [[x1, 0], [x1, Wd]])} stroke={mix(tint, 255, 0.3)} strokeWidth={1.4} opacity={0.7} />
      </G>
    );
  }

  // players drawn far to near so nearer ones overlap correctly
  const sorted = [...bodies.current].sort((a, b) => a.y - b.y);
  const bq = cam?.p(ball.current.x, ball.current.y);
  const bounce = Math.abs(Math.sin(performance.now() / 260)) * (live && phase ? 0.6 : 0);
  return (
    <View style={st.wrap}>
      <View style={st.head}>
        {phase && live ? <ClubBadge name={who} size={22} /> : null}
        <Text style={[st.label, hot && { color: INK }]} numberOfLines={1}>
          {paused ? `Play stopped: ${paused}` : !live ? 'Kick-off positions' : phase ? `${who}: ${words[phase.kind] ?? 'on the ball'}` : 'Waiting for the first touch'}
        </Text>
      </View>
      <Metal style={{ padding: 6, borderRadius: 18 } as any} interactive={false}>
      <View style={[st.frame, { height: H }]} onLayout={(e) => setW(e.nativeEvent.layout.width)}>
        {cam && (
          <Svg width={w} height={H}>
            <Defs>
              {(['home', 'away'] as const).map((s) => {
                const c = s === 'home' ? col.home : col.away;
                return (
                  <RadialGradient key={s} id={`ball-${s}`} cx="38%" cy="32%" r="70%">
                    <Stop offset="0" stopColor={mix(c, 255, 0.6)} /><Stop offset="0.45" stopColor={c} /><Stop offset="1" stopColor={mix(c, 0, 0.55)} />
                  </RadialGradient>
                );
              })}
              <RadialGradient id="ball-gk" cx="38%" cy="32%" r="70%"><Stop offset="0" stopColor="#FFF6B0" /><Stop offset="0.45" stopColor="#D9C21E" /><Stop offset="1" stopColor="#6B5E00" /></RadialGradient>
              <RadialGradient id="ball-white" cx="38%" cy="30%" r="70%"><Stop offset="0" stopColor="#FFFFFF" /><Stop offset="0.6" stopColor="#E8E8EE" /><Stop offset="1" stopColor="#8E8C98" /></RadialGradient>
            </Defs>
            {ground}
            {zone}
            {sorted.map((b) => {
              const q = cam.p(b.x, b.y), r = Math.max(3.2, q.s * 1.35), top = cam.p(b.x, b.y, 1.5);
              const c = b.gk ? '#D9C21E' : b.side === 'home' ? col.home : col.away;
              return (
                <G key={b.key}>
                  <Ellipse cx={q.x + r * 0.35} cy={q.y} rx={r * 1.15} ry={r * 0.42} fill="#000" opacity={0.42} />
                  <Circle cx={top.x} cy={top.y} r={r} fill={`url(#ball-${b.gk ? 'gk' : b.side})`} stroke={mix(c, 0, 0.6)} strokeWidth={0.6} />
                  <Circle cx={top.x - r * 0.32} cy={top.y - r * 0.38} r={r * 0.28} fill="#FFFFFF" opacity={0.55} />
                  {!!b.number && r >= 5 && (
                    <SvgText x={top.x} y={top.y + r * 0.36} fontSize={r * 0.95} fontWeight="800" fill={luma(c) > 0.6 ? '#141218' : '#FFFFFF'} textAnchor="middle">{b.number}</SvgText>
                  )}
                </G>
              );
            })}
            {bq && (() => {
              // the ball: bigger than a speck, with a real ball's black panels and a dark outline, so it never
              // reads as a player in a white kit
              const r = Math.max(4.6, bq.s * 0.7), cy = bq.y - bq.s * (0.5 + bounce), spin = performance.now() / 180;
              const pent = (cx: number, cyy: number, rr: number, rot: number) => [0, 1, 2, 3, 4].map((k) => { const a = rot + (k * 2 * Math.PI) / 5; return `${(cx + rr * Math.cos(a)).toFixed(1)},${(cyy + rr * Math.sin(a)).toFixed(1)}`; }).join(' ');
              return (
                <G>
                  <Ellipse cx={bq.x + 1.5} cy={bq.y} rx={r * 1.1} ry={r * 0.38} fill="#000" opacity={0.5} />
                  <Circle cx={bq.x} cy={cy} r={r + 1.6} fill="#0E0B1A" opacity={0.85} />
                  <Circle cx={bq.x} cy={cy} r={r} fill="url(#ball-white)" />
                  <Polygon points={pent(bq.x, cy, r * 0.36, spin)} fill="#121018" />
                  {[0, 1, 2, 3, 4].map((k) => { const a = spin + Math.PI / 5 + (k * 2 * Math.PI) / 5; const px = bq.x + Math.cos(a) * r * 0.86, py = cy + Math.sin(a) * r * 0.86; return <Polygon key={k} points={pent(px, py, r * 0.2, a)} fill="#121018" opacity={0.9} />; })}
                  <Circle cx={bq.x - r * 0.35} cy={cy - r * 0.4} r={r * 0.22} fill="#FFFFFF" opacity={0.8} />
                </G>
              );
            })()}
          </Svg>
        )}
        {/* each club's crest behind the goal it defends */}
        {cam && (
          <>
            <View style={[st.crest, { left: 8, top: cam.top - 46 }]}><ClubBadge name={home} size={34} /><Text style={[st.crestText, { color: INK }]}>{clubOf(home).code} →</Text></View>
            <View style={[st.crest, { right: 8, top: cam.top - 46, alignItems: 'flex-end' }]}><ClubBadge name={away} size={34} /><Text style={[st.crestText, { color: INK }]}>← {clubOf(away).code}</Text></View>
          </>
        )}
      </View>
      </Metal>
      <Text style={st.note}>Line-ups, shirt numbers and the ball's zone are live from TxLINE. Player movement is illustrated around them.</Text>
    </View>
  );
}

const st = StyleSheet.create({
  wrap: { marginTop: SP[4] },
  head: { flexDirection: 'row', alignItems: 'center', gap: SP[2], marginBottom: SP[2] },
  label: { ...TYPE.caption, color: MUTED, fontWeight: '700', flex: 1 },
  frame: { borderRadius: 14, overflow: 'hidden', backgroundColor: '#0B0A12', borderWidth: 1, borderColor: 'rgba(241,238,247,0.14)' },
  crest: { position: 'absolute', alignItems: 'flex-start', gap: 2 },
  crestText: { ...TYPE.caption, fontWeight: '800', letterSpacing: 0.8, textShadowColor: 'rgba(0,0,0,0.8)', textShadowRadius: 4 },
  note: { ...TYPE.caption, color: MUTED, marginTop: SP[2] },
});
void Platform;
