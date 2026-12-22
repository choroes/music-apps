'use strict';
/* Turns other files into scores for the Compose section: Guitar Pro and MusicXML (read by alphaTab), MIDI (read here), and this app's transcriptions.
   Every import returns { score, report }: the report lists, in plain words, what was lost, changed or suggested. */
const Import = (() => {
  const Sc = typeof Score !== 'undefined' ? Score : require('./score.js'), W = Sc.WHOLE, STD = [64, 59, 55, 50, 45, 40], STDB = [43, 38, 33, 28], BASS = /bass|baix|bajo/i, OURS = /guit|viol[aã]o|bass|baix|bajo/i;
  const GUESS = { kind: 'string', why: 'Suggested: the file does not say which string to use.' };
  const KEYN = n => Object.keys(Sc.MAJ).find(k => Sc.MAJ[k] === n) || (n > 0 ? 'Db' : 'B'), KEYM = n => Object.keys(Sc.MIN).find(k => Sc.MIN[k] === n) || (n > 0 ? 'Bbm' : 'G#m');
  const count = () => { const m = new Map(); return { add: (k, n = 1) => { if (n) m.set(k, (m.get(k) || 0) + n); }, list: () => [...m].map(([k, n]) => n === true ? k : `${k}: ${n}`), say: k => m.set(k, true) }; };
  const clean = (t, n = 120) => String(t ?? '').replace(/\s+/g, ' ').trim().slice(0, n);

  /* ---------- choosing strings ---------- */
  /** Give strings and frets to struck chords. events: [{ t, notes: [{ p, off }] }], t in ticks from the start. Sets s and f on each note; those that cannot be played are marked out. */
  function finger(tuning, capo, events) {
    const cache = new Map(), N = tuning.length;
    const ways = ps => {                                              // the best ways to hold these pitches together
      const key = ps.join(); if (cache.has(key)) return cache.get(key); const out = [];
      const go = (i, pick, lo, hi) => {
        if (i === ps.length) { const open = pick.filter(x => !x.f).length, span = hi ? hi - lo : 0; out.push({ pick, lo: hi ? lo : 0, hi, cost: span * .6 + Math.max(0, span - 3) * 4 + Math.max(0, hi - 12) * .7 + lo * (hi ? .08 : 0) - open * .3 + pick.reduce((a, x, k) => a + (k && x.s > pick[k - 1].s ? 0 : k ? .8 : 0), 0) }); return; }
        for (let s = 1; s <= N; s++) { const f = ps[i] - tuning[s - 1] - capo; if (f < 0 || f > (tuning[0] <= 52 ? 24 : 22) || pick.some(x => x.s === s)) continue; const a = f ? Math.min(lo, f) : lo, b = f ? Math.max(hi, f) : hi; if (b && b - a > 5) continue; go(i + 1, [...pick, { s, f }], a, b); }
      };
      go(0, [], 99, 0); out.sort((a, b) => a.cost - b.cost); out.length = Math.min(out.length, 40); cache.set(key, out); return out;
    };
    let beams = [{ cost: 0, hand: 2, busy: Array(N + 1).fill(0), back: null }]; const plan = [];
    for (const e of events) {
      let notes = [...e.notes].sort((a, b) => b.p - a.p), list = ways(notes.map(n => n.p));
      while (!list.length && notes.length) { const k = notes.length > 2 ? 1 + ((notes.length - 2) >> 1) : notes.length - 1; notes[k].out = true; notes.splice(k, 1); list = ways(notes.map(n => n.p)); }
      if (!notes.length) continue; const next = [];
      for (const b of beams) for (const w of list) {
        let c = b.cost + w.cost, hand = b.hand; if (w.hi) { if (w.lo < hand) hand = w.lo; else if (w.hi > hand + 3) hand = w.hi - 3; if (w.lo < hand) hand = w.lo; c += Math.abs(hand - b.hand) * .9; }
        w.pick.forEach((x, i) => { if (b.busy[x.s] > e.t) c += b.busy[x.s] - e.t > 240 ? 2.5 : 1; }); next.push({ c, b, w, hand });
      }
      next.sort((a, b) => a.c - b.c); const seen = new Set(); beams = [];
      for (const x of next) { const k = x.hand + '|' + x.w.pick.map(q => q.s).join(); if (seen.has(k)) continue; seen.add(k); const busy = [...x.b.busy]; x.w.pick.forEach((q, i) => { busy[q.s] = notes[i].off; }); beams.push({ cost: x.c, hand: x.hand, busy, back: { p: x.b.back, w: x.w } }); if (beams.length >= 24) break; }
      const m = beams[0].cost; beams.forEach(b => { b.cost -= m; }); plan.push(notes);
    }
    for (let k = plan.length - 1, b = beams[0].back; k >= 0; k--, b = b.p) plan[k].forEach((n, i) => { n.s = b.w.pick[i].s; n.f = b.w.pick[i].f; });
  }

  /* ---------- notes with free lengths, written as beats ---------- */
  /** events: [{ t, d, v, notes: [note fields] }] in ticks from the start. Notes struck together in one voice share a length, and a voice moves on when its next note comes. */
  function write(measures, events) {
    const starts = []; let at = 0; measures.forEach(M => { starts.push(at); at += Sc.bar(M); }); const end = at;
    [0, 1, 2].forEach(v => {
      const by = new Map(); events.filter(e => e.v === v && e.t < end).forEach(e => { const g = by.get(e.t) || by.set(e.t, { t: e.t, d: 0, n: [] }).get(e.t); if (e.fx) g.fx = e.fx; g.d = Math.max(g.d, e.d); e.notes.forEach(n => { if (!g.n.some(x => x.s === n.s)) g.n.push(n); }); });
      const L = [...by.values()].sort((a, b) => a.t - b.t); let m = 0;
      L.forEach((g, i) => {
        let t = g.t, left = Math.min(g.d, (L[i + 1]?.t ?? end) - t, end - t), first = true;
        while (left > 0) {
          while (m + 1 < starts.length && t >= starts[m + 1]) m++; const M = measures[m], x = t - starts[m], room = Math.min(left, Sc.bar(M) - x), bs = M.v[v], gap = x - Sc.used(bs);
          if (gap > 0) bs.push(...Sc.spell(Sc.used(bs), gap, M).map(c => Sc.beat(c)));
          for (const c of Sc.spell(x, room, M)) { const q = Sc.beat(c, g.n.map(n => first ? { ...n } : Sc.held(n))); if (first && g.fx) q.fx = g.fx; bs.push(q); first = false; }
          t += room; left -= room;
        }
      });
      measures.forEach(M => { const bs = M.v[v], u = Sc.used(bs), L = Sc.bar(M); if (bs.length && u < L) bs.push(...Sc.spell(u, L - u, M).map(c => Sc.beat(c))); });
    });
  }

  /* ---------- files read by alphaTab ---------- */
  function parts(at, file) {                                          // the staves someone could want, the likeliest first
    const out = [];
    file.tracks.forEach((T, i) => T.staves.forEach((st, k) => {
      let n = 0, low = 999; st.bars.forEach(b => b.voices.forEach(v => v.beats.forEach(q => q.notes.forEach(x => { n++; low = Math.min(low, x.realValue); })))); if (!n || st.isPercussion) return;
      const tab = st.isStringed && st.bars.some(b => b.voices.some(v => v.beats.some(q => q.notes.some(x => x.isStringed)))), guitar = OURS.test(T.name || ''), bass = BASS.test(T.name || '');
      out.push({ track: i, staff: k, notes: n, tab, lower: !tab && guitar && low >= (bass ? 39 : 52), bass: bass || !tab && low < 38, name: (clean(T.name, 60) || `Part ${i + 1}`) + (T.staves.length > 1 ? `, staff ${k + 1}` : '') + (tab ? ' (tab)' : ''), rank: (tab ? 4 : 0) + (guitar ? 2 : 0) + (tab ? 1 : 0) });
    }));
    return out.sort((a, b) => b.rank - a.rank || b.notes - a.notes);
  }
  function fromFile(at, file, part, opt = {}) {
    const M = at.model, R = count(), T = file.tracks[part.track], st = T.staves[part.staff], tab = part.tab, FG = M.Fingers, tun = tab ? [...st.tuning] : [...(part.bass ? STDB : STD)], N = tun.length;
    if (N < 4 || N > 8) throw new Error(`This part has ${N} strings. Compose takes 4 to 8.`);
    const score = { format: 'guitar-score', version: 1, title: clean(file.title) || clean(opt.name) || 'Imported score', composer: clean(file.music || file.words || file.artist), tuning: tun, capo: tab ? Math.max(0, Math.min(12, st.capo || 0)) : 0, measures: [] };
    // which of the file's voices is melody, inner or bass: by how high they lie
    const mean = new Map(); st.bars.forEach(b => b.voices.forEach((v, i) => v.beats.forEach(q => q.notes.forEach(n => { const x = mean.get(i) || mean.set(i, [0, 0]).get(i); x[0] += n.realValue; x[1]++; }))));
    let used = [...mean].map(([i, [a, n]]) => ({ i, n, p: a / n })); if (used.length > 3) { used.sort((a, b) => b.n - a.n); R.add('Notes left out because Compose has three voices', used.slice(3).reduce((a, x) => a + x.n, 0)); used = used.slice(0, 3); }
    used.sort((a, b) => b.p - a.p || a.i - b.i); const slot = new Map(used.map((x, k) => [x.i, used.length === 2 && k ? 2 : k]));
    if (used.length > 1) R.say(`Voices sorted by pitch into ${used.length === 2 ? 'main and low' : 'main, second and low'}`);
    // notation and tablature of one guitar as two staves: the tab has the frets, the other staff the fingers, names and signs
    const twin = new Map(), key2 = (m, q, n) => [m, Math.round(q.displayStart), n.realValueWithoutHarmonic ?? n.realValue].join(); let pair = null;
    if (tab) { const all = s => s.bars.flatMap((b, m) => b.voices.flatMap(v => v.beats.flatMap(q => q.notes.map(n => [key2(m, q, n), n, q])))), mine = new Set(all(st).map(x => x[0])); pair = T.staves.find(s => s !== st && !s.isPercussion && (l => l.length === all(st).length && l.every(x => mine.has(x[0])))(all(s))); if (pair) all(pair).forEach(([k, n, q]) => twin.set(k, { n, q })); }
    let tempo = 0; const chain = new Map(), hits = new Map(), low = opt.lower ? 12 : 0; let at0 = 0, swing = false;
    st.bars.forEach((b, m) => {
      const mb = b.masterBar, X = Sc.measure([mb.timeSignatureNumerator, mb.timeSignatureDenominator], (b.keySignatureType === 1 ? KEYM : KEYN)(b.keySignature)); score.measures.push(X);
      const au = mb.tempoAutomations || [], t0 = Math.round((au.find(a => !a.ratioPosition)?.value ?? (m ? 0 : file.tempo)) || 0), ok = Math.max(20, Math.min(400, t0 || 90)); if (!m || t0 && ok !== tempo) X.tempo = tempo = ok; R.add('Tempo changes inside a measure, left out', au.filter(a => a.ratioPosition).length);
      const rep = {}; if (mb.isRepeatStart) rep.open = true; if (mb.repeatCount > 1) rep.close = Math.min(20, mb.repeatCount); if (mb.alternateEndings) rep.alt = mb.alternateEndings & 255; if (Object.keys(rep).length) X.rep = rep;
      const sn = clean(mb.section?.text || mb.section?.marker, 60); if (sn) X.sec = sn; if (mb.directions?.size) R.add('Jumps such as D.C. and D.S., left out', mb.directions.size); if (mb.tripletFeel) swing = true; if (mb.fermata?.size) R.add('Pauses (fermatas), left out', mb.fermata.size); if (b.simileMark) R.add('Repeat-the-measure signs, which may leave an empty measure', 1);
      const names = new Map();
      b.voices.forEach((vo, vi) => {
        let t = 0; const list = [], v = slot.get(vi);
        vo.beats.forEach(q => {
          if (q.graceType) { R.add('Grace notes, left out', q.notes.length); return; } if (q.isEmpty) return;
          let d = q.duration, times = 1; if (d < 0) { times = d === -4 ? 4 : 2; d = 1; } if (d > 64) { R.add('Notes shorter than a 64th, made longer', q.notes.length); d = 64; }
          const c = { d, ...(q.dots ? { dots: Math.min(2, q.dots) } : {}), ...(q.hasTuplet && q.tupletNumerator > 1 && q.tupletNumerator < 16 ? { tup: [q.tupletNumerator, q.tupletDenominator] } : {}) }, B = Sc.beat(c);
          const q2 = q.notes.length && twin.get(key2(m, q, q.notes[0]))?.q, nm = clean(q.chord?.name || q2?.chord?.name, 38); if (nm) names.set(t, nm); if (q.isBarre) (X.pos ||= []).push({ t, name: 'C' + q.barreFret });
          if (q.text) { const p = /(?:^|\s)((?:½?C)?[IVX]+)$/.exec(q.text); if (p) (X.pos ||= []).push({ t, name: p[1] }); else R.add('Text in the score, left out', 1); } if (q.lyrics?.some(Boolean)) R.add('Lyrics, left out', 1); if (q.tremoloPicking || q.isTremolo) R.add('Tremolo marks, left out', 1); const fx = []; if (q.brushType === 4 || q2?.brushType === 4) fx.push('arp'); else if (q.brushType) R.add('Strum marks, left out', 1); if (q.hasRasgueado || q2?.hasRasgueado) R.add('Rasgueado marks, left out', 1); if (q.golpe || q2?.golpe) R.add('Hits on the body, left out', 1); if (q.slap || q.pop) R.add('Slap and pop marks, left out', 1); if (fx.length) B.fx = fx; if (q.hasWhammyBar) R.add('Tremolo-bar moves, left out', 1);
          if (v !== undefined) q.notes.forEach(n => {
            const o = {}, tie = n.isTieDestination && n.tieOrigin; if (n.isPercussion) return;
            if (n.isStringed && tab) { o.s = N - n.string + 1; o.f = n.fret; if (o.f > 24 || o.f < 0 || o.s < 1 || o.s > N) { R.add('Notes above fret 24, left out', 1); return; } } else o.p = n.realValue - low;
            if (o.s && B.n.some(x => x.s === o.s)) { R.add('Second notes on one string, left out', 1); return; }
            if (tie) o.tie = true; const am = n.accidentalMode; if (am === 3) o.acc = 'sharp'; if (am === 5) o.acc = 'flat';
            const w = twin.get(key2(m, q, n))?.n, has = k => n[k] || w?.[k], lf = n.leftHandFinger >= FG.IndexFinger ? n.leftHandFinger : w?.leftHandFinger ?? -2, rf = n.rightHandFinger >= 0 ? n.rightHandFinger : w?.rightHandFinger ?? -2;
            if (!tie) {
              if (lf >= FG.IndexFinger && lf <= FG.LittleFinger) o.lh = lf; const rh = ['p', 'i', 'm', 'a'][rf]; if (rh) o.rh = rh; else if (rf === FG.LittleFinger) R.add('Little-finger marks for the right hand, left out', 1);
              const k = []; if (n.isHammerPullOrigin || n.isSlurOrigin && !tab) k.push('h'); if (n.slideOutType) k.push('sl'); if (has('vibrato') || q.vibrato || q2?.vibrato) k.push('v'); if (n.harmonicType) k.push(n.harmonicType === M.HarmonicType.Natural ? 'nh' : 'ah'); if (has('isStaccato')) k.push('st'); if (n.isDead) k.push('x'); if (n.isPalmMute && !n.isDead) k.push('pm'); if (q.tap || n.isLeftHandTapped) k.push('tp'); if (n.hasBend || w?.hasBend) { const pts = (n.hasBend ? n : w).bendPoints, up = Math.max(...pts.map(p => p.value)); if (up > 0) k.push(up >= 3 ? 'b' : 'bh'); if (up > 4) R.add('Bends of more than a whole step, written as a whole step', 1); if (pts[0].value || pts.at(-1).value < up) R.add('Pre-bends and releases, written as plain bends', 1); } if (has('accentuated')) k.push('ac'); if (k.length) o.tech = k;
              if (n.isTrill) R.add('Trills, left out', 1); if (n.ornament) R.add('Ornaments, left out', 1); if (n.slideInType) R.add('Slides into a note, left out', 1);
            }
            if (o.p !== undefined) { const from = tie && chain.get(n.tieOrigin); if (from) { from.ev.off = at0 + t + Sc.len(B); chain.set(n, from); o.from = from.o; } else { delete o.tie; const ev = { p: o.p, off: at0 + t + Sc.len(B), o }; (hits.get(at0 + t) || hits.set(at0 + t, []).get(at0 + t)).push(ev); chain.set(n, { ev, o }); } }
            B.n.push(o);
          });
          for (let k = 0; k < times; k++) { list.push(k ? Sc.beat(c, B.n.map(n => ({ ...n, tie: true, from: n.from || n }))) : B); t += Sc.len(B); }
        });
        if (v !== undefined && list.some(q => q.n.length || q.fx)) X.v[v] = list;
      });
      if (mb.isAnacrusis) { const u = Math.max(...X.v.map(Sc.used)); if (u > 0 && u < W * X.time[0] / X.time[1] && Number.isInteger(u)) X.pickup = u; }
      if (names.size) X.ch = [...names].sort((a, b) => a[0] - b[0]).map(([t, name]) => ({ t, name })); at0 += Math.max(Sc.bar(X), ...X.v.map(Sc.used));
    });
    if (swing) R.say('The swing feel is not kept: eighths play evenly'); if (hits.size) place(score, hits, R);
    // what the string search decided, copied to tied notes
    score.measures.forEach(X => X.v.forEach(bs => bs.forEach(q => { q.n = q.n.filter(n => { const o = n.from || n; if (o.gone) return false; if (o.p !== undefined) { n.s = o.s; n.f = o.f; } return true; }); })));
    score.measures.forEach(X => X.v.forEach((bs, v) => { bs.forEach(q => q.n.forEach(n => { delete n.p; delete n.from; })); if (bs.every(q => !q.n.length && !q.fx)) X.v[v] = []; }));
    return done(score, R, opt);
  }
  /** Strings and frets for notes that only have a pitch, moving those outside the guitar's range by octaves. */
  function place(score, hits, R) {
    const lo = Math.min(...score.tuning) + score.capo, hi = score.tuning[0] + score.capo + (score.tuning[0] <= 52 ? 24 : 22); let moved = 0, n = 0;
    const ev = [...hits].sort((a, b) => a[0] - b[0]).map(([t, list]) => { const got = []; list.forEach(x => { const p = x.p; while (x.p < lo) x.p += 12; while (x.p > hi) x.p -= 12; if (x.p !== p) moved++; const twin = got.find(g => g.p === x.p); if (twin) { x.out = true; x.twin = true; } else got.push(x); }); return { t, notes: got }; });
    finger(score.tuning, score.capo, ev); let out = 0, twins = 0;
    hits.forEach(list => list.forEach(x => { if (x.out) { x.o.gone = true; x.twin ? twins++ : out++; return; } x.o.s = x.s; x.o.f = x.f; x.o.q = [{ ...GUESS }]; n++; }));
    if (n) R.add('Strings and frets suggested by the app', n); R.add("Notes outside the instrument's range, moved by an octave", moved); R.add('Notes left out because no hand could reach the whole chord', out); R.add('Doubled notes written once', twins);
  }
  function done(score, R, opt) {
    let bad = 0; score.measures.forEach(X => { if (Sc.check(X).length) bad++; }); if (bad) R.add('Measures with too many or too few beats, marked in the score', bad);
    Sc.mendTies(score, m => score.measures[m]); const report = R.list(); score.imported = { from: clean(opt.name, 160), report }; return { score, report };
  }

  /* ---------- MIDI ---------- */
  function readMidi(bytes) {
    const D = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength); let p = 0; const id = () => String.fromCharCode(...bytes.subarray(p, p += 4)), bad = () => { throw new Error('This MIDI file is damaged or not a MIDI file.'); };
    if (bytes.length < 14 || id() !== 'MThd') bad(); const hl = D.getUint32(p); p += 4; const n = D.getUint16(p + 2), div = D.getUint16(p + 4); p += hl; if (div & 0x8000 || !div) throw new Error('This MIDI file counts in film frames, not beats, so its rhythm cannot be written down.');
    const out = { div, tempos: [], times: [], keys: [], tracks: [] };
    for (let k = 0; k < n && p + 8 <= bytes.length; k++) {
      const kind = id(), L = D.getUint32(p); p += 4; const end = Math.min(bytes.length, p + L); if (kind !== 'MTrk') { p = end; continue; }
      let t = 0, st = 0, name = ''; const on = new Map(), notes = [], num = () => { let v = 0, b, i = 0; do { if (p >= end || i++ > 4) bad(); b = bytes[p++]; v = v << 7 | b & 127; } while (b & 128); return v; };
      while (p < end) {
        t += num(); let b = bytes[p]; if (b & 128) { st = b; p++; } else if (!(st & 128)) bad();
        if (st === 255) { const ty = bytes[p++], l = num(), q = p; p += l; if (ty === 3 && !name) name = new TextDecoder().decode(bytes.subarray(q, p)); if (ty === 81 && l === 3) out.tempos.push({ t, v: 6e7 / (bytes[q] << 16 | bytes[q + 1] << 8 | bytes[q + 2]) }); if (ty === 88) out.times.push({ t, v: [bytes[q], 2 ** bytes[q + 1]] }); if (ty === 89) out.keys.push({ t, n: D.getInt8(q), minor: bytes[q + 1] === 1 }); if (ty === 47) break; continue; }
        if (st === 240 || st === 247) { p += num(); st = 0; continue; } const hi = st & 240, ch = st & 15, a = bytes[p++], v = hi === 192 || hi === 208 ? 0 : bytes[p++];
        if (hi === 144 && v) { const key = ch * 128 + a; if (!on.has(key)) on.set(key, []); on.get(key).push({ t, p: a, ch }); } else if (hi === 128 || hi === 144) { const x = on.get(ch * 128 + a)?.shift(); if (x) notes.push({ ...x, off: t }); }
      }
      on.forEach(l => l.forEach(x => notes.push({ ...x, off: t }))); p = end; out.tracks.push({ name: clean(name, 60), notes });
    }
    const by = f => (a, b) => a.t - b.t; ['tempos', 'times', 'keys'].forEach(k => out[k].sort(by())); return out;
  }
  function midiParts(mid) {
    const out = []; mid.tracks.forEach((T, i) => { const chs = [...new Set(T.notes.map(n => n.ch))].filter(c => c !== 9); chs.forEach(c => { const l = T.notes.filter(n => n.ch === c); out.push({ track: i, ch: c, notes: l.length, name: (T.name || `Track ${i + 1}`) + (chs.length > 1 ? `, channel ${c + 1}` : ''), bass: BASS.test(T.name) || l.reduce((a, n) => a + n.p, 0) / l.length < 46, rank: OURS.test(T.name) ? 1 : 0 }); }); });
    out.sort((a, b) => b.rank - a.rank || b.notes - a.notes); if (out.length > 1) { const all = { all: true, notes: out.reduce((a, x) => a + x.notes, 0), name: 'All parts together' }; out.push(all); } return out;
  }
  function fromMidi(mid, part, opt = {}) {
    const R = count(), Q = W / 4 / mid.div, raw = (part.all ? mid.tracks.flatMap(t => t.notes.filter(n => n.ch !== 9)) : mid.tracks[part.track].notes.filter(n => n.ch === part.ch)).map(n => ({ p: n.p, t: n.t * Q, off: n.off * Q })).sort((a, b) => a.t - b.t || b.p - a.p);
    if (!raw.length) throw new Error('This part has no notes.'); const score = { format: 'guitar-score', version: 1, title: clean(opt.name) || 'Imported score', composer: '', tuning: [...(part.bass ? STDB : STD)], capo: 0, measures: [] };
    // each beat is read in sixteenths or in triplets, whichever its notes fit better
    const beat = W / 4, last = Math.max(...raw.map(n => n.off)), fine = raw.filter(n => Math.abs(n.t / 240 - Math.round(n.t / 240)) > .1 && Math.abs(n.t / 320 - Math.round(n.t / 320)) > .1 && Math.abs(n.t / 120 - Math.round(n.t / 120)) < .1).length > raw.length * .02, unit = fine ? 120 : 240, err = new Map();
    raw.forEach(n => { const k = Math.floor((n.t + 40) / beat), x = n.t - k * beat, e = err.get(k) || err.set(k, [0, 0]).get(k); e[0] += Math.abs(x - Math.round(x / unit) * unit); e[1] += Math.abs(x - Math.round(x / 320) * 320) + 6; });
    const snap = t => { const k = Math.floor((t + 40) / beat), e = err.get(k), g = e && e[1] < e[0] ? 320 : unit; return k * beat + Math.round((t - k * beat) / g) * g; }; let shifted = 0;
    raw.forEach(n => { const t = snap(n.t), k = Math.floor(t / beat), e = err.get(k), g = e && e[1] < e[0] ? 320 : unit; let off = snap(n.off); if (off <= t) off = t + g; if (Math.abs(t - n.t) > 12) shifted++; n.t = t; n.off = off; });
    let i = 0, at = 0, tm = [4, 4], kk = 'C', tp = 0; const ends = Math.max(...raw.map(n => n.off));
    while (at < ends && score.measures.length < 2000) {
      const near = l => l.filter(x => x.t * Q <= at + 60).pop(), a = near(mid.times)?.v, k = near(mid.keys), q = near(mid.tempos); if (a && a[0] && a[0] <= 32 && a[1] <= 32) tm = a; if (k) kk = (k.minor ? KEYM : KEYN)(k.n); const v = Math.round(Math.max(20, Math.min(400, q?.v || 120)));
      const X = Sc.measure(tm, kk, v !== tp ? v : 0); tp = v; score.measures.push(X); at += Sc.bar(X);
    }
    const inside = mid.tempos.length - score.measures.filter(X => X.tempo).length; if (inside > 0) R.add('Tempo changes inside a measure, left out', inside);
    // the highest line on top, the lowest at the bottom, the rest between
    const by = new Map(); raw.forEach(n => (by.get(n.t) || by.set(n.t, []).get(n.t)).push(n)); const events = [], hits = new Map(); let top = [], bot = [];
    const ps = raw.map(n => n.p).sort((a, b) => a - b), split = Math.min(55, Math.max(48, ps[ps.length >> 2] + 1));
    [...by].sort((a, b) => a[0] - b[0]).forEach(([t, l]) => {
      if (part.bass) { l.forEach(n => { n.v = 0; }); hits.set(t, l.map(n => ({ p: n.p, off: n.off, o: n }))); return; } const u = []; l.forEach(n => { const w = u.find(x => x.p === n.p); if (w) w.off = Math.max(w.off, n.off); else u.push(n); }); u.sort((a, b) => b.p - a.p);
      u.forEach((n, k) => { const ringing = top.some(x => x.off > t && x.p > n.p + 2); n.v = k === u.length - 1 && n.p < split && (u.length > 1 || n.p < split) ? 2 : k === 0 && !ringing ? 0 : 1; }); top = u.filter(n => n.v === 0).concat(top.filter(x => x.off > t)).slice(0, 4);
      hits.set(t, u.map(n => ({ p: n.p, off: n.off, o: n })));
    });
    place(score, hits, R); [...by.values()].flat().filter(n => n.v !== undefined && !n.gone).forEach(n => events.push({ t: n.t, d: n.off - n.t, v: n.v, notes: [{ s: n.s, f: n.f, q: n.q }] })); if (split && events.some(e => e.v)) R.say('Main, second and low voices suggested from how high the notes lie');
    // a short gap before the voice's next note is how someone played, not a written rest
    [0, 1, 2].forEach(v => { const l = events.filter(e => e.v === v).sort((a, b) => a.t - b.t); l.forEach((e, k) => { const nx = l.slice(k + 1).find(x => x.t > e.t); if (nx) { const gap = nx.t - e.t - e.d; if (gap > 0 && gap <= Math.max(240, e.d * .5) && nx.t - e.t <= beat * 2) e.d = nx.t - e.t; } }); });
    write(score.measures, events); R.add('Notes moved to the nearest sixteenth or triplet', shifted); return done(score, R, opt);
  }

  /* ---------- this app's transcriptions ---------- */
  function fromPiece(P) {
    const R = count(), U = 240, bar = P.time[0] * 16 / P.time[1], tempo = Math.round(Math.max(20, Math.min(400, P.tempo))), key = Sc.KEYS[P.key] === undefined ? 'C' : P.key, V = ['melody', 'inner', 'bass'];
    const score = { format: 'guitar-score', version: 1, title: clean(P.title), composer: clean(P.composer), tuning: [...P.tuning], capo: P.capo || 0, measures: Array.from({ length: P.measures }, (_, i) => Sc.measure(P.time, key, i ? 0 : tempo)) };
    const mark = (field, t, name) => { const X = score.measures[Math.floor(t / bar)]; if (X && name) { X[field] ||= []; const x = X[field].find(x => x.t === t % bar * U); if (x) x.name += ' ' + name; else X[field].push({ t: t % bar * U, name: clean(name, 38) }); } };
    const ROMAN = ['', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII', 'XIII', 'XIV'];
    P.chords.forEach(c => { mark('ch', c.t, c.name); if (c.flag) { const X = score.measures[Math.floor(c.t / bar)], x = X?.ch?.find(x => x.t === c.t % bar * U); if (x) x.why = clean(c.flag, 300); } });
    const bars = new Set((P.barres || []).map(b => b.t)); (P.positions || []).forEach(p => { if (!bars.has(p.t)) mark('pos', p.t, p.name); }); (P.barres || []).forEach(b => mark('pos', b.t, (b.strings === 6 ? 'C' : '½C') + ROMAN[b.fret]));
    const seen = new Set(); let twice = 0;
    write(score.measures, P.notes.filter(n => { const k = [n.t, n.string, n.voice].join(); if (seen.has(k)) { twice++; return false; } seen.add(k); return true; }).map(n => {
      const o = { s: n.string, f: n.fret }; if (n.acc) o.acc = n.acc; if (n.lh) o.lh = n.lh; if (n.rh) o.rh = n.rh; if (n.tech?.length) o.tech = [...n.tech]; if (n.flags?.length) o.q = n.flags.map(f => ({ kind: clean(f.kind, 20), why: clean(f.why, 300) })); return { t: n.t * U, d: n.d * U, v: V.indexOf(n.voice), notes: [o] };
    }));
    let cut = 0; [0, 1, 2].forEach(v => { const l = P.notes.filter(n => V[v] === n.voice), ts = [...new Set(l.map(n => n.t))].sort((a, b) => a - b), nx = new Map(ts.map((t, i) => [t, ts[i + 1] ?? 1e9])); l.forEach(n => { if (n.t + n.d > nx.get(n.t)) cut++; }); });
    R.add('Notes written shorter because the same voice plays again', cut); R.add('Second notes on one string, left out', twice); R.say('The recording stays with the transcription; here the score plays with the synth at one steady tempo');
    return done(score, R, { name: `Song: ${P.title}` });
  }
  /** The same music in measures of another length. Returns the new measures, or a sentence saying why it cannot be done. */
  function refit(old, time) {
    if (old.some(X => X.rep)) return 'Take the repeats out of these measures first, then move the notes.';
    const events = [], open = [new Map(), new Map(), new Map()], marks = { ch: [], pos: [], sec: [], key: [], tempo: [] }; let at = 0, odd = false;
    old.forEach(X => {
      ['ch', 'pos'].forEach(k => (X[k] || []).forEach(c => marks[k].push({ ...c, t: at + c.t }))); ['sec', 'key', 'tempo'].forEach(k => { if (X[k]) marks[k].push({ t: at, x: X[k] }); });
      X.v.forEach((bs, v) => { let t = at; if (!bs.length) open[v] = new Map(); bs.forEach(q => {
        const l = Sc.len(q), now = new Map(); if (t % 80 && t % 120 || !Number.isInteger(l) || (t + l) % 80 && (t + l) % 120) odd = true; let fx = q.fx;
        q.n.forEach(n => { const p = n.tie && open[v].get(n.s); if (p) { p.d += l; now.set(n.s, p); return; } const { tie, ...o } = n, e = { t, d: l, v, notes: [o] }; if (fx) { e.fx = fx; fx = null; } events.push(e); now.set(n.s, e); }); if (fx) events.push({ t, d: l, v, notes: [], fx }); open[v] = now; t += l;
      }); });
      at += Math.max(Sc.bar(X), ...X.v.map(Sc.used));
    });
    if (odd) return 'These measures have rhythms that cannot be moved to a new measure length automatically.';
    const L = W * time[0] / time[1], out = Array.from({ length: Math.max(1, Math.ceil(at / L)) }, (_, i) => Sc.measure(time, marks.key.filter(k => k.t <= i * L).pop().x));
    ['ch', 'pos'].forEach(k => marks[k].forEach(c => { const X = out[Math.min(out.length - 1, Math.floor(c.t / L))]; (X[k] ||= []).push({ ...c, t: c.t % L }); })); marks.sec.forEach(c => { const X = out[Math.floor(c.t / L)]; X.sec = X.sec ? X.sec + ', ' + c.x : c.x; }); marks.tempo.forEach(c => { out[Math.floor(c.t / L)].tempo = c.x; });
    write(out, events); return out;
  }
  return { refit, parts, fromFile, readMidi, midiParts, fromMidi, fromPiece, finger, write };
})();
if (typeof module !== 'undefined') module.exports = Import;
