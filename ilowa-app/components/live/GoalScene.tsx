// The goal, drawn frame by frame on a canvas: a real football (twelve black panels on a lit sphere, spinning in
// 3D) struck so hard it burns, with flame, a smoke trail and wind streaks behind it, into a net that bulges where
// it hits, with sparks, a flash and a shake. Then GOAL! bursts out in a Suwe shout bubble: the cream burst, the
// ink outline, the hard shadow, shout lines either side and Bangers lettering over a pop of the club's colour.
// Web only (the PWA); the native app keeps the lighter Animated version.
import React, { useEffect, useRef } from 'react';
import { Platform } from 'react-native';
import { GoalRenderer, HIT as HIT3D, webglOK } from './Story3D';

const INK = '#2a1405', CREAM = '#fff4d6';
const PHI = (1 + Math.sqrt(5)) / 2;
// the twelve pentagon centres of a football are the vertices of an icosahedron
const PENTS = [[0, 1, PHI], [0, 1, -PHI], [0, -1, PHI], [0, -1, -PHI], [1, PHI, 0], [1, -PHI, 0], [-1, PHI, 0], [-1, -PHI, 0], [PHI, 0, 1], [PHI, 0, -1], [-PHI, 0, 1], [-PHI, 0, -1]]
  .map(([x, y, z]) => { const l = Math.hypot(x, y, z); return [x / l, y / l, z / l]; });

function rot([x, y, z]: number[], a: number, b: number) {
  const ca = Math.cos(a), sa = Math.sin(a), cb = Math.cos(b), sb = Math.sin(b);
  const y1 = y * ca - z * sa, z1 = y * sa + z * ca;   // about x
  return [x * cb + z1 * sb, y1, -x * sb + z1 * cb];   // about y
}

/** A football: lit sphere, black pentagons foreshortened by how far round the ball they sit, specular, rim. */
export function drawBall(x: CanvasRenderingContext2D, cx: number, cy: number, r: number, a: number, b: number, heat = 0) {
  x.save();
  x.beginPath(); x.arc(cx, cy, r, 0, Math.PI * 2); x.closePath();
  const g = x.createRadialGradient(cx - r * 0.35, cy - r * 0.4, r * 0.1, cx, cy, r);
  g.addColorStop(0, '#ffffff'); g.addColorStop(0.55, '#e9e7ee'); g.addColorStop(1, '#8d8996');
  x.fillStyle = g; x.fill();
  x.clip();
  for (const p of PENTS) {
    const [px, py, pz] = rot(p, a, b);
    if (pz < -0.15) continue;
    const sx = cx + px * r * 0.96, sy = cy + py * r * 0.96;
    const ang = Math.atan2(py, px), fore = Math.max(0.12, pz);
    x.save(); x.translate(sx, sy); x.rotate(ang); x.scale(fore, 1); x.rotate(a * 0.7);
    x.beginPath();
    for (let k = 0; k < 5; k++) { const t = (k / 5) * Math.PI * 2; const qx = Math.cos(t) * r * 0.3, qy = Math.sin(t) * r * 0.3; if (k) x.lineTo(qx, qy); else x.moveTo(qx, qy); }
    x.closePath(); x.fillStyle = `rgba(20,18,26,${0.55 + 0.45 * pz})`; x.fill();
    // seams running out from each corner
    x.strokeStyle = `rgba(40,36,48,${0.35 * pz})`; x.lineWidth = Math.max(0.6, r * 0.025);
    for (let k = 0; k < 5; k++) { const t = (k / 5) * Math.PI * 2; x.beginPath(); x.moveTo(Math.cos(t) * r * 0.3, Math.sin(t) * r * 0.3); x.lineTo(Math.cos(t) * r * 0.62, Math.sin(t) * r * 0.62); x.stroke(); }
    x.restore();
  }
  // the heat on the leading face, the rim shadow and the floodlight's spot
  if (heat > 0) { const h = x.createRadialGradient(cx + r * 0.4, cy, 0, cx, cy, r * 1.1); h.addColorStop(0, `rgba(255,160,40,${0.55 * heat})`); h.addColorStop(1, 'rgba(255,60,0,0)'); x.fillStyle = h; x.fillRect(cx - r, cy - r, r * 2, r * 2); }
  const rim = x.createRadialGradient(cx, cy, r * 0.7, cx, cy, r); rim.addColorStop(0, 'rgba(0,0,0,0)'); rim.addColorStop(1, 'rgba(0,0,0,0.45)');
  x.fillStyle = rim; x.fillRect(cx - r, cy - r, r * 2, r * 2);
  x.beginPath(); x.ellipse(cx - r * 0.34, cy - r * 0.42, r * 0.26, r * 0.16, -0.5, 0, Math.PI * 2); x.fillStyle = 'rgba(255,255,255,0.75)'; x.fill();
  x.restore();
  x.beginPath(); x.arc(cx, cy, r, 0, Math.PI * 2); x.lineWidth = Math.max(1, r * 0.04); x.strokeStyle = '#17151d'; x.stroke();
}

/** Suwe's shout burst with GOAL! in it. s is the pop scale, wob a little shake. */
function drawShout(x: CanvasRenderingContext2D, cx: number, cy: number, w: number, s: number, wob: number, ink: string, font: string) {
  if (s <= 0) return;
  x.save(); x.translate(cx, cy); x.rotate(-0.06 + wob * 0.03); x.scale(s, s);
  const rx = w * 0.42, ry = w * 0.25, n = 26, shape = new Path2D();
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + 0.06, out = i % 2 ? 0.98 : 1.1 + ((i * 37) % 9) / 100;
    const px = Math.cos(a) * rx * out, py = Math.sin(a) * ry * out;
    if (i) shape.lineTo(px, py); else shape.moveTo(px, py);
  }
  shape.closePath();
  x.save(); x.translate(w * 0.018, w * 0.02); x.fillStyle = 'rgba(42,20,5,0.45)'; x.fill(shape); x.restore();
  x.lineJoin = 'round'; x.lineWidth = w * 0.016; x.strokeStyle = INK; x.fillStyle = CREAM; x.fill(shape); x.stroke(shape);
  // the tail, pointing down at the scorer's banner
  x.beginPath(); x.moveTo(-rx * 0.18, ry * 0.86); x.lineTo(-rx * 0.02, ry * 1.42); x.lineTo(rx * 0.12, ry * 0.88); x.closePath(); x.fill(); x.stroke();
  x.fillStyle = CREAM; x.fillRect(-rx * 0.17, ry * 0.78, rx * 0.28, ry * 0.14);
  // shout lines either side
  x.strokeStyle = ink; x.lineWidth = w * 0.014; x.lineCap = 'round';
  for (const side of [-1, 1]) for (const [dy, len] of [[-ry * 0.55, w * 0.045], [0, w * 0.06], [ry * 0.55, w * 0.045]]) {
    const sx = side * (rx * 1.12 + w * 0.02); x.beginPath(); x.moveTo(sx, dy); x.lineTo(sx + side * len, dy * 1.25); x.stroke();
  }
  // the word, with the club's colour popped behind it
  const size = w * 0.2;
  x.font = `${size}px ${font}`; x.textAlign = 'center'; x.textBaseline = 'middle';
  try { (x as any).letterSpacing = `${Math.round(size * 0.04)}px`; } catch { /* older canvas */ }
  x.fillStyle = ink; x.fillText('GOAL!', size * 0.06, size * 0.08);
  x.fillStyle = INK; x.fillText('GOAL!', 0, 0);
  x.restore();
}

type P = { x: number; y: number; vx: number; vy: number; life: number; max: number; size: number; kind: 'fire' | 'smoke' | 'spark' };

export function GoalScene({ fromLeft, tint, font, onImpact, onBubble }: { fromLeft: boolean; tint: string; font: string; onImpact?: () => void; onBubble?: () => void }) {
  const ref = useRef<HTMLCanvasElement | null>(null);
  useEffect(() => {
    const cv = ref.current; if (!cv) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const W = window.innerWidth, H = window.innerHeight;
    cv.width = W * dpr; cv.height = H * dpr; cv.style.width = `${W}px`; cv.style.height = `${H}px`;
    const x = cv.getContext('2d')!; x.scale(dpr, dpr);
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    // the goal, seen side-on at the far end of the shot
    const gw = Math.min(W * 0.42, 260), gh = gw * 0.62;
    const gx = fromLeft ? W - gw - W * 0.04 : W * 0.04, gy = H * 0.36;
    const target = { x: gx + gw * (fromLeft ? 0.62 : 0.38), y: gy + gh * 0.42 };
    const start = { x: fromLeft ? -80 : W + 80, y: H * 0.86 };
    const ctrl = { x: W * 0.5, y: H * 0.38 };
    const bez = (t: number) => ({ x: (1 - t) ** 2 * start.x + 2 * (1 - t) * t * ctrl.x + t * t * target.x, y: (1 - t) ** 2 * start.y + 2 * (1 - t) * t * ctrl.y + t * t * target.y });
    const parts: P[] = [], trail: { x: number; y: number }[] = [];
    // the real 3D shot where the browser has WebGL; the 2D drawing below stays as the fallback
    let g3: GoalRenderer | null = null;
    if (!reduce && webglOK()) { try { g3 = new GoalRenderer(Math.round(W * Math.min(dpr, 1.25)), Math.round(H * Math.min(dpr, 1.25))); } catch { g3 = null; } }
    const T0 = performance.now(), SHOT0 = 380, SHOT = reduce ? 1 : 720, HIT = SHOT0 + SHOT;
    let impacted = false, bubbled = false, raf = 0;
    const spawn = (p: Partial<P> & { x: number; y: number }) => parts.push({ vx: 0, vy: 0, life: 0, max: 600, size: 8, kind: 'smoke', ...p } as P);

    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      const t = now - T0;
      // the shake after the hit
      const sh = impacted && t - HIT < 360 && !reduce ? (1 - (t - HIT) / 360) * 10 : 0;
      x.setTransform(dpr, 0, 0, dpr, 0, 0);
      x.clearRect(0, 0, W, H);
      x.translate((Math.random() - 0.5) * sh, (Math.random() - 0.5) * sh);
      if (g3) {
        const ts = t / 1000;
        x.drawImage(g3.render(ts, { fromLeft, tint }), 0, 0, W, H);
        if (!impacted && ts >= HIT3D) { impacted = true; onImpact?.(); }
        const since3 = ts - HIT3D;
        if (since3 > 0 && since3 < 0.18) { x.fillStyle = `rgba(255,248,220,${0.45 * (1 - since3 / 0.18)})`; x.fillRect(-20, -20, W + 40, H + 40); }
        const bt3 = (ts - HIT3D) * 1000 - 60;
        if (bt3 > 0) {
          if (!bubbled) { bubbled = true; onBubble?.(); }
          const pop = bt3 < 380 ? 1 + 0.22 * Math.sin((bt3 / 380) * Math.PI) * (1 - bt3 / 380) : 1;
          drawShout(x, W / 2, H * 0.17, Math.min(W * 0.86, 480), Math.min(1, bt3 / 160) * pop, Math.sin(bt3 / 70) * (bt3 < 900 ? 1 : 0.25), tint, font);
        }
        if (t > 9000) cancelAnimationFrame(raf);
        return;
      }
      // the dark, with the club's colour burning in the middle and slow rays
      const bg = x.createRadialGradient(W / 2, H * 0.36, 0, W / 2, H * 0.36, Math.max(W, H) * 0.8);
      bg.addColorStop(0, tint + 'cc'); bg.addColorStop(0.45, tint + '33'); bg.addColorStop(1, 'rgba(6,4,12,0.97)');
      x.fillStyle = 'rgba(6,4,12,0.93)'; x.fillRect(-20, -20, W + 40, H + 40);
      x.globalAlpha = Math.min(1, t / 350); x.fillStyle = bg; x.fillRect(-20, -20, W + 40, H + 40);
      x.save(); x.translate(W / 2, H * 0.36); x.rotate(t / 6000);
      for (let i = 0; i < 18; i++) { x.rotate((Math.PI * 2) / 18); x.beginPath(); x.moveTo(0, 0); x.lineTo(Math.max(W, H), -40); x.lineTo(Math.max(W, H), 40); x.closePath(); x.fillStyle = 'rgba(255,255,255,0.035)'; x.fill(); }
      x.restore(); x.globalAlpha = 1;

      // the goal frame and its net, which bulges where the ball went in
      const bulge = impacted ? Math.exp(-(t - HIT) / 260) * Math.cos((t - HIT) / 55) * 26 : 0;
      x.save();
      x.strokeStyle = 'rgba(255,255,255,0.42)'; x.lineWidth = 1;
      const cols = 14, rows = 9;
      const pt = (i: number, j: number) => {
        let px = gx + (gw * i) / cols, py = gy + (gh * j) / rows;
        const d = Math.hypot(px - target.x, py - target.y), k = Math.exp(-(d * d) / (2 * 55 * 55));
        px += (fromLeft ? 1 : -1) * bulge * k; py += bulge * 0.3 * k;
        return [px, py];
      };
      for (let i = 0; i <= cols; i++) { x.beginPath(); for (let j = 0; j <= rows; j++) { const [px, py] = pt(i, j); if (j) x.lineTo(px, py); else x.moveTo(px, py); } x.stroke(); }
      for (let j = 0; j <= rows; j++) { x.beginPath(); for (let i = 0; i <= cols; i++) { const [px, py] = pt(i, j); if (i) x.lineTo(px, py); else x.moveTo(px, py); } x.stroke(); }
      x.lineWidth = 7; x.strokeStyle = '#f4f4f6'; x.lineCap = 'round';
      x.beginPath(); x.moveTo(fromLeft ? gx : gx + gw, gy + gh); x.lineTo(fromLeft ? gx : gx + gw, gy); x.lineTo(fromLeft ? gx + gw : gx, gy); x.stroke();
      x.restore();

      // the ball in flight
      const st = Math.max(0, Math.min(1, (t - SHOT0) / SHOT));
      const e = 1 - (1 - st) ** 2.2;   // struck hard, losing a little pace
      let bp = bez(e), br = 44 - 22 * e;
      if (impacted) { const s = Math.min(1, (t - HIT) / 500); bp = { x: target.x + (fromLeft ? 1 : -1) * 18 * Math.min(1, (t - HIT) / 120), y: target.y + s * s * gh * 0.4 }; br = 22; }
      const flying = t > SHOT0 && !impacted;
      if (flying) {
        trail.push(bp); if (trail.length > 26) trail.shift();
        const dir = trail.length > 1 ? Math.atan2(bp.y - trail[trail.length - 2].y, bp.x - trail[trail.length - 2].x) : 0;
        for (let k = 0; k < 6; k++) spawn({ kind: 'fire', x: bp.x - Math.cos(dir) * br * 0.6, y: bp.y - Math.sin(dir) * br * 0.6, vx: -Math.cos(dir) * (1 + Math.random() * 2) + (Math.random() - 0.5), vy: -Math.sin(dir) * (1 + Math.random() * 2) + (Math.random() - 0.5) - 0.4, max: 260 + Math.random() * 220, size: br * (0.5 + Math.random() * 0.5) });
        for (let k = 0; k < 3; k++) spawn({ kind: 'smoke', x: bp.x - Math.cos(dir) * br, y: bp.y - Math.sin(dir) * br, vx: (Math.random() - 0.5) * 0.8, vy: -0.3 - Math.random() * 0.5, max: 1100 + Math.random() * 700, size: br * 0.6 });
      }
      if (!impacted && t >= HIT) {
        impacted = true; onImpact?.();
        for (let k = 0; k < 70; k++) { const a = Math.random() * Math.PI * 2, v = 2 + Math.random() * 7; spawn({ kind: 'spark', x: target.x, y: target.y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 2, max: 500 + Math.random() * 500, size: 2 + Math.random() * 2.5 }); }
        for (let k = 0; k < 18; k++) spawn({ kind: 'smoke', x: target.x, y: target.y, vx: (Math.random() - 0.5) * 3, vy: -Math.random() * 1.5, max: 1400, size: 30 });
      }
      // wind streaks along the flight, fading back down the path
      if (trail.length > 3) {
        x.save(); x.lineCap = 'round';
        for (const off of [-1.15, -0.6, 0.6, 1.15]) {
          x.beginPath();
          for (let i = 0; i < trail.length; i++) {
            const p = trail[i], q = trail[Math.max(0, i - 1)], a = Math.atan2(p.y - q.y, p.x - q.x) + Math.PI / 2;
            const rr = (44 - 22 * (i / trail.length)) * off * (0.6 + 0.4 * (i / trail.length));
            const px = p.x + Math.cos(a) * rr, py = p.y + Math.sin(a) * rr;
            if (i) x.lineTo(px, py); else x.moveTo(px, py);
          }
          const fade = impacted ? Math.max(0, 1 - (t - HIT) / 400) : 1;
          x.strokeStyle = `rgba(255,255,255,${0.32 * fade})`; x.lineWidth = Math.abs(off) > 1 ? 1.2 : 2.2; x.stroke();
        }
        x.restore();
      }
      // particles: smoke under, fire added as light, sparks on top
      for (let i = parts.length - 1; i >= 0; i--) { const p = parts[i]; p.life += 16; if (p.life > p.max) parts.splice(i, 1); }
      for (const p of parts) if (p.kind === 'smoke') {
        p.x += p.vx; p.y += p.vy; p.vx *= 0.985; const k = p.life / p.max, s = p.size * (1 + k * 2.4);
        const g = x.createRadialGradient(p.x, p.y, 0, p.x, p.y, s); g.addColorStop(0, `rgba(120,116,128,${0.32 * (1 - k)})`); g.addColorStop(1, 'rgba(120,116,128,0)');
        x.fillStyle = g; x.beginPath(); x.arc(p.x, p.y, s, 0, Math.PI * 2); x.fill();
      }
      x.save(); x.globalCompositeOperation = 'lighter';
      for (const p of parts) if (p.kind === 'fire') {
        p.x += p.vx; p.y += p.vy; const k = p.life / p.max, s = p.size * (1 - k * 0.6);
        const g = x.createRadialGradient(p.x, p.y, 0, p.x, p.y, s);
        g.addColorStop(0, `rgba(255,240,180,${0.55 * (1 - k)})`); g.addColorStop(0.35, `rgba(255,150,40,${0.45 * (1 - k)})`); g.addColorStop(1, 'rgba(200,30,0,0)');
        x.fillStyle = g; x.beginPath(); x.arc(p.x, p.y, s, 0, Math.PI * 2); x.fill();
      }
      if (flying) { const h = x.createRadialGradient(bp.x, bp.y, br * 0.6, bp.x, bp.y, br * 2.4); h.addColorStop(0, 'rgba(255,170,60,0.55)'); h.addColorStop(1, 'rgba(255,60,0,0)'); x.fillStyle = h; x.beginPath(); x.arc(bp.x, bp.y, br * 2.4, 0, Math.PI * 2); x.fill(); }
      for (const p of parts) if (p.kind === 'spark') {
        p.x += p.vx; p.y += p.vy; p.vy += 0.18; const k = p.life / p.max;
        x.strokeStyle = `rgba(255,${200 - 120 * k},${80 - 60 * k},${1 - k})`; x.lineWidth = p.size; x.lineCap = 'round';
        x.beginPath(); x.moveTo(p.x, p.y); x.lineTo(p.x - p.vx * 2.2, p.y - p.vy * 2.2); x.stroke();
      }
      x.restore();
      // motion blur: fading copies just behind the ball, then the ball
      if (t > SHOT0) {
        const spin = (t - SHOT0) / 38;
        if (flying) for (let k = 4; k >= 1; k--) { const q = bez(Math.max(0, e - k * 0.022)); x.globalAlpha = 0.12 * (5 - k) / 4; drawBall(x, q.x, q.y, br, spin - k * 0.3, spin * 0.6, 0.6); }
        x.globalAlpha = 1; drawBall(x, bp.x, bp.y, br, impacted ? spin * 0.15 : spin, spin * 0.6, flying ? 0.9 : 0.25);
      }
      // the flash on the hit
      if (impacted && t - HIT < 180) { x.fillStyle = `rgba(255,248,220,${0.55 * (1 - (t - HIT) / 180)})`; x.fillRect(-20, -20, W + 40, H + 40); }
      // GOAL! in the shout bubble: pops with overshoot, then shakes like a hawker's call
      const bt = t - HIT - 60;
      if (bt > 0) {
        if (!bubbled) { bubbled = true; onBubble?.(); }
        const pop = reduce ? 1 : bt < 380 ? 1 + 0.22 * Math.sin((bt / 380) * Math.PI) * (1 - bt / 380) + (bt / 380 - 1) * 0.0 : 1;
        const grow = reduce ? 1 : Math.min(1, bt / 160);
        drawShout(x, W / 2, H * 0.17, Math.min(W * 0.86, 480), grow * pop, Math.sin(bt / 70) * (bt < 900 ? 1 : 0.25), tint, font);
      }
      if (t > 9000) cancelAnimationFrame(raf);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [fromLeft, tint, font]);
  if (Platform.OS !== 'web') return null;
  return React.createElement('canvas', { ref, 'aria-hidden': true, style: { position: 'absolute', left: 0, top: 0, pointerEvents: 'none' } });
}
