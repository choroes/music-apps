'use strict';
/* Writes a score of the Compose section as MIDI or MusicXML. Guitar Pro files are written by alphaTab, the PDF by LilyPond on the server. */
const Export = (() => {
  const Sc = typeof Score !== 'undefined' ? Score : require('./score.js'), W = Sc.WHOLE, Q = W / 4;
  const SHARP = 'C C# D D# E F F# G G# A A# B'.split(' '), FLAT = 'C Db D Eb E F Gb G Ab A Bb B'.split(' '), VN = ['Main', 'Second', 'Low'], low = S => S.tuning[0] <= 52;

  /* ---------- MIDI ---------- */
  /** The notes as heard: repeats played out, ties joined, one track for each voice. */
  function midi(S) {
    const enc = new TextEncoder(), vlq = n => { const b = [n & 127]; while (n >>= 7) b.unshift(n & 127 | 128); return b; }, u16 = n => [n >> 8 & 255, n & 255], u32 = n => [...u16(n >>> 16), ...u16(n)];
    const text = (k, s) => { const b = [...enc.encode(s)]; return [255, k, ...vlq(b.length), ...b]; };
    const track = ev => { let t = 0; const out = []; ev.sort((a, b) => a[0] - b[0] || a[1] - b[1]).forEach(([at, , b]) => { at = Math.round(at); for (const x of vlq(at - t)) out.push(x); for (const x of b) out.push(x); t = at; }); out.push(0, 255, 47, 0); return [77, 84, 114, 107, ...u32(out.length), ...out]; };
    const flat = { ...S, measures: S.measures.map(M => ({ ...M, tempo: 60 / Q, v: M.v.map(bs => bs.map(({ fx, ...q }) => q)) })) }, line = Sc.timeline(flat);      // at this tempo one second is one tick
    const head = [[0, 0, text(3, S.title)]], last = {}, tempos = []; let tempo = 90; S.measures.forEach(M => tempos.push(tempo = M.tempo || tempo)); const say = (at, k, b) => { const w = b.join(); if (last[k] !== w) { last[k] = w; head.push([at, 1, b]); } };
    line.bars.forEach(b => {
      const M = S.measures[b.m], us = Math.round(6e7 / tempos[b.m]); let [n, d] = M.time; if (b.len !== W * n / d) { d = 4; while (d < 64 && b.len * d % W) d *= 2; if (b.len * d % W === 0) n = b.len * d / W; else [n, d] = M.time; }       // a pickup or an uneven measure gets its real length
      say(b.on, 'sig', [255, 88, 4, n, Math.log2(d), 24, 8]); say(b.on, 'key', [255, 89, 2, Sc.KEYS[M.key] & 255, M.key.endsWith('m') ? 1 : 0]); say(b.on, 'tempo', [255, 81, 3, us >> 16 & 255, us >> 8 & 255, us & 255]); if (M.sec) head.push([b.on, 1, text(6, M.sec)]);
    });
    const tracks = [track(head)];
    [0, 1, 2].forEach(v => {
      const ns = line.notes.filter(n => n.v === v); if (!ns.length) return; const ev = [[0, 0, text(3, VN[v])], [0, 0, [192 + v, low(S) ? 33 : 27]]], next = new Map();
      for (let i = ns.length - 1; i >= 0; i--) { const n = ns[i], p = n.pitch - n.f + Sc.sounds(n), end = Math.min(n.off, next.get(p) ?? Infinity), k = n.tech || []; next.set(p, n.on); if (end <= n.on) continue; const len = (end - n.on) * (k.includes('st') || k.includes('x') ? .5 : 1), vel = [88, 68, 80][v] + (k.includes('ac') ? 20 : 0) - (k.includes('x') ? 25 : 0); ev.push([n.on, 2, [144 + v, p, vel]], [n.on + len, 1, [128 + v, p, 0]]); }
      tracks.push(track(ev));
    });
    return new Uint8Array([77, 84, 104, 100, 0, 0, 0, 6, 0, 1, ...u16(tracks.length), ...u16(Q), ...tracks.flat()]);
  }

  /* ---------- MusicXML ---------- */
  const TYPE = { 1: 'whole', 2: 'half', 4: 'quarter', 8: 'eighth', 16: '16th', 32: '32nd', 64: '64th' };
  const KIND = { '': 'major', m: 'minor', 7: 'dominant', m7: 'minor-seventh', maj7: 'major-seventh', dim: 'diminished', dim7: 'diminished-seventh', m7b5: 'half-diminished', aug: 'augmented', '7#5': 'augmented-seventh', 6: 'major-sixth', m6: 'minor-sixth', 9: 'dominant-ninth', 13: 'dominant-13th', maj9: 'major-ninth', m9: 'minor-ninth', m11: 'minor-11th', 'm(maj7)': 'major-minor', sus4: 'suspended-fourth', sus2: 'suspended-second', 5: 'power' };
  const esc = s => String(s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const alter = a => a === '#' ? 1 : a === 'b' ? -1 : 0;
  /** Two staves with the same notes: the notes in the instrument's clef with all markings, and tablature. */
  function xml(S) {
    const link = Sc.links(S), ends = new Map([...link].map(([a, b]) => [b, a])), out = [];
    const spelled = (n, key) => { const p = S.tuning[n.s - 1] + n.f, w = n.acc === 'sharp' ? SHARP[p % 12] : n.acc === 'flat' ? FLAT[p % 12] : Sc.name(p, key).replace(/-?\d+$/, ''); const a = alter(w[1]); return { step: w[0], a, oct: Math.floor((p - a) / 12) - 1 }; };
    let was = {}, wasAlt = 0, num = S.measures[0].pickup ? 0 : 1; const slurs = [new Map(), new Map()], frees = [[1, 2, 3, 4, 5, 6], [7, 8, 9, 10, 11, 12]];
    // which notes a later tie holds on to
    const holds = new Set(); [0, 1, 2].forEach(v => { let prev = null; S.measures.forEach(M => { if (!M.v[v].length) prev = null; M.v[v].forEach(q => { q.n.forEach(n => { const p = n.tie && prev?.n.find(x => x.s === n.s); if (p) holds.add(p); }); prev = q; }); }); });
    S.measures.forEach((M, m) => {
      const o = [], r = M.rep || {}, nextAlt = S.measures[m + 1]?.rep?.alt || 0, alt = r.alt || 0, nums = [0, 1, 2, 3, 4, 5, 6, 7].filter(k => alt >> k & 1).map(k => k + 1).join(',');
      if (r.open || alt && alt !== wasAlt) o.push(`<barline location="left">${r.open ? '<bar-style>heavy-light</bar-style>' : ''}${alt && alt !== wasAlt ? `<ending number="${nums}" type="start"/>` : ''}${r.open ? '<repeat direction="forward"/>' : ''}</barline>`);
      const at = [], key = Sc.KEYS[M.key], time = M.time.join(); if (!m) at.push(`<divisions>${Q}</divisions>`);
      if (was.key !== M.key) at.push(`<key><fifths>${key}</fifths><mode>${M.key.endsWith('m') ? 'minor' : 'major'}</mode></key>`); if (was.time !== time) at.push(`<time><beats>${M.time[0]}</beats><beat-type>${M.time[1]}</beat-type></time>`); was = { key: M.key, time };
      if (!m) at.push(`<staves>2</staves><clef number="1">${low(S) ? '<sign>F</sign><line>4</line>' : '<sign>G</sign><line>2</line>'}<clef-octave-change>-1</clef-octave-change></clef><clef number="2"><sign>TAB</sign><line>5</line></clef><staff-details number="2"><staff-lines>${S.tuning.length}</staff-lines>${[...S.tuning].reverse().map((p, i) => { const w = SHARP[p % 12]; return `<staff-tuning line="${i + 1}"><tuning-step>${w[0]}</tuning-step>${w[1] ? '<tuning-alter>1</tuning-alter>' : ''}<tuning-octave>${Math.floor(p / 12) - 1}</tuning-octave></staff-tuning>`; }).join('')}${S.capo ? `<capo>${S.capo}</capo>` : ''}</staff-details>${S.capo ? `<transpose><chromatic>${S.capo}</chromatic></transpose>` : ''}`);
      if (at.length) o.push(`<attributes>${at.join('')}</attributes>`);
      if (M.sec) o.push(`<direction placement="above"><direction-type><rehearsal>${esc(M.sec)}</rehearsal></direction-type></direction>`);
      if (M.tempo) o.push(`<direction placement="above"><direction-type><metronome><beat-unit>quarter</beat-unit><per-minute>${M.tempo}</per-minute></metronome></direction-type><sound tempo="${M.tempo}"/></direction>`);
      // accidentals, in the order the notes are read
      const show = new Map(), state = new Map(), sig = {}; 'FCGDAEB'.split('').slice(0, Math.max(0, key)).forEach(s => { sig[s] = 1; }); 'BEADGCF'.split('').slice(0, Math.max(0, -key)).forEach(s => { sig[s] = -1; });
      M.v.flatMap(bs => { let t = 0; return bs.map(q => { const a = t; t += Sc.len(q); return { t: a, q }; }); }).sort((a, b) => a.t - b.t).forEach(({ q }) => q.n.forEach(n => { const p = spelled(n, M.key), k = p.step + p.oct, now = state.get(k) ?? (sig[p.step] || 0); if (!n.tie && (now !== p.a || n.acc)) show.set(n, p.a); if (!n.tie) state.set(k, p.a); }));
      const words = [...(M.ch || []).map(c => ({ ...c, k: 1 })), ...(M.pos || []).map(c => ({ ...c, k: 0 }))].sort((a, b) => a.t - b.t);
      const word = (c, from) => {
        const off = Math.round(c.t - from), of = off ? `<offset>${off}</offset>` : '', h = c.k && /^([A-G])([#b]?)(.*?)(?:\/([A-G])([#b]?))?$/.exec(c.name);
        if (!h) return `<direction placement="above"><direction-type><words font-style="italic">${esc(c.name)}</words></direction-type>${of}</direction>`;
        return `<harmony><root><root-step>${h[1]}</root-step>${h[2] ? `<root-alter>${alter(h[2])}</root-alter>` : ''}</root><kind text="${esc(h[3])}">${KIND[h[3]] || 'other'}</kind>${h[4] ? `<bass><bass-step>${h[4]}</bass-step>${h[5] ? `<bass-alter>${alter(h[5])}</bass-alter>` : ''}</bass>` : ''}${of}</harmony>`;
      };
      const live = [0, 1, 2].filter(v => M.v[v].length), L = Sc.bar(M); let pos = 0, first = true;
      if (!live.length) { words.forEach(c => o.push(word(c, 0))); o.push(`<note><rest measure="yes"/><duration>${Math.round(L)}</duration><voice>1</voice><staff>1</staff></note><backup><duration>${Math.round(L)}</duration></backup><note><rest measure="yes"/><duration>${Math.round(L)}</duration><voice>5</voice><staff>2</staff></note>`); }
      [0, 1].forEach(tab => live.forEach(v => {
        const slurNo = slurs[tab], free = frees[tab], staff = `<staff>${tab + 1}</staff>`;
        if (pos) o.push(`<backup><duration>${pos}</duration></backup>`); pos = 0; let t = 0, run = null; const bs = M.v[v];
        bs.forEach((q, i) => {
          const l = Sc.len(q), dur = Math.round(t + l) - pos; if (first) while (words.length && (words[0].t < t + l || i === bs.length - 1)) o.push(word(words.shift(), t));
          let tup = ''; if (q.tup) { const base = W / q.d * q.tup[1]; if (!run || run.k !== q.tup.join()) { run = { k: q.tup.join(), sum: 0, base }; tup += '<tuplet type="start"/>'; } run.sum += l; const nx = bs[i + 1]; if (!nx?.tup || nx.tup.join() !== run.k || Math.abs(run.sum / run.base - Math.round(run.sum / run.base)) < 1e-6) { tup += '<tuplet type="stop"/>'; run = null; } } else run = null;
          const timing = `<voice>${v + 1 + tab * 4}</voice><type>${TYPE[q.d]}</type>${'<dot/>'.repeat(q.dots || 0)}`, mod = q.tup ? `<time-modification><actual-notes>${q.tup[0]}</actual-notes><normal-notes>${q.tup[1]}</normal-notes></time-modification>` : '', stem = tab ? '<stem>none</stem>' : live.length > 1 ? `<stem>${v ? 'down' : 'up'}</stem>` : '', fx = q.fx || [];
          if (!q.n.length) o.push(`<note><rest/><duration>${dur}</duration>${timing}${mod}${staff}${tup ? `<notations>${tup}</notations>` : ''}</note>`);
          q.n.forEach((n, j) => {
            const p = spelled(n, M.key), k = n.tech || [], has = x => k.includes(x), target = link.get(n), origin = ends.get(n), hold = holds.has(n), N = [], te = [], ar = [];
            if (n.tie) N.push('<tied type="stop"/>'); if (hold) N.push('<tied type="start"/>'); if (!j) N.push(tup);
            const stopLink = origin && slurNo.get(origin); if (stopLink) { N.push(stopLink.slide ? `<slide type="stop" number="${stopLink.no}"/>` : `<slur type="stop" number="${stopLink.no}"/>`); if (!stopLink.slide) te.push(`<${stopLink.up ? 'hammer-on' : 'pull-off'} type="stop"/>`); free.push(stopLink.no); free.sort(); slurNo.delete(origin); }
            if (target && free.length) { const no = free.shift(), slide = has('sl'), up = target.f >= n.f; slurNo.set(n, { no, slide, up }); N.push(slide ? `<slide type="start" line-type="solid" number="${no}"/>` : `<slur type="start" number="${no}"/>`); if (!slide) te.push(`<${up ? 'hammer-on' : 'pull-off'} type="start">${up ? 'H' : 'P'}</${up ? 'hammer-on' : 'pull-off'}>`); }
            if (has('v') && !tab) N.push('<ornaments><wavy-line type="start"/><wavy-line type="stop"/></ornaments>');
            if (has('nh')) te.push('<harmonic><natural/></harmonic>'); if (has('ah')) te.push('<harmonic><artificial/><base-pitch/></harmonic>'); if (has('b') || has('bh')) te.push(`<bend><bend-alter>${has('b') ? 2 : 1}</bend-alter></bend>`); if (has('tp')) te.push('<tap/>');
            if (n.lh && !tab) te.push(`<fingering>${n.lh}</fingering>`); if (n.rh && !tab) te.push(`<pluck>${n.rh}</pluck>`); if (tab) te.push(`<string>${n.s}</string><fret>${n.f}</fret>`); if (te.length) N.push(`<technical>${te.join('')}</technical>`);
            if (has('ac')) ar.push('<accent/>'); if (has('st')) ar.push('<staccato/>'); if (ar.length && !tab) N.push(`<articulations>${ar.join('')}</articulations>`); if (fx.includes('arp') && !tab) N.push('<arpeggiate/>');
            o.push(`<note>${j ? '<chord/>' : ''}<pitch><step>${p.step}</step>${p.a ? `<alter>${p.a}</alter>` : ''}<octave>${p.oct}</octave></pitch><duration>${dur}</duration>${n.tie ? '<tie type="stop"/>' : ''}${hold ? '<tie type="start"/>' : ''}${timing}${show.has(n) && !tab ? `<accidental>${{ 1: 'sharp', '-1': 'flat', 0: 'natural' }[show.get(n)]}</accidental>` : ''}${mod}${stem}${has('x') ? '<notehead>x</notehead>' : ''}${staff}<notations>${N.join('')}</notations>${has('pm') ? '<play><mute>palm</mute></play>' : ''}</note>`);
          });
          pos += dur; t += l;
        });
        first = false;
      }));
      if (r.close || alt && alt !== nextAlt || m === S.measures.length - 1) o.push(`<barline location="right">${r.close || m === S.measures.length - 1 ? '<bar-style>light-heavy</bar-style>' : ''}${alt && alt !== nextAlt ? `<ending number="${nums}" type="${r.close ? 'stop' : 'discontinue'}"/>` : ''}${r.close ? `<repeat direction="backward"${r.close > 2 ? ` times="${r.close}"` : ''}/>` : ''}</barline>`);
      wasAlt = alt; out.push(`<measure number="${M.pickup && !num ? 0 : M.pickup ? 'X' + m : num}"${M.pickup ? ' implicit="yes"' : ''}>${o.join('\n')}</measure>`); if (!M.pickup || !num) num++;
    });
    return `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 4.0 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">\n<score-partwise version="4.0"><work><work-title>${esc(S.title)}</work-title></work><identification>${S.composer ? `<creator type="composer">${esc(S.composer)}</creator>` : ''}<encoding><software>Electric guitar and bass app</software></encoding></identification><part-list><score-part id="P1"><part-name>${low(S) ? 'Bass' : 'Guitar'}</part-name><score-instrument id="P1-I1"><instrument-name>Electric ${low(S) ? 'bass' : 'guitar'}</instrument-name></score-instrument><midi-instrument id="P1-I1"><midi-channel>1</midi-channel><midi-program>${low(S) ? 34 : 28}</midi-program></midi-instrument></score-part></part-list><part id="P1">\n${out.join('\n')}\n</part></score-partwise>\n`;
  }
  return { midi, xml };
})();
if (typeof module !== 'undefined') module.exports = Export;
