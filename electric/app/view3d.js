// The 3D electric guitar and bass. Units are centimetres: x runs along the strings (headstock at +x), y across them (bass side at +y), z out of the soundboard.
import * as T from 'three';
import { OrbitControls } from './vendor/OrbitControls.js';
import { RoomEnvironment } from './vendor/RoomEnvironment.js';
import { Hands, pluck, strokes } from './hands.js';

let SCALE = 64.8, NUT = 39.8, BASS = false, N = 6;                  // set for the instrument on show: string length, where the nut is, how many strings
const X = d => NUT - d, FRET = f => SCALE * (1 - 2 ** (-f / 12)), BOARD = .65, BRIDGE = -25, FRETS = () => BASS ? 24 : 22;
const VIEWS = pick => ({                                             // up is -y where the player's own side should be at the bottom
  front: { at: [NUT / 2 - 11, 0, 118], to: [NUT / 2 - 11, 0, 0], up: 1, wide: NUT + 64, tall: 42 },
  player: { at: [NUT - 31, 42, 39], to: [NUT - (BASS ? 34 : 26), -1, 0], up: -1, wide: BASS ? 80 : 62, tall: BASS ? 24 : 20 },
  fretboard: { at: [X(FRET(11) / 1.55), 0, 46], to: [X(FRET(11) / 1.55), 0, 0], up: -1, wide: BASS ? 62 : 46, tall: 9 },
  right: pick && !BASS ? { at: [1.5, -27, 21], to: [-11.5, .5, 2], up: 1, wide: 32, tall: 21 } : { at: [-32, -14, 36], to: [BASS ? -10 : -13, 0, 1], up: 1, wide: 42, tall: 25 },      // a pick is hidden under the hand unless you look from below
});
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

/* ---------- the instrument ---------- */
const BODY = [[.3, 3.3], [-1.2, 5], [2.6, 8.3], [6.6, 10.4], [7.6, 12.3], [4.6, 14.4], [-1.5, 14.9], [-8, 13], [-14.5, 11.9], [-21.5, 13.6], [-29, 16.2], [-35.5, 14.2], [-39.2, 8.2], [-40.2, 0], [-39.4, -7.6], [-36.4, -13.8], [-31, -16.6], [-23.5, -14.8], [-16, -12.3], [-9, -12.6], [-2, -14.2], [2.6, -13.4], [4.3, -11.4], [2.4, -9], [-2.2, -6.8], [-4.4, -4], [-3.4, 0]];
const GUARD = [[-4, 4.4], [-12, 6.6], [-19, 6.3], [-22.6, 4.4], [-22.9, -4.4], [-26, -7.6], [-32, -9.6], [-33.6, -12], [-30.5, -14.4], [-24, -12.9], [-16, -10.6], [-9, -10.9], [-2.4, -12.4], [1.2, -11.4], [-1.8, -8.8], [-5, -6.4]];
const DEEP = { '-2,-14.2': [-4, -14.2], '2.6,-13.4': [-.5, -13.6], '4.3,-11.4': [.8, -11.8], '2.4,-9': [-1.2, -9.8], '-2.2,-6.8': [-6, -8], '-4.4,-4': [-8.6, -5], '-3.4,0': [-7, 0], '-2.4,-12.4': [-4, -12.8], '1.2,-11.4': [-1.8, -11.8], '-1.8,-8.8': [-4.6, -10.4], '-5,-6.4': [-10, -9] };      // a bass has a deeper cutaway, so that the hand gets to fret 24
const fitTo = p => p.map(q => BASS && DEEP[q] || q).map(([x, y]) => BASS ? [x > BRIDGE ? (x - BRIDGE) * 1.3 + BRIDGE : (x - BRIDGE) * 1.08 + BRIDGE, y * 1.04] : [x, y]);
const closed = (p, n = 200) => new T.SplineCurve([...p, p[0]].map(([x, y]) => new T.Vector2(x, y))).getPoints(n);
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
const gap = d => { const [a, b] = BASS ? [N > 4 ? .84 : .98, N > 4 ? 1.7 : 1.9] : [.72, 1.05]; return a + (b - a) * d / SCALE; };       // from string to string: closer at the nut than at the bridge
const wid = d => (N - 1) / 2 * gap(d) + .38;                         // half the fingerboard's width
const strY = (s, d) => (s - (N + 1) / 2) * gap(d), strZ = d => BOARD + .1 + .3 * d / SCALE;

const FINISH = {                                                     // [middle, edge, guard, wood shows through]
  sunburst: ['#e8a23c', '#1a0a05', '#ece6d8', 1], black: ['#0c0c0d', '#0c0c0d', '#e9e5db'], white: ['#ece7da', '#ece7da', '#1a1a1b'], red: ['#a5141a', '#a5141a', '#efeae0'], blue: ['#2b5f94', '#2b5f94', '#efeae0'], green: ['#8fc3ae', '#8fc3ae', '#f1ede4'], natural: ['#d9a868', '#c08d4f', '#1b1a19', 1],
};
function topPicture(pts, [mid, edge, , wood]) {                      // the painted top, darker towards the edge for a sunburst
  return paint(1024, 1024, (g, w) => {
    const k = w / 70, at = p => [(p.x + 45) * k, (18 - p.y) * k]; if (wood) { g.fillStyle = mid; g.fillRect(0, 0, w, w); for (let i = 0; i < 420; i++) { const y = rnd() * w * .55; g.globalAlpha = .05 + rnd() * .13; g.strokeStyle = rnd() < .7 ? '#6b3a14' : '#ffd79a'; g.lineWidth = .6 + rnd() * 1.8; g.beginPath(); const p = rnd() * 6; for (let x = 0; x <= w; x += 32) g.lineTo(x, y + Math.sin(x / 170 + p) * 5); g.stroke(); } g.globalAlpha = 1; } else { g.fillStyle = mid; g.fillRect(0, 0, w, w); }
    if (mid === edge) return; const line = () => { g.beginPath(); pts.forEach((p, i) => i ? g.lineTo(...at(p)) : g.moveTo(...at(p))); g.closePath(); g.stroke(); };
    g.lineJoin = 'round'; for (const [c, l, b, o] of wood && edge === '#1a0a05' ? [['#8a2410', 9, 26, .85], [edge, 4.6, 20, 1]] : [[edge, 3, 24, .8]]) { g.filter = `blur(${b}px)`; g.globalAlpha = o; g.strokeStyle = c; g.lineWidth = l * k; line(); }
  });
}
const lastFret = () => FRET(FRETS()) + (BASS ? 1.4 : 1.1);
const shape = pick => ({                                               // what the hands must not pass through; hands.js explains each part
  frets: FRETS(), end: lastFret() + 1.5, body: { outline: closed(fitTo(BODY)).map(p => [p.x, p.y]), back: 4.45 },
  neck: { until: lastFret() + 1.5, half: d => wid(Math.min(d, lastFret())) * .98, deep: d => 1.5 + .45 * d / 40 },
  head: { long: 18, half: 3.8, top: () => -.05, thick: 1.45 }, pick: pick && !BASS, shift: SCALE - 65,
});
function instrument(tuning, capo, look, pickup) {
  N = tuning.length; const G = new T.Group(), F = FINISH[look] || FINISH.sunburst, solid = (pts, depth, mat, z, bevel = 0) => { const m = new T.Mesh(new T.ExtrudeGeometry(new T.Shape(pts), { depth, bevelEnabled: !!bevel, bevelSize: bevel, bevelThickness: bevel, bevelOffset: -bevel, bevelSegments: 4, curveSegments: 24 }), mat); m.position.z = z; G.add(m); return m; };
  const maple = grain('#d6a765', '#a87435', '#efcb90', 380, 3), rose = grain('#3a2118', '#160b07', '#5d3626', 420, 3); maple.repeat.set(1 / 40, 1 / 20); rose.repeat.set(1 / 40, 1 / 20);
  const neckM = std('#fff', .4, { map: maple, envMapIntensity: .6, side: T.DoubleSide }), board = std('#fff', .6, { map: rose, envMapIntensity: .35 }), chrome = std('#d8d8d6', .18, { metalness: .95 }), steel = std('#c9c8c4', .3, { metalness: .9 }), dark = std('#111112', .45), guardM = std(F[2], .28), pearl = std('#e9e6dc', .3), bone = std('#efe9d8', .35), side = std(F[1], .16, { envMapIntensity: 1.1 });

  const out = closed(fitTo(BODY)), inset = out.map((p, i) => { const a = out[(i + out.length - 2) % (out.length - 1)], b = out[(i + 1) % (out.length - 1)], t = b.clone().sub(a).normalize(); return new T.Vector2(p.x - t.y * .42, p.y + t.x * .42); });
  solid(out, 3.4, side, -3.95, .5); const pic = topPicture(out, F), cap = new T.ShapeGeometry(new T.Shape(inset)), p = cap.attributes.position, u = cap.attributes.uv; for (let i = 0; i < p.count; i++) u.setXY(i, (p.getX(i) + 45) / 70, 1 - (18 - p.getY(i)) / 70);
  const top = new T.Mesh(cap, std('#fff', .16, { map: pic, envMapIntensity: 1 })); top.position.z = -.035; G.add(top);
  const guard = solid(closed(fitTo(GUARD), 120), .16, guardM, -.02); guard.position.y = 0;

  const last = lastFret(), end = last + 1.5, rows = [];                   // neck, bolted into the body
  for (let d = 0; d <= end; d += end / 26) { const w = wid(Math.min(d, last)), deep = 1.5 + .45 * d / 40, r = []; for (let j = 0; j <= 18; j++) { const a = Math.PI * j / 18; r.push(V(X(d), Math.cos(a) * w, -(Math.sin(a) ** .75) * deep)); } rows.push(r); } G.add(loft(rows, neckM));
  solid([[0, wid(0)], [last, wid(last)], [last, -wid(last)], [0, -wid(0)]].map(([d, y]) => new T.Vector2(X(d), y)), BOARD, board, 0);
  for (let f = 1; f <= FRETS(); f++) { const d = FRET(f); G.add(rod(V(X(d), -wid(d) + .04, BOARD), V(X(d), wid(d) - .04, BOARD), .075, steel, .075, 8)); }
  for (const f of [3, 5, 7, 9, 12, 15, 17, 19, 21].filter(f => f <= FRETS())) { const d = (FRET(f) + FRET(f - 1)) / 2; for (const y of f === 12 ? [gap(d) * 1.02, -gap(d) * 1.02] : [0]) { const m = new T.Mesh(new T.CircleGeometry(BASS ? .42 : .32, 20), pearl); m.position.set(X(d), y, BOARD + .006); G.add(m); } }
  G.add(box(.42, wid(0) * 2, .86, bone, [X(-.2), 0, .4]));

  const H = new T.Group(), sp = BASS ? 3.9 : N > 6 ? 2.15 : 2.45, post = i => [3.2 + i * sp, strY(N - i, 0) * 1.02 + .15], L = post(N - 1), w0 = wid(0), edge = BASS ? 2 : 1.45, V2 = (x, y) => new T.Vector2(x, y); H.position.set(X(-.4), 0, .1); H.rotation.y = .06; G.add(H);      // headstock with all the pegs on one side
  const curve = [V2(1.6, w0 + .5), V2(post(0)[0], post(0)[1] + edge), V2(L[0] * .55, (post(0)[1] + L[1]) / 2 + edge + .3), V2(L[0] + .5, L[1] + edge + .2), V2(L[0] + (BASS ? 3.6 : 2.8), L[1] + .9), V2(L[0] + (BASS ? 3.4 : 2.6), L[1] - 1.4), V2(L[0] - .4, L[1] - edge - .5), V2(L[0] * .55, -w0 - 1.15), V2(2.4, -w0 - .35)], hs = new T.Shape(); hs.moveTo(0, w0); hs.splineThru(curve); hs.lineTo(0, -w0);
  const hm = new T.Mesh(new T.ExtrudeGeometry(hs, { depth: 1.3, bevelEnabled: true, bevelSize: .1, bevelThickness: .1, bevelOffset: -.1, bevelSegments: 2, curveSegments: 40 }), neckM); hm.position.z = -1.4; H.add(hm); const ends = {};
  for (let i = 0; i < N; i++) {
    const [x, y] = post(i), k = BASS ? 1.5 : 1; H.add(rod(V(x, y, -.2), V(x, y, .55), .3 * k, chrome, .3 * k, 18), rod(V(x, y, -.1), V(x, y, .02), .5 * k, chrome, .5 * k, 20), rod(V(x, y + .3, -1.9), V(x, y + edge + 1.4 * k, -1.9), .16 * k, chrome), box(1.3 * k, 1.4 * k, .6, chrome, [x, y + .3, -1.85]));
    const b = new T.Mesh(new T.SphereGeometry(.85 * k, 18, 12), chrome); b.scale.set(1, .85, .34); b.position.set(x, y + edge + 2 * k, -1.9); H.add(b); ends[N - i] = V(x, y - .28 * k, .28);
  } H.updateMatrix(); for (const s in ends) ends[s].applyMatrix4(H.matrix);

  const ph = .55, coil = (x, y, w, l, m = dark) => { const g = new T.Shape(), r = w / 2; g.absarc(0, l / 2 - r, r, 0, Math.PI, false); g.absarc(0, -l / 2 + r, r, Math.PI, Math.PI * 2, false); const c = new T.Mesh(new T.ExtrudeGeometry(g, { depth: ph + .1, bevelEnabled: true, bevelSize: .06, bevelThickness: .06, bevelSegments: 2 }), m); c.position.set(x, y, .02); G.add(c); };
  const poles = (x, ss = N, from = 1) => { for (let s = from; s < from + ss; s++) { const y = strY(s, X(x)); for (const o of BASS ? [-.42, .42] : [0]) { const q = new T.Mesh(new T.CircleGeometry(.24, 16), chrome); q.position.set(x, y + (BASS ? o : 0), ph + .19); G.add(q); } } };
  const wide = x => (N - 1) * gap(X(x)) + (BASS ? 2.6 : 2.4), cream = std('#ebe5d3', .35), P = pickup;
  if (P === 'hum') for (const x of [-10.9, -21.2]) { G.add(box(4.4, wide(x) + .9, .3, dark, [x, 0, .22])); for (const o of [-.95, .95]) { coil(x + o, 0, 1.75, wide(x) - .2, o < 0 ? cream : dark); poles(x + o); } }
  else if (P === 'split') { const x = -9, h = Math.ceil(N / 2); for (const [o, a, n] of [[1.4, 1, N - h], [-1.4, N - h + 1, h]]) { const y = (strY(a, X(x)) + strY(a + n - 1, X(x))) / 2; coil(x + o, y, 2.6, n * gap(X(x)) + 1.6); poles(x + o, n, a); } }
  else if (BASS) for (const x of [-6.5, -16.5]) { coil(x, 0, 1.9, wide(x)); poles(x); } else for (const x of [-10, -15.4, -21]) { coil(x, 0, 1.6, wide(x), F[2] === '#ece6d8' || F[2][1] > 'a' ? cream : dark); poles(x); }

  const full = (N - 1) * gap(SCALE); G.add(box(BASS ? 7 : 5.4, full + 2.2, .3, chrome, [BRIDGE - (BASS ? 1.4 : .9), 0, .15]), box(.35, full + 2.2, 1.1, chrome, [BRIDGE - (BASS ? 4.7 : 3.4), 0, .55]));       // bridge plate with a saddle for each string
  const RAD = BASS ? [.055, .07, .09, .11, .13, .145] : [.02, .024, .03, .042, .052, .064, .074, .084], thick = std('#bdb6a8', .3, { metalness: .85 }), thin = std('#e4e4e0', .2, { metalness: .9 });
  tuning.forEach((_, i) => { const s = i + 1, r = RAD[(BASS && N > 5 ? i : i + (BASS ? 0 : 0))], m = BASS || i > 2 ? thick : thin, y = strY(s, SCALE), nut = V(X(0), strY(s, 0), strZ(0) + .03), sad = V(BRIDGE, y, strZ(SCALE)); G.add(rod(nut, sad, r, m), rod(nut, ends[s], r, m), rod(sad, V(BRIDGE - (BASS ? 4.6 : 3.3), y, .72), r, m), box(BASS ? 2.4 : 1.7, gap(SCALE) * .84, .62, steel, [BRIDGE - .45, y, .62]), rod(V(BRIDGE - 3.4, y, .62), V(BRIDGE - 1, y, .62), .09, steel, .09, 6)); });
  const pots = fitTo(BASS ? [[-29, -10.6], [-25.6, -11.6], [-31.8, -12]] : [[-26.2, -9.2], [-28.8, -11], [-31.6, -11.9]]); for (const [x, y] of pots) { G.add(rod(V(x, y, .1), V(x, y, .95), .95, F[2][1] > 'a' && !BASS ? cream : BASS ? chrome : dark, .82, 28)); G.add(box(.1, .62, .03, F[2][1] > 'a' && !BASS ? dark : pearl, [x, y + .4, .96])); }
  if (!BASS) { const [[x, y]] = fitTo([[-21.4, -8.9]]); G.add(box(2.2, .3, .06, dark, [x, y, .17]), rod(V(x - .2, y, .1), V(x - .55, y, 1.1), .1, steel), rod(V(x - .55, y, 1), V(x - .7, y, 1.45), .24, cream, .2, 14)); }
  for (const [x, y, a, b] of fitTo([[-40.2, 0], [7.6, 12]]).map(([x, y], i) => i ? [x, y, x + .9, y + .5] : [x, y, x - 1.1, y])) G.add(rod(V(x, y, -2.2), V(a, b, -2.2), .3, chrome, .55, 16));

  if (capo) { const d = FRET(capo) - Math.min(1, (FRET(capo) - FRET(capo - 1)) * .34), w = wid(d), z = strZ(d), st = std('#23262b', .35, { metalness: .6 }), rubber = std('#111', .9); G.add(box(.75, 2 * w + .3, .3, rubber, [X(d), 0, z + .16]), box(.95, 2 * w + .9, .5, st, [X(d), 0, z + .52]), box(.95, .4, z + 3, st, [X(d), -w - .35, (z - 1.6) / 2 - .2]), box(.95, w + .6, .35, st, [X(d), -w / 2 - .2, -2.15]), box(.8, w * .7, .4, rubber, [X(d), -w * .3, -1.85])); }
  G.updateMatrixWorld(true); G.traverse(o => { o.matrixAutoUpdate = false; }); return G;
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
    this.box = box; this.col = colours; this.picking = 'pick'; this.show = { hands: false, notes: true, numbers: true, right: true };
    const r = this.r = new T.WebGLRenderer({ antialias: true, powerPreference: 'low-power' }); r.setPixelRatio(Math.min(1.25, devicePixelRatio)); r.toneMapping = T.ACESFilmicToneMapping; r.toneMappingExposure = 1.05;
    box.prepend(r.domElement); r.domElement.setAttribute('role', 'img'); r.domElement.setAttribute('aria-label', '3D instrument with the sounding notes. Drag to turn it.');
    const s = this.scene = new T.Scene(); s.background = new T.Color('#111110');
    const pm = new T.PMREMGenerator(r), room = new RoomEnvironment(); s.environment = pm.fromScene(room, .04).texture; s.environmentIntensity = .55; pm.dispose();
    const key = this.key = new T.DirectionalLight('#fff1dd', 2.1); key.position.set(-30, 45, 80); s.add(key); const fill = new T.DirectionalLight('#bcd0ff', .5); fill.position.set(60, -40, 30); s.add(fill);
    this.root = new T.Group(); s.add(this.root); this.heard = () => true;                                // everything on the guitar, so it can be mirrored for left-handed players
    this.cam = new T.PerspectiveCamera(32, 2, 1, 600); this.dots = []; this.rh = []; this.blur = [];
    const lens = new T.Shape(); lens.moveTo(0, 0); lens.quadraticCurveTo(.5, 1, 1, 0); lens.quadraticCurveTo(.5, -1, 0, 0); const lg = new T.ShapeGeometry(lens, 12);
    for (let i = 0; i < 8; i++) {
      const d = sprite(), h = sprite(), b = new T.Mesh(lg, new T.MeshBasicMaterial({ transparent: true, depthWrite: false, side: T.DoubleSide })); b.visible = false; this.dots.push(d); this.rh.push(h); this.blur.push(b); this.root.add(d, h, b);
    }
    this.look = 'sunburst'; this.view('player'); this.last = 0; this.pos = 0; this.notes = [];
    new ResizeObserver(() => this.size()).observe(box); this.size();
    r.domElement.addEventListener('webglcontextrestored', () => this.draw());
  }
  size() { const w = this.box.clientWidth, h = this.box.clientHeight; if (!w || !h) return; this.r.setSize(w, h); this.cam.aspect = w / h; this.cam.updateProjectionMatrix(); if (this.name && !this.moved) this.view(this.name); this.draw(); }
  view(name) {
    const v = VIEWS(this.picking === 'pick')[name]; this.name = name; this.moved = false; this.ctl?.dispose(); this.cam.up.set(0, v.up, 0); const m = this.lefty ? -1 : 1, to = V(v.to[0] * m, v.to[1], v.to[2]), at = V(v.at[0] * m, v.at[1], v.at[2]).sub(to);
    const { wide, tall } = v, t = Math.tan(this.cam.fov * Math.PI / 360);
    at.setLength(Math.max(tall / 2 / t, wide / 2 / t / this.cam.aspect)); this.cam.position.copy(to).add(at);
    const c = this.ctl = new OrbitControls(this.cam, this.r.domElement); c.target.copy(to); c.minDistance = 10; c.maxDistance = 260; c.enableDamping = false; c.screenSpacePanning = true; c.update();
    c.addEventListener('start', () => { this.moved = true; }); c.addEventListener('change', () => this.draw()); this.draw();
  }
  mirror(on) { this.lefty = on; this.root.scale.x = on ? -1 : 1; this.root.updateMatrixWorld(true); this.view(this.name); }
  load(given, tuning, capo = 0) {                                    // frets count from the capo in the piece, from the nut here
    const notes = tuning[0] > 52 && this.picking === 'fingers' ? pluck(given) : given; this.capo = capo; this.notes = notes.map(n => capo && n.fret ? { ...n, fret: n.fret + capo } : n).sort((a, b) => a.on - b.on); this.args = [given, tuning, capo]; this.strokes = tuning[0] > 52 && this.picking === 'pick' ? strokes(this.notes) : null; const bass = tuning[0] <= 52, pickup = globalThis.Rig3?.() || (bass ? 'split' : 'hum'), k = [tuning, capo, this.look, pickup].join('/'), other = bass !== BASS || !this.body;
    if (k !== this.tun || this.bass !== bass) { this.tun = k; this.bass = BASS = bass; SCALE = bass ? 86.4 : 64.8; NUT = SCALE + BRIDGE; if (this.body) { this.root.remove(this.body); this.body.traverse(o => { o.geometry?.dispose(); for (const m of [].concat(o.material || [])) { m.map?.dispose(); m.dispose(); } }); } seed = 7; this.body = instrument(tuning, capo, this.look, pickup); if (other) this.view(this.name); this.root.add(this.body); this.root.updateMatrixWorld(true); } this.update(this.pos, true);
  }
  finish(k) { this.look = k; this.refresh(); }
  refresh() { if (this.args) this.load(...this.args); }                 // the colour or the pickups may have changed
  pick(how) { this.picking = how; this.refresh(); if (this.name === 'right' && !this.moved) this.view('right'); }                    // a guitar's right hand: 'pick' or 'fingers'. A bass always uses fingers
  set(k, on) { this.show[k] = on; if (k === 'hands' && on && !this.hands) this.hands = new Hands(this.root, { X, FRET, strY, strZ, wid, shape: () => shape(this.picking === 'pick'), strings: () => N, capo: () => this.capo || 0, redraw: () => this.update(this.pos, true), key: this.key }); if (this.hands) this.hands.g.visible = this.show.hands; this.update(this.pos, true); }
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
        const amp = (fresh ? .22 : .22 * Math.exp(-(age - .18) * 1.6)) * (1 - i * -.05), a = FRET(n.fret || this.capo || 0); B.visible = this.show.notes && amp > .02 && dim === 1;
        B.material.color.set(c); B.material.opacity = .28 + .4 * Math.min(1, amp / .26); B.position.set(X(SCALE), strY(s, SCALE), strZ(SCALE)); B.scale.set(SCALE - a, amp, 1); B.rotation.set(0, Math.atan2(strZ(SCALE) - strZ(a), SCALE - a), Math.atan2(strY(s, a) - strY(s, SCALE), SCALE - a), 'ZYX');
      }
      if (this.show.right && n.rh && !this.strokes && age < .4 && dim === 1) { R.visible = true; R.material.map = label(n.rh, c, false); R.material.opacity = age < .2 ? 1 : 1 - (age - .2) / .25; R.scale.setScalar(1.5); { const d = SCALE - (n.rh === 'p' ? 19.5 : 14); R.position.set(X(d), strY(s, d), 2.1); } }
    });
    if (this.strokes && this.show.right) {                           // with a pick: the usual signs for a downstroke and an upstroke
      let a = 0, b = this.strokes.length; while (a < b) { const m = (a + b) >> 1; this.strokes[m].on <= pos + .02 ? a = m + 1 : b = m; }
      const s = this.strokes[a - 1], age = s ? pos - s.on : 9, R = this.rh[0], d = SCALE - 20; if (age < .4) { R.visible = true; R.material.map = label(s.down ? '⊓' : 'V', '#2fc4b2', false); R.material.opacity = age < .2 ? 1 : 1 - (age - .2) / .25; R.scale.setScalar(1.7); R.position.set(X(d), strY(s.down ? s.low : s.high, d), 2.1); }
    }
    if (this.hands && this.show.hands) this.hands.update(pos, this.fingers(pos, i0, on), snap, dt);
    this.draw();
  }
  fingers(pos, i0, on) {                                           // who holds what now, and what each finger needs next
    const S = { left: {}, right: {}, base: null, notes: this.notes, next: i0 };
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
