'use strict';
/* The rig: pedals, amp and speaker as Web Audio blocks in a row. A block is { id, type, on, v: { knob: 0-100 } }; the amp also has model, cab.
   The order of the row is the order of the sound. Nothing here is a copy of a particular product: all sounds are worked out from filters and clipping curves. */
const Rig = (() => {
  const R = 8, curves = new Map();                                    // clipping curves cover -R to R, because a WaveShaper itself only reads -1 to 1
  const curve = (name, f) => { let c = curves.get(name); if (!c) { const n = 8193; c = new Float32Array(n); const z = f(0); for (let i = 0; i < n; i++) c[i] = f((i / (n - 1) * 2 - 1) * R) - z; curves.set(name, c); } return c; };
  const CURVES = {
    soft: x => Math.tanh(x), tube: x => x > 0 ? 1 - Math.exp(-x) : -(1 - Math.exp(x * .8)) * .92, hard: x => Math.max(-1, Math.min(1, x * (1.5 - .5 * Math.min(1, x * x)))),
    fuzz: x => x > 0 ? Math.min(1, x * 1.2) : -Math.min(.62, -x * .9) - .05 * Math.tanh(-x), power: x => x / Math.pow(1 + Math.pow(Math.abs(x), 2.6), 1 / 2.6), abs: x => Math.abs(x),
  };
  const lin = (v, a, b) => a + (b - a) * v / 100, exp = (v, a, b) => a * Math.pow(b / a, v / 100), db = d => Math.pow(10, d / 20);

  /** Small helpers bound to one audio context. `put` sets a value at once while a block is being built and glides afterwards, so turning a knob never clicks. */
  function kit(ac) {
    const k = { ready: false, stops: [] };
    k.gain = v => { const x = ac.createGain(); x.gain.value = v; return x; };
    k.filter = (type, f, q = .707, g = 0) => { const x = ac.createBiquadFilter(); x.type = type; x.frequency.value = f; x.Q.value = q; x.gain.value = g; return x; };
    k.shape = name => { const pre = k.gain(1 / R), s = ac.createWaveShaper(); s.curve = curve(name, CURVES[name]); if (name !== 'abs') s.oversample = '2x'; pre.connect(s); return { in: pre, out: s }; };
    k.delay = (max, t) => { const x = ac.createDelay(max); x.delayTime.value = t; return x; };
    k.osc = (f, type = 'sine') => { const o = ac.createOscillator(); o.type = type; o.frequency.value = f; o.start(); k.stops.push(() => o.stop()); return o; };
    k.put = (p, v) => { if (k.ready) p.setTargetAtTime(v, ac.currentTime, .025); else p.value = v; };
    k.row = (...n) => { n.forEach((x, i) => { if (i) (n[i - 1].out || n[i - 1]).connect(x.in || x); }); return n[n.length - 1].out || n[n.length - 1]; };
    return k;
  }
  function room(ac, sec, dark) {                                        // an even, slightly darkening tail; the same every time
    const n = Math.floor(ac.sampleRate * Math.min(5, sec * 1.15)), b = ac.createBuffer(2, n, ac.sampleRate); let s = 77; const r = () => (s = s * 16807 % 2147483647) / 1073741823.5 - 1;
    for (let c = 0; c < 2; c++) { const d = b.getChannelData(c), pre = Math.floor(ac.sampleRate * (.012 + c * .004)); let lp = 0, q = 0; for (let i = pre; i < n; i++) { const t = (i - pre) / ac.sampleRate, a = dark * (.35 + .65 * Math.exp(-t * 2.2 / sec)); lp += a * (r() - lp); d[i] = lp * Math.exp(-6.9 * t / sec) * Math.min(1, t * 60 + .05); } for (const x of d) q += x * x; q = 1 / Math.sqrt(q || 1); for (let i = 0; i < n; i++) d[i] *= q; }
    return b;
  }

  /* ---------- pedals ----------  knobs: key: [name, start, how it reads] */
  const pc = v => v + '%', sgn = r => v => { const d = Math.round(lin(v, -r, r)); return (d > 0 ? '+' : '') + d + ' dB'; };
  const PEDALS = {
    comp: { name: 'Compressor', kind: 'dynamics', col: '#c9483f', tip: 'Evens out loud and soft notes and lets them ring longer', knobs: { sustain: ['Sustain', 50, pc], attack: ['Attack', 40, v => lin(v, 1, 40).toFixed(0) + ' ms'], level: ['Level', 50, pc] },
      make(k, ac) { const c = ac.createDynamicsCompressor(), g = k.gain(1); c.knee.value = 8; c.release.value = .18; c.connect(g); return { in: c, out: g, set: { sustain: (v, a) => { k.put(c.threshold, lin(v, -12, -46)); k.put(c.ratio, lin(v, 3, 12)); a.level(a.v.level, a); }, attack: v => k.put(c.attack, lin(v, .001, .04)), level: (v, a) => k.put(g.gain, db(lin(v, -14, 14) + lin(a.v.sustain, 2, 13))) } }; } },
    wah: { name: 'Touch wah', kind: 'filter', col: '#2f3336', tip: 'A wah that opens when you pick harder. With Touch at zero it stays where Position is', knobs: { place: ['Position', 30, pc], touch: ['Touch', 60, pc], peak: ['Peak', 50, pc] },
      make(k) { const i = k.gain(1), f = k.filter('bandpass', 500, 4), o = k.gain(1.6), a = k.shape('abs'), lp = k.filter('lowpass', 7, .5), d = k.gain(0), dry = k.gain(.12); k.row(i, f, o); i.connect(dry).connect(o); i.connect(a.in); k.row(a, lp, d); d.connect(f.detune); return { in: i, out: o, set: { place: v => k.put(f.frequency, exp(v, 320, 2100)), touch: v => k.put(d.gain, v * 1150), peak: v => { k.put(f.Q, exp(v, 1.6, 9)); k.put(o.gain, exp(v, 3.6, 7)); } } }; } },
    octave: { name: 'Octaver', kind: 'pitch', col: '#4d6b3c', tip: 'Adds a voice one octave below. Clearest on single notes', knobs: { sub: ['Octave', 60, pc], dry: ['Dry', 80, pc], tone: ['Tone', 45, pc] },
      make(k, ac) {                                                   // two read points drift slowly back through a short delay line and take turns
        const W = .09, i = k.gain(1), o = k.gain(1), sub = k.gain(0), dry = k.gain(1), lp = k.filter('lowpass', 900), n = Math.floor(ac.sampleRate * W * 2), ramp = ac.createBuffer(1, n, ac.sampleRate), win = ac.createBuffer(1, n, ac.sampleRate), r = ramp.getChannelData(0), w = win.getChannelData(0);
        for (let x = 0; x < n; x++) { r[x] = W * x / n; w[x] = Math.sin(Math.PI * x / n) ** 2; }
        i.connect(dry).connect(o); lp.connect(sub).connect(o); const pre = k.filter('lowpass', 1400); i.connect(pre);
        for (const off of [0, W]) { const d = k.delay(.2, .004), g = k.gain(0), a = ac.createBufferSource(), b = ac.createBufferSource(); a.buffer = ramp; b.buffer = win; a.loop = b.loop = true; a.connect(d.delayTime); b.connect(g.gain); pre.connect(d).connect(g).connect(lp); a.start(0, off); b.start(0, off); k.stops.push(() => { a.stop(); b.stop(); }); }
        return { in: i, out: o, set: { sub: v => k.put(sub.gain, v / 100 * 1.8), dry: v => k.put(dry.gain, v / 100), tone: v => k.put(lp.frequency, exp(v, 200, 3000)) } };
      } },
    boost: { name: 'Boost', kind: 'drive', col: '#e0a92e', tip: 'Makes everything louder, which also pushes the pedal or amp after it', knobs: { gain: ['Gain', 45, v => '+' + lin(v, 0, 20).toFixed(0) + ' dB'], cut: ['Low cut', 20, v => Math.round(exp(v, 30, 500)) + ' Hz'] },
      make(k) { const h = k.filter('highpass', 60), g = k.gain(1); h.connect(g); return { in: h, out: g, set: { gain: v => k.put(g.gain, db(lin(v, 0, 20))), cut: v => k.put(h.frequency, exp(v, 30, 500)) } }; } },
    drive: { name: 'Overdrive', kind: 'drive', col: '#3f9460', tip: 'Soft, warm breakup with a push in the middle', knobs: { drive: ['Drive', 45, pc], tone: ['Tone', 50, pc], level: ['Level', 55, pc], blend: ['Blend', 100, pc] },
      make(k) { const i = k.gain(1), h = k.filter('highpass', 420, .5), g = k.gain(4), s = k.shape('tube'), low = k.gain(.55), m = k.gain(1), t = k.filter('lowpass', 2200, .6), l = k.gain(1), dry = k.gain(0), o = k.gain(1); k.row(i, h, g, s, m, t, l, o); i.connect(low).connect(m); i.connect(dry).connect(o); return { in: i, out: o, set: { drive: (v, a) => { k.put(g.gain, exp(v, 1.6, 90)); a.level(a.v.level, a); }, tone: v => k.put(t.frequency, exp(v, 900, 6500)), level: (v, a) => k.put(l.gain, db(lin(v, -20, 14) - lin(a.v.drive, 0, 7)) * Math.min(1, a.v.blend / 60)), blend: (v, a) => { k.put(dry.gain, 1 - v / 100); a.level(a.v.level, a); } } }; } },
    dist: { name: 'Distortion', kind: 'drive', col: '#e0662b', tip: 'Harder and more cutting than an overdrive', knobs: { drive: ['Drive', 55, pc], tone: ['Tone', 50, pc], level: ['Level', 50, pc] },
      make(k) { const h = k.filter('highpass', 130, .6), g = k.gain(10), s = k.shape('hard'), t = k.filter('lowpass', 2600, .7), l = k.gain(1); k.row(h, g, s, t, l); return { in: h, out: l, set: { drive: v => k.put(g.gain, exp(v, 5, 320)), tone: v => k.put(t.frequency, exp(v, 1000, 8000)), level: v => k.put(l.gain, db(lin(v, -30, 2))) } }; } },
    fuzz: { name: 'Fuzz', kind: 'drive', col: '#7a4bb0', tip: 'Thick, buzzing and almost square. Turn the guitar down to clean it up', knobs: { fuzz: ['Fuzz', 70, pc], tone: ['Tone', 45, pc], level: ['Level', 50, pc] },
      make(k) { const h = k.filter('highpass', 45, .6), g = k.gain(60), s = k.shape('fuzz'), dc = k.filter('highpass', 30), sc = k.filter('peaking', 900, .8, -5), t = k.filter('lowpass', 2500, .8), l = k.gain(1); k.row(h, g, s, dc, sc, t, l); return { in: h, out: l, set: { fuzz: v => k.put(g.gain, exp(v, 12, 1400)), tone: v => { k.put(t.frequency, exp(v, 700, 7000)); k.put(sc.gain, lin(v, 0, -10)); }, level: v => k.put(l.gain, db(lin(v, -30, 2))) } }; } },
    eq: { name: 'Equalizer', kind: 'filter', col: '#4a5560', tip: 'Raises or lowers the lows, middles and highs', knobs: { low: ['Low', 50, sgn(15)], mid: ['Middle', 50, sgn(15)], freq: ['Mid pitch', 50, v => Math.round(exp(v, 250, 2500)) + ' Hz'], high: ['High', 50, sgn(15)] },
      make(k) { const a = k.filter('lowshelf', 130), b = k.filter('peaking', 790, .9), c = k.filter('highshelf', 2800); k.row(a, b, c); return { in: a, out: c, set: { low: v => k.put(a.gain, lin(v, -15, 15)), mid: v => k.put(b.gain, lin(v, -15, 15)), freq: v => k.put(b.frequency, exp(v, 250, 2500)), high: v => k.put(c.gain, lin(v, -15, 15)) } }; } },
    phaser: { name: 'Phaser', kind: 'mod', col: '#d98324', tip: 'A slow, hollow swirl', knobs: { rate: ['Rate', 30, v => exp(v, .08, 6).toFixed(1) + ' Hz'], depth: ['Depth', 65, pc], mix: ['Mix', 60, pc] },
      make(k) { const i = k.gain(1), o = k.gain(1), dry = k.gain(.7), wet = k.gain(.7), l = k.osc(.4), d = k.gain(1200), ap = [180, 340, 620, 1100, 1900, 3200].map(f => k.filter('allpass', f, .6)); l.connect(d); ap.forEach(a => d.connect(a.detune)); k.row(i, ...ap, wet, o); i.connect(dry).connect(o); return { in: i, out: o, set: { rate: v => k.put(l.frequency, exp(v, .08, 6)), depth: v => k.put(d.gain, v * 20), mix: v => { k.put(wet.gain, .75 * v / 100 * 1.15); k.put(dry.gain, 1 - .35 * v / 100); } } }; } },
    flanger: { name: 'Flanger', kind: 'mod', col: '#5f3f9c', tip: 'A metallic sweep, like a passing jet', knobs: { rate: ['Rate', 20, v => exp(v, .05, 5).toFixed(1) + ' Hz'], depth: ['Depth', 60, pc], back: ['Regen', 55, pc], mix: ['Mix', 55, pc] },
      make(k) { const i = k.gain(1), o = k.gain(1), d = k.delay(.03, .0052), fb = k.gain(0), wet = k.gain(.6), l = k.osc(.2), a = k.gain(.001); l.connect(a).connect(d.delayTime); i.connect(d); d.connect(fb).connect(d); d.connect(wet).connect(o); i.connect(o); return { in: i, out: o, set: { rate: v => k.put(l.frequency, exp(v, .05, 5)), depth: v => k.put(a.gain, v / 100 * .0021), back: v => k.put(fb.gain, v / 100 * .8), mix: v => { k.put(wet.gain, v / 100); k.put(o.gain, 1 / (1 + .45 * v / 100)); } } }; } },
    chorus: { name: 'Chorus', kind: 'mod', col: '#3b8fc4', tip: 'Sounds like two players at once, wide and shimmering', knobs: { rate: ['Rate', 30, v => exp(v, .15, 6).toFixed(1) + ' Hz'], depth: ['Depth', 45, pc], mix: ['Mix', 55, pc] },
      make(k, ac) { const i = k.gain(1), o = k.gain(1), m = ac.createChannelMerger(2), wet = k.gain(.6), dry = k.gain(.85), l = k.osc(.8), a = k.gain(.002), b = k.gain(-.002); l.connect(a); l.connect(b); [[.011, a, 0], [.0145, b, 1]].forEach(([t, g, c]) => { const d = k.delay(.05, t), mono = k.gain(1); mono.channelCount = 1; mono.channelCountMode = 'explicit'; g.connect(d.delayTime); i.connect(mono).connect(d).connect(m, 0, c); }); m.connect(wet).connect(o); i.connect(dry).connect(o); return { in: i, out: o, set: { rate: (v, s) => { k.put(l.frequency, exp(v, .15, 6)); s.depth(s.v.depth, s); }, depth: (v, s) => { const x = v / 100 * .004 / Math.max(1, exp(s.v.rate, .15, 6) / .9); k.put(a.gain, x); k.put(b.gain, -x); }, mix: v => { k.put(wet.gain, v / 100); k.put(dry.gain, 1 - .3 * v / 100); } } }; } },
    trem: { name: 'Tremolo', kind: 'mod', col: '#2f8f8a', tip: 'Swells louder and softer in a steady pulse', knobs: { rate: ['Rate', 50, v => exp(v, 1, 12).toFixed(1) + ' Hz'], depth: ['Depth', 55, pc] },
      make(k) { const g = k.gain(1), l = k.osc(5), d = k.gain(.2); l.connect(d).connect(g.gain); return { in: g, out: g, set: { rate: v => k.put(l.frequency, exp(v, 1, 12)), depth: v => { k.put(d.gain, v / 200); k.put(g.gain, 1 - v / 250); } } }; } },
    delay: { name: 'Delay', kind: 'space', col: '#2c5fa8', tip: 'Echoes', knobs: { time: ['Time', 45, v => Math.round(exp(v, 60, 1000)) + ' ms'], back: ['Repeats', 35, pc], tone: ['Tone', 50, pc], mix: ['Mix', 35, pc] },
      make(k) { const i = k.gain(1), o = k.gain(1), d = k.delay(1.5, .3), t = k.filter('lowpass', 2800, .5), h = k.filter('highpass', 110, .5), fb = k.gain(.3), wet = k.gain(.3); i.connect(o); k.row(i, d, t, h, wet, o); h.connect(fb).connect(d); return { in: i, out: o, set: { time: v => k.put(d.delayTime, exp(v, 60, 1000) / 1000), back: v => k.put(fb.gain, v / 100 * .92), tone: v => k.put(t.frequency, exp(v, 900, 9000)), mix: v => k.put(wet.gain, v / 100 * .95) } }; } },
    reverb: { name: 'Reverb', kind: 'space', col: '#8f97a0', tip: 'A room, hall or huge space around the sound', knobs: { size: ['Size', 40, v => exp(v, .5, 5).toFixed(1) + ' s'], tone: ['Tone', 50, pc], mix: ['Mix', 30, pc] },
      make(k, ac) { const i = k.gain(1), o = k.gain(1), c = ac.createConvolver(), t = k.filter('lowpass', 4000, .5), wet = k.gain(.3); let later; c.normalize = false; i.connect(o); k.row(i, c, t, wet, o); k.stops.push(() => clearTimeout(later)); return { in: i, out: o, set: { size: v => { const go = () => { c.buffer = room(ac, exp(v, .5, 5), .75); }; clearTimeout(later); if (k.ready) later = setTimeout(go, 180); else go(); }, tone: v => k.put(t.frequency, exp(v, 1000, 12000)), mix: v => k.put(wet.gain, (v / 100) ** 1.3 * 1.5) } }; } },
  };

  /* ---------- amps ----------
     hp: low cut before the first stage; pre: how far Gain goes; two: gain of a second stage; mid: where Middle works; scoop: the amp's own dip; trim: loudness correction in dB at Gain 0, 25, 50, 75 and 100 */
  const AMPS = {
    clean: { name: 'American clean', col: '#20262b', cloth: '#a9a79c', for: 'guitar', hp: 105, bright: 9, pre: [.25, 5], curve: 'soft', two: 0, mid: [520, .7, 9], scoop: -5, power: .7, trim: [8.7, 2.6, -2.7, -6.8, -9.7], tip: 'Clear and wide, stays clean until it is turned up' },
    chime: { name: 'British chime', col: '#4a2f22', cloth: '#6f4a35', for: 'guitar', hp: 130, bright: 8, pre: [.5, 16], curve: 'tube', two: 0, mid: [900, .7, 8], scoop: 0, power: 1.1, trim: [-0.3, -6.1, -10.4, -13.3, -15.1], tip: 'Ringing highs that break up early' },
    crunch: { name: 'British crunch', col: '#1c1a19', cloth: '#3a3631', for: 'guitar', hp: 150, bright: 4, pre: [1, 45], curve: 'tube', two: 1.8, mid: [700, .7, 9], scoop: 2, power: 1.2, trim: [-7.8, -11.3, -13.5, -14.7, -15.1], tip: 'The classic rock amp: strong middles, from a light edge to a roar' },
    lead: { name: 'High gain', col: '#141416', cloth: '#26262a', for: 'guitar', hp: 210, bright: 3, pre: [3, 160], curve: 'tube', two: 5, mid: [620, .8, 11], scoop: -3, power: 1, trim: [-12.3, -13.9, -14.5, -14.6, -14.6], tip: 'Tight and saturated, for metal and long solos' },
    btube: { name: 'Tube bass', col: '#23211f', cloth: '#8d8a83', for: 'bass', hp: 28, bright: 1, pre: [.4, 22], curve: 'tube', two: 0, mid: [500, .7, 10], scoop: 1, power: 1.1, trim: [6.7, -1.3, -7.8, -11.6, -13.2], tip: 'Round and warm, growls when turned up' },
    bmodern: { name: 'Modern bass', col: '#2b3036', cloth: '#1e2124', for: 'bass', hp: 26, bright: 2, pre: [.3, 4], curve: 'soft', two: 0, mid: [650, .7, 11], scoop: -4, power: .5, trim: [14.6, 9, 3.6, -1.3, -5.1], tip: 'Clean, deep and precise' },
    direct: { name: 'No amp', col: '#33302c', cloth: '#25221f', for: 'any', flat: true, trim: [-6.4, -6.4, -6.4, -6.4, -6.4], tip: 'Straight into the speaker or the mixing desk' },
  };
  const CABS = {                                                     // [type, frequency, Q, gain] for each speaker; mic moves the last roll-off
    g112: { name: '1x12 open back', for: 'guitar', f: [['highpass', 95, .8], ['peaking', 190, 1, 2.5], ['peaking', 520, .9, -3], ['peaking', 2700, 1.1, 5]], top: [3600, 6400] },
    g212: { name: '2x12', for: 'guitar', f: [['highpass', 82, .9], ['peaking', 140, 1.1, 3], ['peaking', 430, .8, -3], ['peaking', 2400, 1, 5], ['peaking', 3600, 2, 2]], top: [3500, 6000] },
    g412: { name: '4x12 closed', for: 'guitar', f: [['highpass', 72, 1], ['peaking', 115, 1.2, 4.5], ['peaking', 380, .8, -4], ['peaking', 1700, 1, 2], ['peaking', 3000, 1.2, 4]], top: [3300, 5600] },
    b115: { name: 'Bass 1x15', for: 'bass', f: [['highpass', 36, .9], ['peaking', 75, 1, 4], ['peaking', 350, .8, -3], ['peaking', 1300, .9, 2]], top: [1700, 3600] },
    b410: { name: 'Bass 4x10', for: 'bass', f: [['highpass', 42, .9], ['peaking', 95, 1, 3], ['peaking', 420, .8, -3], ['peaking', 2300, 1, 4]], top: [3000, 6500] },
    b810: { name: 'Bass 8x10', for: 'bass', f: [['highpass', 52, 1], ['peaking', 110, .9, 4], ['peaking', 500, .8, -2], ['peaking', 1500, .9, 4]], top: [2500, 4800] },
    none: { name: 'No speaker', for: 'any', f: [], top: null },
  };
  const AMP = { gain: ['Gain', 50, v => (v / 10).toFixed(1)], bass: ['Bass', 50, v => (v / 10).toFixed(1)], mid: ['Middle', 50, v => (v / 10).toFixed(1)], treble: ['Treble', 50, v => (v / 10).toFixed(1)], pres: ['Presence', 50, v => (v / 10).toFixed(1)], master: ['Volume', 50, v => (v / 10).toFixed(1)], mic: ['Mic', 50, v => v < 34 ? 'Edge' : v < 67 ? 'Between' : 'Centre'] };
  function amp(k, ac, b) {
    const m = AMPS[b.model] || AMPS.clean, c = CABS[b.cab] || CABS.none, i = k.gain(1), out = k.gain(1), S = {}; let at = i;
    const trim = v => { const x = Math.min(3.999, v / 25), n = Math.floor(x); return m.trim[n] + (m.trim[n + 1] - m.trim[n]) * (x - n); };
    if (!m.flat) {
      const h = k.filter('highpass', m.hp, .5), br = k.filter('highshelf', 1500, .7, m.bright), g = k.gain(1), s = k.shape(m.curve), lo = k.filter('lowshelf', 110), mi = k.filter('peaking', m.mid[0], m.mid[1]), sc = k.filter('peaking', m.mid[0], .6, m.scoop), hi = k.filter('highshelf', 1900), v2 = k.gain(m.power), p = k.shape('power'), pr = k.filter('highshelf', 3400), v = k.gain(1);
      const mid = m.two ? [k.filter('highpass', 90, .5), k.filter('lowpass', 5200, .5), k.gain(m.two), k.shape(m.curve), k.filter('highpass', 40, .5)] : [k.filter('highpass', 25, .5)];
      k.row(i, h, br, g, s, ...mid, lo, mi, sc, hi, v2, p, pr, v); at = v;
      S.gain = (x, a) => { k.put(g.gain, exp(x, ...m.pre)); a.master(a.v.master, a); }; S.bass = x => k.put(lo.gain, lin(x, -12, 12)); S.mid = x => k.put(mi.gain, lin(x, -m.mid[2], m.mid[2])); S.treble = x => k.put(hi.gain, lin(x, -12, 12)); S.pres = x => k.put(pr.gain, lin(x, -7, 7));
      S.master = (x, a) => k.put(v.gain, db(trim(a.v.gain) + (x ? 24 * Math.log10(x / 50) : -90)));
    } else { S.gain = S.bass = S.mid = S.treble = S.pres = () => {}; const v = k.gain(1); i.connect(v); at = v; S.master = x => k.put(v.gain, db(m.trim[2] + (x ? 24 * Math.log10(x / 50) : -90))); }
    const f = c.f.map(x => k.filter(...x)), t = c.top ? [k.filter('lowpass', 4500, .8), k.filter('lowpass', 4500, .6)] : []; k.row({ in: at, out: at }, ...f, ...t, out);
    S.mic = x => t.forEach(q => k.put(q.frequency, exp(x, ...c.top)));
    return { in: i, out, set: S };
  }

  const KNOBS = b => b.type === 'amp' ? AMP : PEDALS[b.type].knobs;
  let nid = 0; const make = (type, v = {}, more = {}) => ({ id: 'b' + Date.now().toString(36) + nid++, type, on: true, ...(type === 'amp' ? { model: 'clean', cab: 'g212' } : {}), ...more, v: { ...Object.fromEntries(Object.entries(type === 'amp' ? AMP : PEDALS[type].knobs).map(([k, x]) => [k, x[1]])), ...v } });
  /** Read a saved row, dropping whatever this version does not know. */
  const clean = list => {
    const out = (Array.isArray(list) ? list : []).filter(b => b && (b.type === 'amp' || PEDALS[b.type])).slice(0, 24).map(b => { const n = make(b.type); n.on = b.on !== false; if (b.type === 'amp') { if (AMPS[b.model]) n.model = b.model; if (CABS[b.cab]) n.cab = b.cab; } for (const k in n.v) if (Number.isFinite(b.v?.[k])) n.v[k] = Math.max(0, Math.min(100, Math.round(b.v[k]))); return n; });
    const i = out.findIndex(b => b.type === 'amp'), one = out.filter((b, j) => b.type !== 'amp' || j === i); if (i < 0) one.push(make('amp')); return one;
  };

  /** The running row. Blocks are kept while their order changes, so echoes are not cut off. */
  class Chain {
    constructor(ac, list = []) { this.ac = ac; this.in = ac.createGain(); this.out = ac.createGain(); this.live = new Map(); this.load(list); }
    build(b) {
      const k = kit(this.ac), x = b.type === 'amp' ? amp(k, this.ac, b) : PEDALS[b.type].make(k, this.ac), i = k.gain(1), o = k.gain(1), wet = k.gain(b.on ? 1 : 0), dry = k.gain(b.on ? 0 : 1);
      i.connect(x.in); x.out.connect(wet).connect(o); i.connect(dry).connect(o); x.set.v = { ...b.v }; for (const n in b.v) x.set[n]?.(b.v[n], x.set); k.ready = true;
      return { in: i, out: o, set: x.set, key: b.type + b.model + b.cab, on: v => { k.put(wet.gain, v ? 1 : 0); k.put(dry.gain, v ? 0 : 1); }, stop: () => { i.disconnect(); o.disconnect(); k.stops.forEach(f => { try { f(); } catch {} }); } };
    }
    load(list) {
      const old = this.live, next = new Map(); this.in.disconnect(); old.forEach(x => x.out.disconnect());
      for (const b of list) { const x = old.get(b.id), key = b.type + b.model + b.cab; if (x && x.key === key) { next.set(b.id, x); old.delete(b.id); } else next.set(b.id, this.build(b)); }
      old.forEach(x => x.stop()); this.live = next; let at = this.in; for (const b of list) { const x = next.get(b.id); at.connect(x.in); at = x.out; } at.connect(this.out);
    }
    turn(id, k, v) { const s = this.live.get(id)?.set; if (s) { s.v[k] = v; s[k]?.(v, s); } }
    on(id, v) { this.live.get(id)?.on(v); }
  }

  /* ---------- ready-made sounds ---------- */
  const P = (type, v, on) => ({ type, v, ...(on === false ? { on } : {}) }), A = (model, cab, gain, bass, mid, treble, pres, master = 50, mic = 50) => ({ type: 'amp', model, cab, v: { gain, bass, mid, treble, pres, master, mic } });
  const g = (pickup, spot, place, nail, tone, vol) => ({ pickup, spot, place, nail, tone, vol });
  const PRESETS = {
    guitar: {
      Clean: { ...g('single', 35, 35, 50, 90, 90), chain: [P('comp', { sustain: 35, attack: 45, level: 50 }), A('clean', 'g212', 35, 50, 50, 55, 50, 38), P('reverb', { size: 40, tone: 55, mix: 28 })] },
      Funk: { ...g('single', 70, 60, 75, 100, 90), chain: [P('comp', { sustain: 60, attack: 55, level: 50 }), P('wah', { place: 35, touch: 55, peak: 40 }), A('clean', 'g112', 30, 40, 45, 65, 60, 37)] },
      Blues: { ...g('single', 20, 35, 45, 75, 95), chain: [P('drive', { drive: 40, tone: 50, level: 62, blend: 100 }), A('chime', 'g212', 48, 55, 60, 50, 45, 40), P('reverb', { size: 35, tone: 45, mix: 24 })] },
      Crunch: { ...g('hum', 85, 60, 65, 100, 100), chain: [A('crunch', 'g412', 55, 50, 60, 58, 55, 48), P('reverb', { size: 20, tone: 45, mix: 14 })] },
      Lead: { ...g('hum', 75, 45, 55, 90, 100), chain: [P('drive', { drive: 30, tone: 55, level: 68, blend: 100 }), A('crunch', 'g412', 75, 50, 68, 55, 50, 39), P('delay', { time: 62, back: 32, tone: 45, mix: 30 }), P('reverb', { size: 45, tone: 50, mix: 22 })] },
      Metal: { ...g('hum', 95, 80, 85, 100, 100), chain: [P('drive', { drive: 8, tone: 65, level: 70, blend: 100 }), A('lead', 'g412', 60, 60, 38, 60, 60, 39)] },
      Fuzz: { ...g('hum', 15, 35, 55, 80, 100), chain: [P('fuzz', { fuzz: 72, tone: 45, level: 52 }), A('chime', 'g412', 35, 55, 55, 50, 45, 56), P('reverb', { size: 25, tone: 45, mix: 16 })] },
      Surf: { ...g('single', 85, 70, 70, 100, 90), chain: [A('clean', 'g212', 40, 45, 45, 65, 60, 46), P('trem', { rate: 55, depth: 45 }), P('reverb', { size: 50, tone: 75, mix: 50 })] },
      Dream: { ...g('single', 45, 40, 40, 85, 90), chain: [P('comp', { sustain: 45, attack: 40, level: 50 }), A('clean', 'g212', 35, 50, 45, 58, 55, 30), P('chorus', { rate: 25, depth: 50, mix: 60 }), P('delay', { time: 68, back: 48, tone: 50, mix: 42 }), P('reverb', { size: 78, tone: 60, mix: 52 })] },
    },
    bass: {
      Fingers: { ...g('split', 45, 40, 20, 65, 95), chain: [P('comp', { sustain: 40, attack: 45, level: 50 }), A('btube', 'b410', 35, 55, 50, 45, 45, 26)] },
      Pick: { ...g('split', 50, 65, 85, 100, 95), chain: [P('comp', { sustain: 45, attack: 40, level: 50 }), A('btube', 'b810', 58, 50, 62, 58, 55, 35)] },
      Slap: { ...g('jazz', 60, 70, 100, 100, 90), chain: [P('comp', { sustain: 60, attack: 50, level: 50 }), A('bmodern', 'b410', 40, 65, 32, 68, 62, 22)] },
      Dub: { ...g('split', 5, 15, 5, 15, 100), chain: [A('btube', 'b115', 30, 75, 35, 20, 20, 27)] },
      Growl: { ...g('jazz', 90, 60, 60, 90, 100), chain: [P('drive', { drive: 45, tone: 48, level: 55, blend: 65 }), A('btube', 'b810', 55, 58, 60, 55, 50, 42)] },
      'Fuzz bass': { ...g('split', 40, 40, 60, 100, 100), chain: [P('octave', { sub: 45, dry: 85, tone: 30 }), P('fuzz', { fuzz: 55, tone: 42, level: 50 }), A('btube', 'b810', 35, 55, 55, 50, 45, 32)] },
      Chorus: { ...g('fretless', 70, 45, 15, 75, 95), chain: [P('comp', { sustain: 45, attack: 45, level: 50 }), A('bmodern', 'b410', 40, 52, 60, 48, 45, 23), P('chorus', { rate: 22, depth: 45, mix: 50 }), P('reverb', { size: 30, tone: 40, mix: 14 })] },
    },
  };
  return { PEDALS, AMPS, CABS, AMP, KNOBS, PRESETS, Chain, make, clean };
})();
