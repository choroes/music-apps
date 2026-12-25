/* The player's hands: one engine for every instrument, the same file in each app. Nothing here belongs to one guitar; the app describes its instrument in `geo`:
     X(d), FRET(f), strY(string, d), strZ(d), wid(d)   as in view3d.js, in centimetres: x along the strings (headstock at +x), y across them (bass side at +y), z out of the front of the body; d is the distance from the nut
     strings(), redraw()                               how many strings there are now; draw again once the hands are loaded
     shape()                                           the instrument's solid parts, asked for each time a piece is loaded:
       frets                                           the highest fret
       end                                             where the fingerboard ends, as a distance from the nut
       body: { outline, back, hole }                   [[x, y], ...] around the body, how deep it goes behind z = 0, and a sound hole { x, r } if there is one
       neck: { until, half(d), deep(d) }               how far the wood behind the fingerboard goes, its half width and depth
       head: { long, half, top(d), thick }             the headstock: length, half width, height of its front (d is negative there) and thickness
       pick                                            true if the right hand holds a pick. Otherwise the fingers play; pluck() below finds letters for notes that have none
       shift                                           how much further from the nut the right hand plays than on a classical guitar (0 if left out) */
// Every pose follows from the notes and the time alone, so jumping, looping and slow playback all show the same movement.
import * as T from 'three';

const V = (x = 0, y = 0, z = 0) => new T.Vector3(x, y, z), Q = () => new T.Quaternion(), clamp = (x, a, b) => Math.min(b, Math.max(a, x)), mix = (a, b, t) => a + (b - a) * t;
const flow = t => { t = clamp(t, 0, 1); return t * t * t * (t * (6 * t - 15) + 10); }, XA = V(1, 0, 0), ZA = V(0, 0, 1), YA = V(0, 1, 0);
const FINGERS = ['thumb', 'index', 'middle', 'ring', 'pinky'], BOARD = .65, TREMOLO = .09, STROKE = .014;          // seconds between two tremolo strokes, and from one string to the next when one finger sweeps over several

/* ---------- the model ---------- */
let model;
const loadModel = () => model ??= (async () => {
  const here = f => new URL('./hands/' + f, import.meta.url).href, D = (await import('./hands/hand-model.js')).default, bytes = s => Uint8Array.from(atob(s), c => c.charCodeAt(0)).buffer;
  const pic = async (f, colour) => { const t = await new T.TextureLoader().loadAsync(here(f)); t.flipY = false; t.anisotropy = 4; if (colour) t.colorSpace = T.SRGBColorSpace; return t; };
  const [map, normalMap] = await Promise.all([pic('skin.jpg', true), pic('skin-normal.jpg')]);
  return { D, map, normalMap, pos: new Float32Array(bytes(D.pos)), nor: new Int16Array(bytes(D.nor)), uv: new Uint16Array(bytes(D.uv)), bone: new Uint8Array(bytes(D.bone)), weight: new Uint8Array(bytes(D.weight)), index: new Uint16Array(bytes(D.index)) };
})();

function skinMaterial(M) {                                          // light goes a little way into skin, and the forearm fades into the dark at the elbow
  const m = new T.MeshStandardMaterial({ map: M.map, normalMap: M.normalMap, normalScale: new T.Vector2(.8, .8), roughness: .56, envMapIntensity: .5 });
  m.onBeforeCompile = s => {
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying float vArm;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvArm = smoothstep(-22., -11., position.y);');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vArm;')
      .replace('#include <lights_physical_pars_fragment>', T.ShaderChunk.lights_physical_pars_fragment.replace('vec3 irradiance = dotNL * directLight.color;', 'vec3 irradiance = dotNL * directLight.color; float nl = dot(geometryNormal, directLight.direction); vec3 soak = max((nl + vec3(.42, .16, .1)) / vec3(1.42, 1.16, 1.1), 0.);')
        .replace('reflectedLight.directDiffuse += irradiance *', 'reflectedLight.directDiffuse += soak * directLight.color *'))
      .replace('#include <dithering_fragment>', '#include <dithering_fragment>\ngl_FragColor.rgb = mix(vec3(.0667, .0667, .0627), gl_FragColor.rgb, vArm);');
  };
  return m;
}

/* ---------- fingers for the plucking hand ---------- */
const slurs = notes => {                                             // for each note reached by a slur or a slide, the note before it on the same string; the notes are in order of time
  const from = new Map(), last = []; for (const n of notes) { const p = last[n.string]; if (p && (p.tech?.includes('h') || p.tech?.includes('sl')) && Math.abs(p.off - n.on) < .09) from.set(n, p); last[n.string] = n; }
  return from;
};
const silent = (n, from) => n.soft || n.tech?.includes('tp') || !!from.get(n)?.tech.includes('h');      // the left hand or a tap sounds it

/** The same notes with a letter (p i m a) for every plucked note that has none: the thumb on the low strings, a finger for each of the high ones, and i, m or a never twice in a row unless a chord needs it. Letters already there stay. */
export function pluck(notes) {
  const order = [...notes].sort((a, b) => a.on - b.on), from = slurs(order), groups = [], F = 'pima', home = [4, 3, 2, 1], found = new Map();
  for (const n of order) { if (silent(n, from)) continue; const g = groups[groups.length - 1]; if (g && n.on - g.on < .045) g.notes.push(n); else groups.push({ on: n.on, notes: [n] }); }
  let paths = [{ cost: 0, used: [], last: -9 }];                               // used: when and where each finger played last. Only the best few ways to get here are kept
  for (const { on, notes: c } of groups) {
    c.sort((a, b) => b.string - a.string); const ways = [];
    for (let low = Math.max(0, c.length - 3); low <= c.length; low++) for (let set = 0; set < 8; set++) {      // the thumb takes the lowest strings, and the fingers in `set` one each of the others
      const up = [1, 2, 3].filter(f => set >> (f - 1) & 1); if (up.length !== c.length - low) continue;
      const f = c.map((n, k) => k < low ? 0 : up[k - low]); let cost = Math.max(0, low - 1) * .8;
      c.forEach((n, k) => {
        const s = n.string; cost += f[k] ? Math.abs(s - home[f[k]]) * .35 + (s > 4 ? .5 : 0) + (f[k] === 3 ? .15 : 0) : Math.max(0, home[0] - s) * .9;
        if (k) cost += .3 * Math.abs(c[k - 1].string - s - (f[k] && f[k - 1] ? f[k] - f[k - 1] : 1)); if (n.rh && n.rh !== F[f[k]]) cost += 50;
      });
      ways.push({ f, cost });
    }
    const next = new Map();
    for (const p of paths) for (const w of ways) {
      let cost = p.cost + w.cost;
      w.f.forEach((f, k) => p.used.forEach((u, g) => {
        const near = Math.exp((u.on - on) / .2), s = c[k].string;
        if (g === f) cost += near * ((f ? 2.2 : 1.2) + .3 * Math.abs(u.string - s)) + (f && u.on === p.last ? (w.f.filter(f => f).length > 1 && u.string === s ? .1 : 4) : 0); else if (f && g && (g - f) * (s - u.string) < 0) cost += near * .8;      // the same finger again, or fingers crossed
      }));
      const used = p.used.slice(); w.f.forEach((f, k) => { used[f] = { on, string: c[k].string }; }); const last = w.f.some(f => f) ? on : p.last;
      const key = [0, 1, 2, 3].map(f => used[f] ? used[f].on + '/' + used[f].string : '').join(), old = next.get(key); if (!old || cost < old.cost) next.set(key, { cost, used, last, f: w.f, prev: p });
    }
    paths = [...next.values()].sort((a, b) => a.cost - b.cost).slice(0, 14);
  }
  for (let p = paths[0], i = groups.length - 1; i >= 0; i--, p = p.prev) groups[i].notes.forEach((n, k) => found.set(n, F[p.f[k]]));
  return notes.map(n => found.has(n) && !n.rh ? { ...n, rh: found.get(n) } : n);
}

/* ---------- one hand ---------- */
class Hand {
  constructor(group, M, side, geo) {                               // side 1: left hand, -1: right hand (the model mirrored)
    const { D } = M, n = D.count, pos = M.pos.slice(), nor = M.nor.slice(), ix = M.index.slice(); this.side = side;
    if (side < 0) { for (let i = 0; i < n; i++) { pos[i * 3] *= -1; nor[i * 3] *= -1; } for (let i = 0; i < ix.length; i += 3) [ix[i], ix[i + 1]] = [ix[i + 1], ix[i]]; }
    const g = new T.BufferGeometry(); g.setAttribute('position', new T.BufferAttribute(pos, 3)); g.setAttribute('normal', new T.BufferAttribute(nor, 3, true)); g.setAttribute('uv', new T.BufferAttribute(M.uv, 2, true));
    g.setAttribute('skinIndex', new T.BufferAttribute(M.bone, 4)); g.setAttribute('skinWeight', new T.BufferAttribute(M.weight, 4, true)); g.setIndex(new T.BufferAttribute(ix, 1));

    this.wrist = new T.Matrix4(); this.fingers = {}; const bones = [], inv = [], bone = m => { const b = new T.Bone(); b.matrixAutoUpdate = false; bones.push(b); inv.push(m.clone().invert()); group.add(b); return b; };
    this.hand = bone(new T.Matrix4());
    FINGERS.forEach((name, k) => {
      const J = D.joints[name].map(j => { const v = a => V(a[0] * side, a[1], a[2]), at = v(j.at), y = v(j.along), z = v(j.up); return new T.Matrix4().makeBasis(V().crossVectors(y, z), y, z).setPosition(at); });
      const rel = [1, 2, 3].map(i => J[i - 1].clone().invert().multiply(J[i])), F = { name, base: J[0], baseInv: J[0].clone().invert(), rel, bones: J.slice(0, 3).map(bone), tips: {} };
      const i2 = J[2].clone().invert(), pts = [], p = V();         // the parts of the fingertip that touch
      for (let i = 0; i < n; i++) if (M.bone[i * 4] === 3 + k * 3 && M.weight[i * 4] > 180) pts.push(V().fromArray(pos, i * 3).applyMatrix4(i2));
      const end = Math.max(...pts.map(p => p.y)), best = (a, b, c = 0) => pts.reduce((m, p) => (p.y * a - p.z * b - Math.abs(p.x) * .3 > m[0] ? [p.y * a - p.z * b - Math.abs(p.x) * .3, p] : m), [-1e9])[1].clone();
      F.raw = F.tips = { press: best(.78, .62), pluck: best(.95, .3), pad: best(.35, .94) }; this.fingers[name] = F;
    });
    this.arm = bone(new T.Matrix4());
    const skeleton = new T.Skeleton(bones, inv), add = (geometry, mat) => { const m = new T.SkinnedMesh(geometry, mat); m.frustumCulled = false; m.bind(skeleton, new T.Matrix4()); group.add(m); return m; };
    this.mesh = add(g, skinMaterial(M));

    const np = [], cut = [], nc = [], ni = [], nb = [], nw = [], root = new T.Color('#d79f8a'), bed = new T.Color('#e2ab98'), tip = new T.Color('#eee2d2'), c = new T.Color();       // nails; the right hand's are longer, as players keep them
    FINGERS.forEach((name, k) => {
      const q = D.nails[name], o = np.length / 3, d = D.joints[name][2].along, long = side < 0 ? (k ? .2 : .26) : -.04;
      for (let r = 0; r < 7; r++) for (let s = 0; s < 9; s++) {
        const i = (r * 9 + s) * 3, v = r / 6, e = long * v ** 3; np.push((q[i] + d[0] * e) * side, q[i + 1] + d[1] * e, q[i + 2] + d[2] * e); const h = -.04 * v ** 3; cut.push((q[i] + d[0] * h) * side, q[i + 1] + d[1] * h, q[i + 2] + d[2] * h); c.copy(root).lerp(bed, clamp(v * 2.5, 0, 1)); if (r === 6 || (side < 0 && r === 5)) c.lerp(tip, .75); nc.push(c.r, c.g, c.b); nb.push(3 + k * 3, 0, 0, 0); nw.push(1, 0, 0, 0);
        if (r && s) { const a = o + r * 9 + s, t = [a - 10, a - 9, a - 1, a - 9, a, a - 1]; if (side < 0) t.reverse(); ni.push(...t); }
      }
    });
    const ng = new T.BufferGeometry(); ng.setAttribute('position', new T.Float32BufferAttribute(np, 3)); ng.setAttribute('color', new T.Float32BufferAttribute(nc, 3)); ng.setAttribute('skinIndex', new T.Uint8BufferAttribute(nb, 4)); ng.setAttribute('skinWeight', new T.Float32BufferAttribute(nw, 4)); ng.setIndex(ni); ng.computeVertexNormals();
    this.nailed = [ng.getAttribute('position'), new T.Float32BufferAttribute(cut, 3)];
    this.palm = []; for (let i = 0, last = V(99); i < n; i++) if (M.bone[i * 4] === 0 && M.weight[i * 4] > 110 || M.bone[i * 4] === 1) { const p = V().fromArray(pos, i * 3); if (this.palm.every(q => q.distanceTo(p) > 1.9)) this.palm.push(p); }      // a few points on the palm and the ball of the thumb
    this.nails = add(ng, new T.MeshStandardMaterial({ vertexColors: true, roughness: .3, envMapIntensity: .7, side: T.DoubleSide }));

    for (const F of Object.values(this.fingers)) for (const k of ['press', 'pluck', 'pad']) F.tips = { ...F.tips, [k]: this.table(F, F.tips[k]) };
  }
  // A finger bends its two outer joints together. For every bend, the table holds where the fingertip then is, seen from the knuckle.
  table(F, tip) {
    const rows = [], n = 48, thumb = F.name === 'thumb', m = new T.Matrix4(), r = new T.Matrix4(), max = thumb ? (this.side < 0 ? .8 : 1.5) : 2.15;
    for (let i = 0; i <= n; i++) {
      const c = -.12 + (max + .12) * i / n; m.copy(F.rel[0]).multiply(r.makeRotationX(-c * (thumb ? .55 : 1))).multiply(F.rel[1]).multiply(r.makeRotationX(-(thumb ? c * .8 : Math.max(-.12, c * .62)))); const p = tip.clone().applyMatrix4(m); rows.push({ c, p, l: p.length() });
    }
    rows.max = rows[0].l; return rows;
  }
  reach(F, tab, target, set) {                                         // bend, sideways and knuckle angles that bring the fingertip to a point given in the hand's own space
    const g = V().copy(target).applyMatrix4(F.baseInv), L = g.length(); let a = 0, b = tab.length - 1;
    if (L < tab[0].l) { while (b - a > 1) { const m = (a + b) >> 1; tab[m].l > L ? a = m : b = m; } } else b = 1; if (set !== undefined) { b = tab.findIndex(q => q.c > set); a = b - 1; }
    const A = tab[a], B = tab[b], k = set === undefined ? clamp((A.l - L) / (A.l - B.l || 1), 0, 1) : (set - A.c) / (B.c - A.c), c = mix(A.c, B.c, k), x = mix(A.p.x, B.p.x, k), y = mix(A.p.y, B.p.y, k), z = mix(A.p.z, B.p.z, k), l = Math.hypot(x, y, z), s = L > l || set !== undefined ? l / L : 1;
    const rho = Math.hypot(x, y) || 1e-6, thumb = F.name === 'thumb', side0 = Math.acos(clamp(g.x * s / rho, -1, 1)) - Math.atan2(y, x), side = clamp(side0, thumb ? -.75 : -.42, thumb ? .75 : .42), y1 = x * Math.sin(side) + y * Math.cos(side);
    let knuckle = Math.atan2(z, y1) - Math.atan2(g.z, g.y); if (knuckle < -2) knuckle += Math.PI * 2; if (knuckle > 4.2) knuckle -= Math.PI * 2; const free = knuckle; knuckle = clamp(knuckle, thumb ? -.9 : -.75, thumb ? 1.2 : 1.75);
    return { c, side, knuckle, off: Math.abs(L - l) + (Math.abs(side0 - side) + Math.abs(free - knuckle)) * l };
  }
  parts(F, s, m) {                                                  // points inside a finger with the flesh around them, for keeping it out of the guitar
    const r = this.r2 ??= new T.Matrix4(), a = this.m2 ??= new T.Matrix4(), thumb = F.name === 'thumb', fat = thumb ? 1.12 : F.name === 'pinky' ? .94 : 1, out = F.parts ??= Array.from({ length: thumb ? 6 : 5 }, () => ({ p: V(), r: 0 })), [l1, l2] = F.long ??= F.rel.map(q => V().setFromMatrixPosition(q).length()); let n = 0;
    const at = (y, r) => { const u = out[n++]; u.p.set(0, y, 0).applyMatrix4(a); u.r = r * fat; };
    a.multiplyMatrices(m, F.base).multiply(r.makeRotationX(-s.knuckle)).multiply(r.makeRotationZ(s.side)); at(l1 * .55, .82); if (thumb) at(0, 1.1);
    a.multiply(F.rel[0]).multiply(r.makeRotationX(-s.c * (thumb ? .55 : 1))); at(0, .78); at(l2 * .5, .72); a.multiply(F.rel[1]).multiply(r.makeRotationX(-(thumb ? s.c * .8 : Math.max(-.12, s.c * .62)))); at(0, .66); at(.55, .6); return out;      // the same few points every time, so use them before asking again
  }
  clear(F, s, m, wood, flesh = -.05, most = 2) {                              // a finger that would be in the wood opens at the knuckle until it is out
    const s0 = s; for (let i = 0; i < 6; i++) { let o = 0; for (const u of this.parts(F, s, m)) o = Math.max(o, inside(u.p, wood) + u.r + flesh); if (o <= .01) break; s = { ...s, knuckle: Math.max(-1.1, s.knuckle - o / 4.5), c: Math.max(.05, s.c - o / 14) }; }
    const by = s0.knuckle - s.knuckle, k = by > most ? most / by : 1; return k < 1 ? { ...s, knuckle: mix(s0.knuckle, s.knuckle, k), c: mix(s0.c, s.c, k) } : s;
  }
  tipAt(F, s, tab = F.tips.press) {                                // where the fingertip is, in the hand's own space, for given joints
    const i = clamp((s.c - tab[0].c) / (tab[1].c - tab[0].c), 0, tab.length - 1.001), a = Math.floor(i), r = new T.Matrix4(); return tab[a].p.clone().lerp(tab[a + 1].p, i - a).applyMatrix4(r.makeRotationZ(s.side)).applyMatrix4(r.makeRotationX(-s.knuckle)).applyMatrix4(F.base);
  }
  bend(F, s) {                                                     // set the joints
    const r = this.r ??= new T.Matrix4(), m = this.m ??= new T.Matrix4(), thumb = F.name === 'thumb', b = F.bones;
    m.multiplyMatrices(this.wrist, F.base).multiply(r.makeRotationX(-s.knuckle)).multiply(r.makeRotationZ(s.side)); b[0].matrix.copy(m);
    m.multiply(F.rel[0]).multiply(r.makeRotationX(-s.c * (thumb ? .55 : 1))); b[1].matrix.copy(m); m.multiply(F.rel[1]).multiply(r.makeRotationX(-(thumb ? s.c * .8 : Math.max(-.12, s.c * .62)))); b[2].matrix.copy(m);
  }
  place(p, q, elbow) {                                             // the wrist, and a forearm that comes from the elbow
    this.wrist.compose(p, q, V(1, 1, 1)); this.inv = this.wrist.clone().invert(); this.hand.matrix.copy(this.wrist);
    const along = V(0, 1, 0).applyQuaternion(q), turn = Q().setFromUnitVectors(along, p.clone().sub(elbow).normalize()).multiply(q); this.arm.matrix.compose(p, turn, V(1, 1, 1));
  }
  trim(short) { this.nails.geometry.setAttribute('position', this.nailed[short ? 1 : 0]); }      // short nails for a hand with a pick
  done() { for (const b of this.mesh.skeleton.bones) b.matrixWorldNeedsUpdate = true; }
}

/* ---------- finding a comfortable hand position ---------- */
function settle(cost, x, step, rounds) {                            // plain downhill search over a few numbers
  let best = cost(x); x = [...x]; step = [...step];
  for (let r = 0; r < rounds; r++) {
    let any = false;
    for (let i = 0; i < x.length; i++) for (const s of [1, -1]) { const old = x[i]; x[i] = old + s * step[i]; const c = cost(x); if (c < best) { best = c; any = true; x[i] = old + s * step[i]; step[i] *= 1.25; break; } x[i] = old; }
    if (!any) { step = step.map(s => s * .5); if (step[0] < .02) break; }
  }
  return x;
}
const pose = (x, q0) => ({ p: V(x[0], x[1], x[2]), q: Q().setFromEuler(new T.Euler(x[3], x[4], x[5])).multiply(q0) });
const facing = (x, y) => { y = y.clone().normalize(); x = x.clone().addScaledVector(y, -x.dot(y)).normalize(); return Q().setFromRotationMatrix(new T.Matrix4().makeBasis(x, y, V().crossVectors(x, y))); };

/* ---------- marks that stand for several notes ---------- */
function spell(notes) {                                                   // marks that stand for several movements, written out: grace notes, rolled chords, tremolo, rasgueado
  const out = [], chords = new Map(), extra = [], has = (n, k) => !!n.tech?.includes(k); for (const n of notes) if (n.t !== undefined && (has(n, 'arp') || has(n, 'ras'))) chords.set(n.t, has(n, 'ras') ? 'ras' : chords.get(n.t) ?? 'arp');
  const rolled = new Map(); for (const n of notes) if (chords.has(n.t)) rolled.set(n.t, [...rolled.get(n.t) ?? [], n]);
  for (const [t, c] of rolled) {
    c.sort((a, b) => b.string - a.string); const on = Math.min(...c.map(n => n.on));
    if (chords.get(t) === 'ras') { const from = c[0].string, to = c[c.length - 1].string; ['a', 'm', 'i'].forEach((f, k) => extra.push([f, { on: on + k * .045, end: on + k * .045 + .05, from, to, kind: 'flick' }])); c.forEach(n => out.push({ ...n, rh: '' })); }
    else { const together = Math.max(...c.map(n => n.on)) - on < .02; c.forEach((n, k) => out.push(together ? { ...n, on: n.on + Math.min(k * .03, (n.off - n.on) * .5) } : n)); }
  }
  for (const n of notes) {
    if (chords.has(n.t)) continue; let m = n;
    if (n.grace?.length) {
      const k = n.grace.length, g = n.grace.map((q, i) => ({ ...q, lh: q.lh ?? (q.fret ? clamp((n.lh || 1) + q.fret - n.fret, 1, 4) : 0), on: q.on ?? n.on - (k - i) * .07 })), one = g.every(q => q.string === n.string), turn = { i: 'm', m: 'i', a: 'm' }; let f = n.rh; const plucks = g.map(() => f = turn[f] ?? f).reverse();      // on other strings each is plucked, by fingers taking turns
      g.forEach((q, i) => out.push({ ...q, off: g[i + 1]?.on ?? n.on, rh: !one ? plucks[i] : i ? '' : n.rh, tech: one ? ['h'] : [] })); if (one) m = { ...n };
    }
    if (has(n, 'tr')) { const k = Math.max(2, Math.round((n.off - n.on) / TREMOLO)), c = ['a', 'm', 'i'], first = Math.max(0, c.indexOf(n.rh)); for (let i = 0; i < k; i++) { const on = n.on + (n.off - n.on) * i / k; extra.push([c[(first + i) % 3], { on, end: on, from: n.string, to: n.string }]); } m = { ...n, rh: '' }; }
    out.push(m);
  }
  return [out.sort((a, b) => a.on - b.on), extra];
}

/* ---------- the strokes of a pick ---------- */
const PAUSE = .75, STRUM = .27;                                     // after a pause this long the hand starts again with a downstroke; chords with more time than STRUM between them all go down
/** Alternate picking: down and up take turns, whatever string comes next. Slurred and tapped notes get no stroke and don't change the turn.
    Each stroke: { on, till, low, high, down }, with the lowest and the highest string it crosses. `till` is when the last note of a rolled chord sounds. */
export function strokes(notes) {
  const [all, extra] = spell(notes), before = slurs(all), struck = all.filter(n => !silent(n, before)).map(n => ({ on: n.on, string: n.string })), out = [];
  for (const [, e] of extra) if (!e.kind) struck.push({ on: e.on, string: e.from });      // every note of a tremolo
  for (const n of struck.sort((a, b) => a.on - b.on || b.string - a.string)) {
    const s = out[out.length - 1]; if (s && n.on - s.till < .045) { s.low = Math.max(s.low, n.string); s.high = Math.min(s.high, n.string); s.till = n.on; s.last = n.string; } else out.push({ on: n.on, till: n.on, low: n.string, high: n.string, first: n.string, last: n.string });
  }
  out.forEach((s, i) => {
    const p = out[i - 1], gap = p ? s.on - p.on : 9;
    s.down = s.till - s.on > .012 && s.first !== s.last ? s.first > s.last : !p || gap > PAUSE || s.low > s.high && gap > STRUM || !p.down;      // a rolled chord goes the way it is rolled
  });
  return out;
}

/* ---------- the guitar as something the hands cannot pass through ---------- */
function solid(wid, nut, shape) {                                   // for every half centimetre along the body: between which edges it lies, on the bass side and on the treble side
  const { outline, back, hole } = shape.body, xs = outline.map(p => p[0]), from = Math.min(...xs), to = Math.max(...xs), rows = [];
  for (let x = from; x <= to + .5; x += .5) {
    const at = clamp(x, from + .01, to - .01), ys = []; outline.forEach((q, i) => { const p = outline[(i || outline.length) - 1]; if (p[0] < at !== q[0] < at) ys.push(p[1] + (q[1] - p[1]) * (at - p[0]) / (q[0] - p[0])); });
    rows.push([1, -1].map(k => { const l = ys.map(y => y * k).filter(y => y > 0).sort((a, b) => a - b); return !l.length ? [9, 0] : l.length % 2 ? [-1, l[l.length - 1]] : [l[0], l[l.length - 1]]; }));
  }
  return { ...shape, wid, nut, from, to, back, hole, rows };
}
export function inside(p, S) {                                      // how deep a point lies in the wood; negative outside
  let most = -9; const { x, y, z } = p, d = S.nut - x, side = Math.abs(y);
  if (x > S.from && x < S.to && z < 9 && z > -S.back - 9) {
    const [a, b] = S.rows[Math.round((x - S.from) * 2)][y < 0 ? 1 : 0]; let e = Math.min(b - side, side - a, -z, z + S.back, S.to - x, x - S.from); if (S.hole) { const h = Math.hypot(x - S.hole.x, y); if (h < S.hole.r) e = Math.min(e, h - S.hole.r); } most = e;
  }
  if (d > 0 && d < S.end) {
    most = Math.max(most, Math.min(S.wid(d) - side, BOARD - z, z + .3));
    if (d < S.neck.until && z < .1) { const a = S.neck.half(d), deep = S.neck.deep(d), n = Math.hypot(y / a, z / deep); most = Math.max(most, Math.min((1 - n) * Math.min(a, deep), BOARD - z)); }
  } else if (d <= 0 && d > -S.head.long) { const top = S.head.top(d); most = Math.max(most, Math.min(S.head.half - side, top - z, z - top + S.head.thick)); }
  return most;
}
function overlap(a, b, ax, air = 0) {                                       // how far finger a (towards the thumb) and finger b lie in one another, measured across the hand; more than their width when they cross
  let most = 0;
  for (const u of a) for (const v of b) { const dx = u.p.x - v.p.x, dy = u.p.y - v.p.y, dz = u.p.z - v.p.z, x = dx * ax.x + dy * ax.y + dz * ax.z, wide = (u.r + v.r) * .97 + air, rest = wide * wide - (dx * dx + dy * dy + dz * dz - x * x); if (rest > 0) most = Math.max(most, Math.sqrt(rest) - x); }
  return most;
}

/* ---------- both hands on the guitar ---------- */
const lift = (s, y) => .34 * Math.max(0, (s.a - y) * s.k, (y - s.b) * s.k) ** 2;      // the pick swings in an arc: it rises once it is past the strings of its stroke
export class Hands {
  constructor(group, geo) {
    this.g = new T.Group(); group.add(this.g); this.geo = geo; this.shapes = new Map();
    loadModel().then(M => { this.left = new Hand(this.g, M, 1, geo); this.right = new Hand(this.g, M, -1, geo); this.notes = null; geo.redraw(); }).catch(e => { console.error('The hands could not be loaded', e); });
  }

  /* --- what each finger has to do, worked out once for the whole piece --- */
  plan(given, hits) {
    this.notes = given; this.hits = hits; this.wood = solid(this.geo.wid, this.geo.X(0), this.geo.shape()); const [notes, extra] = spell(given); this.n = this.geo.strings(); this.L = [null, [], [], [], []]; this.R = { p: [], i: [], m: [], a: [] }; this.shapes.clear(); this.rightPose = this.rightWrist = this.home = this.pickPose = null; this.strokes = [];
    this.sway = []; const has = (n, k) => !!n?.tech?.includes(k), before = slurs(notes);      // slurs and slides lead to the next note on the same string
    for (const n of notes) if (has(n, 'v') && n.fret) this.sway.push(n);
    for (const n of notes) {
      const pre = before.get(n), sl = has(pre, 'sl'), slur = has(pre, 'h');
      if (n.fret && n.lh >= 1 && n.lh <= 4) {
        const row = this.L[n.lh], last = row[row.length - 1], tie = last && last.fret === n.fret, glide = sl && last && pre.lh === n.lh && last.to === n.string && last.fret === pre.fret && !tie;
        if (slur && pre.fret > n.fret && pre.lh) { const q = this.L[pre.lh].at(-1); if (q) q.pull = true; }
        if (tie && n.on < last.end - .03 && n.string !== last.to && n.lh === 1 || tie && Math.abs(n.on - last.on) < .06) { last.to = Math.max(last.to, n.string); last.from = Math.min(last.from, n.string); last.end = Math.max(last.end, n.off); }      // one finger on several strings: a barre
        else if (tie && last.to === n.string && last.from === n.string && n.on - last.end < .5) last.end = Math.max(n.off, last.end);          // the same spot again: stay down
        else { if (glide) last.glide = Math.max(last.on + .03, n.on - Math.min(.16, (n.on - last.on) * .4)); row.push({ on: n.on, end: has(n, 'nh') ? Math.min(n.off, n.on + .12) : n.off, fret: n.fret, to: n.string, from: n.string, light: has(n, 'nh'), slid: glide ? n.on - last.glide : 0 }); }
      }
      const row = this.R[n.rh]; if (!row || slur) continue; const last = row[row.length - 1];
      if (last && n.on - last.on < .05) { last.from = Math.max(last.from, n.string); last.to = Math.min(last.to, n.string); last.end = n.on; } else row.push({ on: n.on, end: n.on, from: n.string, to: n.string, rest: has(n, 'ap') });       // from the low to the high string: a stroke across
    }
    for (const [f, e] of extra) this.R[f].push(e); for (const row of Object.values(this.R)) row.sort((a, b) => a.on - b.on);
    for (const h of hits ?? []) {                                   // a knock on the soundboard goes to a finger that is free just then
      const f = ['a', 'm', 'p'].find(f => !this.R[f].some(e => Math.abs(e.on - h.on) < .13)); if (!f) continue; const row = this.R[f], i = this.at(row, h.on) + 1; row.splice(i, 0, { on: h.on, end: h.on + .025, from: f === 'p' ? this.n : 1, to: f === 'p' ? this.n : 1, kind: 'knock' });
    }
    if (this.wood.pick) this.swings(strokes(given));
    for (const row of Object.values(this.R)) row.forEach((e, i) => { if (!e.kind && e.from > e.to) e.end = Math.max(e.end, e.on + STROKE * (e.from - e.to)); if (row[i + 1]) e.end = Math.min(e.end, mix(e.on, row[i + 1].on, .5)); });
    const onsets = new Set();
    for (const row of this.L.slice(1)) row.forEach((p, i) => { const n = row[i + 1], far = n ? Math.abs(this.geo.FRET(n.fret) - this.geo.FRET(p.fret)) + Math.abs(n.to - p.to) : 0; p.end = p.glide ? n.on - 1e-4 : Math.max(p.on + .05, n ? Math.min(p.end, n.on - Math.min(.09 + far * .013, (n.on - p.on) * .55)) : p.end); onsets.add(p.on); });
    this.untangle(); this.stagger();
    this.keys = [...onsets].sort((a, b) => a - b).filter((t, i, a) => !i || t - a[i - 1] > .035).map(t => ({ t }));
    for (const k of this.keys) for (const row of this.L.slice(1)) { const p = row[this.at(row, k.t + .001)]; if (p?.slid && Math.abs(p.on - k.t) < .036) k.slid = p.slid; }
    this.waiting = this.keys.length; this.relax(given);
  }
  relax(notes) {                                                   // in small steps, so the page stays free, and first the part being played: where a grip is out of reach, a finger that has been down for a while lets go
    const K = this.keys, stop = performance.now() + 6; let i = Math.max(0, this.at(K, this.now ?? 0, 't') - 1);
    while (this.waiting > 0 && performance.now() < stop) { while (K[i % K.length].done) i++; this.ready(i % K.length); }
    if (this.waiting > 0) setTimeout(() => this.notes === notes && this.relax(notes), 12);
  }
  ready(i) { const k = this.keys[i]; if (k.done) return; k.done = true; this.waiting--; this.ease(k); this.leave(i); this.eased = this.waiting; }
  ease(key) {
    const bad = s => Math.max(s.miss, (s.wood - .1) * .8, (s.cross - .8) * .5); let s = this.shape(key);      // out of reach, or a finger through the fingerboard
    while (bad(s) > .12) {
      const old = this.grip(key).filter(([, p, w]) => w === 1 && p.on < key.t - .06 && !p.glide); let best;
      for (const [f, p] of old) { const e = p.end; p.end = key.t - .02; key.pose = null; const x = this.shape(key); p.end = e; if (!best || bad(x) < bad(best[1])) best = [p, x]; }
      if (!best || bad(best[1]) > bad(s) - .05) { key.pose = s; return; } best[0].end = key.t - .02; key.pose = s = best[1];
    }
  }
  leave(i) {                                                       // fingers let go when the hand sets off, they are not dragged along
    const a = this.keys[i - 1], b = this.keys[i]; if (!a || !b || b.slid) return; const A = this.shape(a), B = this.shape(b), far = A.p.distanceTo(B.p), gap = b.t - a.t; if (far < 1.2) return;
    const t = b.t - this.need(b, gap, far) * mix(.62, .82, clamp((3 - far) / 1.8, 0, 1)); for (const [, p, w] of this.grip(a)) if (w === 1 && !p.glide && p.end > t && p.end < b.t + .03) p.end = Math.max(p.on + .06, Math.min(p.end, t));
  }
  at(row, t, key = 'on') { let a = 0, b = row.length; while (a < b) { const m = (a + b) >> 1; row[m][key] <= t ? a = m + 1 : b = m; } return a - 1; }

  /* --- left hand --- */
  spot(p) {                                                        // where the fingertip presses
    const { X, FRET, strY } = this.geo, d = FRET(p.fret) - (p.back ?? Math.min(.9, (FRET(p.fret) - FRET(p.fret - 1)) * .3)); if (p.from !== p.to) return V(X(d), strY(p.to, d) + .75, BOARD + .5);
    if (p.light) return V(X(FRET(p.fret)), strY(p.to, FRET(p.fret)), this.geo.strZ(FRET(p.fret)) + .04);          // a harmonic: only touching, right over the fret
    return V(X(d), strY(p.to, d), BOARD + .1);
  }
  untangle() {                                                     // a lower finger cannot stay on a higher fret than the next one: the one that was there first lets go
    for (let f = 1; f < 4; f++) for (let e = f + 1; e <= 4; e++) for (const p of this.L[f]) for (let i = Math.max(0, this.at(this.L[e], p.on) - 1), q; (q = this.L[e][i]) && q.on < p.end + .22; i++) {
      if (q.end + .22 <= p.on || q.fret >= p.fret || p.glide || q.glide) continue; const [a, b] = p.on < q.on ? [p, q] : [q, p]; if (b.on - a.on > .08) a.end = Math.min(a.end, Math.max(a.on + .07, b.on - .22));      // early enough for the other to come past
    }
  }
  stagger() {                                                      // fingers that share a fret stand one behind the other, the first finger furthest from the fret
    const { FRET } = this.geo, near = (p, q) => q.fret === p.fret && q.from === q.to && q.on < p.end - .04 && q.end > p.on + .04;
    for (let f = 1; f <= 4; f++) for (const p of this.L[f]) {
      if (p.from !== p.to || p.light) continue; let below = 0, above = 0; for (let e = 1; e <= 4; e++) if (e !== f) for (let i = Math.max(0, this.at(this.L[e], p.on) - 1), q; (q = this.L[e][i]) && q.on < p.end; i++) if (near(p, q)) { e < f ? below++ : above++; break; }
      if (below + above) { const room = FRET(p.fret) - FRET(p.fret - 1); p.back = .45 + above * Math.min(1.15, (room - .75) / (below + above)); }
    }
  }
  grip(key) {                                                      // the fingers that are down at one moment and, counting less, those about to come
    const use = [];
    for (let f = 1; f <= 4; f++) { const row = this.L[f], i = this.at(row, key.t + .03), p = row[i], n = row[i + 1]; if (p && p.end > key.t + .01 && (p.end > key.t + .13 || p.on > key.t - .06)) use.push([f, p, 1]); else if (n && n.on < key.t + .35) use.push([f, n, .12]); else if (p && p.end > key.t - .1) use.push([f, p, .02]); }
    return use;
  }
  shape(key) {                                                     // the hand position for that moment
    if (key.pose) return key.pose; const use = this.grip(key), name = use.map(([f, p, w]) => [f, p.fret, p.from, p.to, w, (p.back ?? 0).toFixed(2)]).join('|'); let s = this.shapes.get(name); if (!s) this.shapes.set(name, s = this.search(use)); return key.pose = s;
  }
  search(use) {
    const { X, FRET, wid } = this.geo, H = this.left, base = clamp(use.reduce((a, [f, p, w]) => a + (p.fret - f + 1) * w, 0) / (use.reduce((a, u) => a + u[2], 0) || 1), 1, this.wood.frets), low = Math.max(...use.map(u => u[1].to), 1), bar = use.some(u => u[1].from !== u[1].to && u[2] === 1);
    const mid = X(FRET(base + 1)) + .2, w = wid(FRET(base)), q0 = facing(V(1, 0, 0), V(0, .5, .87)), block = clamp(inside(V(mid - 4, -w - 3.2, -1.8), this.wood) / 1.5, 0, 1), /* where the body is in the way, the hand comes over the top */ start = [mid, -w - 7.2 + (low - 3.5) * .22 + .6 * block, mix(-6.9, 1.5, block), -.8 * block, 0, 0], tip = V(), k = V(), ax = V(), mm = new T.Matrix4(), goals = use.map(([f, p, wt]) => ({ F: H.fingers[FINGERS[f]], f, wt, bar: p.from !== p.to, to: this.spot(p) }));
    const cost = x => {
      const { p, q } = pose(x, q0); let e = 0; mm.compose(p, q, V(1, 1, 1)); const inv = mm.clone().invert();
      for (const g of goals) {
        const s = H.reach(g.F, g.bar ? g.F.tips.pad : g.F.tips.press, tip.copy(g.to).applyMatrix4(inv)); const far = s.off * s.off; e += g.wt * ((g.wt < 1 ? far / (1 + far) : far) * 60 + s.side * s.side * 5 + (g.bar ? 3 * Math.max(0, s.c - .25) ** 2 : 1.4 * (s.c - .95) ** 2 + .9 * (s.knuckle - .55) ** 2 + 6 * Math.max(0, .45 - s.c) ** 2));
        if (g.wt === 1) for (const q of H.parts(g.F, s, mm)) { const o = Math.max(0, inside(q.p, this.wood) + q.r - (g.bar ? .35 : .12)); e += 22 * Math.min(o, .5) * (2 * o - Math.min(o, .5)); }
      }
      for (let i = 0; i < goals.length; i++) for (let j = i + 1; j < goals.length; j++) if (goals[i].wt === 1 && goals[j].wt === 1 && goals[j].f - goals[i].f < 3) { const o = Math.max(0, overlap(goals[i].F.parts, goals[j].F.parts, ax.setFromMatrixColumn(mm, 0)) - .1); e += 14 * Math.min(o, .7) * (2 * o - Math.min(o, .7)); }
      for (const q of H.palm) { const o = Math.max(0, inside(tip.copy(q).applyMatrix4(mm), this.wood) + .15); e += 30 * o * o; }
      for (let f = 1; f <= 4; f++) { k.setFromMatrixPosition(H.fingers[FINGERS[f]].base).applyMatrix4(mm); const over = k.y + w + 1.15; if (over > 0) e += over * over * 14 * clamp((2.6 - k.z) / .7, 0, 1); if (k.z > 3.2) e += (k.z - 3.2) ** 2 * 2; const o = Math.max(0, inside(k, this.wood) + .7); e += 16 * o * o; }       // knuckles stay beside the neck
      return e + .05 * (x[0] - start[0]) ** 2 + .07 * (x[1] - start[1]) ** 2 + .07 * (x[2] - start[2]) ** 2 + 2.2 * (x[3] - start[3]) ** 2 + 3 * x[4] ** 2 + 3 * x[5] ** 2;
    };
    const miss = x => { const { p, q } = pose(x, q0), inv = new T.Matrix4().compose(p, q, V(1, 1, 1)).invert(); return Math.max(0, ...goals.filter(g => g.wt === 1).map(g => H.reach(g.F, g.bar ? g.F.tips.pad : g.F.tips.press, tip.copy(g.to).applyMatrix4(inv)).off)); };
    const wood = x => { const { p, q } = pose(x, q0), m = new T.Matrix4().compose(p, q, V(1, 1, 1)), inv = m.clone().invert(); let o = 0; for (const g of goals) if (g.wt === 1) for (const u of H.parts(g.F, H.reach(g.F, g.bar ? g.F.tips.pad : g.F.tips.press, tip.copy(g.to).applyMatrix4(inv)), m)) o = Math.max(o, inside(u.p, this.wood) + u.r - .35); for (let f = 1; f <= 4; f++) o = Math.max(o, inside(k.setFromMatrixPosition(H.fingers[FINGERS[f]].base).applyMatrix4(m), this.wood) + .3); for (const q of H.palm) o = Math.max(o, inside(k.copy(q).applyMatrix4(m), this.wood)); return o; };
    const touch = x => { wood(x); const { q } = pose(x, q0); ax.set(1, 0, 0).applyQuaternion(q); let o = 0; for (const a of goals) for (const b of goals) if (a.wt === 1 && b.wt === 1 && a.f < b.f) o = Math.max(o, overlap(a.F.parts, b.F.parts, ax)); return o; };
    let x = settle(cost, start, [.8, .8, .8, .12, .12, .12], 60), m = miss(x), z = wood(x), least = cost(x);
    if (z > .12 || m > .08 || touch(x) > .5) for (const [dy, dz, a, b] of [[.6, 2.4, -.45, 0], ...(start[0] < this.wood.to + 6 ? [[.5, 6, -.7, 0], [1.5, 7.5, -1, .2]] : []), [-1.4, 3, .1, 0], [-.4, 2.6, -.2, .3], [-.4, 2.6, -.2, -.3]]) { const y = settle(cost, [start[0], start[1] + dy, start[2] + dz, a, 0, b], [.8, .8, .8, .12, .12, .12], 60), n = cost(y); if (n < least) { x = y; least = n; m = miss(y); z = wood(y); if (z < .12 && m < .08) break; } }      // a finger would go through the fingerboard: try from higher up
    for (const [dx, dy, dz, a, b] of m > .08 ? [[0, -1.6, 1, .25, 0], [2, 0, 0, 0, .25], [-2, 0, 0, 0, -.25], [0, 1, -1.5, -.3, 0]] : []) { const y = settle(cost, [start[0] + dx, start[1] + dy, start[2] + dz, start[3] + a, 0, b], [.8, .8, .8, .12, .12, .12], 60), n = miss(y); if (cost(y) < cost(x)) { x = y; m = n; z = wood(y); } }
    return { ...pose(x, q0), base, bar, miss: m, wood: z, cross: touch(x), rest: this.loose(pose(x, q0), goals, w), thumb: this.behind(pose(x, q0)) };
  }
  behind({ p, q }) {                                               // the thumb: its pad on the back of the neck, the rest of it outside the wood
    const H = this.left, F = H.fingers.thumb, m = new T.Matrix4().compose(p, q, V(1, 1, 1)), back = this.wood.neck.deep(clamp(this.wood.nut - p.x, 0, 27.5));
    const cost = ([c, side, knuckle]) => {
      const s = { c, side, knuckle }, t = H.tipAt(F, s, F.tips.pad).applyMatrix4(m); let e = 9 * (inside(t, this.wood) + .4) ** 2 + .35 * (t.y + .3) ** 2 + .1 * (t.x - p.x - 1.6) ** 2 + 1.2 * (c - .3) ** 2 + .8 * side * side + .3 * (knuckle - .3) ** 2;
      if (t.z > -back * .4) e += 6 * (t.z + back * .4) ** 2; for (const u of H.parts(F, s, m)) { const o = Math.max(0, inside(u.p, this.wood) + u.r + .15); e += 14 * o * o; }
      return e + 40 * (Math.max(0, Math.abs(side) - .75) ** 2 + Math.max(0, -.1 - c) ** 2 + Math.max(0, c - 1.4) ** 2 + Math.max(0, -.9 - knuckle) ** 2 + Math.max(0, knuckle - 1.2) ** 2);
    }; let best, low = 1e9; for (const x0 of [[.3, 0, .4], [.2, .5, -.4], [.2, -.5, -.6]]) { const x = settle(cost, x0, [.2, .2, .2], 50), e = cost(x); if (e < low) { low = e; best = x; } } return best;
  }
  loose({ p, q }, goals, w) {                                      // how the fingers with nothing to do hang: curled like the busy ones, next to each other, clear of the strings
    const H = this.left, m = new T.Matrix4().compose(p, q, V(1, 1, 1)), inv = m.clone().invert(), busy = goals.filter(g => g.wt === 1 && !g.bar).map(g => H.reach(g.F, g.F.tips.press, g.to.clone().applyMatrix4(inv)));
    const mean = (k, a, b, d) => busy.length ? clamp(busy.reduce((t, s) => t + s[k], 0) / busy.length, a, b) : d, c0 = mean('c', .7, 1.05, .85), k0 = mean('knuckle', .15, .7, .45);
    const ax = V(1, 0, 0).applyQuaternion(q), placed = []; for (const g of goals) if (g.wt === 1) { H.parts(g.F, H.reach(g.F, g.bar ? g.F.tips.pad : g.F.tips.press, g.to.clone().applyMatrix4(inv)), m); placed[g.f] = g.F; }
    const rest = [null], sides = [0, -.04, 0, .02, .04], todo = [2, 3, 1, 4].filter(f => !placed[f]).concat([1, 2, 3, 4].filter(f => placed[f]));      // first those with nothing to do, each keeping clear of the ones that are down and of those already placed
    for (const f of todo) {
      const F = H.fingers[FINGERS[f]], side = sides[f], busy = placed[f], near = busy ? [] : [1, 2, 3, 4].filter(e => e !== f && placed[e] && Math.abs(e - f) < 3);
      const x = settle(([c, s, k]) => {
        const j = { c, side: s, knuckle: k }, t = H.tipAt(F, j).applyMatrix4(m), low = Math.max(0, BOARD + 1.1 - t.z) * flow((t.y + w + 1) / .8), parts = H.parts(F, j, m); let e = 1.5 * (c - c0) ** 2 + 1.5 * (k - k0) ** 2 + 5 * (s - side) ** 2 + 12 * low * low + 40 * Math.max(0, -.3 - k) ** 2 + 40 * Math.max(0, .3 - c) ** 2 + 60 * Math.max(0, Math.abs(s) - .5) ** 2;
        for (const u of parts) e += 14 * Math.max(0, inside(u.p, this.wood) + u.r + .05) ** 2; for (const n of near) e += 14 * (n < f ? overlap(placed[n].parts, parts, ax, .4) : overlap(parts, placed[n].parts, ax, .4)) ** 2; return e;
      }, [c0, side, k0], [.15, .1, .15], 40);
      rest[f] = x; if (!busy) { H.parts(F, { c: x[0], side: x[1], knuckle: x[2] }, m); placed[f] = F; }
    }
    return rest;
  }
  need(b, gap, far) { return b.slid ? Math.min(gap, b.slid) : Math.min(gap * .95, clamp(.2 + .04 * far, .2, .6)); }        // how long the hand takes to get to the next place
  palmAt(t) {                                                      // the hand's place at one moment, straight from the positions worked out for the notes around it
    const K = this.keys; if (!K.length) return this.home ??= this.search([]);
    const i = this.at(K, t, 't'), a = K[Math.max(0, i)], b = K[Math.min(K.length - 1, i + 1)], A = this.shape(a), B = this.shape(b), gap = b.t - a.t, far = A.p.distanceTo(B.p), need = this.need(b, gap, far), soon = b.slid ? .01 : Math.min(.06, gap * .25), s = i < 0 || gap <= 0 ? 1 : flow((t - (b.t - need)) / Math.max(need - soon, .01));      // there just before the note
    const blend = (u, v) => u.map((x, k) => (Array.isArray(x) ? blend(x, v[k]) : mix(x, v[k], s))), P = { p: A.p.clone().lerp(B.p, s), q: A.q.clone().slerp(B.q, s), rest: blend(A.rest, B.rest), thumb: blend(A.thumb, B.thumb), lift: Math.sin(Math.PI * s) * clamp((far - 2.5) / 5, 0, 1) }; return P;
  }
  tight(i) { const K = this.keys, k = K[i]; return k ? k.tight ??= clamp((Math.min(i ? k.t - K[i - 1].t : 9, K[i + 1] ? K[i + 1].t - k.t : 9) - .06) / .16, .25, 1) : 1; }      // little time around a note: less rounding, or the finger would miss it
  palm(t) {                                                        // the same with the corners rounded: an arm has weight and does not stop dead
    const taps = [[0, .34], [-.03, .22], [.03, .22], [-.06, .11], [.06, .11]], i = this.at(this.keys, t, 't'), ka = this.keys[i], kb = this.keys[i + 1], wide = ka && kb ? mix(this.tight(i), this.tight(i + 1), (t - ka.t) / Math.max(.001, kb.t - ka.t)) : 1, all = taps.map(([d, w]) => [this.palmAt(t + d * wide), w]), P = { p: V(), q: new T.Quaternion(0, 0, 0, 0), lift: 0 }, add = (u, v, w) => v.map((x, k) => (Array.isArray(x) ? add(u?.[k] ?? [], x, w) : (u?.[k] ?? 0) + x * w)), q0 = all[0][0].q;
    for (const [A, w] of all) { P.p.addScaledVector(A.p, w); const g = A.q.dot(q0) < 0 ? -w : w; P.q.set(P.q.x + A.q.x * g, P.q.y + A.q.y * g, P.q.z + A.q.z * g, P.q.w + A.q.w * g); P.rest = add(P.rest, A.rest, w); P.thumb = add(P.thumb, A.thumb, w); P.lift += (A.lift ?? 0) * w; }
    P.q.normalize(); P.p.y -= .55 * P.lift; P.p.z += .15 * P.lift; let x = 0; for (const [d, w] of [[-.34, .15], [-.17, .22], [0, .26], [.17, .22], [.34, .15]]) x += this.palmAt(t + d).p.x * w; { const over = flow((P.p.z + 5) / 7); P.elbow = V(15.7 + .45 * x + 4 * over, -34, -15 + 17 * over); } return P;      // the elbow follows later and less than the hand, and comes forward when the hand is over the body
  }
  hold(t) {                                                        // where the hand is at one moment, with everything that acts on it
    const H = this.left, P = this.palm(t);
    for (const n of this.sway) if (t > n.on && t < n.off) P.p.x += Math.sin((t - n.on) * 35) * .24 * flow((t - n.on - .1) / .25) * flow((n.off - t) / .12);      // vibrato: the hand rocks along the string around the planted finger
    P.p.y += Math.sin(t * 1.3) * .03; { const i = this.at(this.keys, t, 't'), a = i < 0 ? 9 : t - this.keys[i].t; if (a < .3) P.p.z -= .06 * Math.sin(Math.PI * Math.min(1, a / .3)); }      // the weight of a press
    const mm = new T.Matrix4(), tip = V(), at = V();
    for (let i = 0; i < 4; i++) {                                  // on the way from one place to the next the palm goes around the neck and the body, never through
      mm.compose(P.p, P.q, V(1, 1, 1)); let most = .02, way; for (const c of H.palm) { tip.copy(c).applyMatrix4(mm); const o = inside(tip, this.wood) + .1; if (o > most) { most = o; way = tip.clone(); } } if (!way) break;
      const o = inside(way, this.wood), n = V(...[0, 1, 2].map(k => { at.copy(way).setComponent(k, way.getComponent(k) + .05); return o - inside(at, this.wood); })); if (n.length() < 1e-4) n.set(0, -1, 0); P.p.addScaledVector(n.normalize(), most);
    }
    return P;
  }
  beside(p, t) {                                                   // a place on the neck as the hand sees it at one moment, so a moving finger travels with the hand
    const v = this.eased, k = t.toFixed(3); let c = p.seen ??= {}; if (c.v !== v) c = p.seen = { v }; if (!c[k]) { const P = this.hold(t); c[k] = this.spot(p).applyMatrix4(new T.Matrix4().compose(P.p, P.q, V(1, 1, 1)).invert()); } return c[k].clone();
  }
  leftHand(t) {
    const H = this.left, P = this.hold(t); for (const k of this.keys.slice(this.at(this.keys, t, 't') + 1, this.at(this.keys, t, 't') + 4)) this.shape(k);      // what comes next is worked out before it is needed
    H.place(P.p, P.q, P.elbow);
    const joints = [], free = [];
    for (let f = 1; f <= 4; f++) {
      free[f] = 0; const F = H.fingers[FINGERS[f]], row = this.L[f], i = this.at(row, t), p = row[i], n = row[i + 1], bar = p && p.from !== p.to, idle = this.idle(H, F, [P.rest[f][0] + .05 * Math.sin(t * .83 + f * 2.1), P.rest[f][1], P.rest[f][2] + .035 * Math.sin(t * .61 + f * 1.3)], n && [n, .5 * flow((t - n.on + .7) / .5)]); let to, tab = F.tips.press, flat = 0;
      if (p && t <= p.end) { to = this.spot(p); flat = bar ? 1 : 0; if (p.glide && t > p.glide) to.lerp(this.spot(n), flow((t - p.glide) / (n.on - p.glide))); }      // a slide stays on the string
      else {
        const t0 = p ? p.end : -9, t1 = n ? n.on - .012 : 1e9, gap = t1 - t0, from = p && t < t0 + .45 ? this.beside(p, t0).applyMatrix4(H.wrist) : idle, goal = n && t > t1 - .45 ? this.beside(n, t1).applyMatrix4(H.wrist) : idle;
        if (gap < .4) { const s = flow((t - t0) / gap), far = from.distanceTo(goal); to = from.clone().lerp(goal, s); free[f] = Math.sin(Math.PI * s) * .6; to.z += Math.sin(Math.PI * s) * clamp(.3 + far * .16, .3, 1.1); flat = mix(bar ? 1 : 0, n && n.from !== n.to ? 1 : 0, s); }
        else {                                                     // time to spare: lift, wait relaxed above the strings, then come down from above
          const up = flow((t - t0) / .2), down = flow((t - (t1 - .2)) / .2), above = goal.clone(); above.z += .9 * (1 - down); free[f] = up * (1 - down); to = from.clone().lerp(idle, up).lerp(above, down); to.z += Math.sin(Math.PI * up) * .35; flat = (bar ? 1 - up : 0) + (n && n.from !== n.to ? down : 0);
        }
      }
      if (p?.pull && t > p.end && t < p.end + .16) to.y -= Math.sin(Math.PI * (t - p.end) / .16) * .45;                                       // a pull-off plucks the string on its way out
      const g = V().copy(to).applyMatrix4(H.inv); let s = H.reach(F, tab, g); if (flat > 0) { const r = H.reach(F, F.tips.pad, g); s = { c: mix(s.c, r.c, flat), side: mix(s.side, r.side, flat), knuckle: mix(s.knuckle, r.knuckle, flat), off: 0 }; } joints[f] = s;
    }
    this.spread(H, joints, free);
    for (let f = 1; f <= 4; f++) { const F = H.fingers[FINGERS[f]]; const k = Math.min(1, free[f] * 6), s = joints[f]; { const o = H.clear(F, s, H.wrist, this.wood, mix(-.7, -.05, k), mix(.07, 2, k)); joints[f] = o; } H.bend(F, joints[f]); }
    H.bend(H.fingers.thumb, H.clear(H.fingers.thumb, { c: P.thumb[0], side: P.thumb[1], knuckle: P.thumb[2] }, H.wrist, this.wood, .15)); H.done();
  }
  spread(H, joints, free) {                                        // fingers lying in one another's way: the one that is free moves aside, and lifts where there is no room
    const F = f => H.fingers[FINGERS[f]], ax = V().setFromMatrixColumn(H.wrist, 0), k = free.map(x => Math.min(1, x * 3)); for (let f = 1; f <= 4; f++) H.parts(F(f), joints[f], H.wrist);
    const move = (f, by, up) => { const s = joints[f]; joints[f] = { ...s, side: clamp(s.side + by, -.5, .5), knuckle: Math.max(Math.min(s.knuckle, -.8), s.knuckle - up) }; H.parts(F(f), joints[f], H.wrist); };
    for (let turn = 0; turn < 10; turn++) for (const [a, b] of [[2, 3], [1, 2], [3, 4], [1, 3], [2, 4]]) {
      const sum = k[a] + k[b]; if (sum <= 0) continue; const o = overlap(F(a).parts, F(b).parts, ax, .35); if (o < .02) continue; const share = Math.max(1, sum), up = turn > 2 ? Math.min(o, 1) * .1 : 0;
      if (k[a] > 0) move(a, -k[a] / share * o / 7, k[a] / share * up); if (k[b] > 0) move(b, k[b] / share * o / 7, k[b] / share * up);
    }
  }
  idle(H, F, [c, side, knuckle], near) {                           // a finger with nothing to do, leaning a little towards its next note
    const p = H.tipAt(F, { c, side, knuckle }).applyMatrix4(H.wrist); if (near && near[1] > 0) { const s = this.beside(near[0], near[0].on - .012).applyMatrix4(H.wrist); s.z = Math.max(p.z, BOARD + 1.2); p.lerp(s, near[1] * clamp((7 - s.distanceTo(p)) / 3, 0, 1)); } return p;
  }

  /* --- right hand --- */
  rightHand(t) {
    const { X, strY, strZ } = this.geo, H = this.right, far = this.wood.shift || 0, D = { p: 46.6 + far, i: 49.6 + far, m: 50.5 + far, a: 51.4 + far }, name = { p: 'thumb', i: 'index', m: 'middle', a: 'ring' }, N = this.n, homeS = { p: Math.min(N, 5), i: 3, m: 2, a: 1 }, y = (s, f) => strY(s, D[f]), z = f => strZ(D[f]);
    if (!this.rightPose) {
      const q0 = facing(V(-1, .1, 0), V(.3, -.93, -.2)), start = [X(54.5 + far), 11.6, 6.6, 0, 0, 0], goals = Object.keys(D).map(f => ({ F: H.fingers[name[f]], f, to: V(X(D[f]), y(homeS[f], f), z(f)) })), tip = V(); goals[0].to.x += .3;
      const cost = x => { const { p, q } = pose(x, q0), inv = new T.Matrix4().compose(p, q, V(1, 1, 1)).invert(); let e = 0; for (const g of goals) { const s = H.reach(g.F, g.F.tips.pluck, tip.copy(g.to).applyMatrix4(inv)); e += s.off ** 2 * 60 + s.side ** 2 * (g.f === 'p' ? .6 : 5) + (g.f === 'p' ? .8 * (s.c - .45) ** 2 + 3 * Math.max(0, .2 - s.c) ** 2 : 2 * (s.c - .8) ** 2 + 1.4 * (s.knuckle - .75) ** 2); } return e + .06 * ((x[0] - start[0]) ** 2 + (x[1] - start[1]) ** 2) + .1 * (x[2] - start[2]) ** 2 + 2 * (x[3] ** 2 + x[4] ** 2 + x[5] ** 2); };
      this.rightPose = pose(settle(cost, start, [.8, .8, .8, .12, .12, .12], 60), q0);
    }
    let sum = 0, w = .6, kick = 0, roll = 0; const pull = {};                                    // the hand drifts towards the strings in use and gives a little with every stroke
    for (const f of ['i', 'm', 'a']) { const row = this.R[f]; for (let i = Math.max(0, this.at(row, t - 1)); i < row.length && row[i].on < t + 1; i++) { const p = row[i], g = Math.exp(-(((p.on - t) / .38) ** 2)); sum += g * (y(p.to, f) - y(homeS[f], f)); w += g; } }
    for (const f in D) { const row = this.R[f], p = row[this.at(row, t)]; if (p) { const a = t - p.on; if (a < .4) { const e = Math.sin(Math.min(1, a / .09) * Math.PI / 2) * Math.exp(-a * 9); pull[f] = e; kick += e * (f === 'p' ? -.6 : 1); if (f === 'p') roll += e; } } }
    let over = 0; for (let row = this.R.p, i = Math.max(0, this.at(row, t - .4)); i < row.length && row[i].on < t + .4; i++) if (row[i].to < 4 && !row[i].kind) over = Math.min(over, (y(row[i].to, 'p') - y(4, 'p')) * (row[i].from > 3 ? .5 : 1) * flow(1.25 - Math.abs(t - row[i].on) / .2));      // the thumb alone does not reach the high strings: the whole hand comes along
    let dip = 0; for (const f in D) for (const p of this.R[f].slice(Math.max(0, this.at(this.R[f], t - .3)), this.at(this.R[f], t + .3) + 1)) if (p.kind === 'knock') dip = Math.max(dip, flow(1 - Math.abs(t - p.on - .012) / .16));      // the hand drops with a knock
    const P = this.rightPose, at = P.p.clone().add(V(0, -1.1 * dip, -1.1 * dip)).add(V(0, sum / w * .6 + over + kick * .05, kick * .07 + Math.sin(t * 1.1) * .03)), turn = P.q.clone().premultiply(Q().setFromAxisAngle(XA, -kick * .014)).multiply(Q().setFromAxisAngle(YA, roll * .03));      // a thumb stroke turns the forearm a little
    const along = { i: pull.m, m: (pull.i ?? 0) * .6 + (pull.a ?? 0), a: pull.m };
    H.place(at, turn, V(-37, 27, 6.5));
    const T0 = H.fingers.thumb, root = V().setFromMatrixPosition(T0.base).applyMatrix4(this.rightWrist ??= new T.Matrix4().compose(P.p, P.q, V(1, 1, 1))), long = T0.tips.pluck.find(q => q.c > .3).l;      // the thumb keeps its length: it meets a nearer string further along
    const thumbX = s => clamp(root.x + Math.sqrt(Math.max(1, long ** 2 - (y(s, 'p') - root.y) ** 2 - (z('p') - root.z) ** 2)), X(D.p) - 2.5, X(D.p) + 2.5);
    let ring;
    for (const f in D) {
      const F = H.fingers[name[f]], row = this.R[f], i = this.at(row, t), p = row[i], n = row[i + 1], th = f === 'p', out = th ? 1 : -1, x = s => th ? thumbX(s) : X(D[f]), hover = s => V(x(s), y(s, f) + out * (th ? .3 : .5), z(f) + (th ? .4 : .5)), touch = s => V(x(s), y(s, f) + out * .07, z(f) + .02);
      const last = hover(p ? p.to : homeS[f]), wait = !n ? last : last.lerp(hover(n.from), p && n.on - p.end < 1.2 ? 1 : flow((t - n.on + .8) / .5)); let to;
      const start = e => e.kind === 'knock' ? V(x(e.to), y(e.to, f) + out * 1.5, .06) : e.kind === 'flick' ? V(x(), y(e.from, f) + .9, z(f) + .45) : touch(e.from), finish = e => e.kind === 'flick' ? V(x() - .1, y(e.to, f) - 1, z(f) + .25) : start(e);
      const lead = n ? Math.min(.12, (n.on - (p ? p.end : -9)) * .35) : 0, land = n ? flow((t - (n.on - lead * 1.7)) / (lead * 1.1)) : 0; let curl = 0;                                          // the finger is on its string just before it sounds
      if (p && t < p.end) to = p.kind ? start(p).lerp(finish(p), (t - p.on) / (p.end - p.on)) : touch(mix(p.from, p.to, (t - p.on) / (p.end - p.on))); 
      else {
        to = wait; if (along[f]) to.add(V(0, .3, .12).multiplyScalar(along[f]));      // neighbouring fingers are tied together and give a little
        if (p) {                                                   // through the string, into the hand, and back over it
          const a = t - p.end, room = n ? n.on - lead * 1.7 - p.end : 9, go = clamp(room * .4, .03, .085), ret = clamp(room - go, .03, .26), past = p.kind ? finish(p).add(V(0, 0, p.kind === 'knock' ? 1.1 : .5)) : th ? V(x(p.to) - .4, y(p.to, f) - .55, z(f) + .45) : V(x() - .1, y(p.to, f) + 1.35, z(f) + .75);
          curl = a < go ? a / go : 1 - flow((a - go) / ret); if (p.rest && p.to - out >= 1 && p.to - out <= N) {       // rest stroke: straight through, and a short rest on the neighbouring string
            const on2 = V(x(p.to), y(p.to - out, f) + out * .16, z(f) + .06), stay = Math.min(.14, room * .35); curl *= .3; if (a < go) to = touch(p.to).lerp(on2, 1 - (1 - a / go) ** 2); else if (a < go + stay) to = on2; else if (a < go + stay + ret) { const s = flow((a - go - stay) / Math.min(ret, Math.max(.03, room - go - stay))); to = on2.lerp(wait, s); to.z += Math.sin(Math.PI * s) * .35; }
          } else if (a < go) to = (p.kind ? finish(p) : touch(p.to)).lerp(past, 1 - (1 - a / go) ** 2); else if (a < go + ret) { const s = flow((a - go) / ret); to = past.lerp(wait, s); to.z += Math.sin(Math.PI * s) * .35; }
        }
        if (land > 0) to = to.clone().lerp(start(n), land);
      }
      const s = H.reach(F, F.tips.pluck, to.applyMatrix4(H.inv), th ? .32 + .22 * curl : undefined); H.bend(F, s); if (f === 'a') ring = s;      // the thumb swings from its root and bends only a little
    }
    H.bend(H.fingers.pinky, { c: .8 + .3 * (ring.c - .9), side: .06, knuckle: .34 + .4 * (ring.knuckle - .45) }); H.done();          // the little finger stays loosely curled beside its neighbour and goes along with it a little
  }

  /* --- a hand with a pick, for the guitar --- */
  swings(S) {                                                      // where every stroke starts and stops, and when: slow ones swing further, fast ones only just cross the string
    const { strY } = this.geo, d = 51 + (this.wood.shift || 0); this.strokes = S;
    S.forEach((s, i) => {
      const before = i ? s.on - S[i - 1].till : 9, after = S[i + 1] ? S[i + 1].on - s.till : 9, k = s.down ? -1 : 1, a = strY(s.down ? s.low : s.high, d), b = strY(s.down ? s.high : s.low, d), wide = s.low - s.high;      // a downstroke goes from the low strings to the high ones
      s.mid = strY((s.low + s.high) / 2, d); s.start = a - k * mix(.3, .42, clamp((before - .1) / .3, 0, 1)); s.stop = b + k * mix(.3, wide ? 1.5 : .95, clamp((after - .12) / .4, 0, 1)); s.k = k; s.a = a; s.b = b;
    });
    S.forEach((s, i) => {                                          // time to finish a stroke and to begin the next one; the further apart their strings, the more is kept for the way between them
      const wide = s.low - s.high, n = S[i + 1], room = n ? (n.on - s.till) * (1 - clamp(.06 + Math.abs(n.start - s.stop) * .15, .06, .62)) : 9; if (!i) s.from = s.on - .05;
      s.to = s.till + Math.min(.075 + wide * .016, room * .55); if (n) n.from = n.on - Math.min(.05, room * .45);
    });
  }
  pickHand(t) {                                                    // the grip on the pick is found once; after that the hand moves in one piece, so that the pick's tip is always where it should be
    const { X, strY, strZ } = this.geo, d = 51 + (this.wood.shift || 0), H = this.right, x0 = X(d), z = strZ(d), S = this.strokes; let G = this.pickPose;
    if (!G) {                                                      // worked out in the hand's own space: fingers along +y, palm towards -z, thumb side at -x
      const one = new T.Matrix4(), Th = H.fingers.thumb, bends = { index: { c: 1.2, side: .05, knuckle: .85 }, middle: { c: 1.55, side: .02, knuckle: .88 }, ring: { c: 1.6, side: 0, knuckle: .94 }, pinky: { c: 1.5, side: -.04, knuckle: .98 } };
      const [,,, joint, end] = H.parts(H.fingers.index, bends.index, one), hold = joint.p.clone().lerp(end.p, .5).add(V(-.92, 0, 0));      // on the thumb side of the curled index finger's last part
      bends.thumb = H.reach(Th, Th.tips.pad, hold.clone().add(V(-.06, 0, 0)));
      const down = V(0, .5, -1).normalize(), wide = V().crossVectors(V(1, 0, 0), down).normalize(), turn = Q().setFromRotationMatrix(new T.Matrix4().makeBasis(wide, V().crossVectors(down.clone().negate(), wide), down.clone().negate()));      // the pick lies flat between the two, its tip towards the strings
      const y = V(.82, -.55, -.04), thumb = V(.5, .78, .31), q = facing(thumb.negate(), y);
      G = this.pickPose = { q, bends, tip: hold.addScaledVector(down, 1.95), turn };
      if (!this.pick) { const sh = new T.Shape(); sh.moveTo(0, 0); sh.quadraticCurveTo(.95, .9, 1.2, 2); sh.quadraticCurveTo(1.05, 2.7, 0, 2.7); sh.quadraticCurveTo(-1.05, 2.7, -1.2, 2); sh.quadraticCurveTo(-.95, .9, 0, 0); this.pick = new T.Mesh(new T.ShapeGeometry(sh, 10).rotateX(Math.PI / 2), new T.MeshStandardMaterial({ color: '#0fa392', roughness: .35, side: T.DoubleSide })); this.g.add(this.pick); }
    }
    let i = this.at(S, t, 'from'); const p = S[i], n = S[i + 1]; let Y, mid, up;
    if (p && t < p.to) { const s = (t - p.from) / (p.to - p.from); mid = p.mid; Y = mix(p.start, p.stop, p.low > p.high ? flow(s) * .35 + s * .65 : flow(s)); up = lift(p, Y); }
    else {                                                         // on the way to the next stroke: over the strings in between, and resting a little higher when there is time
      const a = p ?? n, t0 = p ? p.to : -9, t1 = n ? n.from : 1e9, y0 = p ? p.stop : n?.start ?? 0, y1 = n ? n.start : y0, go = Math.min(t1 - t0, .16 + Math.abs(y1 - y0) * .05), s = n ? flow((t - t1 + go) / go) : 0, wait = Math.min(1, Math.max(0, (t1 - t0 - .35) / .5));
      Y = mix(y0, y1, s); mid = a ? mix((p ?? n).mid, (n ?? p).mid, s) : 0; up = (a ? mix(lift(p ?? n, y0), lift(n ?? p, y1), s) : 0) + Math.sin(Math.PI * s) * clamp((Math.abs(y1 - y0) - .25) * .45, 0, .7) + wait * .55 * flow((t - t0) / .3) * (1 - s);
    }
    // the arm brings the hand to its strings and the wrist swings the pick across them, so the hand turns more than it travels
    const off = Y - mid, swing = 1.25 * Math.tanh(off / 1.25), arm = Y - swing, base = Q().setFromAxisAngle(ZA, arm * .05).multiply(Q().setFromAxisAngle(XA, arm * .006)).multiply(G.q), reach = G.tip.clone().applyQuaternion(base), by = swing / reach.x, q = Q().setFromAxisAngle(ZA, by).multiply(base);
    const at = V(x0 - reach.y * by, Y, z - .1 + up);
    H.place(at.clone().sub(G.tip.clone().applyQuaternion(q)), q, V(-39, 27, 4)); this.pick.visible = true; this.pick.position.copy(at); this.pick.quaternion.copy(q).multiply(G.turn);
    for (const f in G.bends) H.bend(H.fingers[f], G.bends[f]); H.done();
  }

  update(pos, S) {
    if (!this.left) return; this.now = pos; if (S.notes !== this.notes || S.hits !== this.hits || this.n !== this.geo.strings()) { this.plan(S.notes, S.hits); this.right.trim(this.wood.pick); } this.leftHand(pos); if (this.wood.pick) this.pickHand(pos); else { if (this.pick) this.pick.visible = false; this.rightHand(pos); }
  }
}
