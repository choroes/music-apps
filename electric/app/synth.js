'use strict';
/* A steel string over a magnetic pickup: two slightly different vibrations of one string, each a delay loop that loses its high partials first.
   Where the string is picked, how hard the pick is and where the pickup sits are drawn into each note. Pickup type, tone, volume and the whole rig run live. */
const Sound = {                                                      // what the player has set, one sound for guitar and one for bass, shared by both parts of the app
  KEYS: ['spot', 'place', 'nail', 'tone', 'vol'], family: 'guitar',
  start(f) { const p = Rig.PRESETS[f][f === 'bass' ? 'Fingers' : 'Crunch']; return { ...p, chain: Rig.clean(p.chain) }; },
  read() {
    let s = {}; try { s = JSON.parse(localStorage.getItem('rig') || '{}'); } catch {}
    this.all = { volume: Number.isFinite(s.volume) ? s.volume : 80, saved: { guitar: s.saved?.guitar || {}, bass: s.saved?.bass || {} } }; for (const f of ['guitar', 'bass']) this.all[f] = this.fit(s[f], f);
  },
  fit(x, f) { const d = this.start(f); if (!x) return d; const o = { ...d, chain: x.chain ? Rig.clean(x.chain) : d.chain }; for (const k of this.KEYS) if (Number.isFinite(x[k])) o[k] = Math.max(0, Math.min(100, x[k])); if (Electric.PICKUPS[x.pickup]?.for === f) o.pickup = x.pickup; return o; },
  get now() { return this.all[this.family]; },
  keep() { try { localStorage.setItem('rig', JSON.stringify(this.all)); } catch {} },
};
class Electric {
  static RATE = 32000;
  static PICKUPS = {                                                  // the peak every pickup has, and how wide a piece of string it hears
    single: { name: 'Single coil', for: 'guitar', f: 4600, q: 2.2, wide: 0, g: 1 }, hum: { name: 'Humbucker', for: 'guitar', f: 3000, q: 1.5, wide: 1.9, g: 1.35 },
    split: { name: 'Split coil', for: 'bass', f: 2700, q: 1.4, wide: .6, g: 1.1 }, jazz: { name: 'Single coil', for: 'bass', f: 4200, q: 1.8, wide: 0, g: 1 }, fretless: { name: 'Fretless', for: 'bass', f: 2300, q: 1.1, wide: .4, g: 1.1 },
  };
  constructor(ac, own = null) {                                     // own: a sound of its own instead of the one the player has set, for trying sounds out of hearing
    this.ac = ac; this.own = own; this.cache = new Map(); this.live = new Set(); this.str = {}; this.todo = []; if (!Sound.all) Sound.read(); this.family = Sound.family;
    const g = v => { const x = ac.createGain(); x.gain.value = v; return x; }, bq = (t, f, q) => { const x = ac.createBiquadFilter(); x.type = t; x.frequency.value = f; x.Q.value = q; return x; };
    this.in = g(.9); this.coil = bq('lowpass', 4000, 1); this.vol = g(1); this.chain = new Rig.Chain(ac, this.sound.chain); this.out = g(.8); const lim = ac.createDynamicsCompressor(), low = bq('highpass', 24, .6);
    lim.threshold.value = -5; lim.knee.value = 5; lim.ratio.value = 14; lim.attack.value = .002; lim.release.value = .12;
    this.voices = Object.fromEntries(['melody', 'inner', 'bass'].map(v => { const x = g(1); x.connect(this.in); return [v, x]; }));      // one volume each, for mute and solo
    this.in.connect(this.coil).connect(this.vol).connect(this.chain.in); this.chain.out.connect(low).connect(this.out).connect(lim).connect(ac.destination); this.set4(true);
  }
  get sound() { return this.own || Sound.now; }
  set4(now) {
    const t = this.ac.currentTime, s = this.sound, p = Electric.PICKUPS[s.pickup], to = (x, v) => now ? x.value = v : x.setTargetAtTime(v, t, .03), k = s.tone / 100;
    to(this.coil.frequency, p.f * (.13 + .87 * k ** 1.6)); to(this.coil.Q, (p.q * k + .5 * (1 - k)) * 2.5); to(this.vol.gain, p.g * (s.vol / 100) ** 1.8); to(this.out.gain, 1.25 * ((this.own ? 80 : Sound.all.volume) / 100) ** 1.6);
  }
  /** One of the instrument's own knobs has moved. */
  change(k) { if (['tone', 'vol', 'volume'].includes(k)) this.set4(); else { this.cache.clear(); this.set4(); } }
  /** Another instrument, sound or order of pedals. */
  reload() { this.cache.clear(); this.chain.load(this.sound.chain); this.set4(); }
  use(family) { if (family === this.family) return; this.family = Sound.family = family; this.hush(); this.reload(); }

  static draw(freq, open, fret, sec, s, kind) {                      // the samples of one note. kind: '' | 'pm' palm muted | 'x' dead
    const R = Electric.RATE, n = Math.ceil(sec * R), out = new Float32Array(n), T = R / freq, T0 = R / open, low = open < 60, scale = low ? 86.4 : 64.8, wound = open < 190;
    const cm = d => Math.min(T * .48, T0 * d / scale), at = cm(2.5 + (low ? 15 : 12) * (1 - s.place / 100)), hear = cm((low ? 7 : 4.2) + (low ? 12 : 12) * (1 - s.spot / 100)), p = Electric.PICKUPS[s.pickup], fl = s.pickup === 'fretless' && kind !== 'x';
    const ring = kind === 'x' ? .07 : kind === 'pm' ? .42 * (110 / freq) ** .3 : (low ? 11 : 9.5) * (110 / freq) ** .38 * (fret ? .9 : 1), hi = kind === 'x' ? .03 : kind === 'pm' ? .075 : (fl ? .5 : low ? 1.3 : 1.9) * (fret ? .85 : 1);
    const width = Math.max(2, R * (.0011 - .00098 * (s.nail / 100) ** .7) * (low ? 1.8 : 1)), m = Math.ceil(at + width) + 2, ex = new Float32Array(Math.max(m, Math.ceil(T) + 2)); let mean = 0;
    for (let i = 0; i < m; i++) { const a = Math.max(0, Math.min(1, i / width)), b = Math.max(0, Math.min(1, (i - at) / width)); ex[i] = (1 - Math.cos(Math.PI * a)) / 2 - (1 - Math.cos(Math.PI * b)) / 2; mean += ex[i]; }
    const P = Math.floor(T); for (let i = 0; i < P; i++) ex[i] -= mean / P;
    let seed = Math.round(open) * 97 + fret * 13 + 5; const noise = () => (seed = seed * 16807 % 2147483647) / 1073741823.5 - 1;
    const hard = s.nail / 100; let nz = 0; for (let i = 0; i < Math.min(ex.length, Math.floor(R * .004)); i++) { nz += (.2 + .6 * hard) * (noise() - nz); ex[i] += nz * (.05 + .22 * hard) * (wound ? 1.2 : .8) * Math.exp(-i / (R * .0012)); }      // the scrape of the pick, which the string then carries
    for (const [det, dec, amp] of [[1.0002, .55, .5], [.9998, 1, .5]]) {
      const f = freq * det, t = R / f, g = 10 ** (-3 / (f * ring * dec)), w = 2 * Math.PI * 3000 / R, want = Math.min(1, 10 ** (-3 / (f * Math.min(hi, ring * dec * .9))) / g), a1 = Math.min(.24, Math.max(0, (1 - want) / (2 * (1 - Math.cos(w))))), a0 = 1 - 2 * a1;
      let D = Math.floor(t - 1 - .4), fr = t - 1 - D; const w0 = 2 * Math.PI * f / R, ap = Math.sin((1 - fr) * w0 / 2) / Math.sin((1 + fr) * w0 / 2), L = new Float32Array(D); let q = 0, x1 = 0, x2 = 0, u1 = 0, v1 = 0;
      for (let i = 0; i < n; i++) { const x = L[q], y = g * (a0 * x1 + a1 * (x + x2)); x2 = x1; x1 = x; const v = ap * y + u1 - ap * v1; u1 = y; v1 = v; const z = v + (i < ex.length ? ex[i] : 0); L[q] = z; if (++q === D) q = 0; out[i] += z * amp; }
    }
    for (const d of [hear, ...(p.wide ? [cm(p.wide)] : [])]) { const k = Math.floor(d), f = d - k, sign = d === hear ? -1 : 1; for (let i = n - 1; i >= 0; i--) { const a = i > k ? out[i - k] * (1 - f) + out[i - k - 1] * f : i === k ? out[0] * (1 - f) : 0; out[i] = (out[i] + sign * a) / (sign > 0 ? 2 : 1); } }      // the pickup hears the wave pass and come back; a wide pickup averages over its two coils
    if (fl) { const w = 2 * Math.PI * 4.6 / R; let pos = 0; const src = out.slice(); for (let i = 0; i < n; i++) { pos = i + 5.5 * Math.min(1, i / (R * .35)) * (Math.sin(w * i) - 0) * (freq < 60 ? 1.6 : 1); const a = Math.max(0, Math.min(n - 2, Math.floor(pos))), b = Math.max(0, Math.min(1, pos - a)); out[i] = src[a] * (1 - b) + src[a + 1] * b; } }
    let e = 0; const k = Math.min(n, Math.floor(R * (kind === 'x' ? .04 : kind ? .12 : .25))); for (let i = 0; i < k; i++) e += out[i] * out[i]; e = (kind === 'x' ? .11 : .15) / Math.sqrt(e / k + 1e-9);      // even loudness from string to string
    let pk = 0; for (let i = 0; i < k; i++) pk = Math.max(pk, Math.abs(out[i])); e = Math.min(e, .85 / pk); const fade = Math.min(n, Math.floor(R * .03)); for (let i = 0; i < n; i++) out[i] *= e * (i > n - fade ? (n - i) / fade : 1); return out;
  }
  buffer(n, cents, tuning) {
    const kind = (n.tech || []).includes('x') ? 'x' : (n.tech || []).includes('pm') ? 'pm' : '', o = tuning[n.string - 1], k = [o, n.fret, cents, kind].join(); let b = this.cache.get(k); if (b) return b;
    const need = kind ? 1.2 : this.need?.get(n.string + '/' + n.fret) || 3, hz = p => 440 * 2 ** ((p - 69) / 12 + cents / 1200), d = Electric.draw(hz(o + n.fret), hz(o), n.fret, Math.min(6, need), this.sound, kind);
    b = this.ac.createBuffer(1, d.length, Electric.RATE); b.copyToChannel(d, 0); this.cache.set(k, b); return b;
  }
  prepare(notes, cents, tuning) {                                   // draw every string and fret of the piece ahead of time, a little at once
    this.need = new Map(); const one = new Map(); this.use(Inst.family(tuning));
    for (const n of notes) { const k = n.string + '/' + n.fret; this.need.set(k, Math.max(this.need.get(k) || 1, Math.min(5.5, (n.off - n.on) * 1.6 + .5))); one.set(k + ((n.tech || []).includes('x') ? 'x' : (n.tech || []).includes('pm') ? 'p' : ''), n); }
    this.todo = [...one.values()]; clearTimeout(this.timer);
    const step = () => { const t = performance.now(); while (this.todo.length && performance.now() - t < 7) this.buffer(this.todo.shift(), cents, tuning); if (this.todo.length) this.timer = setTimeout(step, 12); }; step();
  }
  static LEVEL = { melody: 1, inner: .85, bass: 1 };
  pluck(when, n, len, cents, tuning) {
    const s = this.ac.createBufferSource(), g = this.ac.createGain(), level = Electric.LEVEL[n.voice] || .9; s.buffer = this.buffer(n, cents, tuning);
    const short = (n.tech || []).includes('st') ? .5 : 1, end = when + Math.max(.06, len * short), old = this.str[n.string];
    if (old && old.end > when) { old.g.gain.cancelScheduledValues(when); old.g.gain.setTargetAtTime(0, when, .004); try { old.s.stop(when + .05); } catch {} }     // a string sounds one note at a time
    g.gain.setValueAtTime(level, when); g.gain.setTargetAtTime(0, end, .022); s.connect(g).connect(this.voices[n.voice] || this.in); s.start(when); s.stop(end + .4);
    this.shape(when, n, end - when, s.detune, g.gain, level); const v = { s, g, end: end + .4 }; this.str[n.string] = v; this.live.add(v); s.onended = () => { this.live.delete(v); g.disconnect(); };
  }
  /** Bends, vibrato, slides, hammer-ons and accents, done to the ringing string. n.soft: sounded by the left hand only. n.to: semitones to slide to the next note. */
  shape(when, n, len, tune, vol, level) {
    const k = n.tech || [], has = x => k.includes(x), end = when + len; if (!n.soft && !n.to && !k.length) return;
    if (n.soft || has('tp') || has('ac')) { const v = level * (n.soft ? .72 : 1) * (has('ac') ? 1.35 : 1); vol.cancelScheduledValues(when); if (n.soft || has('tp')) { vol.setValueAtTime(0, when); vol.linearRampToValueAtTime(v, when + .006); } else vol.setValueAtTime(v, when); vol.setTargetAtTime(0, Math.max(end, when + .02), .022); }
    const up = has('b') ? 200 : has('bh') ? 100 : 0, slide = n.to ? Math.min(.14, len * .4) : 0, t0 = up ? Math.min(.05, len * .15) : 0, rise = up ? Math.min(.16, len * .45) : 0, from = when + t0 + rise, sway = len - t0 - rise - slide - (up ? 0 : Math.min(.15, len * .25)), N = Math.max(2, Math.ceil((len - slide) * 90));
    if (up || has('v')) { const c = new Float32Array(N), span = len - slide, wob = has('v') && sway > .12; for (let i = 0; i < N; i++) { const t = i / (N - 1) * span, a = up ? Math.max(0, Math.min(1, (t - t0) / rise)) : 1; c[i] = up * a * a * (3 - 2 * a); const w = t - (span - sway); if (wob && w > 0) c[i] += (up ? 35 : 32) * (up ? Math.sin(2 * Math.PI * 5.2 * w) : 1 - Math.cos(2 * Math.PI * 5.2 * w)) * Math.min(1, w * 5) * (up ? 1 : .6); } tune.setValueCurveAtTime(c, when, span); }
    if (slide) { tune.setValueAtTime(up, end - slide + .002); tune.linearRampToValueAtTime(n.to * 100, end); }
  }
  /** Marks which notes are sounded by the left hand alone and where slides lead. For lists of { string, fret, on, off, tech }. */
  static link(notes) {
    const last = new Map(); for (const n of [...notes].sort((a, b) => a.on - b.on)) { delete n.soft; delete n.to; const p = last.get(n.string); if (p && n.on - p.off < .12 && n.on > p.on + .02) { if (p.tech.includes('sl')) p.to = n.fret - p.fret; else if (n.fret !== p.fret) n.soft = true; } if ((n.tech || []).some(x => x === 'h' || x === 'sl')) last.set(n.string, n); else last.delete(n.string); } return notes;
  }
  voice(v, on) { this.voices[v].gain.setTargetAtTime(on ? 1 : 0, this.ac.currentTime, .02); }
  hush() { const t = this.ac.currentTime; this.live.forEach(({ s, g }) => { g.gain.cancelScheduledValues(t); g.gain.setTargetAtTime(0, t, .02); try { s.stop(t + .15); } catch {} }); this.str = {}; }
}
/** A short phrase to judge a sound by: [string, fret, start, length, marks] in beats. */
Electric.LICKS = {
  guitar: [[6, 0, 0, .5, 'pm'], [6, 0, .5, .5, 'pm'], [5, 2, 1, 1], [6, 0, 1, 1], [4, 2, 1, 1], [6, 3, 2, .5], [5, 5, 2, .5], [6, 0, 2.5, .5, 'pm'], [6, 5, 3, 1], [5, 7, 3, 1], [3, 9, 4, .5], [2, 8, 4.5, .5], [2, 10, 5, 1], [1, 7, 6, .5], [2, 10, 6.5, .5], [6, 0, 7, 2.5], [5, 2, 7, 2.5], [4, 2, 7, 2.5], [3, 1, 7, 2.5], [2, 0, 7, 2.5], [1, 0, 7, 2.5]],
  bass: [[4, 0, 0, .75], [4, 0, 1, .25, 'x'], [4, 3, 1.25, .5], [3, 0, 2, .75], [3, 2, 3, .5], [2, 2, 3.5, .5], [4, 0, 4, .75], [2, 2, 5, .25], [2, 0, 5.5, .5], [3, 2, 6, .5], [3, 0, 6.5, .5], [4, 0, 7, 2]],
};
Electric.prototype.taste = function (tempo = 112) {
  this.hush(); const f = Sound.family, t = this.ac.currentTime + .1, b = 60 / tempo, tun = f === 'bass' ? Inst.TUNINGS.bass['Bass, 4 strings'] : Inst.TUNINGS.guitar.Standard; let end = 0;
  Electric.LICKS[f].forEach(([string, fret, at, len, tech]) => { this.pluck(t + at * b, { string, fret, voice: 'melody', tech: tech ? [tech] : [] }, len * b, 0, tun); end = Math.max(end, at + len); }); return end * b + .1;
};
