'use strict';
/* The score format of the Compose section, and every change that can be made to it. No page code here, so it can be tested alone.
   score:   { format, version, title, composer, tuning (MIDI pitch, string 1 first), capo, measures }
   measure: { time: [2, 4], key: 'D', tempo: 95 (only where it is set), v: [melody, inner, bass] }, each voice a list of beats
   beat:    { d: 1 2 4 8 16 32, dots?, tup?: [3, 2], n: [notes], fx?: ['ras' rasgueado, 'arp' rolled, 'golpe' hit on the body] }, a rest has no notes
   note:    { s: string, f: fret, tie?: true, acc?: 'sharp' | 'flat', lh?: 1-4, rh?: 'p' 'i' 'm' 'a', tech?: [marks], q?: [{ kind, why }] }, q holds doubts
   measure, optional: pickup (its length in ticks), ch: [{ t, name }] chord names, pos: [{ t, name }] positions and barres,
                      rep: { open?: true, close?: times played, alt?: endings as bits }, sec: section name
   tech: h slur, sl slide, v vibrato, nh ah harmonics, st staccato, x muted, pm damped, ap rest stroke, ac accent
   A voice may stop before the barline; an empty list means that the voice is silent there. */
const Score = (() => {
  const WHOLE = 3840, MAXFRET = 24, DURS = [1, 2, 4, 8, 16, 32];
  const MAJ = { C: 0, G: 1, D: 2, A: 3, E: 4, B: 5, 'F#': 6, F: -1, Bb: -2, Eb: -3, Ab: -4, Db: -5, Gb: -6 };
  const MIN = { Am: 0, Em: 1, Bm: 2, 'F#m': 3, 'C#m': 4, 'G#m': 5, 'D#m': 6, Dm: -1, Gm: -2, Cm: -3, Fm: -4, Bbm: -5, Ebm: -6 };
  const KEYS = { ...MAJ, ...MIN };
  const len = b => WHOLE / b.d * (b.dots === 2 ? 1.75 : b.dots ? 1.5 : 1) * (b.tup ? b.tup[1] / b.tup[0] : 1);
  const bar = M => M.pickup || WHOLE * M.time[0] / M.time[1];
  const used = beats => beats.reduce((a, b) => a + len(b), 0);
  const shape = c => ({ d: c.d, ...(c.dots ? { dots: c.dots } : {}), ...(c.tup ? { tup: [...c.tup] } : {}) });
  const beat = (c, n = []) => ({ ...shape(c), n });
  const copy = x => JSON.parse(JSON.stringify(x));
  const held = n => ({ s: n.s, f: n.f, tie: true, ...(n.acc ? { acc: n.acc } : {}) });         // the same note, still ringing: marks stay on its start
  const pitch = (S, n) => S.tuning[n.s - 1] + n.f + (S.capo || 0);           // what sounds
  const measure = (time, key, tempo) => ({ time: [...time], key, ...(tempo ? { tempo } : {}), v: [[], [], []] });
  const create = o => ({ format: 'guitar-score', version: 1, title: o.title || 'Untitled', composer: o.composer || '', tuning: [...o.tuning], capo: o.capo || 0,
    measures: Array.from({ length: o.measures || 8 }, (_, i) => measure(o.time, o.key, i ? 0 : o.tempo)) });

  // every length a single written value can have, longest first
  const VALUES = DURS.flatMap(d => [{ d }, { d, dots: 1 }, { d, tup: [3, 2] }]).filter(c => !(c.d === 32 && c.dots)).map(c => ({ c, t: len(c) })).sort((a, b) => b.t - a.t || !!a.c.tup - !!b.c.tup);
  /** Written values that add up to this many ticks, or as near as they get. Plain values come first; triplets only where needed. */
  function fit(t) {
    const out = [];
    for (const plain of [true, false]) while (t > 0) { const v = VALUES.find(v => v.t <= t && (plain ? !v.c.tup && (t - v.t) % 120 === 0 : v.c.tup)); if (!v) break; out.push(v.c); t -= v.t; }
    return out;
  }
  const rests = t => fit(t).map(c => beat(c));
  /** The beat at or around tick t: its index, start, whether it starts exactly there. Past the last beat, i is the list's length. */
  function find(beats, t) {
    let a = 0; for (let i = 0; i < beats.length; i++) { const l = len(beats[i]); if (t < a + l) return { i, at: a, exact: t === a, beat: beats[i] }; a += l; }
    return { i: beats.length, at: a, exact: t === a, beat: null };
  }
  const pad = (beats, t) => { const u = used(beats); if (t > u) beats.push(...rests(t - u)); };
  /** Empty the ticks a to b of a voice, shortening what reaches in from the left and keeping silence for what reaches out to the right. Returns the index at a. */
  function carve(beats, a, b) {
    pad(beats, a); const keep = [], after = []; let x = 0;
    for (const q of beats) {
      const y = x + len(q);
      if (y <= a) keep.push(q);
      else if (x >= b) after.push(q);
      else {
        if (x < a) fit(a - x).forEach((c, k) => keep.push(beat(c, q.n.map(n => k ? held(n) : { ...n }))));
        if (y > b) after.push(...rests(y - b));
      }
      x = y;
    }
    beats.splice(0, beats.length, ...keep, ...after); return keep.length;
  }
  /** Ties need the same string in the beat before; the fret follows it. Returns the measures that had to change. */
  function mendTies(S, own) {
    [0, 1, 2].forEach(v => {
      let prev = null, from = -1;
      S.measures.forEach((M, m) => {
        if (from >= 0 && from < m - 1) prev = null;
        M.v[v].forEach((q, i) => {
          q.n.forEach((n, j) => {
            if (!n.tie) return; const p = prev && prev.n.find(x => x.s === n.s); if (p && p.f === n.f) return;
            const w = own(m).v[v][i].n[j]; if (p) w.f = p.f; else delete w.tie;
          });
          prev = S.measures[m].v[v][i]; from = m;
        });
        if (M.v[v].length && used(M.v[v]) < bar(M)) prev = null;
      });
    });
  }
  const busy = (S, m, t) => { const u = new Set(); S.measures[m].v.forEach(bs => { const q = find(bs, t); if (q.beat && q.exact) q.beat.n.forEach(n => u.add(n.s)); }); return u; };
  /** Fretted notes just before this place, to know where the hand is. */
  function hand(S, m, t) {
    const f = [];
    for (let k = m; k >= 0 && k > m - 3 && f.length < 6; k--) S.measures[k].v.forEach(bs => { let a = 0; bs.forEach(q => { if (k < m || a <= t) q.n.forEach(n => n.f && f.push([k * 1e5 + a, n.f])); a += len(q); }); });
    if (!f.length) return 2; f.sort((a, b) => b[0] - a[0]); const l = f.slice(0, 5).map(x => x[1]).sort((a, b) => a - b); return l[l.length >> 1];
  }
  /** String and fret choices for a sounding pitch, the most comfortable first. */
  function places(S, p, m, t, not = new Set()) {
    const h = hand(S, m, t), out = [];
    S.tuning.forEach((o, i) => { const f = p - o - (S.capo || 0); if (f >= 0 && f <= MAXFRET && !not.has(i + 1)) out.push({ s: i + 1, f, cost: f ? Math.abs(f - h) + (f > 12 ? 2 : 0) : 1.5 }); });
    return out.sort((a, b) => a.cost - b.cost || a.f - b.f);
  }
  /** Strings and frets for several pitches struck together, keeping strings and staying in one hand position where possible. Null when they cannot be played together. */
  function chord(S, want, m, t, taken) {                               // want: [{ p, s (string it is on now) }]
    const opts = want.map(w => places(S, w.p, m, t, taken).map(o => ({ ...o, cost: o.cost + Math.abs(o.s - w.s) * 1.5 }))); let best = null, low = Infinity;
    const go = (i, pick, cost) => {
      if (cost >= low) return;
      if (i === opts.length) { const f = pick.map(x => x.f).filter(Boolean), c = cost + (f.length ? Math.max(0, Math.max(...f) - Math.min(...f) - 3) * 6 : 0); if (c < low) { low = c; best = pick; } return; }
      for (const o of opts[i]) if (!pick.some(x => x.s === o.s)) go(i + 1, [...pick, o], cost + o.cost);
    };
    go(0, [], 0); return best;
  }
  /** Move the notes of a beat by semitones. False when they have nowhere to go. */
  function shift(S, m, t, q, by) {
    if (!q.n.length) return true;
    const taken = busy(S, m, t); q.n.forEach(n => taken.delete(n.s));
    const to = chord(S, q.n.map(n => ({ p: pitch(S, n) + by, s: n.s })), m, t, taken); if (!to) return false;
    q.n = q.n.map((n, i) => { const { acc, ...rest } = n; if (to[i].s !== n.s) delete rest.lh; return { ...rest, s: to[i].s, f: to[i].f }; }); return true;
  }
  /** What is wrong with a measure's length, per voice. */
  function check(M) {
    const L = bar(M), beatLen = WHOLE / M.time[1];
    return M.v.map((bs, v) => ({ v, diff: bs.length ? Math.round((used(bs) - L) * 1000) / 1000 : 0 })).filter(x => x.diff).map(x => ({ ...x, beats: Math.abs(x.diff) / beatLen }));
  }
  const HARM = { 12: 12, 7: 19, 19: 19, 5: 24, 24: 24, 4: 28, 9: 28, 16: 28 };
  /** The fret whose pitch is heard: harmonics sound higher than where the finger is. */
  const sounds = n => n.tech?.includes('nh') ? HARM[n.f] ?? n.f + 12 : n.tech?.includes('ah') ? n.f + 12 : n.f;
  /** Where each slur and slide leads: the next note struck on the same string, when nothing lies between. Map from note to note. */
  function links(S) {
    const out = new Map();
    [0, 1, 2].forEach(v => { let wait = new Map(); S.measures.forEach(M => { if (!M.v[v].length) wait = new Map(); M.v[v].forEach(q => { const now = new Map(); q.n.forEach(n => { const p = wait.get(n.s); if (n.tie) { if (p) now.set(n.s, p); return; } if (p) out.set(p, n); if (n.tech?.some(k => k === 'h' || k === 'sl')) now.set(n.s, n); }); wait = now; }); if (M.v[v].length && used(M.v[v]) < bar(M)) wait = new Map(); }); });
    return out;
  }
  /** Places that look hard or impossible to play as written: [{ m, v, t, s, why }], in order, one line for each place. */
  function hard(S) {
    const cm = f => 65 * (1 - 2 ** (-f / 12)), line = timeline({ ...S, measures: S.measures.map(({ rep, ...M }) => M) }), N = line.notes, out = [], live = new Map(); let i = 0, hand = null;
    while (i < N.length) {
      const now = N[i].on, hit = []; while (i < N.length && N[i].on < now + .055 && N[i].m === N[hit.length ? i - 1 : i].m && (!hit.length || N[i].t === hit[0].t)) hit.push(N[i++]); const a = hit[0], why = [], at = (n, w) => why.push({ n, w });
      for (const [s, n] of live) if (n.off <= now + .02) live.delete(s);
      for (const n of hit) { const o = live.get(n.s); if (o && o.v !== n.v && n.pitch !== o.pitch) at(n, `String ${n.s} is needed again while the ${['melody', 'inner voice', 'bass'][o.v]} still holds it, so that note will stop early.`); live.set(n.s, n); }
      const held = [...live.values()], down = held.filter(n => n.f), lo = Math.min(...down.map(n => n.f)), hi = Math.max(...down.map(n => n.f));
      if (down.length && down.some(n => hit.includes(n))) {
        const low = down.filter(n => n.f === lo), far = Math.max(...low.map(n => n.s)), near = Math.min(...low.map(n => n.s)), barre = low.length > 1 && !held.some(n => n.f < lo && n.s < far && n.s > near), need = barre ? down.length - low.length + 1 : down.length, wide = cm(hi - .0) - cm(lo), top = down.find(n => n.f === hi && hit.includes(n)) || hit.find(n => n.f) || a;
        if (wide > 13.2) at(top, `Frets ${lo} and ${hi} are held together: a stretch of about ${Math.round(wide)} cm.`); else if (need > 4) at(top, `This needs ${need} left-hand fingers at once.`);
        const by = new Map(); for (const n of down) if (n.lh) { const o = by.get(n.lh); if (o && o.f !== n.f) { at(hit.includes(n) ? n : hit.includes(o) ? o : top, `Finger ${n.lh} is needed at frets ${Math.min(o.f, n.f)} and ${Math.max(o.f, n.f)} at once.`); break; } by.set(n.lh, n); }
        const fresh = hit.filter(n => n.f), mid = cm(Math.min(...fresh.map(n => n.f)) || 1);
        if (fresh.length) { const old = hand; hand = { x: mid, y: cm(Math.max(...fresh.map(n => n.f))), on: now, off: Math.max(...fresh.map(n => n.off)) }; if (old) { const d = Math.max(0, mid - old.y, old.x - hand.y), t = now - old.on; if (d > 11 && t < .32 && d / t > 55) at(fresh[0], `The left hand jumps about ${Math.round(d)} cm in ${t.toFixed(1)} s.`); } }
      }
      const pl = hit.filter(n => !n.soft).sort((x, y) => x.s - y.s), q = S.measures[a.m].v[a.v].length && pl.some(n => n.rolled), rh = new Map();
      if (!q) {
        if (pl.length > 5 || pl.length === 5 && pl[4].s - pl[3].s > 1) at(pl[0], `${pl.length} strings are plucked at once. Roll the chord, or mark a rasgueado.`);
        for (const n of pl) if (n.rh) { const o = rh.get(n.rh); if (o && (n.rh !== 'p' || Math.abs(o.s - n.s) > 1)) { at(n, `Right-hand finger ${n.rh} plucks strings ${Math.min(o.s, n.s)} and ${Math.max(o.s, n.s)} at once.`); break; } rh.set(n.rh, n); }
      }
      why.forEach(({ n, w }) => out.push({ m: n.m, v: n.v, t: n.t, s: n.s, why: w }));
    }
    return out;
  }
  /** The measures in the order they are played, following repeats and endings. */
  function route(S) {
    const X = S.measures, out = []; let i = 0, start = 0, pass = 1, prev = 0;
    while (i < X.length && out.length < 6000) {
      const { open, close = 0, alt = 0 } = X[i].rep || {};
      if (open && i !== start || !alt && prev && !open) { start = i; pass = 1; }
      if (alt && !(alt >> (pass - 1) & 1)) { let top = 0; for (let k = i; k < X.length && X[k].rep?.alt; k++) top |= X[k].rep.alt; if (top >> (pass - 1)) { i++; continue; } }
      out.push(i); prev = alt;
      if (close) {
        let last = close; if (alt) { let top = 0; for (let k = i; k < X.length && X[k].rep?.alt && (k === i || !X[k].rep.open); k++) top |= X[k].rep.alt; last = 32 - Math.clz32(top); }
        if (pass < last) { pass++; i = start; prev = 0; continue; } pass = 1; start = i + 1; prev = 0;
      }
      i++;
    }
    return out;
  }
  /** Notes with their times in seconds, ties joined and repeats played out. Also each measure as it is played, and the total. */
  function timeline(S) {
    const notes = [], bars = [], tempos = [], hits = []; let at = 0, tempo = 90;
    S.measures.forEach(M => tempos.push(tempo = M.tempo || tempo));
    const open = [new Map(), new Map(), new Map()];
    for (const m of route(S)) {
      const M = S.measures[m], sec = 60 / tempos[m] / (WHOLE / 4), L = Math.max(bar(M), ...M.v.map(used));
      bars.push({ m, on: at, sec, len: L });
      M.v.forEach((bs, v) => {
        let t = 0; if (!bs.length) open[v] = new Map();
        bs.forEach((q, i) => {
          const l = len(q), on = at + t * sec, off = on + l * sec, now = new Map(), roll = q.fx?.includes('arp') ? .04 : q.fx?.includes('ras') ? .016 : 0, order = roll ? q.n.map(n => n.s).sort((a, b) => b - a) : []; if (q.fx?.includes('golpe')) hits.push({ on, hit: true });
          q.n.forEach(n => {
            const p = n.tie && open[v].get(n.s);
            if (p) { p.off = off; now.set(n.s, p); } else { const x = { on: roll ? on + Math.min(order.indexOf(n.s) * roll, (off - on) * .6) : on, off, v, m, i, t, s: n.s, f: n.f, pitch: pitch(S, n) }; if (roll) x.rolled = true; if (n.lh) x.lh = n.lh; if (n.rh) x.rh = n.rh; if (n.tech) x.tech = n.tech; notes.push(x); now.set(n.s, x); }
          });
          open[v] = now; t += l;
        });
      });
      at += L * sec;
    }
    notes.sort((a, b) => a.on - b.on); const wait = new Map();                                              // slurs and slides: what they lead to, and which notes they lead into
    notes.forEach(n => { const k = n.v + '/' + n.s, p = wait.get(k); if (p && Math.abs(p.off - n.on) < .07) { if (p.tech.includes('sl')) p.to = sounds(n) - sounds(p); else n.soft = true; } if (n.tech?.some(x => x === 'h' || x === 'sl')) wait.set(k, n); else wait.delete(k); });
    return { notes, bars, hits, end: at };
  }
  /** New tuning: keep the sound (frets move) or keep the frets. Returns the number of notes that could not be placed. */
  function retune(S, tuning, keepSound) {
    const old = S.tuning; let lost = 0; const T = { ...S, tuning };
    S.measures.forEach((M, m) => M.v.forEach(bs => { let t = 0; bs.forEach(q => {
      const kept = [];
      q.n.forEach(n => {
        const want = old[n.s - 1] + n.f; let to = null;
        if (n.s <= tuning.length) { const f = keepSound ? want - tuning[n.s - 1] : n.f; if (f >= 0 && f <= MAXFRET) to = { s: n.s, f }; }
        if (!to) to = places(T, want + (S.capo || 0), m, t, new Set([...q.n.map(x => x.s), ...kept.map(x => x.s)]))[0];
        if (to) kept.push({ ...n, s: to.s, f: to.f }); else lost++;
      });
      q.n = kept; t += len(q);
    }); }));
    S.tuning = [...tuning]; return lost;
  }
  /** Written values from tick t for d ticks, broken at the beats so that the rhythm reads easily. */
  function spell(t, d, M) {
    const [n, e] = M.time, beatLen = e === 8 && n % 3 === 0 ? WHOLE / 8 * 3 : WHOLE / e, out = [];
    while (d > 0) {
      const b = Math.round(t % beatLen), clean = b === 0 && d % 120 === 0, one = clean && VALUES.find(v => v.t === d && !v.c.tup);
      if (one && (d <= beatLen || d % beatLen === 0 || d === beatLen * 1.5)) { out.push(one.c); break; }
      const near = !b && d < beatLen ? d : Math.min(d, beatLen - b), whole = !b && d > beatLen ? Math.floor(d / beatLen) * beatLen : near, l = fit(whole); if (!l.length) break;
      out.push(...l); t += whole; d -= whole;
    }
    return out;
  }
  // chord names, written as in Brazilian songbooks: 7M, m7(b5), 7(9), D7/F#
  const SHAPES = [['', [0, 4, 7]], ['m', [0, 3, 7]], ['7', [0, 4, 7, 10]], ['m7', [0, 3, 7, 10]], ['7M', [0, 4, 7, 11]], ['m7(b5)', [0, 3, 6, 10]], ['°', [0, 3, 6]], ['°7', [0, 3, 6, 9]], ['6', [0, 4, 7, 9]], ['m6', [0, 3, 7, 9]], ['7(9)', [0, 4, 7, 10, 2]], ['7(b9)', [0, 4, 7, 10, 1]], ['7(#9)', [0, 4, 7, 10, 3]], ['7(13)', [0, 4, 7, 10, 9]], ['7(b13)', [0, 4, 7, 10, 8]], ['7(9,13)', [0, 4, 7, 10, 2, 9]], ['7(b9,b13)', [0, 4, 7, 10, 1, 8]], ['7(#11)', [0, 4, 7, 10, 6]], ['7(#5)', [0, 4, 8, 10]], ['m7(9)', [0, 3, 7, 10, 2]], ['m7(11)', [0, 3, 7, 10, 5]], ['7M(9)', [0, 4, 7, 11, 2]], ['7M(#11)', [0, 4, 7, 11, 6]], ['6(9)', [0, 4, 7, 9, 2]], ['m(7M)', [0, 3, 7, 11]], ['(9)', [0, 4, 7, 2]], ['m(9)', [0, 3, 7, 2]], ['m6(9)', [0, 3, 7, 9, 2]], ['(#5)', [0, 4, 8]], ['sus4', [0, 5, 7]], ['7sus4', [0, 5, 7, 10]], ['7sus4(9)', [0, 5, 7, 10, 2]], ['5', [0, 7]]];
  /** A name for the notes that sound together, or null when no common chord fits. */
  function chordName(pitches, key) {
    const pcs = new Set(pitches.map(p => p % 12)), low = Math.min(...pitches) % 12; if (pcs.size < 2) return null; let best = null;
    for (let root = 0; root < 12; root++) SHAPES.forEach(([n, iv], k) => {
      const set = iv.map(x => (x + root) % 12); if ([...pcs].some(p => !set.includes(p))) return;
      const miss = iv.filter((x, i) => !pcs.has(set[i])); if (miss.some(x => x !== 7 && x !== 0)) return;
      const c = (miss.includes(0) ? 6 : 0) + (miss.includes(7) ? (iv.length === 3 ? 3 : 1) : 0) + (root === low ? 0 : 2.2) + iv.length * .5 + k * .02; if (!best || c < best.c) best = { c, root, n };
    });
    if (!best) return null; const nm = p => name(p + 60, key).replace(/-?\d+$/, ''); return nm(best.root) + best.n + (best.root === low ? '' : '/' + nm(low));
  }
  // staff positions: steps counted in letter names from C0
  const LETTERS = [0, 2, 4, 5, 7, 9, 11], SH = [3, 0, 4, 1, 5, 2, 6], sig = key => { const k = KEYS[key] || 0, a = [0, 0, 0, 0, 0, 0, 0]; for (let i = 0; i < Math.abs(k); i++) a[k > 0 ? SH[i] : SH[6 - i]] = Math.sign(k); return a; };
  /** Sounding pitch of a written step in this key. The guitar sounds an octave below what is written. */
  const stepPitch = (step, key) => { const l = (step % 7 + 7) % 7; return Math.floor(step / 7) * 12 + LETTERS[l] + sig(key)[l]; };
  const NAMES = [['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'], ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B']];
  const name = (p, key, acc) => NAMES[acc === 'flat' || acc !== 'sharp' && (KEYS[key] || 0) < 0 ? 1 : 0][p % 12] + (Math.floor(p / 12) - 1);
  return { WHOLE, MAXFRET, DURS, MAJ, MIN, KEYS, len, bar, used, shape, beat, copy, pitch, measure, create, fit, rests, held, route, spell, find, pad, carve, mendTies, busy, places, chord, shift, check, timeline, retune, stepPitch, name, chordName, sounds, links, hard };
})();
if (typeof module !== 'undefined') module.exports = Score;
