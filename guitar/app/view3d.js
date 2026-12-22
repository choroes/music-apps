// The 3D guitar. Units are centimetres: x runs along the strings (headstock at +x), y across them (bass side at +y), z out of the soundboard.
import * as T from 'three';
import { OrbitControls } from './vendor/OrbitControls.js';
import { RoomEnvironment } from './vendor/RoomEnvironment.js';
import { Hands } from './hands.js';

const SCALE = 65, X = d => 40 - d, FRET = f => SCALE * (1 - 2 ** (-f / 12)), HOLE = X(48.6), BOARD = .65, FRETS = 19;
const VIEWS = {                                                    // up is -y where the player's own side should be at the bottom
  front: { at: [2, 0, 118], to: [2, 0, 0], up: 1 },
  player: { at: [10, 40, 37], to: [14, -1, 0], up: -1 },
  fretboard: { at: [21.5, 0, 46], to: [21.5, 0, 0], up: -1, wide: 46 },
  right: { at: [-30, -14, 36], to: [-9, 1, 1], up: 1 },
};
const V = (x, y, z) => new T.Vector3(x, y, z);
const std = (color, rough = .5, more = {}) => new T.MeshStandardMaterial({ color, roughness: rough, ...more });

/* ---------- wood ---------- */
function paint(w, h, fn) { const c = document.createElement('canvas'); c.width = w; c.height = h; fn(c.getContext('2d'), w, h); const t = new T.CanvasTexture(c); t.colorSpace = T.SRGBColorSpace; t.wrapS = t.wrapT = T.RepeatWrapping; t.anisotropy = 4; return t; }
let seed = 7; const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647;
function grain(base, dark, light, lines, wave) {                    // streaks along x
  return paint(1024, 512, (g, w, h) => {
    g.fillStyle = base; g.fillRect(0, 0, w, h);
    for (let i = 0; i < lines; i++) {
      const y = rnd() * h, a = rnd(); g.strokeStyle = rnd() < .72 ? dark : light; g.globalAlpha = .05 + a * .2; g.lineWidth = .5 + rnd() * 1.6; g.beginPath();
      const p = rnd() * 6; for (let x = 0; x <= w; x += 32) { const Y = y + Math.sin(x / w * Math.PI * 2 + p) * wave; x ? g.lineTo(x, Y) : g.moveTo(x, Y); } g.stroke();
    }
  });
}

/* ---------- guitar ---------- */
function outline(k = 0) {
  const half = [[7.5, 4.5], [6.1, 10], [2, 13.4], [-3.5, 14], [-9, 12.6], [-13.5, 11.8], [-19, 13.7], [-25, 17.4], [-29.8, 18.5], [-35, 16.9], [-39, 11.8], [-40.8, 5.5]];
  const p = [...half, ...half.map(([x, y]) => [x, -y]).reverse()].map(([x, y]) => new T.Vector2(x + (x > 0 ? -k : k) * .8, y - Math.sign(y) * k));
  return new T.SplineCurve([...p, p[0]]).getPoints(150);
}
const shape = () => ({                                             // what the hands must not pass through; hands.js explains each part
  frets: FRETS, end: 44.6, body: { outline: outline().map(p => [p.x, p.y]), back: 9.6, hole: { x: HOLE, r: 4.25 } },
  neck: { until: 33, half: d => wid(d) * (1 - .22 * T.MathUtils.smoothstep(d, 27.5, 32.8)), deep: d => 1.55 + .3 * d / 28 + 7.2 * T.MathUtils.smoothstep(d, 27.5, 32.8) ** 2 },
  head: { long: 18, half: 3.5, top: d => .3 + d * .245, thick: 1.9 },
});
function loft(rows, mat) {                                         // rows of points, joined into a skin
  const g = new T.BufferGeometry(), n = rows[0].length, v = [], ix = [], uv = [];
  rows.forEach((r, i) => r.forEach((p, j) => { v.push(p.x, p.y, p.z); uv.push(p.x / 30, j / n); if (i && j) { const a = i * n + j; ix.push(a, a - 1, a - n, a - 1, a - n - 1, a - n); } }));
  g.setAttribute('position', new T.Float32BufferAttribute(v, 3)); g.setAttribute('uv', new T.Float32BufferAttribute(uv, 2)); g.setIndex(ix); g.computeVertexNormals();
  return new T.Mesh(g, mat);
}
const box = (x, y, z, mat, at) => { const m = new T.Mesh(new T.BoxGeometry(x, y, z), mat); m.position.set(...at); return m; };
function rod(a, b, r, mat, r2 = r, seg = 10) {
  const m = new T.Mesh(new T.CylinderGeometry(r2, r, 1, seg), mat); aim(m, a, b); return m;
}
const UP = V(0, 1, 0), tmp = V();
function aim(m, a, b) { tmp.subVectors(b, a); const l = tmp.length() || 1e-3; m.position.copy(a).addScaledVector(tmp, .5); m.quaternion.setFromUnitVectors(UP, tmp.divideScalar(l)); m.scale.y = l; }
let N = 6;                                                         // how many strings the guitar on show has
const K = () => (N - 1) / 5 * .97 + .03;                            // more strings, wider neck
const wid = d => (2.6 + .55 * Math.min(1.35, d / 32.5)) * K();              // half the fingerboard's width
const strY = (s, d) => (s - (N + 1) / 2) / (N - 1) * (4.3 + (5.8 - 4.3) * d / SCALE) * K(), strZ = d => BOARD + .13 + .42 * d / SCALE;

function guitar(tuning, capo) {
  N = tuning.length; const k = K();
  const G = new T.Group();
  const spruce = grain('#dba866', '#b27a3c', '#f0cb92', 620, 1.2), rose = grain('#4a2618', '#1e0d08', '#7a4630', 480, 9), cedar = grain('#8a5433', '#5c3420', '#a86d47', 420, 3);
  const top = std('#fff', .32, { map: spruce, envMapIntensity: .6 }), side = std('#fff', .3, { map: rose, envMapIntensity: .8 }), neckM = std('#fff', .45, { map: cedar, envMapIntensity: .6 }), dark = std('#17100c', .72, { envMapIntensity: .3 }), bridge = std('#fff', .5, { map: rose, envMapIntensity: .4 });
  spruce.repeat.set(1 / 50, 1 / 40); rose.repeat.set(1 / 40, 1 / 20);
  const bone = std('#efe7d3', .35), metal = std('#cfcac0', .25, { metalness: .9 }), gold = std('#c9a24d', .28, { metalness: .9 });
  const hole = new T.Path().absarc(HOLE, 0, 4.25, 0, Math.PI * 2, true);

  const s = new T.Shape(outline()); s.holes.push(hole);
  const t = new T.Mesh(new T.ExtrudeGeometry(s, { depth: .28, bevelEnabled: false, curveSegments: 48 }), top); t.position.z = -.28; G.add(t);
  const b = new T.Mesh(new T.ExtrudeGeometry(new T.Shape(outline()), { depth: 9.2, bevelEnabled: true, bevelSize: .15, bevelThickness: .2, bevelOffset: -.15, bevelSegments: 2 }), side); b.position.z = -9.7; G.add(b);
  const inside = new T.Mesh(new T.CircleGeometry(4.25, 48), new T.MeshBasicMaterial({ color: '#0b0705' })); inside.position.set(HOLE, 0, -.27); G.add(inside);
  const edge = new T.CatmullRomCurve3(outline().slice(0, -1).map(p => V(p.x, p.y, -.08)), true);
  G.add(new T.Mesh(new T.TubeGeometry(edge, 220, .17, 6, true), std('#3a1a10', .35)));

  const mosaic = paint(1024, 1024, (g, w) => {                      // rosette
    const c = w / 2, ring = (r, l, col, dash) => { g.strokeStyle = col; g.lineWidth = l; g.setLineDash(dash || []); g.beginPath(); g.arc(c, c, r, 0, 7); g.stroke(); };
    const R = c / 6.75; ring(R * 5.55, R * 2.3, '#2a1710'); ring(R * 5.55, R * 1.15, '#a53b22', [13, 9]); ring(R * 5.55, R * .75, '#e8d6a8', [9, 13]); ring(R * 5.55, R * .3, '#1f5a4a', [13, 9]);
    [4.5, 4.75, 6.35, 6.6].forEach(r => ring(R * r, R * .09, '#e2c893')); [4.62, 6.48].forEach(r => ring(R * r, R * .09, '#c2572d'));
  });
  const ros = new T.Mesh(new T.RingGeometry(4.25, 6.7, 72), std('#fff', .4, { map: mosaic })); ros.position.set(HOLE, 0, .015);
  { const p = ros.geometry.attributes.position, u = ros.geometry.attributes.uv; for (let i = 0; i < p.count; i++) u.setXY(i, .5 + p.getX(i) / 13.5, .5 + p.getY(i) / 13.5); } G.add(ros);

  const rows = [];                                                 // neck with its heel
  for (let d = 0; d <= 32.8; d += d < 27 ? 3 : .4) {
    const h = T.MathUtils.smoothstep(d, 27.5, 32.8), deep = 1.55 + .3 * d / 28 + 7.2 * h * h, w = wid(d) * (1 - .22 * h), r = [];
    for (let j = 0; j <= 20; j++) { const a = Math.PI * j / 20; r.push(V(X(d), Math.cos(a) * (j < 2 || j > 18 ? wid(d) : w), -(Math.sin(a) ** .8) * deep)); } rows.push(r);
  }
  neckM.side = T.DoubleSide; G.add(loft(rows, neckM));
  const fb = new T.Shape([[0, wid(0)], [44.6, wid(44.6)], [44.6, -wid(44.6)], [0, -wid(0)]].map(([d, y]) => new T.Vector2(X(d), y)));
  G.add(new T.Mesh(new T.ExtrudeGeometry(fb, { depth: BOARD, bevelEnabled: false }), dark));
  for (let f = 1; f <= FRETS; f++) { const d = FRET(f), m = rod(V(X(d), -wid(d), BOARD), V(X(d), wid(d), BOARD), .075, metal, .075, 8); G.add(m); }
  G.add(box(.5, 5.2 * k, .95, bone, [X(-.25), 0, .43]));

  const H = new T.Group(); H.position.set(X(-.5), 0, .3); H.rotation.y = .24; G.add(H);      // slotted headstock
  const hs = new T.Shape(); hs.moveTo(0, -2.6 * k); hs.lineTo(2, -3.1); hs.lineTo(16.6, -3.6); hs.quadraticCurveTo(17.6, -2.4, 18, -1.6); hs.quadraticCurveTo(18.8, 0, 18, 1.6); hs.quadraticCurveTo(17.6, 2.4, 16.6, 3.6); hs.lineTo(2, 3.1); hs.lineTo(0, 2.6 * k);
  for (const y of [-1.65, 1.65]) { const p = new T.Path(); p.absarc(3.6, y, .62, Math.PI * .5, Math.PI * 1.5, false); p.lineTo(15, y - .62); p.absarc(15, y, .62, -Math.PI * .5, Math.PI * .5, false); hs.holes.push(p); }
  const face = std('#fff', .3, { map: rose });
  const hm = new T.Mesh(new T.ExtrudeGeometry(hs, { depth: 1.9, bevelEnabled: false }), [face, neckM]); hm.position.z = -2; H.add(hm);
  const ends = {};
  const low = Array.from({ length: N - 3 }, (_, i) => N - i);      // the low strings' pegs on one side, the three high ones on the other
  [...low, 1, 2, 3].forEach((s, j) => {
    const sg = j < low.length ? 1 : -1, many = sg > 0 ? low.length : 3, i = sg > 0 ? j : j - low.length, x = many > 3 ? 4.4 + i * 9.6 / (many - 1) : 5 + i * 4; H.add(rod(V(x, sg * .95, -.95), V(x, sg * 2.35, -.95), .42, bone));
    H.add(rod(V(x, sg * 3.2, -.95), V(x, sg * 4.5, -.95), .16, gold)); const k = new T.Mesh(new T.SphereGeometry(.85, 16, 10), bone); k.scale.set(1, .75, .55); k.position.set(x, sg * 5, -.95); H.add(k);
    ends[s] = V(x, sg * (1.2 + .5 * i / (many - 1)), -.55);
  });
  for (const sg of [1, -1]) H.add(box(12, .12, 1.1, gold, [9, sg * 3.36, -.95]));
  H.updateMatrix(); for (const s in ends) ends[s].applyMatrix4(H.matrix);

  const bx = X(SCALE);                                             // bridge
  const br = new T.Shape(); br.absarc(0, 8.4 + (k - 1) * 3, 1.4, 0, Math.PI, false); br.absarc(0, -8.4 - (k - 1) * 3, 1.4, Math.PI, Math.PI * 2, false);
  const bm = new T.Mesh(new T.ExtrudeGeometry(br, { depth: .3, bevelEnabled: true, bevelSize: .08, bevelThickness: .08, bevelSegments: 2 }), bridge); bm.position.set(bx - .5, 0, 0); G.add(bm);
  G.add(box(.95, 8.3 * k, .85, bridge, [bx, 0, .42]), box(.26, 7.9 * k, 1.16, bone, [bx, 0, .58]), box(1.1, 8.3 * k, .9, bridge, [bx - 1.35, 0, .45]), box(.12, 8 * k, .06, bone, [bx - .85, 0, .92]), box(.12, 8 * k, .06, bone, [bx - 1.85, 0, .92]));

  const nylon = std('#f4efe2', .25, { transparent: true, opacity: .85 }), wound = std('#c4b08a', .35, { metalness: .75 });
  tuning.forEach((_, i) => {
    const s = i + 1, r = [.036, .041, .05, .038, .045, .056, .064, .07][i], m = i < 3 ? nylon : wound, nut = V(X(0), strY(s, 0), strZ(0) + .03), sad = V(bx, strY(s, SCALE), strZ(SCALE));
    G.add(rod(nut, sad, r, m), rod(nut, ends[s], r, m), rod(sad, V(bx - 1.3, strY(s, SCALE), .72), r, m));
  });
  if (capo) {                                                      // a capo: rubber on the strings, a bar over it and a clamp round the neck
    const d = FRET(capo) - Math.min(1, (FRET(capo) - FRET(capo - 1)) * .34), w = wid(d), z = strZ(d), steel = std('#23262b', .35, { metalness: .6 }), rubber = std('#111', .9);
    G.add(box(.75, 2 * w + .3, .3, rubber, [X(d), 0, z + .16]), box(.95, 2 * w + .9, .5, steel, [X(d), 0, z + .52]), box(.95, .4, z + 3, steel, [X(d), -w - .35, (z - 1.6) / 2 - .2]), box(.95, w + .6, .35, steel, [X(d), -w / 2 - .2, -2.15]), box(.8, w * .7, .4, rubber, [X(d), -w * .3, -1.85]));
  }
  G.updateMatrixWorld(true); G.traverse(o => { o.matrixAutoUpdate = false; });
  return G;
}

/* ---------- labels ---------- */
const TEX = new Map();
function label(txt, col, hollow) {
  const k = txt + col + hollow; if (TEX.has(k)) return TEX.get(k);
  const t = paint(128, 128, g => { g.beginPath(); g.arc(64, 64, 54, 0, 7); g.fillStyle = hollow ? '#15110e' : col; g.fill(); g.lineWidth = 9; g.strokeStyle = hollow ? col : '#fff'; g.stroke(); g.fillStyle = hollow ? col : '#14100c'; g.font = '700 74px "Segoe UI",system-ui,sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(txt, 64, 69); });
  TEX.set(k, t); return t;
}
const sprite = () => { const s = new T.Sprite(new T.SpriteMaterial({ map: label('', '#888', false), transparent: true, depthTest: false, depthWrite: false })); s.renderOrder = 5; s.visible = false; return s; };

/* ---------- view ---------- */
export class Guitar3D {
  constructor(box, colours) {
    this.box = box; this.col = colours; this.show = { hands: false, notes: true, numbers: true, right: true };
    const r = this.r = new T.WebGLRenderer({ antialias: true, powerPreference: 'low-power' }); r.setPixelRatio(Math.min(1.25, devicePixelRatio)); r.toneMapping = T.ACESFilmicToneMapping; r.toneMappingExposure = 1.05;
    box.prepend(r.domElement); r.domElement.setAttribute('role', 'img'); r.domElement.setAttribute('aria-label', '3D guitar with the sounding notes. Drag to turn it.');
    const s = this.scene = new T.Scene(); s.background = new T.Color('#111110');
    const pm = new T.PMREMGenerator(r), room = new RoomEnvironment(); s.environment = pm.fromScene(room, .04).texture; s.environmentIntensity = .55; pm.dispose();
    const key = this.key = new T.DirectionalLight('#fff1dd', 2.1); key.position.set(-30, 45, 80); s.add(key); const fill = new T.DirectionalLight('#bcd0ff', .5); fill.position.set(60, -40, 30); s.add(fill);
    this.root = new T.Group(); s.add(this.root); this.heard = () => true;                                // everything on the guitar, so it can be mirrored for left-handed players
    this.cam = new T.PerspectiveCamera(32, 2, 1, 600); this.dots = []; this.rh = []; this.blur = [];
    const lens = new T.Shape(); lens.moveTo(0, 0); lens.quadraticCurveTo(.5, 1, 1, 0); lens.quadraticCurveTo(.5, -1, 0, 0); const lg = new T.ShapeGeometry(lens, 12);
    for (let i = 0; i < 8; i++) {
      const d = sprite(), h = sprite(), b = new T.Mesh(lg, new T.MeshBasicMaterial({ transparent: true, depthWrite: false, side: T.DoubleSide })); b.visible = false; this.dots.push(d); this.rh.push(h); this.blur.push(b); this.root.add(d, h, b);
    }
    this.view('player'); this.last = 0; this.pos = 0; this.notes = [];
    new ResizeObserver(() => this.size()).observe(box); this.size();
    r.domElement.addEventListener('webglcontextrestored', () => this.draw());
  }
  size() { const w = this.box.clientWidth, h = this.box.clientHeight; if (!w || !h) return; this.r.setSize(w, h); this.cam.aspect = w / h; this.cam.updateProjectionMatrix(); if (this.name && !this.moved) this.view(this.name); this.draw(); }
  view(name) {
    const v = VIEWS[name]; this.name = name; this.moved = false; this.ctl?.dispose(); this.cam.up.set(0, v.up, 0); const m = this.lefty ? -1 : 1, to = V(v.to[0] * m, v.to[1], v.to[2]), at = V(v.at[0] * m, v.at[1], v.at[2]).sub(to);
    const wide = v.wide || { front: 104, player: 60, right: 40 }[name], tall = { front: 41, player: 20, right: 24, fretboard: 9 }[name], t = Math.tan(this.cam.fov * Math.PI / 360);
    at.setLength(Math.max(tall / 2 / t, wide / 2 / t / this.cam.aspect)); this.cam.position.copy(to).add(at);
    const c = this.ctl = new OrbitControls(this.cam, this.r.domElement); c.target.copy(to); c.minDistance = 10; c.maxDistance = 260; c.enableDamping = false; c.screenSpacePanning = true; c.update();
    c.addEventListener('start', () => { this.moved = true; }); c.addEventListener('change', () => this.draw()); this.draw();
  }
  mirror(on) { this.lefty = on; this.root.scale.x = on ? -1 : 1; this.root.updateMatrixWorld(true); this.view(this.name); }
  load(notes, tuning, capo = 0, hits = []) {                                    // frets count from the capo in the piece, from the nut here
    this.capo = capo; this.hits = [...hits].sort((a, b) => a.on - b.on); const up = n => capo && (n.fret || n.grace) ? { ...n, fret: n.fret && n.fret + capo, ...(n.grace ? { grace: n.grace.map(up) } : {}) } : n; this.notes = notes.map(up).sort((a, b) => a.on - b.on); const k = tuning.join() + '/' + capo;
    if (k !== this.tun) { this.tun = k; if (this.body) this.root.remove(this.body); this.body = guitar(tuning, capo); this.root.add(this.body); this.root.updateMatrixWorld(true); } this.update(this.pos, true);
  }
  set(k, on) { this.show[k] = on; if (k === 'hands' && on && !this.hands) this.hands = new Hands(this.root, { X, FRET, strY, strZ, wid, shape, strings: () => N, capo: () => this.capo || 0, redraw: () => this.update(this.pos, true), key: this.key }); if (this.hands) this.hands.g.visible = this.show.hands; this.update(this.pos, true); }
  after(t) { let a = 0, b = this.notes.length; while (a < b) { const m = (a + b) >> 1; this.notes[m].on <= t ? a = m + 1 : b = m; } return a; }
  update(pos, snap) {
    const now = performance.now(), dt = Math.min(.1, (now - this.last) / 1000); if (Math.abs(pos - this.pos) > .5) snap = true; this.last = now; this.pos = pos;
    const i0 = this.after(pos + .02), on = new Array(8).fill(null); let left = N;
    for (let i = i0 - 1; i >= 0 && left && this.notes[i].on > pos - 30; i--) { const s = this.notes[i].string - 1; if (s < N && !on[s]) { on[s] = this.notes[i]; left--; } }
    on.forEach((n, i) => {
      const D = this.dots[i], R = this.rh[i], B = this.blur[i], live = !!n && n.off > pos; D.visible = live && this.show.notes; R.visible = B.visible = false; if (!n) return;
      const age = pos - n.on, fresh = age < .18, s = i + 1, d = n.fret ? FRET(n.fret) - (FRET(n.fret) - FRET(n.fret - 1)) * .42 : this.capo ? FRET(this.capo) - .9 : -1.1, c = this.col[n.voice], dim = this.heard(n.voice) ? 1 : .18, o = dim * (fresh ? 1 : Math.max(.5, 1 - (age - .18) / Math.max(.3, n.off - n.on - .18) * .5));
      if (live) {
        D.material.map = label(this.show.numbers ? String(n.fret ? n.lh || '' : 0) : '', c, !n.fret); D.material.opacity = o; D.scale.setScalar(fresh ? 1.45 : 1.15); D.position.set(X(d), strY(s, Math.max(0, d)), strZ(Math.max(0, d)) + (n.fret || !this.capo ? .25 : 1));
        const amp = (fresh ? .26 : .26 * Math.exp(-(age - .18) * 1.6)) * (1 - i * -.05), a = FRET(n.fret || this.capo || 0); B.visible = this.show.notes && amp > .02 && dim === 1;
        B.material.color.set(c); B.material.opacity = .28 + .4 * Math.min(1, amp / .26); B.position.set(X(SCALE), strY(s, SCALE), strZ(SCALE)); B.scale.set(SCALE - a, amp, 1); B.rotation.set(0, Math.atan2(strZ(SCALE) - strZ(a), SCALE - a), Math.atan2(strY(s, a) - strY(s, SCALE), SCALE - a), 'ZYX');
      }
      if (this.show.right && n.rh && age < .4 && dim === 1) { R.visible = true; R.material.map = label(n.rh, c, false); R.material.opacity = age < .2 ? 1 : 1 - (age - .2) / .25; R.scale.setScalar(1.5); R.position.set(X(n.rh === 'p' ? 45.5 : 51), strY(s, 51), 2.1); }
    });
    if (this.hands && this.show.hands) this.hands.update(pos, this.fingers(pos, i0, on), snap, dt);
    this.draw();
  }
  fingers(pos, i0, on) {                                           // who holds what now, and what each finger needs next
    const S = { left: {}, right: {}, base: null, notes: this.notes, next: i0, hits: this.hits || [] };
    for (const n of on) if (n && n.off > pos && n.fret && n.lh) { const o = S.left[n.lh]; if (!o || o.on < n.on) S.left[n.lh] = { ...n, down: true }; }
    for (let i = i0; i < this.notes.length && this.notes[i].on < pos + .45; i++) {
      const n = this.notes[i]; if (n.rh && !S.right[n.rh]) S.right[n.rh] = { string: n.string, hit: 0 };
      if (n.fret && n.lh) { const o = S.left[n.lh]; if (!o || (n.on < pos + .12 && o.string + '/' + o.fret !== n.string + '/' + n.fret)) S.left[n.lh] = { ...n, down: n.on < pos + .07 }; }
    }
    for (const n of on) if (n && n.rh && pos - n.on < .16) S.right[n.rh] = { string: n.string, hit: Math.sin(Math.max(0, pos - n.on) / .16 * Math.PI) };
    const one = on.filter(n => n && n.off > pos && n.fret && n.lh === 1), low = Math.max(...one.map(n => n.on)), same = one.filter(n => n.fret === one.find(m => m.on === low).fret);
    S.bar = same.length > 1 ? { fret: same[0].fret, to: Math.max(...same.map(n => n.string)) } : null;       // one finger, several strings: a barre
    const near = Object.entries(S.left).filter(([, n]) => n.down || n.on < pos + .15), use = near.length ? near : Object.entries(S.left);
    if (use.length) { const b = use.map(([f, n]) => n.fret - f + 1).sort((x, y) => x - y); S.base = Math.max(1, b[b.length >> 1]); }
    return S;
  }
  pace(t) {                                                        // if drawing cannot keep up, draw a little coarser
    const d = t - (this.t0 || 0); this.t0 = t; if (d > 250) { this.runs = this.sum = 0; return; }
    this.sum += d; if (++this.runs < 45) return; const slow = this.sum / this.runs > 31, r = this.r.getPixelRatio(); this.runs = this.sum = 0; if (slow && r > .9) this.r.setPixelRatio(Math.max(.9, r - .2));
  }
  draw() { if (this.busy) return; this.busy = true; requestAnimationFrame(t => { this.busy = false; this.pace(t); if (this.box.clientHeight) this.r.render(this.scene, this.cam); }); }
}
