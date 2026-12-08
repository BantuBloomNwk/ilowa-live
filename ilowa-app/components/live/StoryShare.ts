// The full-time story: a 1080 x 1920 card (the size Instagram, TikTok and WhatsApp stories use) with both crests,
// the score, the scorers and the winner's crest on a gold shield turning in 3D with light sweeping over it,
// recorded as a short video in the browser and handed to the phone's share sheet. Falls back to a still image
// where the browser can't record, and to a download where it can't share. Web only.
import { clubOf, crestOf } from '../../lib/liveline/clubs';
import { drawBall } from './GoalScene';
import { GoalRenderer, HIT as HIT3D, ShieldRenderer, webglOK } from './Story3D';
import { ArrayBufferTarget, Muxer } from 'mp4-muxer';
type R3 = { goal: GoalRenderer | null; shield: ShieldRenderer | null; shield2?: ShieldRenderer | null };

export type StoryInput = {
  home: string; away: string; score: { home: number; away: number };
  scorers: { side: 'home' | 'away'; minute: number; player?: { name: string; number: string } }[];
  colours: { home: string; away: string }; shoutFont: string; displayFont: string;
  /** the result's price through the match (0..1), for the market scene; optional */
  line?: number[]; lineLabel?: string;
};

// ---- the running order: intro, each goal again, the market, the shield. 33 to 45 seconds in all.
const INTRO = 5, PER_GOAL = 6, MARKET = 6, MIN_TOTAL = 33, MAX_TOTAL = 45;
export function storyPlan(s: StoryInput) {
  const goals = [...s.scorers].sort((a, b) => a.minute - b.minute).slice(0, 4);
  const market = s.line && s.line.length > 4 ? MARKET : 0;
  const before = INTRO + goals.length * PER_GOAL + market;
  const shield = Math.max(10, MIN_TOTAL - before);
  const total = Math.min(MAX_TOTAL, before + shield);
  return { goals, market, total, shieldAt: before };
}

const W = 1080, H = 1920, INK = '#2a1405', LANTERN = '#FFD23F';

async function img(src: string | null) {
  if (!src) return null;
  const i = new Image(); i.crossOrigin = 'anonymous'; i.src = src;
  try { await i.decode(); return i; } catch { return null; }
}

function shieldPath(w: number, h: number) {
  const p = new Path2D();
  p.moveTo(w * 0.5, h * 0.02); p.lineTo(w * 0.96, h * 0.12); p.lineTo(w * 0.94, h * 0.5);
  p.bezierCurveTo(w * 0.9, h * 0.78, w * 0.68, h * 0.92, w * 0.5, h * 0.99);
  p.bezierCurveTo(w * 0.32, h * 0.92, w * 0.1, h * 0.78, w * 0.06, h * 0.5);
  p.lineTo(w * 0.04, h * 0.12); p.closePath();
  return p;
}

/** The intro and the closing shield (the original card). */
function drawCard(x: CanvasRenderingContext2D, t: number, s: StoryInput, crests: Record<string, HTMLImageElement | null>, confetti: { x: number; y: number; v: number; r: number; c: string; s: number }[], r3?: R3) {
  const winner = s.score.home > s.score.away ? 'home' : s.score.away > s.score.home ? 'away' : null;
  const tint = winner ? s.colours[winner] : '#7C5CFF';
  // background: deep night with the winner's colour glowing from the shield
  const bg = x.createLinearGradient(0, 0, 0, H); bg.addColorStop(0, '#0b0814'); bg.addColorStop(1, '#16102a');
  x.fillStyle = bg; x.fillRect(0, 0, W, H);
  const glow = x.createRadialGradient(W / 2, 1120, 0, W / 2, 1120, 900); glow.addColorStop(0, tint + 'aa'); glow.addColorStop(1, tint + '00');
  x.fillStyle = glow; x.fillRect(0, 0, W, H);
  x.save(); x.translate(W / 2, 1120); x.rotate(t * 0.15);
  for (let i = 0; i < 20; i++) { x.rotate((Math.PI * 2) / 20); x.beginPath(); x.moveTo(0, 0); x.lineTo(1600, -70); x.lineTo(1600, 70); x.closePath(); x.fillStyle = 'rgba(255,255,255,0.035)'; x.fill(); }
  x.restore();
  // FULL TIME in a Suwe shout bubble
  const pop = Math.min(1, t / 0.35), over = t < 0.6 ? 1 + 0.12 * Math.sin((t / 0.6) * Math.PI) : 1;
  x.save(); x.translate(W / 2, 250); x.rotate(-0.04); x.scale(pop * over, pop * over);
  const rx = 400, ry = 150, n = 26, b = new Path2D();
  for (let i = 0; i < n; i++) { const a = (i / n) * Math.PI * 2 + 0.06, o = i % 2 ? 0.98 : 1.1 + ((i * 37) % 9) / 100; const px = Math.cos(a) * rx * o, py = Math.sin(a) * ry * o; if (i) b.lineTo(px, py); else b.moveTo(px, py); }
  b.closePath();
  x.save(); x.translate(14, 16); x.fillStyle = 'rgba(42,20,5,0.5)'; x.fill(b); x.restore();
  x.fillStyle = '#fff4d6'; x.strokeStyle = INK; x.lineWidth = 14; x.lineJoin = 'round'; x.fill(b); x.stroke(b);
  x.font = `150px ${s.shoutFont}`; x.textAlign = 'center'; x.textBaseline = 'middle';
  x.fillStyle = tint; x.fillText('FULL TIME', 8, 12); x.fillStyle = INK; x.fillText('FULL TIME', 0, 0);
  x.restore();
  // crests and score
  const crestAt = (side: 'home' | 'away', cx: number) => {
    x.save();
    x.beginPath(); x.arc(cx, 560, 120, 0, Math.PI * 2);
    const g = x.createLinearGradient(cx - 120, 440, cx + 120, 680); g.addColorStop(0, '#FBFAFD'); g.addColorStop(1, '#B4AEC6'); x.fillStyle = g; x.fill();
    const c = crests[side]; if (c) x.drawImage(c, cx - 88, 472, 176, 176);
    else { x.fillStyle = '#4A4560'; x.font = `70px ${s.displayFont}`; x.textAlign = 'center'; x.fillText(clubOf(side === 'home' ? s.home : s.away).code, cx, 585); }
    x.restore();
    x.fillStyle = '#F1EEF7'; x.font = `46px ${s.displayFont}`; x.textAlign = 'center'; x.fillText(side === 'home' ? s.home : s.away, cx, 740);
    let y = 800;
    for (const g2 of s.scorers.filter((q) => q.side === side).sort((a, b2) => a.minute - b2.minute).slice(0, 5)) {
      x.font = `34px ${s.displayFont}`; x.fillStyle = LANTERN; x.fillText(`${g2.player?.number ? g2.player.number + '  ' : ''}${g2.player?.name ?? 'Goal'}  ${g2.minute}'`, cx, y); y += 46;
    }
  };
  crestAt('home', 240); crestAt('away', 840);
  x.font = `170px ${s.displayFont}`; x.textAlign = 'center'; x.textBaseline = 'middle';
  x.fillStyle = INK; x.fillText(`${s.score.home}-${s.score.away}`, W / 2 + 8, 572); x.fillStyle = '#F1EEF7'; x.fillText(`${s.score.home}-${s.score.away}`, W / 2, 562);
  // the shield, turning: its width follows the cosine of the turn, the metal's light follows the angle
  const turn = winner ? Math.sin(t * 1.6) * 0.75 : 0;
  const sw = 520, sh = sw * 1.18, cx = W / 2, cy = 1230;
  const grow = Math.min(1, Math.max(0, (t - 0.3) / 0.5)), sp = grow < 1 ? 0.5 + 0.5 * grow + 0.12 * Math.sin(grow * Math.PI) : 1;
  const draw = (club: 'home' | 'away', dx: number, size: number) => {
    x.save(); x.translate(cx + dx, cy); x.scale(Math.cos(turn) * sp * size, sp * size); x.translate(-sw / 2, -sh / 2);
    const path = shieldPath(sw, sh);
    x.save(); x.translate(16, 30); x.fillStyle = 'rgba(0,0,0,0.45)'; x.fill(path); x.restore();
    const shift = (Math.sin(turn) + 1) / 2;
    const rim = x.createLinearGradient(0, 0, sw, sh);
    rim.addColorStop(0, '#FFF4C2'); rim.addColorStop(Math.min(0.95, 0.15 + shift * 0.5), '#E3B53B'); rim.addColorStop(Math.min(0.97, 0.4 + shift * 0.4), '#8E6514'); rim.addColorStop(1, '#F5D46B');
    x.fillStyle = rim; x.fill(path);
    x.save(); x.translate(sw * 0.08, sh * 0.07); x.scale(0.84, 0.86);
    const face = x.createLinearGradient(0, 0, sw * 0.4, sh); face.addColorStop(0, '#FDFCFF'); face.addColorStop(0.5, '#D9D4E6'); face.addColorStop(1, '#9D97B4');
    x.fillStyle = face; x.fill(path); x.restore();
    const c = crests[club]; if (c) x.drawImage(c, sw * 0.2, sh * 0.2, sw * 0.6, sw * 0.6);
    // the sheen sweeping across the metal
    x.save(); x.clip(path);
    const sx = ((t * 0.7) % 1.6) * sw * 1.6 - sw * 0.6;
    const sheen = x.createLinearGradient(sx, 0, sx + sw * 0.35, sh * 0.2); sheen.addColorStop(0, 'rgba(255,255,255,0)'); sheen.addColorStop(0.5, 'rgba(255,255,255,0.55)'); sheen.addColorStop(1, 'rgba(255,255,255,0)');
    x.fillStyle = sheen; x.fillRect(0, 0, sw, sh); x.restore();
    x.restore();
  };
  if (winner && r3?.shield) { const img = r3.shield.render(Math.max(0, t - 0.3)); x.drawImage(img, cx - 450, cy - 560, 900, 1060); }
  else if (!winner && r3?.shield && r3.shield2) {
    x.drawImage(r3.shield.render(Math.max(0, t - 0.3)), cx - 520, cy - 380, 540, 636);
    x.drawImage(r3.shield2.render(Math.max(0, t - 0.45) + 1.4), cx - 20, cy - 380, 540, 636);
  }
  else if (winner) draw(winner, 0, 1); else { draw('home', -250, 0.62); draw('away', 250, 0.62); }
  x.font = `52px ${s.displayFont}`; x.textAlign = 'center'; x.fillStyle = '#F1EEF7';
  x.fillText(winner ? `${winner === 'home' ? s.home : s.away} win` : 'Honours even', W / 2, 1640);
  // confetti in the winner's colours
  for (const p of confetti) { const y = ((p.y + t * p.v) % 2100) - 100; x.save(); x.translate(p.x, y); x.rotate(p.r + t * 3); x.fillStyle = p.c; x.fillRect(-p.s / 2, -p.s / 4, p.s, p.s / 2); x.restore(); }
  // the signature
  x.font = `40px ${s.displayFont}`; x.fillStyle = 'rgba(241,238,247,0.75)'; x.fillText('Traded live on Ilowa  ·  app.ilowa.app/live', W / 2, 1830);
}

async function prepare(s: StoryInput) {
  const [h, a] = await Promise.all([img(crestOf(s.home)), img(crestOf(s.away))]);
  const winner = s.score.home > s.score.away ? 'home' : s.score.away > s.score.home ? 'away' : null;
  const cols = winner ? [s.colours[winner], clubOf(winner === 'home' ? s.home : s.away).secondary, LANTERN, '#ffffff'] : ['#ffffff', LANTERN, '#7C5CFF'];
  const confetti = Array.from({ length: 90 }, (_, i) => ({ x: Math.random() * W, y: Math.random() * 2100, v: 260 + Math.random() * 420, r: Math.random() * 6, c: cols[i % cols.length], s: 16 + Math.random() * 18 }));
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  let r3: R3 = { goal: null, shield: null };
  if (webglOK()) {
    try {
      // the 3D renders at a lighter size and is scaled into the 1080 x 1920 frame, so phones keep up while recording
      const back = ['ILOWA LIVE', `${clubOf(s.home).code} ${s.score.home}-${s.score.away} ${clubOf(s.away).code}`, new Date().toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })];
      r3 = { goal: s.scorers.length ? new GoalRenderer(W / 2, H / 2) : null, shield: new ShieldRenderer(600, 706), shield2: winner ? null : new ShieldRenderer(600, 706) };
      if (winner) r3.shield!.setClub(winner === 'home' ? h : a, s.colours[winner], back);
      else { r3.shield!.setClub(h, s.colours.home, back); r3.shield2!.setClub(a, s.colours.away, back); }   // a draw: both shields
    } catch { r3 = { goal: null, shield: null }; }
  }
  return { cv, x: cv.getContext('2d')!, crests: { home: h, away: a }, confetti, r3 };
}

/** A still of the story (the last frame), as a PNG. */
export async function storyImage(s: StoryInput): Promise<Blob> {
  const { cv, x, crests, confetti, r3 } = await prepare(s);
  drawCard(x, 2.2, s, crests, confetti, r3);
  return new Promise((ok, no) => cv.toBlob((b) => (b ? ok(b) : no(new Error('no image'))), 'image/png'));
}

/** The story rendered frame by frame (not in real time) and encoded straight to H.264 MP4 with the browser's
 *  own encoder (WebCodecs). Every frame is drawn at its exact time, so a slow frame makes the render take longer
 *  but never shows as a skip or a hang in the video. */
export async function renderStoryVideo(s: StoryInput, onProgress?: (done: number) => void): Promise<{ blob: Blob; ext: string; type: string }> {
  const VE = (window as any).VideoEncoder, VF = (window as any).VideoFrame;
  if (!VE || !VF) throw new Error('no WebCodecs');
  const FPS = 30;
  let config: any = null;
  for (const codec of ['avc1.640028', 'avc1.4d0028', 'avc1.42e028']) {
    const c = { codec, width: W, height: H, bitrate: 7_000_000, framerate: FPS, avc: { format: 'avc' } };
    try { if ((await VE.isConfigSupported(c)).supported) { config = c; break; } } catch { /* try the next */ }
  }
  if (!config) throw new Error('no H.264 encoder');
  const { cv, x, crests, confetti, r3 } = await prepare(s);
  const total = storyPlan(s).total, frames = Math.ceil(total * FPS);
  const muxer = new Muxer({ target: new ArrayBufferTarget(), video: { codec: 'avc', width: W, height: H, frameRate: FPS }, fastStart: 'in-memory' });
  let failed: any = null;
  const enc = new VE({ output: (chunk: any, meta: any) => muxer.addVideoChunk(chunk, meta), error: (e: any) => { failed = e; } });
  enc.configure(config);
  for (let i = 0; i < frames; i++) {
    if (failed) throw failed;
    drawFrame(x, i / FPS, s, crests, confetti, r3);
    const frame = new VF(cv, { timestamp: Math.round((i * 1e6) / FPS), duration: Math.round(1e6 / FPS) });
    enc.encode(frame, { keyFrame: i % (FPS * 2) === 0 });
    frame.close();
    while (enc.encodeQueueSize > 6) await new Promise((r) => setTimeout(r, 4));
    if (i % 3 === 0) { onProgress?.(i / frames); await new Promise((r) => setTimeout(r, 0)); }   // let the screen breathe
  }
  await enc.flush(); enc.close(); muxer.finalize();
  onProgress?.(1);
  return { blob: new Blob([(muxer.target as ArrayBufferTarget).buffer], { type: 'video/mp4' }), ext: 'mp4', type: 'video/mp4' };
}

/** The story as a 6-second video: MP4 where the browser records it (Safari, recent Chrome), WebM otherwise. */
export async function storyVideo(s: StoryInput, onProgress?: (sec: number, total: number) => void): Promise<{ blob: Blob; ext: string; type: string }> {
  const seconds = storyPlan(s).total;
  try { return await renderStoryVideo(s, (d) => onProgress?.(Math.round(d * seconds), seconds)); } catch { /* fall back to recording in real time */ }
  const { cv, x, crests, confetti, r3 } = await prepare(s);
  const types = ['video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm'];
  const type = types.find((m) => (window as any).MediaRecorder?.isTypeSupported?.(m));
  if (!type || !(cv as any).captureStream) throw new Error('This browser can not record video');
  const stream = (cv as any).captureStream(30) as MediaStream;
  const rec = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 6_000_000 });
  const chunks: Blob[] = [];
  rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  const done = new Promise<void>((ok) => (rec.onstop = () => ok()));
  rec.start(250);
  const t0 = performance.now();
  await new Promise<void>((ok) => {
    let shown = -1;
    const step = () => { const t = (performance.now() - t0) / 1000; drawFrame(x, t, s, crests, confetti, r3); if (Math.floor(t) !== shown) { shown = Math.floor(t); onProgress?.(shown, seconds); } if (t < seconds) requestAnimationFrame(step); else ok(); };
    requestAnimationFrame(step);
  });
  rec.stop(); await done; stream.getTracks().forEach((k) => k.stop());
  const base = type.split(';')[0];
  return { blob: new Blob(chunks, { type: base }), ext: base === 'video/mp4' ? 'mp4' : 'webm', type: base };
}

/** Share through the phone's share sheet (Instagram Stories, WhatsApp, X...), or download where sharing files isn't supported. */
export function storyName(s: StoryInput) { return `${clubOf(s.home).code}-${clubOf(s.away).code}-${s.score.home}-${s.score.away}`; }
export async function shareStory(s: StoryInput, onStage?: (msg: string) => void, ready?: File | null) {
  const name = storyName(s);
  let file: File;
  try {
    if (ready) file = ready;
    else {
      onStage?.('Making your story…');
      const v = await storyVideo(s, (sec, total) => onStage?.(`Making your story ${Math.round((sec / total) * 100)}%…`));
      file = new File([v.blob], `${name}.${v.ext}`, { type: v.type });
    }
  } catch {
    onStage?.('Making your story…');
    file = new File([await storyImage(s)], `${name}.png`, { type: 'image/png' });
  }
  const nav = navigator as any;
  if (nav.canShare?.({ files: [file] })) {
    try { await nav.share({ files: [file], title: `${s.home} ${s.score.home}-${s.score.away} ${s.away}`, text: 'Traded live on Ilowa' }); onStage?.(''); return 'shared'; }
    catch (e: any) { if (e?.name === 'AbortError') { onStage?.(''); return 'cancelled'; } }
  }
  const url = URL.createObjectURL(file);
  const a = document.createElement('a'); a.href = url; a.download = file.name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  onStage?.('Saved. Post it from your photos or downloads.');
  return 'downloaded';
}


/** A goal again: the minute, a burning ball struck into the net, then the scorer on the club's colours. */
function drawGoal(x: CanvasRenderingContext2D, t: number, s: StoryInput, g: StoryInput['scorers'][number], runHome: number, runAway: number, crests: Record<string, HTMLImageElement | null>, r3?: R3) {
  const club = g.side === 'home' ? s.home : s.away, tint = s.colours[g.side], fromLeft = g.side === 'home';
  x.fillStyle = '#07050d'; x.fillRect(0, 0, W, H);   // opaque first, so nothing from the last scene shows through
  const bg = x.createLinearGradient(0, 0, 0, H); bg.addColorStop(0, '#07050d'); bg.addColorStop(1, tint + '55');
  x.fillStyle = bg; x.fillRect(0, 0, W, H);
  // the minute
  x.font = `120px ${s.shoutFont}`; x.textAlign = 'center'; x.textBaseline = 'middle';
  x.fillStyle = INK; x.fillText(`${g.minute}'`, W / 2 + 7, 247); x.fillStyle = LANTERN; x.fillText(`${g.minute}'`, W / 2, 240);
  if (r3?.goal) {
    // the real 3D shot fills the frame; the minute, flash and banner sit on top
    x.drawImage(r3.goal.render(t, { fromLeft, tint }), 0, 0, W, H);
    const vg = x.createLinearGradient(0, 0, 0, H); vg.addColorStop(0, 'rgba(0,0,0,0.55)'); vg.addColorStop(0.22, 'rgba(0,0,0,0)'); vg.addColorStop(0.55, 'rgba(0,0,0,0)'); vg.addColorStop(1, 'rgba(0,0,0,0.7)');
    x.fillStyle = vg; x.fillRect(0, 0, W, H);
    x.font = `120px ${s.shoutFont}`; x.textAlign = 'center'; x.textBaseline = 'middle';
    x.fillStyle = INK; x.fillText(`${g.minute}'`, W / 2 + 7, 247); x.fillStyle = LANTERN; x.fillText(`${g.minute}'`, W / 2, 240);
  }
  const hit3 = r3?.goal ? HIT3D : 1.6;
  // the goal frame and net
  const gw = 520, gh = 320, gx = fromLeft ? W - gw - 60 : 60, gy = 560;
  const target = { x: gx + gw * (fromLeft ? 0.6 : 0.4), y: gy + gh * 0.45 };
  const hit = hit3, since = t - hit;
  const bulge = since > 0 ? Math.exp(-since / 0.26) * Math.cos(since / 0.055) * 40 : 0;
  if (!r3?.goal) {
  x.strokeStyle = 'rgba(255,255,255,0.45)'; x.lineWidth = 2;
  for (let i = 0; i <= 14; i++) { x.beginPath(); for (let j = 0; j <= 9; j++) { let px = gx + (gw * i) / 14, py = gy + (gh * j) / 9; const d = Math.hypot(px - target.x, py - target.y), k = Math.exp(-(d * d) / (2 * 90 * 90)); px += (fromLeft ? 1 : -1) * bulge * k; if (j) x.lineTo(px, py); else x.moveTo(px, py); } x.stroke(); }
  for (let j = 0; j <= 9; j++) { x.beginPath(); for (let i = 0; i <= 14; i++) { let px = gx + (gw * i) / 14; const py = gy + (gh * j) / 9; const d = Math.hypot(px - target.x, py - target.y), k = Math.exp(-(d * d) / (2 * 90 * 90)); px += (fromLeft ? 1 : -1) * bulge * k; if (i) x.lineTo(px, py); else x.moveTo(px, py); } x.stroke(); }
  x.lineWidth = 14; x.strokeStyle = '#f4f4f6'; x.lineCap = 'round';
  x.beginPath(); x.moveTo(fromLeft ? gx : gx + gw, gy + gh); x.lineTo(fromLeft ? gx : gx + gw, gy); x.lineTo(fromLeft ? gx + gw : gx, gy); x.stroke();
  // the shot: a burning ball on a curve, fire and smoke trailing along the path behind it
  const start = { x: fromLeft ? -100 : W + 100, y: 1500 }, ctrl = { x: W / 2, y: 700 };
  const at = (u: number) => ({ x: (1 - u) ** 2 * start.x + 2 * (1 - u) * u * ctrl.x + u * u * target.x, y: (1 - u) ** 2 * start.y + 2 * (1 - u) * u * ctrl.y + u * u * target.y });
  const u = Math.max(0, Math.min(1, (t - 0.8) / 0.8)), e = 1 - (1 - u) ** 2.2;
  if (t > 0.8) {
    x.save(); x.globalCompositeOperation = 'lighter';
    for (let k = 1; k <= 22; k++) {
      const q = at(Math.max(0, e - k * 0.018)), f = 1 - k / 22, fade = since > 0 ? Math.max(0, 1 - since / 0.6) : 1;
      const r = (70 - 30 * e) * (0.5 + f * 0.9);
      const gr = x.createRadialGradient(q.x, q.y, 0, q.x, q.y, r);
      gr.addColorStop(0, `rgba(255,236,170,${0.4 * f * fade})`); gr.addColorStop(0.4, `rgba(255,140,30,${0.35 * f * fade})`); gr.addColorStop(1, 'rgba(180,20,0,0)');
      x.fillStyle = gr; x.beginPath(); x.arc(q.x, q.y + Math.sin(k + t * 20) * 4, r, 0, Math.PI * 2); x.fill();
    }
    x.restore();
    for (let k = 4; k <= 30; k += 2) {
      const q = at(Math.max(0, e - k * 0.02)), f = 1 - k / 30, fade = since > 0 ? Math.max(0, 1 - since / 1.6) : 1;
      const r = 40 + (1 - f) * 90;
      const gr = x.createRadialGradient(q.x, q.y - (1 - f) * 60, 0, q.x, q.y - (1 - f) * 60, r);
      gr.addColorStop(0, `rgba(130,126,140,${0.22 * f * fade})`); gr.addColorStop(1, 'rgba(130,126,140,0)');
      x.fillStyle = gr; x.beginPath(); x.arc(q.x, q.y - (1 - f) * 60, r, 0, Math.PI * 2); x.fill();
    }
    const bp = since > 0 ? { x: target.x + (fromLeft ? 30 : -30), y: target.y + Math.min(1, since) ** 2 * 130 } : at(e);
    drawBall(x, bp.x, bp.y, since > 0 ? 40 : 76 - 36 * e, t * 25, t * 14, since > 0 ? 0.2 : 0.9);
  }
  }
  if (since > 0 && since < 0.2) { x.fillStyle = `rgba(255,248,220,${0.5 * (1 - since / 0.2)})`; x.fillRect(0, 0, W, H); }
  // the scorer on the club's colours, with the score as it stood
  if (since > 0.4) {
    const k = Math.min(1, (since - 0.4) / 0.35), y = 1080 + (1 - k) * 120;
    x.globalAlpha = k;
    const c = clubOf(club);
    for (let i = 0; i < 40; i++) {
      const sx = 60 + (i * (W - 120)) / 40, wave = Math.sin(t * 4.6 - i * 0.35) * 14;
      x.fillStyle = c.primary; x.fillRect(sx, y + wave, (W - 120) / 40 + 1, 300);
      x.fillStyle = c.secondary; x.fillRect(sx, y + wave + 22, (W - 120) / 40 + 1, 16); x.fillRect(sx, y + wave + 262, (W - 120) / 40 + 1, 16);
      const sh = Math.cos(t * 4.6 - i * 0.35) * 0.22; x.fillStyle = sh > 0 ? `rgba(255,255,255,${sh})` : `rgba(0,0,0,${-sh})`; x.fillRect(sx, y + wave, (W - 120) / 40 + 1, 300);
    }
    const cr = crests[g.side];
    x.beginPath(); x.arc(220, y + 150, 100, 0, Math.PI * 2); x.fillStyle = 'rgba(255,255,255,0.95)'; x.fill();
    if (cr) x.drawImage(cr, 150, y + 80, 140, 140);
    x.textAlign = 'left'; x.textBaseline = 'middle';
    if (g.player?.number) { x.font = `150px ${s.displayFont}`; x.fillStyle = INK; x.fillText(g.player.number, 356, y + 158); x.fillStyle = LANTERN; x.fillText(g.player.number, 350, y + 150); }
    const nx = g.player?.number ? 350 + x.measureText(g.player.number).width + 30 : 350;
    x.font = `62px ${s.displayFont}`; x.fillStyle = '#ffffff'; x.fillText(g.player?.name ?? club, nx, y + 120, W - nx - 80);
    x.font = `40px ${s.displayFont}`; x.fillStyle = 'rgba(255,255,255,0.85)'; x.fillText(`${club}  ·  ${runHome}-${runAway}`, nx, y + 190, W - nx - 80);
    x.globalAlpha = 1;
  }
  x.font = `40px ${s.displayFont}`; x.textAlign = 'center'; x.fillStyle = 'rgba(241,238,247,0.75)'; x.fillText('Traded live on Ilowa  ·  app.ilowa.app/live', W / 2, 1830);
}

/** The market: the result's price drawn across the match, from kickoff to full time. */
function drawMarket(x: CanvasRenderingContext2D, t: number, s: StoryInput) {
  const line = s.line!, winner = s.score.home > s.score.away ? 'home' : s.score.away > s.score.home ? 'away' : null;
  const tint = winner ? s.colours[winner] : '#B9B2D0';
  x.fillStyle = '#0b0814'; x.fillRect(0, 0, W, H);
  x.font = `96px ${s.shoutFont}`; x.textAlign = 'center'; x.textBaseline = 'middle';
  x.fillStyle = INK; x.fillText('THE MARKET', W / 2 + 6, 306); x.fillStyle = LANTERN; x.fillText('THE MARKET', W / 2, 300);
  x.font = `48px ${s.displayFont}`; x.fillStyle = '#F1EEF7'; x.fillText(s.lineLabel ?? 'The result', W / 2, 420);
  const L = 100, R = W - 100, T = 560, B = 1400;
  x.strokeStyle = 'rgba(255,255,255,0.1)'; x.lineWidth = 2;
  for (const g of [0, 0.25, 0.5, 0.75, 1]) { const y = B - g * (B - T); x.beginPath(); x.moveTo(L, y); x.lineTo(R, y); x.stroke(); x.font = `30px ${s.displayFont}`; x.fillStyle = 'rgba(241,238,247,0.5)'; x.textAlign = 'right'; x.fillText(`${Math.round(g * 100)}%`, L - 14, y); }
  const k = Math.min(1, t / (MARKET * 0.7)), n = Math.max(2, Math.floor(line.length * k));
  const pt = (i: number) => ({ x: L + (i / (line.length - 1)) * (R - L), y: B - line[i] * (B - T) });
  x.beginPath(); for (let i = 0; i < n; i++) { const p = pt(i); if (i) x.lineTo(p.x, p.y); else x.moveTo(p.x, p.y); }
  x.strokeStyle = tint; x.globalAlpha = 0.25; x.lineWidth = 26; x.stroke(); x.globalAlpha = 1; x.lineWidth = 9; x.lineJoin = 'round'; x.stroke();
  const last = pt(n - 1);
  x.beginPath(); x.arc(last.x, last.y, 18, 0, Math.PI * 2); x.fillStyle = tint; x.fill(); x.lineWidth = 6; x.strokeStyle = '#0b0814'; x.stroke();
  x.font = `130px ${s.displayFont}`; x.textAlign = 'center'; x.fillStyle = '#F1EEF7';
  x.fillText(`${Math.round(line[0] * 100)}%  →  ${Math.round(line[n - 1] * 100)}%`, W / 2, 1560);
  x.font = `40px ${s.displayFont}`; x.fillStyle = 'rgba(241,238,247,0.75)'; x.fillText('Traded live on Ilowa  ·  app.ilowa.app/live', W / 2, 1830);
}

/** One frame of the whole story at time t (seconds). */
function drawFrame(x: CanvasRenderingContext2D, t: number, s: StoryInput, crests: Record<string, HTMLImageElement | null>, confetti: { x: number; y: number; v: number; r: number; c: string; s: number }[], r3?: R3) {
  const plan = storyPlan(s);
  // the last half-second of every scene fades through black into the next
  const fadeOut = (local: number, len: number) => { const k = Math.max(0, (local - (len - 0.4)) / 0.4); if (k > 0) { x.fillStyle = `rgba(0,0,0,${k})`; x.fillRect(0, 0, W, H); } };
  if (t < INTRO) { drawCard(x, t, s, crests, confetti, r3); fadeOut(t, INTRO); return; }
  let at = INTRO, runH = 0, runA = 0;
  for (const g of plan.goals) {
    g.side === 'home' ? runH++ : runA++;
    if (t < at + PER_GOAL) { drawGoal(x, t - at, s, g, runH, runA, crests, r3); fadeOut(t - at, PER_GOAL); return; }
    at += PER_GOAL;
  }
  if (plan.market && t < at + plan.market) { drawMarket(x, t - at, s); fadeOut(t - at, plan.market); return; }
  drawCard(x, 1.2 + (t - plan.shieldAt), s, crests, confetti, r3);
}


/** Play the story live into a canvas (the in-app Replay). Returns a stop function. */
export async function playStory(cv: HTMLCanvasElement, s: StoryInput, onEnd?: () => void) {
  const { crests, confetti, r3 } = await prepare(s);
  cv.width = W; cv.height = H;
  const x = cv.getContext('2d')!;
  const total = storyPlan(s).total, t0 = performance.now();
  let raf = 0;
  const step = () => { const t = (performance.now() - t0) / 1000; drawFrame(x, Math.min(t, total), s, crests, confetti, r3); if (t < total) raf = requestAnimationFrame(step); else onEnd?.(); };
  raf = requestAnimationFrame(step);
  return () => cancelAnimationFrame(raf);
}
