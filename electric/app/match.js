'use strict';
/* Copies the tone of a recording: plays the same notes through the app's own instrument, pedals and amp, out of hearing, compares the result with the recording and moves the knobs until they are as alike as they get.
   It sets the pickup, the five instrument knobs, amp, speaker, drive or fuzz, equalizer, echo and reverb. Chorus, phaser, tremolo and other moving effects cannot be told apart reliably and are left out. */
const Match = (() => {
  const RATE = Electric.RATE, SIZE = 2048, HOP = 800, LEAD = .6, LONG = 6;
  const clamp = v => Math.max(0, Math.min(100, Math.round(v))), copy = x => JSON.parse(JSON.stringify(x));

  /* ---------- listening ---------- */
  const cos = new Float32Array(SIZE / 2), sin = new Float32Array(SIZE / 2), win = new Float32Array(SIZE), flip = new Uint16Array(SIZE), BITS = Math.log2(SIZE);
  for (let i = 0; i < SIZE / 2; i++) { cos[i] = Math.cos(2 * Math.PI * i / SIZE); sin[i] = -Math.sin(2 * Math.PI * i / SIZE); }
  for (let i = 0; i < SIZE; i++) { win[i] = .5 - .5 * Math.cos(2 * Math.PI * i / SIZE); let r = 0; for (let b = 0; b < BITS; b++) if (i >> b & 1) r |= 1 << BITS - 1 - b; flip[i] = r; }
  const re = new Float32Array(SIZE), im = new Float32Array(SIZE);
  function power(x, at, out) {
    for (let i = 0; i < SIZE; i++) { re[flip[i]] = (x[at + i] || 0) * win[i]; im[i] = 0; }
    for (let n = 2; n <= SIZE; n *= 2) { const h = n / 2, st = SIZE / n; for (let i = 0; i < SIZE; i += n) for (let j = 0; j < h; j++) { const c = cos[j * st], s = sin[j * st], a = i + j, b = a + h, p = re[b] * c - im[b] * s, q = re[b] * s + im[b] * c; re[b] = re[a] - p; im[b] = im[a] - q; re[a] += p; im[a] += q; } }
    for (let i = 0; i < SIZE / 2; i++) out[i] = re[i] * re[i] + im[i] * im[i];
  }
  const bandsFor = bass => { const lo = bass ? 38 : 75, hi = 9000, n = 26, e = Array.from({ length: n + 1 }, (_, i) => lo * (hi / lo) ** (i / n)); return e.slice(0, n).map((f, i) => { const a = Math.max(1, Math.round(f * SIZE / RATE)); return { a, b: Math.max(a + 1, Math.round(e[i + 1] * SIZE / RATE)), f: Math.sqrt(f * e[i + 1]) }; }); };
  /** What a sound is like: loudness of each band over time, its average colour, how much it swings, and how rough it is between the partials. */
  function listen(x, B) {
    const from = Math.floor(LEAD * RATE), T = Math.floor((x.length - from - SIZE) / HOP), n = B.length, spec = new Float32Array(SIZE / 2), E = new Float32Array(T * n), rough = new Float32Array(n), seen = new Float32Array(n), mean = new Float32Array(n); let all = 0;
    for (let t = 0; t < T; t++) {
      power(x, from + t * HOP, spec);
      B.forEach(({ a, b }, k) => { let s = 0, l = 0; for (let i = a; i < b; i++) { s += spec[i]; l += Math.log(spec[i] + 1e-12); } const m = s / (b - a); E[t * n + k] = m * (b - a); mean[k] += E[t * n + k]; all += E[t * n + k]; if (b - a > 7) { rough[k] += m * (l / (b - a) - Math.log(m + 1e-12)) * 4.343; seen[k] += m; } });
    }
    const dB = v => 10 * Math.log10(v + 1e-20), ref = dB(all / T), floor = -62, L = new Float32Array(T * n), colour = Array.from(mean, v => Math.max(floor, dB(v / T) - ref)); for (let i = 0; i < E.length; i++) L[i] = Math.max(floor, dB(E[i]) - ref);
    const swing = B.map((_, k) => { const v = Float32Array.from({ length: T }, (_, t) => L[t * n + k]).sort(); return [v[Math.floor(T * .15)], v[Math.floor(T * .5)], v[Math.floor(T * .9)]].map(q => q - colour[k]); });
    return { T, n, L, colour, swing, rough: Array.from(rough, (r, k) => seen[k] ? r / seen[k] : null), ref };
  }
  function weights(want) { return want.colour.map(c => .25 + Math.max(0, Math.min(1, (c + 55) / 35))); }      // bands that hardly sound in the recording count little
  function compare(want, got, W) {
    const sum = W.reduce((a, b) => a + b), d = want.colour.map((c, k) => got.colour[k] - c), shift = d.reduce((a, x, k) => a + x * W[k], 0) / sum; let colour = 0, swing = 0, rough = 0, time = 0;
    d.forEach((x, k) => { colour += Math.abs(x - shift) * W[k]; swing += want.swing[k].reduce((a, q, i) => a + Math.abs(q - got.swing[k][i]), 0) / 3 * W[k]; if (want.rough[k] !== null) rough += Math.abs(want.rough[k] - got.rough[k]) * W[k]; });
    for (let t = 0; t < want.T; t++) for (let k = 0; k < want.n; k++) time += Math.min(20, Math.abs(want.L[t * want.n + k] - want.colour[k] - got.L[t * want.n + k] + got.colour[k])) * W[k];
    return { total: (colour + .7 * swing + 1 * rough + .5 * time / want.T) / sum, colour: colour / sum, swing: swing / sum, rough: rough / sum, time: time / want.T / sum, d: d.map(x => x - shift) };
  }

  /* ---------- the recording ---------- */
  /** Reads only the seconds it needs from a 16-bit WAV file. */
  async function wav(url) {
    const get = async (a, b) => { const r = await fetch(url, { headers: { Range: `bytes=${a}-${b}` } }); if (!r.ok) throw Error('The recording could not be read.'); return r.arrayBuffer(); }, v = new DataView(await get(0, 8191)); let at = 12, f = null;
    const id = o => String.fromCharCode(v.getUint8(o), v.getUint8(o + 1), v.getUint8(o + 2), v.getUint8(o + 3)); if (id(0) !== 'RIFF') return whole(url);
    while (at + 8 < v.byteLength) { const k = id(at), n = v.getUint32(at + 4, true); if (k === 'fmt ') f = { kind: v.getUint16(at + 8, true), ch: v.getUint16(at + 10, true), rate: v.getUint32(at + 12, true), bits: v.getUint16(at + 22, true) }; if (k === 'data') { at += 8; if (!f || f.bits !== 16) return whole(url); const step = f.ch * 2; return { rate: f.rate, read: async (from, sec) => { const a = at + Math.floor(from * f.rate) * step, i = new Int16Array((await get(a, a + Math.floor(sec * f.rate) * step - 1)).slice(0)), o = new Float32Array(Math.floor(i.length / f.ch)); for (let k = 0; k < o.length; k++) { let s = 0; for (let c = 0; c < f.ch; c++) s += i[k * f.ch + c]; o[k] = s / f.ch / 32768; } return o; } }; } at += 8 + n + n % 2; }
    return whole(url);
  }
  async function whole(url) { const b = await new OfflineAudioContext(1, 1, RATE).decodeAudioData(await (await fetch(url)).arrayBuffer()), x = b.getChannelData(0); return { rate: RATE, read: async (from, sec) => x.slice(Math.floor(from * RATE), Math.floor((from + sec) * RATE)) }; }
  async function at32(x, rate) { if (rate === RATE) return x; const n = Math.round(x.length * RATE / rate), c = new OfflineAudioContext(1, n, RATE), b = c.createBuffer(1, x.length, rate), s = c.createBufferSource(); b.copyToChannel(x, 0); s.buffer = b; s.connect(c.destination); s.start(); return (await c.startRendering()).getChannelData(0); }
  /** The few seconds with the most different notes and the widest range, away from the very start and end. */
  function passage(notes) {
    const N = [...notes].sort((a, b) => a.on - b.on), end = N[N.length - 1].on; let best = null;
    for (let t = Math.max(0, N[0].on - .1); t <= Math.max(N[0].on, end - LONG); t += .5) { const g = N.filter(n => n.on >= t && n.on < t + LONG), p = g.map(n => n.pitch); if (!g.length) continue; const s = Math.min(g.length, 45) + 2 * new Set(p).size + .4 * (Math.max(...p) - Math.min(...p)) - 1.5 * g.filter(n => (n.flags || []).some(f => f.kind === 'pitch')).length; if (!best || s > best[0]) best = [s, t]; }
    return Math.max(0, best[1] - LEAD);
  }

  /* ---------- playing ---------- */
  const amp = s => s.chain.find(b => b.type === 'amp'), box = (s, type) => s.chain.find(b => b.type === type);
  const KEYS = ['pickup', 'spot', 'place', 'nail'];
  class Player {
    constructor(notes, from, open, cents) { this.from = from; this.open = open; this.cents = cents; this.notes = Electric.link(notes.filter(n => n.off > from + .05 && n.on < from + LEAD + LONG).map(n => ({ ...n, tech: n.tech || [] }))); this.kept = new Map(); }
    async play(s) {
      const c = new OfflineAudioContext(1, Math.floor((LEAD + LONG) * RATE), RATE), e = new Electric(c, s), k = KEYS.map(x => s[x]).join(); let bufs = this.kept.get(k); if (!bufs) { bufs = new Map(); if (this.kept.size > 5) this.kept.delete(this.kept.keys().next().value); this.kept.set(k, bufs); }
      e.cache = bufs; e.need = new Map(); this.notes.forEach(n => { const q = n.string + '/' + n.fret; e.need.set(q, Math.max(e.need.get(q) || 1, Math.min(5.5, (n.off - n.on) * 1.6 + .5))); });
      for (const n of this.notes) e.pluck(Math.max(.002, n.on - this.from), n, Math.min(8, n.off - Math.max(n.on, this.from)), this.cents, this.open);
      const x = (await c.startRendering()).getChannelData(0); e.chain.live.forEach(b => b.stop()); return x;
    }
  }

  /* ---------- turning the knobs ---------- */
  const SHELF = { bass: ['lowshelf', 110, 1, 12], treble: ['highshelf', 1900, 1, 12], pres: ['highshelf', 3400, 1, 7] };
  function curve(ctx, type, f, q, g, B) { const x = ctx.createBiquadFilter(), F = Float32Array.from(B, b => b.f), m = new Float32Array(F.length); x.type = type; x.frequency.value = f; x.Q.value = q; x.gain.value = g; x.getFrequencyResponse(F, m, new Float32Array(F.length)); return Array.from(m, v => 20 * Math.log10(v)); }
  /** Solves for the tone knobs that would take away the difference in colour d, a little cautiously. knobs: [[block, key, dB at full, curve for 1 dB]] */
  function solve(d, W, knobs, soft) {
    const n = knobs.length + 1, A = Array.from({ length: n }, () => new Float64Array(n + 1)), col = i => i < n - 1 ? knobs[i][3] : null;
    for (let k = 0; k < d.length; k++) for (let i = 0; i < n; i++) { const a = col(i) ? col(i)[k] : 1; for (let j = 0; j < n; j++) A[i][j] += W[k] * a * (col(j) ? col(j)[k] : 1); A[i][n] -= W[k] * a * d[k]; }
    knobs.forEach(([b, k, full], i) => { const now = (b.v[k] - 50) / 50 * full; A[i][i] += soft; A[i][n] -= soft * now * .5; });
    for (let i = 0; i < n; i++) { for (let r = i + 1; r < n; r++) { const f = A[r][i] / A[i][i]; for (let c = i; c <= n; c++) A[r][c] -= f * A[i][c]; } } const x = new Float64Array(n); for (let i = n - 1; i >= 0; i--) { let s = A[i][n]; for (let c = i + 1; c < n; c++) s -= A[i][c] * x[c]; x[i] = s / A[i][i]; }
    knobs.forEach(([b, k, full], i) => { b.v[k] = clamp(b.v[k] + x[i] / full * 50); });
  }
  function odd(s) {                                                   // of two sounds that match equally well, the one with ordinary settings wins
    let o = 0; for (const b of s.chain) if (b.type === 'amp') { if (!Rig.AMPS[b.model].flat) for (const k of ['bass', 'mid', 'treble', 'pres']) o += Math.max(0, Math.abs(b.v[k] - 50) - 25) / 25 * .05; } else o += { reverb: .02, eq: .12, delay: .12, drive: .08, fuzz: .1 }[b.type] || .05; return o;
  }

  /** opts: { notes, open, cents, family, url | samples, from, progress(0-1), stopped() }. Gives { sound, before, after, from }. */
  async function run({ notes, open, cents = 0, family, url, samples, from = passage(notes), progress = () => {}, stopped = () => false }) {
    if (!notes.length) throw Error('There are no notes to play.');
    const bass = family === 'bass', B = bandsFor(bass), src = samples ? null : await wav(url), x = samples || await at32(await src.read(from, LEAD + LONG), src.rate), want = listen(x, B), W = weights(want), pl = new Player(notes, from, open, cents), calc = new OfflineAudioContext(1, 1, RATE);
    if (want.ref < -75 || want.T < 60) throw Error('This part of the recording is too quiet or too short.');
    const make = (model, cab, gain, more = {}) => ({ ...Sound.start(family), pickup: bass ? 'split' : 'hum', spot: 55, place: 45, nail: bass ? 25 : 50, tone: 85, vol: 95, ...more, chain: [...(more.pre || []), Rig.make('amp', { gain, master: 40 }, { model, cab }), Rig.make('reverb', { size: 30, tone: 50, mix: 12 })] });
    let count = 0; const total = 170, seen = new Map();
    const key = s => JSON.stringify([s.pickup, ...Sound.KEYS.map(k => s[k]), s.chain.map(b => [b.type, b.model, b.cab, b.v])]);
    const judge = async s => { delete s.pre; const k = key(s); if (seen.has(k)) return seen.get(k); if (stopped()) throw Error('Stopped.'); const c = compare(want, listen(await pl.play(s), B), W), r = { s: copy(s), ...c, cost: c.total + odd(s) }; seen.set(k, r); progress(Math.min(.99, ++count / total)); await new Promise(q => setTimeout(q)); return r; };
    const tone = (r, soft = 6) => {                                    // the same sound with its tone knobs set to take away what is left over
      const s = copy(r.s), a = amp(s), m = Rig.AMPS[a.model], L = []; const e = box(s, 'eq');
      if (!m.flat) { for (const [k, [t, f, , full]] of Object.entries(SHELF)) L.push([a, k, full, curve(calc, t, f, 1, 1, B)]); L.push([a, 'mid', m.mid[2], curve(calc, 'peaking', m.mid[0], m.mid[1], 1, B)]); }
      if (e) { L.push([e, 'low', 15, curve(calc, 'lowshelf', 130, 1, 1, B)], [e, 'high', 15, curve(calc, 'highshelf', 2800, 1, 1, B)], [e, 'mid', 15, curve(calc, 'peaking', 250 * 10 ** (e.v.freq / 100), .9, 1, B)]); }
      if (L.length) solve(r.d, W, L, soft); return s;
    };
    const settle = async r => { const t = await judge(tone(r)); return t.cost < r.cost ? t : r; };
    const usual = await judge(Sound.start(family));

    // 1. which kind of rig
    const starts = bass ? [['btube', 'b410', 20], ['btube', 'b410', 55], ['btube', 'b810', 80], ['btube', 'b115', 30], ['bmodern', 'b410', 35], ['direct', 'none', 50], ['direct', 'b410', 50]] : [['clean', 'g212', 25], ['clean', 'g212', 60], ['chime', 'g212', 30], ['chime', 'g212', 65], ['crunch', 'g412', 25], ['crunch', 'g412', 60], ['lead', 'g412', 25], ['lead', 'g412', 65], ['direct', 'none', 50], ['direct', 'g212', 50]];
    let list = []; for (const [m, c, g] of starts) for (const [pickup, spot] of bass ? [['split', 45], ['jazz', 75]] : [['single', 35], ['hum', 75]]) list.push(await settle(await judge(make(m, c, g, { pickup, spot }))));
    if (bass) list.push(await settle(await judge(make('btube', 'b115', 30, { tone: 25, nail: 5, place: 20, spot: 20 }))));
    else list.push(await settle(await judge(make('chime', 'g412', 35, { pre: [Rig.make('fuzz', { fuzz: 60 })] }))));
    list.sort((a, b) => a.cost - b.cost); const kinds = []; for (const r of list) if (kinds.length < 3 && !kinds.some(q => amp(q.s).model === amp(r.s).model && Math.abs(amp(q.s).v.gain - amp(r.s).v.gain) < 20)) kinds.push(r);

    // 2. every knob in turn, with smaller and smaller steps
    const cabs = Object.keys(Rig.CABS).filter(c => [family, 'any'].includes(Rig.CABS[c].for)), picks = Object.keys(Electric.PICKUPS).filter(p => Electric.PICKUPS[p].for === family && p !== 'fretless');
    const polish = async (r, steps) => {
      for (const step of steps) for (const k of ['tone', 'gain', 'spot', 'mix', 'nail', 'mic', 'place', 'size']) {
        const spot = s => k === 'gain' || k === 'mic' ? amp(s).v : k === 'mix' || k === 'size' ? box(s, 'reverb').v : s, a = amp(r.s); if (k === 'gain' && Rig.AMPS[a.model].flat || k === 'mic' && !Rig.CABS[a.cab].top || k === 'size' && box(r.s, 'reverb').v.mix < 6) continue;
        for (const way of [1, -1]) { const s = copy(r.s), o = spot(s), v = clamp(o[k] + way * step * (k === 'mix' ? .7 : 1)); if (v === o[k]) continue; o[k] = v; const t = await judge(s); if (t.cost < r.cost) { r = t; break; } }
      }
      return settle(r);
    };
    const swap = async (r, L, put) => { for (const v of L) { const s = copy(r.s); if (put(s, v) === false) continue; const t = await settle(await judge(s)); if (t.cost < r.cost) r = t; } return r; };
    const near = []; for (const r of kinds) near.push(await polish(r, [22])); near.sort((a, b) => a.cost - b.cost); let r = near[0];
    r = await swap(r, picks, (s, p) => s.pickup === p ? false : void (s.pickup = p)); r = await swap(r, cabs, (s, c) => amp(s).cab === c ? false : void (amp(s).cab = c));
    const before = (s, b) => s.chain.splice(s.chain.findIndex(x => x.type === 'amp'), 0, b), after = (s, b) => s.chain.splice(s.chain.findIndex(x => x.type === 'amp') + 1, 0, b);
    if (!box(r.s, 'fuzz')) r = await swap(r, [[20, 60], [50, 60]], (s, [d, l]) => before(s, Rig.make('drive', { drive: d, level: l, ...(bass ? { blend: 70 } : {}) })));
    r = await swap(r, [40, 65], (s, f) => box(s, 'eq') ? false : void after(s, Rig.make('eq', { freq: f })));
    r = await polish(r, [12, 6]); const rv = box(r.s, 'reverb'); if (rv && rv.v.mix < 5) { const s = copy(r.s); s.chain = s.chain.filter(b => b.type !== 'reverb'); const t = await judge(s); if (t.cost < r.cost + .02) r = t; }

    // 3. as loud as the ready-made sound
    const loud = async s => { const x = await pl.play(s); let e = 0; for (const v of x) e += v * v; return 10 * Math.log10(e / x.length + 1e-12); }, a = amp(r.s), aim = await loud(Sound.start(family)); for (let i = 0; i < 2; i++) a.v.master = Math.max(8, clamp(a.v.master * 10 ** ((aim - await loud(r.s)) / 24)));
    progress(1); return { sound: { ...r.s, chain: Rig.clean(r.s.chain) }, before: usual.total, after: r.total, parts: r, from, count };
  }
  return { run, passage, _: { listen, compare, weights, bandsFor, Player, LEAD, LONG } };
})();
