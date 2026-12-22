'use strict';
// A plucked nylon string: two slightly different vibrations of one string, each a delay loop that loses its high partials first.
// Tone, plucking position and attack are drawn into each note. Body and reverb are added live.
class Nylon {
  static RATE = 32000;
  static START = { tone: 50, place: 45, nail: 40, body: 50, reverb: 25, volume: 80 };
  static STYLES = {
    Natural: { tone: 50, place: 45, nail: 40, body: 50, reverb: 25 }, Warm: { tone: 22, place: 20, nail: 10, body: 65, reverb: 30 },
    Bright: { tone: 80, place: 65, nail: 80, body: 40, reverb: 20 }, 'Near the bridge': { tone: 70, place: 95, nail: 75, body: 30, reverb: 20 }, 'Dry room': { tone: 50, place: 45, nail: 45, body: 45, reverb: 0 },
  };
  constructor(ac, set) {
    this.ac = ac; this.set = { ...Nylon.START, ...set }; this.cache = new Map(); this.live = new Set(); this.str = {}; this.todo = [];
    const g = v => { const x = ac.createGain(); x.gain.value = v; return x; };
    this.in = g(.13); this.dry = g(1); this.bodyG = g(0); this.mix = g(1); this.revG = g(0); this.out = g(.8);
    const body = ac.createConvolver(), rev = ac.createConvolver(), lim = ac.createDynamicsCompressor(), low = ac.createBiquadFilter();
    body.normalize = rev.normalize = false; body.buffer = this.bodyIR(); rev.buffer = this.roomIR();
    lim.threshold.value = -6; lim.knee.value = 6; lim.ratio.value = 12; lim.attack.value = .002; lim.release.value = .12; low.type = 'highpass'; low.frequency.value = 55;
    this.in.connect(this.dry).connect(this.mix); this.in.connect(body).connect(this.bodyG).connect(this.mix);
    this.voices = Object.fromEntries(['melody', 'inner', 'bass'].map(v => { const x = g(1); x.connect(this.in); return [v, x]; }));      // one volume each, for mute and solo
    this.mix.connect(low); low.connect(this.out); low.connect(rev).connect(this.revG).connect(this.out); this.out.connect(lim).connect(ac.destination); this.live4();
  }
  live4() {
    const t = this.ac.currentTime, s = this.set, to = (p, v) => p.setTargetAtTime(v, t, .03);
    to(this.dry.gain, 1 - .45 * s.body / 100); to(this.bodyG.gain, 1.5 * s.body / 100); to(this.revG.gain, .9 * (s.reverb / 100) ** 1.4); to(this.out.gain, 1.1 * (s.volume / 100) ** 1.6);
  }
  change(k, v) { this.set[k] = v; if (['tone', 'place', 'nail'].includes(k)) this.cache.clear(); else this.live4(); }

  bodyIR() {                                                        // the air and wood resonances of a classical guitar body
    const R = this.ac.sampleRate, n = Math.floor(R * .3), b = this.ac.createBuffer(1, n, R), d = b.getChannelData(0); let s = 11; const r = () => (s = s * 16807 % 2147483647) / 2147483647;
    const modes = [[98, .055, 1], [188, .042, 1.15], [224, .035, .6], [276, .03, .55], [345, .026, .4], [402, .024, .5], [478, .02, .35], [560, .018, .35]];
    for (let f = 640; f < 5200; f *= 1.055 + r() * .05) modes.push([f, .016 * (640 / f) ** .5, .34 * (640 / f) ** .45 * (.5 + r())]);
    for (const [f, tau, a] of modes) { const w = 2 * Math.PI * f / R, p = r() * .8, k = Math.exp(-1 / (tau * R)); let e = a; for (let i = 0; i < n; i++) { d[i] += e * Math.sin(w * i + p * Math.min(1, i / 8)); e *= k; } }
    let q = 0; for (const x of d) q += x * x; q = 1 / Math.sqrt(q); for (let i = 0; i < n; i++) d[i] *= q; return b;
  }
  roomIR() {                                                        // a small wooden room
    const R = this.ac.sampleRate, n = Math.floor(R * 1.7), b = this.ac.createBuffer(2, n, R); let s = 29; const r = () => (s = s * 16807 % 2147483647) / 2147483647 * 2 - 1;
    for (let c = 0; c < 2; c++) {
      const d = b.getChannelData(c), pre = Math.floor(R * (.011 + c * .003)); let lp = 0, q = 0;
      for (let i = pre; i < n; i++) { const t = (i - pre) / R, k = .5 * Math.exp(-t * 2.4) + .06; lp += k * (r() - lp); d[i] = lp * Math.exp(-t * 5.2) * Math.min(1, t * 90 + .1); }
      for (const [ms, a] of [[13, .5], [19, .38], [27, .3], [36, .22]]) d[Math.floor(R * (ms + c * 2.3) / 1000)] += a * (c ? -1 : 1) * .12;
      for (const x of d) q += x * x; q = 1 / Math.sqrt(q); for (let i = 0; i < n; i++) d[i] *= q;
    }
    return b;
  }

  static draw(freq, string, fret, sec, s, soft) {                   // the samples of one note
    const R = Nylon.RATE, n = Math.ceil(sec * R), out = new Float32Array(n), T = R / freq, bass = string > 3;
    const beta = (.27 - .2 * s.place / 100) * Math.min(1.35, 2 ** (fret / 12));                            // plucking point as a share of the sounding length
    const ring = (soft ? .22 : 1) * (bass ? 7.5 : 4.6) * (110 / freq) ** .35 * (fret ? .85 : 1), hi = (soft ? .3 : 1) * (.16 + .75 * (s.tone / 100) ** 1.5) * (bass ? 1.05 : .9);   // seconds to die away: whole note, and 3 kHz
    const width = Math.max(3, R * (.00135 - .00108 * s.nail / 100) * (bass ? 1.25 : 1)), len = Math.max(2, beta * T);
    const m = Math.ceil(len + width) + 2, ex = new Float32Array(Math.max(m, Math.ceil(T) + 2)); let mean = 0;
    for (let i = 0; i < m; i++) { const a = Math.max(0, Math.min(1, i / width)), b = Math.max(0, Math.min(1, (i - len) / width)); ex[i] = (1 - Math.cos(Math.PI * a)) / 2 - (1 - Math.cos(Math.PI * b)) / 2; mean += ex[i]; }
    const P = Math.floor(T); for (let i = 0; i < P; i++) ex[i] -= mean / P;                                // a string has no standing offset
    let seed = string * 97 + fret * 13 + 5; const noise = () => (seed = seed * 16807 % 2147483647) / 2147483647 * 2 - 1;
    for (const [det, dec, amp] of [[1.00012, .42, .62], [.99988, 1, .38]]) {
      const f = freq * det, t = R / f, g = 10 ** (-3 / (f * ring * dec)), w = 2 * Math.PI * Math.min(3000, R * .4) / R;
      const want = Math.min(1, 10 ** (-3 / (f * Math.min(hi, ring * dec * .9))) / g), a1 = Math.min(.24, Math.max(0, (1 - want) / (2 * (1 - Math.cos(w))))), a0 = 1 - 2 * a1;
      let D = Math.floor(t - 1 - .4), fr = t - 1 - D; const w0 = 2 * Math.PI * f / R, ap = Math.sin((1 - fr) * w0 / 2) / Math.sin((1 + fr) * w0 / 2);      // tuned exactly at the note's own pitch
      const L = new Float32Array(D); let p = 0, x1 = 0, x2 = 0, u1 = 0, v1 = 0;
      for (let i = 0; i < n; i++) {
        const x = L[p], y = g * (a0 * x1 + a1 * (x + x2)); x2 = x1; x1 = x;
        const v = ap * y + u1 - ap * v1; u1 = y; v1 = v; const z = v + (i < ex.length ? ex[i] : 0); L[p] = z; if (++p === D) p = 0; out[i] += z * amp;
      }
    }
    const click = (.012 + .05 * s.nail / 100) * (bass ? 1.25 : 1); let lp = 0;                             // the finger or nail leaving the string
    for (let i = 0, k = Math.floor(R * .012); i < k && i < n; i++) { const q = noise(); lp += (.12 + .55 * s.nail / 100) * (q - lp); out[i] += lp * click * Math.exp(-i / (R * .0022)); }
    let e = 0, k = Math.min(n, Math.floor(R * .25)); for (let i = 0; i < k; i++) e += out[i] * out[i]; e = .16 / Math.sqrt(e / k + 1e-9);      // even loudness from string to string
    const fade = Math.min(n, Math.floor(R * .03)); for (let i = 0; i < n; i++) out[i] *= e * (i > n - fade ? (n - i) / fade : 1); return out;
  }
  buffer(n, cents, tuning) {
    const soft = (n.tech || []).some(x => x === 'x' || x === 'pm'), k = [n.string, n.fret, tuning[n.string - 1], cents, soft].join();
    let b = this.cache.get(k); if (b) return b;
    const need = this.need?.get(n.string + '/' + n.fret) || 3, f = 440 * 2 ** ((tuning[n.string - 1] + n.fret - 69) / 12 + cents / 1200), d = Nylon.draw(f, n.string, n.fret, Math.min(6, need), this.set, soft);
    b = this.ac.createBuffer(1, d.length, Nylon.RATE); b.copyToChannel(d, 0); this.cache.set(k, b); return b;
  }
  prepare(notes, cents, tuning) {                                   // draw every string and fret of the piece ahead of time, a little at once
    this.need = new Map(); const one = new Map();
    for (const n of notes) { const k = n.string + '/' + n.fret; this.need.set(k, Math.max(this.need.get(k) || 1, Math.min(3, n.off - n.on) * 2 + .4)); one.set(k, n); }
    this.todo = [...one.values()]; clearTimeout(this.timer);
    const step = () => { const t = performance.now(); while (this.todo.length && performance.now() - t < 7) this.buffer(this.todo.shift(), cents, tuning); if (this.todo.length) this.timer = setTimeout(step, 12); }; step();
  }
  pluck(when, n, len, cents, tuning) {
    const s = this.ac.createBufferSource(), g = this.ac.createGain(), level = { melody: 1, inner: .55, bass: .85 }[n.voice] || .7; s.buffer = this.buffer(n, cents, tuning);
    const short = (n.tech || []).includes('st') ? .5 : 1, end = when + Math.max(.08, len * short), old = this.str[n.string];
    if (old && old.end > when) { old.g.gain.cancelScheduledValues(when); old.g.gain.setTargetAtTime(0, when, .006); try { old.s.stop(when + .06); } catch {} }     // a string sounds one note at a time
    g.gain.setValueAtTime(level, when); g.gain.setTargetAtTime(0, end, .045); s.connect(g).connect(this.voices[n.voice] || this.in); s.start(when); s.stop(end + .4);
    const v = { s, g, end: end + .4 }; this.str[n.string] = v; this.live.add(v); s.onended = () => { this.live.delete(v); g.disconnect(); };
  }
  voice(v, on) { this.voices[v].gain.setTargetAtTime(on ? 1 : 0, this.ac.currentTime, .02); }
  hush() { const t = this.ac.currentTime; this.live.forEach(({ s, g }) => { g.gain.cancelScheduledValues(t); g.gain.setTargetAtTime(0, t, .02); try { s.stop(t + .15); } catch {} }); this.str = {}; }
}
if (typeof module !== 'undefined') module.exports = Nylon;
