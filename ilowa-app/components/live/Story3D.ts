// Real 3D for the match's big moments (web only, Three.js, already an app dependency).
// GoalRenderer: a floodlit penalty area, a panelled football struck so hard it burns (fire, smoke, wind streaks,
// its glow lighting the grass and net), a camera that follows it with a slow-motion beat, and a net that bulges
// where it lands, with sparks, a shake and bloom. Every frame is a pure function of time, so the replay, the
// in-app moment and the recorded story all show the same shot.
// ShieldRenderer: a bevelled gold shield with a raised silver plate and the club crest on the front, an engraved
// back, turning a full 360 degrees under studio reflections and club-coloured rim lights.
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';

export const HIT = 1.8;          // seconds into a goal scene when the ball hits the net
const FLIGHT0 = 0.75;            // when the ball is struck
export function webglOK() {
  try { const c = document.createElement('canvas'); return !!(c.getContext('webgl2') || c.getContext('webgl')); } catch { return false; }
}

// deterministic noise so every replay is the same shot
const rnd = (i: number, k = 0) => { const s = Math.sin(i * 127.1 + k * 311.7) * 43758.5453; return s - Math.floor(s); };

function softSprite() {
  const c = document.createElement('canvas'); c.width = c.height = 64; const x = c.getContext('2d')!;
  const g = x.createRadialGradient(32, 32, 0, 32, 32, 32); g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.4, 'rgba(255,255,255,0.55)'); g.addColorStop(1, 'rgba(255,255,255,0)');
  x.fillStyle = g; x.fillRect(0, 0, 64, 64); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

/** A football's skin, drawn as an equirectangular map: twelve black pentagons where an icosahedron's vertices
 *  sit, thin seams running out from each corner, on a slightly warm white. */
function ballTexture() {
  const W = 1024, H = 512, c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d')!;
  x.fillStyle = '#f4f2ee'; x.fillRect(0, 0, W, H);
  for (let i = 0; i < 4000; i++) { x.fillStyle = `rgba(0,0,0,${0.015 * rnd(i, 3)})`; x.fillRect(rnd(i, 1) * W, rnd(i, 2) * H, 2, 2); }
  const phi = (1 + Math.sqrt(5)) / 2;
  const verts = [[0, 1, phi], [0, 1, -phi], [0, -1, phi], [0, -1, -phi], [1, phi, 0], [1, -phi, 0], [-1, phi, 0], [-1, -phi, 0], [phi, 0, 1], [phi, 0, -1], [-phi, 0, 1], [-phi, 0, -1]].map((v) => new THREE.Vector3(...v).normalize());
  const toUV = (v: THREE.Vector3) => { const lon = Math.atan2(v.x, v.z), lat = Math.asin(Math.max(-1, Math.min(1, v.y))); return [((lon / (2 * Math.PI)) + 0.5) * W, (0.5 - lat / Math.PI) * H]; };
  const drawPoly = (pts: number[][], fill: string) => {
    // split across the wrap seam by drawing three times, shifted
    for (const off of [-W, 0, W]) { x.beginPath(); pts.forEach(([u, v], i) => { let uu = u; if (Math.abs(u - pts[0][0]) > W / 2) uu += u < pts[0][0] ? W : -W; if (i) x.lineTo(uu + off, v); else x.moveTo(uu + off, v); }); x.closePath(); x.fillStyle = fill; x.fill(); }
  };
  for (const v of verts) {
    const a = new THREE.Vector3(0, 1, 0); if (Math.abs(v.dot(a)) > 0.9) a.set(1, 0, 0);
    const t1 = new THREE.Vector3().crossVectors(v, a).normalize(), t2 = new THREE.Vector3().crossVectors(v, t1).normalize();
    const corners: THREE.Vector3[] = [];
    for (let k = 0; k < 5; k++) { const ang = (k / 5) * Math.PI * 2; corners.push(v.clone().add(t1.clone().multiplyScalar(Math.cos(ang) * 0.36)).add(t2.clone().multiplyScalar(Math.sin(ang) * 0.36)).normalize()); }
    // fill densely along the edges so the polygon follows the sphere
    const pts: number[][] = [];
    for (let k = 0; k < 5; k++) for (let s = 0; s < 6; s++) pts.push(toUV(corners[k].clone().lerp(corners[(k + 1) % 5], s / 6).normalize()));
    drawPoly(pts, '#141218');
    x.strokeStyle = 'rgba(60,56,66,0.55)'; x.lineWidth = 2;
    for (const cn of corners) { const out = cn.clone().add(cn.clone().sub(v).multiplyScalar(1.1)).normalize(); const [u1, v1] = toUV(cn), [u2, v2] = toUV(out); if (Math.abs(u1 - u2) < W / 2) { x.beginPath(); x.moveTo(u1, v1); x.lineTo(u2, v2); x.stroke(); } }
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t;
}

/** The grass: mown stripes, a little noise, and the penalty area's lines, in metres mapped onto the texture. */
function grassTexture() {
  const S = 2048, c = document.createElement('canvas'); c.width = c.height = S; const x = c.getContext('2d')!;
  // the texture covers x -30..30 and z -6..54 (the goal line is z = 0, the pitch runs toward +z)
  const X0 = -30, Z0 = -6, M = 60, px = (m: number) => (m / M) * S, u = (xm: number) => px(xm - X0), v = (zm: number) => px(zm - Z0);
  for (let i = 0; i < 12; i++) { x.fillStyle = i % 2 ? '#2f7d33' : '#2a722e'; x.fillRect(0, (i * S) / 12, S, S / 12 + 1); }
  for (let i = 0; i < 60000; i++) { const g = rnd(i, 9); x.fillStyle = g > 0.5 ? `rgba(255,255,255,${0.03 * g})` : `rgba(0,0,0,${0.05 * (1 - g)})`; x.fillRect(rnd(i, 7) * S, rnd(i, 8) * S, 2, 3); }
  x.strokeStyle = 'rgba(245,245,240,0.92)'; x.lineWidth = px(0.12);
  const line = (a: number[], b: number[]) => { x.beginPath(); x.moveTo(u(a[0]), v(a[1])); x.lineTo(u(b[0]), v(b[1])); x.stroke(); };
  line([-30, 0], [30, 0]);                                                   // goal line
  line([-20.16, 0], [-20.16, 16.5]); line([20.16, 0], [20.16, 16.5]); line([-20.16, 16.5], [20.16, 16.5]);   // penalty area
  line([-9.16, 0], [-9.16, 5.5]); line([9.16, 0], [9.16, 5.5]); line([-9.16, 5.5], [9.16, 5.5]);             // goal area
  x.beginPath(); x.arc(u(0), v(11), px(9.15), Math.PI * 0.205, Math.PI * 0.795); x.stroke();                 // the D
  x.beginPath(); x.arc(u(0), v(11), px(0.2), 0, Math.PI * 2); x.fillStyle = 'rgba(245,245,240,0.95)'; x.fill();
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return { tex: t, X0, Z0, M };
}

function netTexture() {
  const S = 256, c = document.createElement('canvas'); c.width = c.height = S; const x = c.getContext('2d')!;
  x.strokeStyle = 'rgba(255,255,255,0.85)'; x.lineWidth = 3;
  for (let i = 0; i <= 8; i++) { x.beginPath(); x.moveTo((i * S) / 8, 0); x.lineTo((i * S) / 8, S); x.stroke(); x.beginPath(); x.moveTo(0, (i * S) / 8); x.lineTo(S, (i * S) / 8); x.stroke(); }
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; return t;
}

function crowdTexture(tint: string) {
  const W = 2048, H = 512, c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d')!;
  const g = x.createLinearGradient(0, 0, 0, H); g.addColorStop(0, '#05040a'); g.addColorStop(1, '#17131f'); x.fillStyle = g; x.fillRect(0, 0, W, H);
  const cols = [tint, '#e8e4dc', '#2b2733', '#6c6478', tint];
  for (let i = 0; i < 9000; i++) { const yy = rnd(i, 4) * H; x.fillStyle = cols[Math.floor(rnd(i, 5) * cols.length)]; x.globalAlpha = 0.25 + 0.5 * (yy / H); x.fillRect(rnd(i, 6) * W, yy, 3, 4); }
  x.globalAlpha = 1;
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

type GoalOpts = { fromLeft: boolean; tint: string };

export class GoalRenderer {
  canvas: HTMLCanvasElement;
  private renderer: THREE.WebGLRenderer; private composer: EffectComposer; private bloom: UnrealBloomPass;
  private scene = new THREE.Scene(); private camera: THREE.PerspectiveCamera;
  private ball: THREE.Mesh; private ballLight: THREE.PointLight; private net: THREE.Mesh; private netBase: Float32Array;
  private fire: THREE.Sprite[] = []; private smoke: THREE.Sprite[] = []; private sparks: THREE.Sprite[] = []; private streaks: THREE.Line[] = [];
  private crowdMat: THREE.MeshBasicMaterial; private tint = '';
  constructor(w: number, h: number) {
    this.canvas = document.createElement('canvas'); this.canvas.width = w; this.canvas.height = h;
    this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: true, alpha: false, preserveDrawingBuffer: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(1); this.renderer.setSize(w, h, false);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping; this.renderer.toneMappingExposure = 1.05; this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.shadowMap.enabled = true; this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    const s = this.scene; s.background = new THREE.Color('#06050b'); s.fog = new THREE.Fog('#06050b', 30, 70);
    const pm = new THREE.PMREMGenerator(this.renderer); s.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture; s.environmentIntensity = 0.35;
    this.camera = new THREE.PerspectiveCamera(42, w / h, 0.05, 200);
    // floodlights
    const hemi = new THREE.HemisphereLight('#bcd1ff', '#1a2a12', 0.5); s.add(hemi);
    for (const [xx, zz] of [[-22, -12], [22, -12], [-22, 30], [22, 30]]) {
      const l = new THREE.SpotLight('#fff6e8', 900, 90, Math.PI / 5, 0.6, 1.6); l.position.set(xx, 26, zz); l.target.position.set(0, 0, 6); l.castShadow = xx < 0 && zz < 0; l.shadow.mapSize.set(1024, 1024); s.add(l, l.target);
      const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: softSprite(), color: '#fff3d8', blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
      glow.position.set(xx * 1.1, 24, zz - 6); glow.scale.set(9, 9, 1); s.add(glow);
    }
    // the pitch
    const g = grassTexture();
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(g.M, g.M), new THREE.MeshStandardMaterial({ map: g.tex, roughness: 0.95, metalness: 0 }));
    ground.rotation.x = -Math.PI / 2; ground.position.set(g.X0 + g.M / 2, 0, g.Z0 + g.M / 2); ground.receiveShadow = true; s.add(ground);
    const outer = new THREE.Mesh(new THREE.PlaneGeometry(400, 400), new THREE.MeshStandardMaterial({ color: '#1f5a22', roughness: 1 }));
    outer.rotation.x = -Math.PI / 2; outer.position.y = -0.01; s.add(outer);
    // the stands behind the goal
    this.crowdMat = new THREE.MeshBasicMaterial({ map: crowdTexture('#cc2222'), side: THREE.BackSide, fog: false });
    const stand = new THREE.Mesh(new THREE.CylinderGeometry(46, 46, 30, 64, 1, true, Math.PI * 0.7, Math.PI * 0.6), this.crowdMat);
    stand.position.set(0, 13, 10); s.add(stand);
    // the goal: posts and crossbar, and a net that can bulge
    const post = new THREE.MeshStandardMaterial({ color: '#f6f6f4', roughness: 0.35, metalness: 0.05 });
    const cyl = (len: number) => new THREE.CylinderGeometry(0.06, 0.06, len, 20);
    const lp = new THREE.Mesh(cyl(2.44), post); lp.position.set(-3.66, 1.22, 0); const rp = lp.clone(); rp.position.x = 3.66;
    const bar = new THREE.Mesh(cyl(7.44), post); bar.rotation.z = Math.PI / 2; bar.position.set(0, 2.44, 0);
    for (const m of [lp, rp, bar]) { m.castShadow = true; s.add(m); }
    const nt = netTexture();
    const netMat = (rx: number, ry: number) => { const t = nt.clone(); t.needsUpdate = true; t.repeat.set(rx, ry); return new THREE.MeshStandardMaterial({ map: t, alphaMap: t, transparent: true, side: THREE.DoubleSide, roughness: 0.9, depthWrite: false, color: '#ffffff' }); };
    this.net = new THREE.Mesh(new THREE.PlaneGeometry(7.32, 2.44, 60, 24), netMat(28, 10)); this.net.position.set(0, 1.22, -2); s.add(this.net);
    this.netBase = (this.net.geometry.attributes.position.array as Float32Array).slice();
    const side = (xx: number) => { const p = new THREE.Mesh(new THREE.PlaneGeometry(2, 2.44), netMat(8, 10)); p.rotation.y = Math.PI / 2; p.position.set(xx, 1.22, -1); s.add(p); };
    side(-3.66); side(3.66);
    const roof = new THREE.Mesh(new THREE.PlaneGeometry(7.32, 2), netMat(28, 8)); roof.rotation.x = Math.PI / 2; roof.position.set(0, 2.44, -1); s.add(roof);
    // the ball, with the heat's light riding on it
    this.ball = new THREE.Mesh(new THREE.SphereGeometry(0.11, 64, 48), new THREE.MeshPhysicalMaterial({ map: ballTexture(), roughness: 0.42, clearcoat: 0.6, clearcoatRoughness: 0.35 }));
    this.ball.castShadow = true; s.add(this.ball);
    this.ballLight = new THREE.PointLight('#ff8a2a', 0, 9, 1.6); s.add(this.ballLight);
    // particle pools
    const tex = softSprite();
    const pool = (n: number, color: string, add: boolean, arr: THREE.Sprite[]) => { for (let i = 0; i < n; i++) { const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, color, transparent: true, depthWrite: false, blending: add ? THREE.AdditiveBlending : THREE.NormalBlending })); sp.visible = false; s.add(sp); arr.push(sp); } };
    pool(260, '#ffb347', true, this.fire); pool(160, '#8d8a96', false, this.smoke); pool(120, '#ffd27a', true, this.sparks);
    for (let i = 0; i < 6; i++) { const ln = new THREE.Line(new THREE.BufferGeometry().setFromPoints(Array.from({ length: 24 }, () => new THREE.Vector3())), new THREE.LineBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.4, blending: THREE.AdditiveBlending, depthWrite: false })); s.add(ln); this.streaks.push(ln); }
    // post: bloom on the fire, sparks and floodlights
    this.composer = new EffectComposer(this.renderer); this.composer.setSize(w, h);
    this.composer.addPass(new RenderPass(s, this.camera));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(w, h), 0.9, 0.55, 0.72); this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());
  }

  /** The shot's path: from the edge of the box, curling into the top corner and into the back of the net. */
  private path(u: number, o: GoalOpts) {
    const m = o.fromLeft ? 1 : -1;
    const a = new THREE.Vector3(-7 * m, 0.11, 17), c1 = new THREE.Vector3(-3 * m, 2.6, 10), c2 = new THREE.Vector3(1.6 * m, 2.9, 3), b = new THREE.Vector3(2.7 * m, 1.95, -1.85);
    const k = 1 - u;
    return a.clone().multiplyScalar(k * k * k).add(c1.clone().multiplyScalar(3 * k * k * u)).add(c2.clone().multiplyScalar(3 * k * u * u)).add(b.clone().multiplyScalar(u * u * u));
  }
  /** Scene time to flight progress: struck at FLIGHT0, slowing for the last metres (the slow-motion beat). */
  private flight(t: number) {
    if (t < FLIGHT0) return 0;
    const d = (t - FLIGHT0) / (HIT - FLIGHT0); if (d >= 1) return 1;
    return d < 0.6 ? (d / 0.6) * 0.82 : 0.82 + ((d - 0.6) / 0.4) * 0.18;
  }

  render(t: number, o: GoalOpts) {
    if (o.tint !== this.tint) { this.tint = o.tint; this.crowdMat.map = crowdTexture(o.tint); this.crowdMat.needsUpdate = true; }
    const m = o.fromLeft ? 1 : -1;
    const u = this.flight(t), hit = t >= HIT, since = t - HIT;
    // the ball
    let bp = this.path(u, o);
    if (hit) { const k = Math.min(1, since / 0.9); bp = this.path(1, o).add(new THREE.Vector3(0.15 * m * Math.min(1, since * 4), -1.84 * k * k, 0.25 * Math.min(1, since * 3))); }
    this.ball.position.copy(bp);
    this.ball.rotation.set(t * (hit ? 4 : 38), t * (hit ? 2 : 22) * m, 0);
    const burning = t > FLIGHT0 && !hit;
    this.ballLight.position.copy(bp); this.ballLight.intensity = burning ? 26 + 8 * Math.sin(t * 60) : hit ? Math.max(0, 26 * (1 - since / 0.6)) : 0;
    // camera: behind the shooter, then riding with the ball, then a shake on the hit
    const camStart = new THREE.Vector3(-8.5 * m, 1.55, 21.5), camEnd = new THREE.Vector3(-1.4 * m, 1.75, 9.5);
    const ce = Math.min(1, Math.max(0, (t - 0.2) / (HIT - 0.2))), ease = 1 - Math.pow(1 - ce, 2.4);
    const cam = camStart.clone().lerp(camEnd, ease);
    if (hit && since < 0.5) { const s = (1 - since / 0.5) * 0.09; cam.x += Math.sin(t * 90) * s; cam.y += Math.cos(t * 77) * s; }
    if (hit) cam.add(new THREE.Vector3(0.4 * m * Math.min(1, since / 3), 0.1 * Math.min(1, since / 3), -1.2 * Math.min(1, since / 3)));
    this.camera.position.copy(cam);
    const look = new THREE.Vector3(0.3 * m, 1.3, -0.5).lerp(bp, burning ? 0.35 : 0.15);
    this.camera.lookAt(look);
    this.camera.fov = burning && u > 0.82 ? 38 : 42; this.camera.updateProjectionMatrix();
    // fire and smoke: particles shed along the path, each a function of when it was shed
    let fi = 0, si = 0;
    const shedUntil = hit ? HIT : t;
    for (let k = 0; k < 360 && fi < this.fire.length; k++) {
      const st = FLIGHT0 + (k / 360) * (HIT - FLIGHT0); if (st > shedUntil) break;
      const age = t - st, life = 0.28 + 0.22 * rnd(k, 1); if (age > life) continue;
      const p = this.path(this.flight(st), o), f = age / life, sp = this.fire[fi++];
      sp.visible = true; sp.position.set(p.x + (rnd(k, 2) - 0.5) * 0.12, p.y + (rnd(k, 3) - 0.5) * 0.1 + age * 0.6, p.z + (rnd(k, 4) - 0.5) * 0.12);
      const sc = (0.32 + 0.3 * rnd(k, 5)) * (1 - f * 0.5); sp.scale.set(sc, sc, 1);
      (sp.material as THREE.SpriteMaterial).opacity = (1 - f) * 0.9; (sp.material as THREE.SpriteMaterial).color.setHSL(0.09 - f * 0.08, 1, 0.62 - f * 0.25);
    }
    for (let k = 0; k < 160 && si < this.smoke.length; k++) {
      const st = FLIGHT0 + (k / 160) * (HIT - FLIGHT0); if (st > shedUntil) break;
      const age = t - st, life = 1.6 + rnd(k, 6); if (age > life) continue;
      const p = this.path(this.flight(st), o), f = age / life, sp = this.smoke[si++];
      sp.visible = true; sp.position.set(p.x + (rnd(k, 7) - 0.5) * 0.3 + age * 0.15, p.y + age * 0.35, p.z + (rnd(k, 8) - 0.5) * 0.3);
      const sc = 0.35 + age * 0.9; sp.scale.set(sc, sc, 1); (sp.material as THREE.SpriteMaterial).opacity = 0.34 * (1 - f) * Math.min(1, age * 8);
    }
    for (let i = fi; i < this.fire.length; i++) this.fire[i].visible = false;
    for (let i = si; i < this.smoke.length; i++) this.smoke[i].visible = false;
    // wind streaks running along the last stretch of flight
    this.streaks.forEach((ln, j) => {
      const pos = ln.geometry.attributes.position as THREE.BufferAttribute;
      const ang = (j / this.streaks.length) * Math.PI * 2, r = 0.2 + 0.08 * (j % 2);
      for (let q = 0; q < 24; q++) {
        const st = Math.max(FLIGHT0, (burning ? t : HIT) - (q / 24) * 0.3), p = this.path(this.flight(st), o);
        pos.setXYZ(q, p.x + Math.cos(ang + q * 0.25) * r, p.y + Math.sin(ang + q * 0.25) * r, p.z);
      }
      pos.needsUpdate = true; (ln.material as THREE.LineBasicMaterial).opacity = burning ? 0.45 : hit ? Math.max(0, 0.45 * (1 - since / 0.3)) : 0;
    });
    // sparks on the hit
    this.sparks.forEach((sp, k) => {
      if (!hit || since > 1.2) { sp.visible = false; return; }
      const a = rnd(k, 10) * Math.PI * 2, el = rnd(k, 11) * Math.PI * 0.5, v = 2 + 5 * rnd(k, 12), c = this.path(1, o);
      sp.visible = true;
      sp.position.set(c.x + Math.cos(a) * Math.cos(el) * v * since, c.y + Math.sin(el) * v * since - 4.9 * since * since, c.z + Math.sin(a) * Math.cos(el) * v * since * 0.6);
      const f = since / 1.2, sc = 0.07 * (1 - f) + 0.02; sp.scale.set(sc, sc, 1); (sp.material as THREE.SpriteMaterial).opacity = 1 - f;
    });
    // the net bulges where the ball lands and ripples back
    const pos = this.net.geometry.attributes.position as THREE.BufferAttribute, base = this.netBase, impact = this.path(1, o);
    const amp = hit ? Math.exp(-since / 0.45) * Math.cos(since * 14) * 0.75 : 0;
    for (let i = 0; i < pos.count; i++) {
      const lx = base[i * 3], ly = base[i * 3 + 1], dx = lx - impact.x, dy = ly + 1.22 - impact.y, g = Math.exp(-(dx * dx + dy * dy) / (2 * 0.9 * 0.9));
      pos.setZ(i, base[i * 3 + 2] - amp * g);
    }
    pos.needsUpdate = true;
    this.bloom.strength = 0.85 + (hit && since < 0.25 ? 1.6 * (1 - since / 0.25) : 0);
    this.composer.render();
    return this.canvas;
  }
}

/** A heater shield with real thickness: polished gold body, raised brushed-silver plate, the crest on the front,
 *  'Ilowa Live' and the result engraved on the back. */
export class ShieldRenderer {
  canvas: HTMLCanvasElement;
  private renderer: THREE.WebGLRenderer; private composer: EffectComposer;
  private scene = new THREE.Scene(); private camera: THREE.PerspectiveCamera; private group = new THREE.Group();
  private rimA: THREE.PointLight; private rimB: THREE.PointLight; private key = '';
  constructor(w: number, h: number) {
    this.canvas = document.createElement('canvas'); this.canvas.width = w; this.canvas.height = h;
    this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: true, alpha: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(1); this.renderer.setSize(w, h, false); this.renderer.setClearColor(0x000000, 0);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping; this.renderer.toneMappingExposure = 1.15; this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    const pm = new THREE.PMREMGenerator(this.renderer); this.scene.environment = pm.fromScene(new RoomEnvironment(), 0.02).texture;
    this.camera = new THREE.PerspectiveCamera(30, w / h, 0.1, 50); this.camera.position.set(0, 0, 4.4);
    const keyL = new THREE.DirectionalLight('#fff4e0', 2.4); keyL.position.set(2, 3, 4); this.scene.add(keyL);
    this.rimA = new THREE.PointLight('#ff3030', 30, 10); this.rimA.position.set(-2.5, 1, -1.5); this.scene.add(this.rimA);
    this.rimB = new THREE.PointLight('#ffffff', 18, 10); this.rimB.position.set(2.5, -1, -1.5); this.scene.add(this.rimB);
    this.scene.add(this.group);
    this.composer = new EffectComposer(this.renderer); this.composer.setSize(w, h);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.composer.addPass(new UnrealBloomPass(new THREE.Vector2(w, h), 0.35, 0.4, 0.88));
    this.composer.addPass(new OutputPass());
  }
  private static shape(scale = 1) {
    // the heater outline, in a 1 x 1.18 box, centred
    const W = scale, H = 1.18 * scale, P = (x: number, y: number) => new THREE.Vector2((x - 0.5) * W, (0.5 - y) * H);
    const s = new THREE.Shape();
    const a = P(0.5, 0.02); s.moveTo(a.x, a.y);
    [P(0.96, 0.12), P(0.94, 0.5)].forEach((p) => s.lineTo(p.x, p.y));
    let c1 = P(0.9, 0.78), c2 = P(0.68, 0.92), e = P(0.5, 0.99); s.bezierCurveTo(c1.x, c1.y, c2.x, c2.y, e.x, e.y);
    c1 = P(0.32, 0.92); c2 = P(0.1, 0.78); e = P(0.06, 0.5); s.bezierCurveTo(c1.x, c1.y, c2.x, c2.y, e.x, e.y);
    const l = P(0.04, 0.12); s.lineTo(l.x, l.y); s.closePath();
    return s;
  }
  /** Build (or rebuild) the shield for a club: crest image on the front, the result on the back. */
  setClub(crest: HTMLImageElement | null, tint: string, backLines: string[]) {
    const key = `${crest?.src}|${tint}|${backLines.join('|')}`; if (key === this.key) return; this.key = key;
    this.group.clear();
    const gold = new THREE.MeshPhysicalMaterial({ color: '#e2ad3b', metalness: 1, roughness: 0.2, clearcoat: 1, clearcoatRoughness: 0.08 });
    const silver = new THREE.MeshPhysicalMaterial({ color: '#e8e5f0', metalness: 1, roughness: 0.3, clearcoat: 0.6, clearcoatRoughness: 0.2 });
    const body = new THREE.Mesh(new THREE.ExtrudeGeometry(ShieldRenderer.shape(1), { depth: 0.16, bevelEnabled: true, bevelThickness: 0.06, bevelSize: 0.05, bevelSegments: 8, curveSegments: 48 }), gold);
    body.position.z = -0.08; this.group.add(body);
    const plate = new THREE.Mesh(new THREE.ExtrudeGeometry(ShieldRenderer.shape(0.82), { depth: 0.04, bevelEnabled: true, bevelThickness: 0.015, bevelSize: 0.015, bevelSegments: 4, curveSegments: 48 }), silver);
    plate.position.set(0, 0.02, 0.135); this.group.add(plate);
    const back = plate.clone(); back.position.set(0, 0.02, -0.135); back.rotation.y = Math.PI; this.group.add(back);
    // the crest on the front, set slightly proud of the plate
    if (crest) {
      const c = document.createElement('canvas'); c.width = c.height = 512; const x = c.getContext('2d')!;
      const r = Math.min(512 / crest.naturalWidth, 512 / crest.naturalHeight) * 0.92; const w = crest.naturalWidth * r, h = crest.naturalHeight * r;
      x.drawImage(crest, (512 - w) / 2, (512 - h) / 2, w, h);
      const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
      // unlit, so the crest keeps its true colours under the studio light and glow
      const face = new THREE.Mesh(new THREE.PlaneGeometry(0.62, 0.62), new THREE.MeshBasicMaterial({ map: t, transparent: true, toneMapped: false }));
      face.position.set(0, 0.04, 0.195); this.group.add(face);
    }
    // the back, engraved
    const c = document.createElement('canvas'); c.width = 512; c.height = 512; const x = c.getContext('2d')!;
    x.textAlign = 'center'; x.textBaseline = 'middle';
    backLines.forEach((l, i) => { x.font = `${i === 0 ? 72 : 46}px Georgia, serif`; x.fillStyle = 'rgba(255,255,255,0.55)'; x.fillText(l, 258, 170 + i * 80 + 2); x.fillStyle = 'rgba(60,54,72,0.9)'; x.fillText(l, 256, 170 + i * 80); });
    const bt = new THREE.CanvasTexture(c); bt.colorSpace = THREE.SRGBColorSpace;
    const engr = new THREE.Mesh(new THREE.PlaneGeometry(0.7, 0.7), new THREE.MeshStandardMaterial({ map: bt, transparent: true, roughness: 0.5, metalness: 0.4 }));
    engr.position.set(0, 0.02, -0.196); engr.rotation.y = Math.PI; this.group.add(engr);
    this.rimA.color.set(tint);
  }
  /** t in seconds; spin overrides the automatic turn (radians) when the viewer is dragging. */
  render(t: number, spin?: { y: number; x: number } | null) {
    const intro = Math.min(1, t / 0.9), back = 1 + 2.2 * Math.pow(intro - 1, 3) + 1.2 * Math.pow(intro - 1, 2);   // ease-out-back
    const s = Math.max(0.01, back);
    this.group.scale.setScalar(s);
    this.group.rotation.y = spin ? spin.y : t * 1.15 + (1 - intro) * -2.4;
    this.group.rotation.x = spin ? spin.x : 0.12 * Math.sin(t * 0.8);
    this.group.position.y = 0.04 * Math.sin(t * 1.6);
    this.renderer.render(this.scene, this.camera);   // direct, so the background stays transparent
    return this.canvas;
  }
}
