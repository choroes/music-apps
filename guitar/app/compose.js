'use strict';
const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
const VOICES = ['melody', 'inner', 'bass'], VNAME = ['Melody', 'Inner', 'Bass'], M = alphaTab.model;
const LOOKS = { dark: { ink: '#e9e4dc', line: '#5b544c', num: '#a39c93', v: ['#ff8a4c', '#4db8da', '#b196f5'] }, paper: { ink: '#222222', line: '#a9a39a', num: '#9a4a22', v: ['#c2410c', '#1f7a96', '#6a45b8'] } };
const DNAME = { 1: 'Whole', 2: 'Half', 4: 'Quarter', 8: 'Eighth', 16: 'Sixteenth', 32: 'Thirty-second', 64: 'Sixty-fourth' }, DKEY = { w: 1, h: 2, q: 4, e: 8, s: 16, t: 32 };
const DGLYPH = { 1: '\uE1D2', 2: '\uE1D3', 4: '\uE1D5', 8: '\uE1D7', 16: '\uE1D9', 32: '\uE1DB' };
const TUNINGS = { Standard: [64, 59, 55, 50, 45, 40], 'Drop D': [64, 59, 55, 50, 45, 38], 'Drop D and G': [64, 59, 55, 50, 43, 38], DADGAD: [62, 57, 55, 50, 45, 38], '7 strings, low C': [64, 59, 55, 50, 45, 40, 36], '7 strings, low B': [64, 59, 55, 50, 45, 40, 35] };
const TIMES = ['2/4', '3/4', '4/4', '2/2', '3/8', '6/8', '9/8', '12/8', '5/4', '7/8'];
const store = (k, v) => { try { localStorage.setItem(k, v); } catch {} }, recall = (k, d) => { try { return localStorage.getItem(k) ?? d; } catch { return d; } };
const make = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids.filter(k => k != null)); return e; };
const status = t => { $('#status').textContent = $('#status').title = t; };
const api = async (path, body) => {
  const r = await fetch(path, body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || r.statusText);
  return r.json();
};

let S = null, sid = null, rev = null;                                 // the open score
let C = { m: 0, v: 0, t: 0, s: 1 }, L = { d: 8 };                     // the cursor, and the length being written
let sel = null, undo = [], redo = [];                                 // sel: { all, v, a: {m, t}, b: {m, t} }, both ends included
const look = () => LOOKS[$('#paper').checked ? 'paper' : 'dark'], vcol = v => look().v[v];
const vox = (v = C.v, m = C.m) => S.measures[m].v[v], here = () => Score.find(vox(), C.t), noteHere = () => here().beat?.n.find(n => n.s === C.s);
const barLen = m => Score.bar(S.measures[m]);

/* ---------- changing the score ---------- */
/** Run a change. fn gets own(m), which hands out a private copy of a measure, so undo can keep the old ones. Returning false drops the change. */
function change(fn) {
  if (!S) return false; if (playing) stop();
  const was = { S: { ...S, measures: [...S.measures] }, C: { ...C }, sel }, mine = new Set();
  const own = m => { const x = S.measures[m]; if (mine.has(x)) return x; const c = Score.copy(x); mine.add(c); return S.measures[m] = c; };
  const back = why => { S = was.S; C = was.C; sel = was.sel; if (why) status(why); return false; };
  const r = fn(own); if (r === false || typeof r === 'string') return back(r);
  Score.mendTies(S, own); undo.push(was); if (undo.length > 200) undo.shift(); redo = []; settle(); touched(); return true;
}
function swap(from, to, word) {
  if (!from.length) return status(`Nothing to ${word}`); if (playing) stop();
  to.push({ S: { ...S, measures: [...S.measures] }, C, sel }); const x = from.pop(); S = x.S; C = x.C; sel = x.sel; settle(); touched();
}
let saver, saving = null, dirty = false;
function touched() { dirty = true; status('Saving...'); clearTimeout(saver); saver = setTimeout(save, 900); draw(); }
async function save() {
  clearTimeout(saver); if (!dirty || !sid) return true; if (saving) { await saving; return save(); }
  dirty = false; const id = sid; let ok = true;
  saving = api('/api/score/' + id, { score: S, rev }).then(r => { if (sid === id) rev = r.rev; if (!dirty) status('Saved'); }, e => { dirty = true; ok = false; status('Not saved: ' + e.message); });
  await saving; saving = null; return ok;
}
/** Keep the cursor on a real place: the start of the beat it is in, or free space before the barline. */
function settle() {
  C.m = Math.max(0, Math.min(S.measures.length - 1, C.m)); C.s = Math.max(1, Math.min(S.tuning.length, C.s));
  const q = here(); if (q.beat) { C.t = q.at; L = Score.shape(q.beat); } else if (C.t >= barLen(C.m)) { const bs = vox(); C.t = bs.length ? q.at - Score.len(bs[bs.length - 1]) : 0; if (bs.length) L = Score.shape(bs[bs.length - 1]); }
  if (sel) { const n = S.measures.length; if (sel.a.m >= n || sel.b.m >= n) sel = null; }
}
function moved(keep) { if (!keep) sel = null; typed = null; settle(); marks(); side(); neck(); if (!playing) { pos = timeOf(C.m, C.t); place(); } reveal(); }

/** The beat under the cursor, made if there is none yet. */
function beatHere(own) {
  const bs = own(C.m).v[C.v], q = Score.find(bs, C.t); if (q.beat) return q.beat;
  Score.pad(bs, C.t); const b = Score.beat(L); bs.push(b); return b;
}
const settled = n => { if (n.q) n.q = n.q.filter(f => f.kind === 'rhythm' || f.kind === 'voice' || f.kind === 'rh'); if (!n.q?.length) delete n.q; };       // the person chose this string and fret, so doubts about them are over
let typed = null;                                                     // the last digit, so that 1 then 2 makes 12
function setFret(s, f, quiet) {
  if (f > Score.MAXFRET) return false;
  const other = [0, 1, 2].find(v => v !== C.v && Score.find(vox(v), C.t).exact && Score.find(vox(v), C.t).beat?.n.some(n => n.s === s));
  if (other !== undefined) return status(`String ${s} is already used by the ${VOICES[other]} here`), false;
  C.s = s; const ok = change(own => { const b = beatHere(own), n = b.n.find(n => n.s === s); if (n) { if (n.f !== f) delete n.lh; n.f = f; delete n.tie; delete n.acc; settled(n); } else b.n.push({ s, f }); });
  if (ok && !quiet) hear(); return ok;
}
function digit(k) {
  const now = performance.now(), at = [C.m, C.v, C.t, C.s].join(); let f = k;
  if (typed && typed.at === at && now - typed.when < 900 && typed.f * 10 + k <= Score.MAXFRET && typed.f) f = typed.f * 10 + k;
  if (setFret(C.s, f)) typed = { f, when: now, at: [C.m, C.v, C.t, C.s].join() };
}
function writePitch(p) {                                              // a written pitch from the staff, without the capo
  const q = here(), had = q.beat?.n.find(n => S.tuning[n.s - 1] + n.f === p); if (had) { C.s = had.s; hear(); return moved(); }
  const to = Score.places(S, p + S.capo, C.m, C.t, Score.busy(S, C.m, C.t))[0];
  if (!to) return status('No free string can play that note here');
  if (setFret(to.s, to.f)) status(`Written on string ${to.s}, fret ${to.f}`);
}
const targets = () => sel ? within() : here().beat ? [{ m: C.m, v: C.v, i: here().i, t: here().at }] : [];
function setLength(c) {
  if (c.d) c = { dots: 0, ...c }; const n = { ...L, ...c }; if (!n.dots) delete n.dots; if (!n.tup) delete n.tup;
  if (n.d === 32 && n.dots) return status('Thirty-seconds cannot be dotted here');
  const list = targets(); if (!list.length) { L = n; return side(); }
  change(own => { list.forEach(x => { const b = own(x.m).v[x.v][x.i]; const k = sel ? { ...Score.shape(b), ...c } : n; delete b.dots; delete b.tup; b.d = k.d; if (k.dots && k.d < 32) b.dots = k.dots; if (k.tup) b.tup = k.tup; }); L = n; });
}
function rest() {
  if (sel) return erase();
  if (here().beat) return change(own => { beatHere(own).n = []; });
  if (change(own => { beatHere(own); })) go(1);
}
function tie() {
  const q = here(); let m = C.m, i = q.i - 1; if (!q.beat && C.t > q.at) return status('There is no note just before this place');
  if (i < 0) { m--; if (m < 0 || Score.used(vox(C.v, m)) < barLen(m)) return status('There is no note just before this place'); i = vox(C.v, m).length - 1; }
  const prev = vox(C.v, m)[i]; if (!prev?.n.length) return status('There is no note just before this place');
  if (!q.beat) return change(own => { beatHere(own).n = prev.n.map(n => ({ s: n.s, f: n.f, tie: true })); });
  const mine = q.beat.n.filter(n => prev.n.some(p => p.s === n.s)); if (!q.beat.n.length) return change(own => { beatHere(own).n = prev.n.map(n => ({ s: n.s, f: n.f, tie: true })); });
  if (!mine.length) return status('The note before is on another string');
  const on = mine.some(n => !n.tie); change(own => { beatHere(own).n.forEach(n => { if (!prev.n.some(p => p.s === n.s)) return; if (on) n.tie = true; else delete n.tie; }); });
}
function erase() {
  if (sel) return change(own => { within().forEach(x => { own(x.m).v[x.v][x.i].n = []; }); });
  if (!noteHere()) return status('No note on this string'); change(own => { const b = beatHere(own); b.n = b.n.filter(n => n.s !== C.s); });
}
function pull() {                                                     // take a beat out, so the measure gets shorter
  if (sel?.all) return dropMeasures();
  if (sel) return change(own => { within().reverse().forEach(x => own(x.m).v[x.v].splice(x.i, 1)); C = { ...C, m: first().m, t: first().t }; sel = null; });
  const q = here();
  if (q.beat) return change(own => { own(C.m).v[C.v].splice(q.i, 1); });
  if (!q.i) return go(-1); if (C.t > q.at) { C.t = q.at; return moved(); }
  change(own => { const b = own(C.m).v[C.v].pop(); C.t = q.at - Score.len(b); });
}
const insert = () => change(own => { const bs = own(C.m).v[C.v], q = Score.find(bs, C.t); if (!q.beat) return 'Type a note here instead'; bs.splice(q.i, 0, Score.beat(L)); });
function transpose(by) {
  const list = targets(); if (!list.length) return status('There is no note here');
  let n = 0; const s = noteHere(), one = !sel && s;
  if (change(own => { for (const x of list) { const M = own(x.m), b = M.v[x.v][x.i]; if (!b.n.length) continue; n++; if (one) { const keep = b.n.filter(k => k.s !== C.s), solo = { ...b, n: b.n.filter(k => k.s === C.s) }; b.n = keep; if (!Score.shift(S, x.m, x.t, solo, by)) return 'That note is out of reach'; b.n = [...keep, ...solo.n]; C.s = solo.n[0].s; } else if (!Score.shift(S, x.m, x.t, b, by)) return `Not moved: a note in measure ${x.m + 1} would be out of reach`; } if (!n) return 'There are no notes to move'; }) && !sel) hear();
}
function otherString(dir) {                                           // the same sound on the next string that can play it
  const n = noteHere(); if (!n) return status('There is no note on this string');
  const not = Score.busy(S, C.m, C.t), p = Score.pitch(S, n), l = Score.places(S, p, C.m, C.t, not).map(x => x.s).filter(s => dir > 0 ? s > n.s : s < n.s).sort((a, b) => dir * (a - b));
  if (!l.length) return status('No free string that way can play this note'); restring(l[0]);
}
function restring(s) { const n = noteHere(), f = Score.pitch(S, n) - S.capo - S.tuning[s - 1]; change(own => { const x = beatHere(own).n.find(x => x.s === n.s); x.s = s; x.f = f; delete x.tie; delete x.lh; settled(x); C.s = s; }); }
function toVoice(v) {
  const q = here(), n = noteHere(); if (!n || v === C.v) return;
  change(own => {
    const M = own(C.m), from = M.v[C.v], to = M.v[v], w = Score.find(to, C.t), x = { ...n }; delete x.tie;
    from[q.i].n = from[q.i].n.filter(k => k.s !== n.s);
    if (w.beat?.n.length) { if (!w.exact) return `The ${VOICES[v]} is holding another note here`; w.beat.n.push(x); }
    else {
      const l = Score.len(from[q.i]); let e = C.t; for (let k = w.i; k < to.length && !to[k].n.length; k++) e = Score.used(to.slice(0, k + 1)); const max = w.i + 0 < to.length && e < Score.used(to) ? e - C.t : l;
      const parts = l <= max ? [Score.shape(from[q.i])] : Score.fit(max), i = Score.carve(to, C.t, C.t + Math.min(l, max)); to.splice(i, 0, ...parts.map((c, k) => Score.beat(c, [k ? Score.held(x) : x])));
    }
    if (from.every(b => !b.n.length)) M.v[C.v] = []; C.v = v;
  });
}
function respell() { const n = noteHere(); if (!n) return; change(own => { const x = beatHere(own).n.find(x => x.s === C.s); x.acc = Score.name(Score.pitch(S, n), S.measures[C.m].key, n.acc).includes('b') ? 'sharp' : 'flat'; }); }

/* ---------- measures, selection, clipboard ---------- */
const blank = m => { const k = S.measures[m]; return Score.measure(k.time, k.key); };
const addMeasure = (at, n = 1) => change(() => { const src = Math.max(0, at - 1); S.measures.splice(at, 0, ...Array.from({ length: n }, () => blank(src))); if (!at) { S.measures[0].tempo = S.measures[n].tempo; const { tempo, ...r } = S.measures[n]; S.measures[n] = r; } C = { ...C, m: at, t: 0 }; sel = null; });
function dropMeasures() {
  const a = sel ? first().m : C.m, b = sel ? last().m : C.m; if (b - a + 1 >= S.measures.length) return status('A score needs at least one measure');
  change(() => { const tempo = S.measures[0].tempo; S.measures.splice(a, b - a + 1); if (!S.measures[0].tempo) S.measures[0] = { ...S.measures[0], tempo }; C = { ...C, m: Math.min(a, S.measures.length - 1), t: 0 }; sel = null; });
}
const before = (a, b) => a.m < b.m || a.m === b.m && a.t <= b.t, first = () => before(sel.a, sel.b) ? sel.a : sel.b, last = () => before(sel.a, sel.b) ? sel.b : sel.a;
/** The beats in the selection. */
function within() {
  const a = first(), b = last(), out = [];
  for (let m = a.m; m <= b.m; m++) for (const v of sel.all ? [0, 1, 2] : [sel.v]) { let t = 0; vox(v, m).forEach((q, i) => { if (sel.all || before(a, { m, t }) && before({ m, t }, b)) out.push({ m, v, i, t }); t += Score.len(q); }); }
  return out;
}
const pickMeasures = (a, b = a) => { sel = { all: true, v: C.v, a: { m: a, t: 0 }, b: { m: b, t: 0 } }; };
function extend(fn) { const a = sel && !sel.all ? sel.a : { m: C.m, t: C.t }; fn(); settle(); sel = { all: false, v: C.v, a, b: { m: C.m, t: C.t } }; moved(true); }
function copy(cut) {
  let clip;
  if (sel?.all) clip = { kind: 'measures', list: S.measures.slice(first().m, last().m + 1) };
  else { const l = targets(); if (!l.length) return status('Nothing to copy here'); clip = { kind: 'beats', list: l.map(x => vox(x.v, x.m)[x.i]) }; }
  store('clip', JSON.stringify(clip)); const w = clip.kind === 'measures' ? 'measure' : 'beat', n = `${clip.list.length} ${w}${clip.list.length > 1 ? 's' : ''}`;
  if (cut) { if (sel?.all) dropMeasures(); else change(own => { targets().forEach(x => { own(x.m).v[x.v][x.i].n = []; }); }); }
  status(`${n} ${cut ? 'cut' : 'copied'}`);
}
function paste() {
  let clip; try { clip = JSON.parse(recall('clip', '')); } catch {} if (!clip) return status('Nothing has been copied yet');
  const list = Score.copy(clip.list); let lost = 0;
  const fits = b => { const k = b.n.filter(n => n.s <= S.tuning.length); lost += b.n.length - k.length; b.n = k; };
  const ok = change(own => {
    if (clip.kind === 'measures') { list.forEach(x => { x.v.flat().forEach(fits); delete x.tempo; }); const at = sel ? first().m : C.m, t = S.measures[0].tempo; S.measures.splice(at, 0, ...list); if (!at) { S.measures[0].tempo = t; const { tempo, ...r } = S.measures[list.length]; S.measures[list.length] = r; } C = { ...C, m: at, t: 0 }; pickMeasures(at, at + list.length - 1); return; }
    if (sel) C = { ...C, m: first().m, t: sel.all ? 0 : first().t }; const a = { m: C.m, t: C.t }; let { m, t } = C, end = a;
    for (const b of list) {
      fits(b); let l = Score.len(b), k = 0;
      while (l > 0) {
        if (t >= barLen(m)) { m++; t = 0; if (m >= S.measures.length) S.measures.push(blank(m - 1)); }
        const room = barLen(m) - t, n = Math.min(l, room), bs = own(m).v[C.v], parts = l <= room && !k ? [Score.shape(b)] : Score.fit(n), i = Score.carve(bs, t, t + n);
        bs.splice(i, 0, ...parts.map((c, z) => Object.assign(Score.beat(c, b.n.map(x => k++ >= b.n.length ? Score.held(x) : { ...x })), b.fx && !z && k <= b.n.length ? { fx: b.fx } : {}))); end = { m, t }; t += n; l -= n;
      }
    }
    sel = { all: false, v: C.v, a, b: end };
  });
  if (ok && lost) status(`Notes left out: ${lost}. This guitar has fewer strings`);
}
function go(dir, shift) {
  const f = () => {
    const bs = vox(), q = here(), U = Score.used(bs), B = barLen(C.m);
    if (dir > 0) {
      const t = q.beat ? q.at + Score.len(q.beat) : C.t + Score.len(L);
      if (t < Math.max(B, U)) { C.t = t; return; }
      if (C.m === S.measures.length - 1) { if (!U || shift) return; const n = undo.length; if (change(() => { S.measures.push(blank(C.m)); })) { C.m++; C.t = 0; } return; }
      C.m++; C.t = 0;
    } else if (C.t > U) C.t = Math.max(U, C.t - Score.len(L));
    else if (q.i > 0 && C.t > 0) C.t = q.at - Score.len(bs[q.i - 1]);
    else if (C.m) { C.m--; const p = vox(); C.t = p.length ? Score.used(p) - Score.len(p[p.length - 1]) : 0; }
  };
  if (shift) extend(f); else { f(); moved(); }
}
const jump = (m, shift) => { const f = () => { C.m = m; C.t = 0; }; if (shift) extend(f); else { f(); moved(); } };

/* ---------- drawing ---------- */
const set = new alphaTab.Settings(), col = h => M.Color.fromJson(h);
Object.assign(set.core, { fontDirectory: new URL('vendor/font/', location.href).href, useWorkers: false, includeNoteBounds: true, enableLazyLoading: true });
set.player.playerMode = 0; set.display.scale = 1; set.display.padding = [22, 26]; set.display.justifyLastSystem = true;
[M.Tuning && 'GuitarTuning', 'EffectDynamics', 'TrackNames', 'ScoreTitle', 'ScoreSubTitle', 'ScoreArtist', 'ScoreAlbum', 'ScoreWords', 'ScoreMusic', 'ScoreWordsAndMusic', 'ScoreCopyright', 'EffectCapo'].forEach(k => set.notation.elements.set(alphaTab.NotationElement[k], false));
const at = new alphaTab.AlphaTabApi($('#at'), set);
let drawn = [], drawnKey = '', B = [], line = null;                   // B[m]: where measure m is on the page
function build(plain) {                                               // plain: for a Guitar Pro file, with real chord names and no colours
  const s = new M.Score(), tr = new M.Track(), st = new M.Staff(), N = S.tuning.length, c = look(), coloured = $('#vcol').checked, fing = plain || $('#fing').checked, right = plain || $('#rfing').checked, names = plain || $('#names').checked;
  s.title = S.title; if (plain) { s.music = S.composer; tr.name = 'Guitar'; tr.shortName = 'Gtr'; } s.addTrack(tr); tr.playbackInfo.program = 24; tr.addStaff(st); st.stringTuning = new M.Tuning('', S.tuning, false); st.displayTranspositionPitch = -12 + (S.capo || 0);                      // written as fingered, whatever the capo
  st.capo = S.capo; st.showTablature = st.showStandardNotation = true;
  const E = M.NoteSubElement, BE = M.BeatSubElement, inks = c.v.map(h => col(coloured ? h : c.ink)), faint = c.v.map(h => col((coloured ? h : c.ink) + '99')), clear = col('#00000000');
  // Ids follow the place in the score, so that lines alphaTab keeps from the last drawing are still found by ties and slurs that start in them.
  S.measures.forEach((X, m) => {
    let ids = m * 4096; const mb = new M.MasterBar(), bar = new M.Bar(); [mb.timeSignatureNumerator, mb.timeSignatureDenominator] = X.time; s.addMasterBar(mb);
    if (X.pickup) mb.isAnacrusis = true; if (X.sec) { mb.section = new M.Section(); mb.section.text = X.sec; } if (X.rep) { if (X.rep.open) mb.isRepeatStart = true; if (X.rep.close) mb.repeatCount = X.rep.close; if (X.rep.alt) mb.alternateEndings = X.rep.alt; }
    const words = [...(names ? X.ch || [] : []), ...(fing ? X.pos || [] : [])].sort((a, b) => a.t - b.t), said = new Map(); let hosts = [];
    if (X.tempo) mb.tempoAutomations.push(M.Automation.buildTempoAutomation(false, 0, X.tempo, 2, true));
    st.addBar(bar); bar.id = m; bar.clef = M.Clef.G2; bar.keySignature = Score.KEYS[X.key]; bar.keySignatureType = X.key.endsWith('m') ? 1 : 0;
    X.v.forEach((bs, v) => {
      const vo = new M.Voice(); bar.addVoice(vo);
      if (!bs.length) { const b = new M.Beat(); b.id = ids++; if (v) b.isEmpty = true; else { b.duration = 1; if (X.v[1].length || X.v[2].length) b.isEmpty = true; } vo.addBeat(b); return; }
      let t = 0; bs.forEach(q => {
        const b = new M.Beat(); b.id = ids++; hosts.push({ t, b }); t += Score.len(q); b.duration = q.d; b.dots = q.dots || 0; if (q.tup) [b.tupletNumerator, b.tupletDenominator] = q.tup; vo.addBeat(b); for (const k of q.fx || []) { if (k === 'ras') b.rasgueado = M.Rasgueado.Ii; if (k === 'arp') b.brushType = M.BrushType.ArpeggioDown; if (k === 'golpe') b.golpe = M.GolpeType.Finger; }
        if (!plain) { b.style = new M.BeatStyle(); [1, 2, 3, 4, 7, 8, 9, 10].forEach(k => b.style.colors.set(k, inks[v])); b.style.colors.set(BE.StandardNotationRests, faint[v]); b.style.colors.set(BE.GuitarTabRests, clear); }
        q.n.forEach(n => {
          const x = new M.Note(); x.id = ids++; x.string = N - n.s + 1; x.fret = n.f; if (n.tie) x.isTieDestination = true;
          { if (fing && n.lh) x.leftHandFinger = n.lh; if (right && n.rh) x.rightHandFinger = 'pima'.indexOf(n.rh); }
          for (const k of n.tech || []) { if (k === 'h') x.isHammerPullOrigin = true; if (k === 'sl') x.slideOutType = M.SlideOutType.Shift; if (k === 'v') x.vibrato = M.VibratoType.Slight; if (k === 'nh') { x.harmonicType = M.HarmonicType.Natural; x.harmonicValue = n.f; } if (k === 'ah') { x.harmonicType = M.HarmonicType.Artificial; x.harmonicValue = 12; } if (k === 'st') x.isStaccato = true; if (k === 'x') x.isDead = true; if (k === 'pm') x.isPalmMute = true; if (k === 'ap') x.accentuated = M.AccentuationType.Heavy; if (k === 'ac') x.accentuated = M.AccentuationType.Normal; }
          if (n.acc) x.accidentalMode = n.acc === 'sharp' ? M.NoteAccidentalMode.ForceSharp : M.NoteAccidentalMode.ForceFlat;
          if (!plain) { x.style = new M.NoteStyle(); [E.StandardNotationNoteHead, E.StandardNotationAccidentals, E.GuitarTabFretNumber, E.StandardNotationEffects, E.GuitarTabEffects].forEach(k => x.style.colors.set(k, inks[v])); } b.addNote(x);
        });
      });
    });
    if (words.length) { if (plain) { hosts = hosts.filter(h => h.b.voice.index === 0 || !X.v[0].length); }  if (!hosts.length) hosts = bar.voices[0].beats.map(b => ({ t: 0, b })); words.forEach(w => { const h = hosts.filter(h => h.t <= w.t).sort((a, b) => b.t - a.t)[0] || hosts[0]; if (plain && X.ch?.includes(w)) { const id = 'c' + w.name, k = new M.Chord(); k.name = w.name; k.showDiagram = k.showFingering = false; k.strings = S.tuning.map(() => -1); if (!st.chords?.has(id)) st.addChord(id, k); h.b.chordId = id; return; } said.set(h.b, [...(said.get(h.b) || []), w.name + (w.why ? ' ?' : '')]); }); said.forEach((l, b) => { b.text = l.join('  '); }); }
  });
  s.finish(set); return s;
}
/** Where to start redrawing for a change in measure a: the first line at or before it that no tie, slur or slide runs into, because alphaTab draws those from both lines. */
function redrawFrom(a) {
  const starts = m => { while (m > 0 && B[m] && B[m - 1] && B[m - 1].sy === B[m].sy) m--; return m; }, last = m => [0, 1, 2].map(v => S.measures[m].v[v].at(-1));
  const runsIn = m => S.measures[m].v.some(bs => bs[0]?.n.some(n => n.tie)) || last(m - 1).some(q => q?.n.some(n => n.tech?.some(k => k === 'h' || k === 'sl')));
  a = starts(a); while (a > 0 && runsIn(a)) a = starts(a - 1); return a;
}
function draw() {
  const c = look(), key = [S.title, S.tuning, S.capo, $('#paper').checked, $('#vcol').checked, $('#fing').checked, $('#rfing').checked, $('#names').checked, sid].join('|'), R = set.display.resources;
  let a = 0; const same = key === drawnKey; if (same) { while (a < drawn.length && drawn[a] === S.measures[a]) a++; if (a >= S.measures.length && a === drawn.length) { after(); return; } }
  R.mainGlyphColor = R.secondaryGlyphColor = R.scoreInfoColor = col(c.ink); R.staffLineColor = col(c.line); R.barSeparatorColor = col(c.line); R.barNumberColor = col(c.num);
  drawn = [...S.measures]; drawnKey = key; line = Score.timeline(S); load3(); at.updateSettings();
  at.renderScore(build(), [0], same ? { reuseViewport: true, firstChangedMasterBar: redrawFrom(Math.max(0, Math.min(a, S.measures.length - 1) - 1)) } : undefined);
}
at.error.on(e => { console.error(e); status('The score could not be drawn. Undo brings the last version back.'); });
at.postRenderFinished.on(() => { if (S) after(); });
function after() {
  const lk = at.boundsLookup; B = S.measures.map((X, m) => {
    const mb = lk?.findMasterBarByIndex(m); if (!mb || !mb.bars.length) return null; const [n, t] = mb.bars.map(b => b.visualBounds), pts = new Map(), by = [new Map(), new Map(), new Map()], notes = [];
    mb.bars.forEach((bb, k) => bb.beats.forEach(q => {
      const v = q.beat.voice.index, i = q.beat.index; if (!X.v[v]?.[i]) return; let t0 = 0; for (let j = 0; j < i; j++) t0 += Score.len(X.v[v][j]);
      if (!pts.has(t0)) pts.set(t0, q.onNotesX); by[v].set(t0, q.onNotesX);
      q.notes?.forEach(z => { const h = z.noteHeadBounds; notes.push({ tab: k === 1, v, i, t: t0, s: S.tuning.length - z.note.string + 1, x: h.x, y: h.y, w: h.w, h: h.h }); });
    }));
    const r = mb.visualBounds, x0 = pts.get(0) ?? Math.max(r.x + 24, Math.min(...mb.bars[0].beats.map(q => q.realBounds.x + 14), r.x + r.w * .5)); pts.set(0, x0);
    const end = Math.max(barLen(m), ...X.v.map(Score.used)); pts.delete(end); const list = [...pts].sort((a, b) => a[0] - b[0]); list.push([end, r.x + r.w - 4]);
    return { x: r.x, w: r.w, sy: n.y, gap: n.h / 4, ty: t.y, str: t.h / (S.tuning.length - 1), bottom: t.y + t.h, pts: list, notes, sys: mb.staffSystemBounds?.index ?? 0 };
  });
  marks(); doubtMarks(); side(); neck(); if (!playing) pos = timeOf(C.m, C.t); place(); if (!playing) reveal();
}
const open2 = n => n?.q?.filter(f => f.kind !== 'rh') || [];           // right-hand doubts cover most notes, so they show only in the panel
function doubtMarks() {                                               // a dotted line under each tab number that still carries a doubt
  let d = ''; if ($('#doubts').checked) B.forEach((b, m) => b?.notes.forEach(n => { if (n.tab && open2(vox(n.v, m)[n.i]?.n.find(x => x.s === n.s)).length) d += `M${n.x - 1} ${n.y + n.h}h${n.w + 2}`; }));
  $('#dub path').setAttribute('d', d); let h = '';
  if ($('#hard').checked) for (const x of hardList()) { const n = B[x.m]?.notes.find(n => n.tab && n.v === x.v && n.s === x.s && Math.abs(n.t - x.t) < 1); if (n) { const cx = n.x + n.w / 2, y = B[x.m].bottom + 5; h += `M${cx} ${y}l5 8h-10z`; } } $('#dub .hard').setAttribute('d', h);
}
function xAt(m, t) { const p = B[m].pts; let i = 0; while (i < p.length - 2 && p[i + 1][0] <= t) i++; const [a, x] = p[i], [b, y] = p[i + 1] || p[i]; return b > a ? x + (y - x) * Math.max(0, Math.min(1, (t - a) / (b - a))) : x; }
const box = (cls, x, y, w, h, c, text) => { const e = make('div', { className: cls, textContent: text || '' }); e.style.cssText = `left:${x}px;top:${y}px;width:${w}px;height:${h}px;${c ? `--c:${c}` : ''}`; return e; };
function marks() {
  const o = $('#over'), keep = $('#head') || make('div', { id: 'head', hidden: true }); o.replaceChildren(keep); if (!S || !B[C.m]) return;
  if (sel) { const a = first(), z = last(); for (let m = a.m; m <= z.m; m++) { const b = B[m]; if (!b) continue; let x1 = b.x, x2 = b.x + b.w; if (!sel.all) { if (m === a.m) x1 = xAt(m, a.t) - 9; if (m === z.m) { const q = Score.find(vox(sel.v, m), z.t); x2 = q.beat ? Math.max(xAt(m, z.t) + 12, xAt(m, q.at + Score.len(q.beat)) - 9) : xAt(m, z.t) + 12; } } o.append(box('selbox', x1, b.sy - 8, x2 - x1, b.bottom - b.sy + 16)); } }
  S.measures.forEach((X, m) => {
    const b = B[m]; if (!b) return; const w = problems(m, true); if (w.length) { const e = box('bad', b.x + 3, b.bottom + 12, b.w - 6, 16, '', w.length > 1 ? `${w.length} voices don't fill the measure exactly` : w[0]); e.style.overflow = 'hidden'; e.title = w.join('\n'); o.append(e); }
  });
  const b = B[C.m], x = xAt(C.m, C.t), c = vcol(C.v), cy = b.ty + (C.s - 1) * b.str;
  o.append(box('col', x - 9, b.sy - 6, 18, b.bottom - b.sy + 12, c), box('cur', x - 10, cy - 9, 20, 18, c));
  const n = b.notes.find(n => !n.tab && n.v === C.v && n.t === C.t && n.s === C.s); if (n) o.append(box('head', n.x - 4, n.y - 4, n.w + 8, n.h + 8, c));
}
const beats = x => { const r = Math.round(x * 100) / 100, f = { .25: '¼', .5: '½', .75: '¾', .33: '⅓', .67: '⅔' }[Math.round(r % 1 * 100) / 100]; return r === 1 ? '1 beat' : `${f ? (Math.floor(r) || '') + f : r} ${r < 1 ? 'beat' : 'beats'}`; };
function problems(m, quiet) {                                         // a measure still being written is not marked as too short
  return Score.check(S.measures[m]).filter(x => !(quiet && x.diff < 0 && m === C.m && x.v === C.v)).map(x => `${VNAME[x.v]}: ${beats(x.beats)} too ${x.diff > 0 ? 'many' : 'few'}`);
}
function reveal() {
  const w = $('#scorewrap'), b = B[playing ? line.bars[barAt(pos)].m : C.m]; if (!b) return; const top = b.sy - 44, bot = b.bottom + 34;
  if (top < w.scrollTop || bot > w.scrollTop + w.clientHeight) w.scrollTo({ top: Math.max(0, Math.min(top, playing || bot - top > w.clientHeight ? top : top < w.scrollTop ? top : bot - w.clientHeight)), behavior: playing && !matchMedia('(prefers-reduced-motion: reduce)').matches ? 'smooth' : 'auto' });
}

/* ---------- mouse ---------- */
function spot(e) {                                                    // what is under the pointer
  if (!S) return null; const r = $('#at').getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top; let m = -1, d = 1e9;
  B.forEach((b, i) => { if (!b) return; const dy = Math.max(b.sy - 46 - y, y - b.bottom - 24, 0), dx = Math.max(b.x - x, x - b.x - b.w, 0); if (dy * 5 + dx < d) { d = dy * 5 + dx; m = i; } });
  if (m < 0 || d > 200) return null; const b = B[m], tab = y > (b.sy + b.gap * 4 + b.ty) / 2 + 6;
  const hit = b.notes.find(n => n.tab === tab && Math.abs(n.x + n.w / 2 - x) < n.w / 2 + 3 && Math.abs(n.y + n.h / 2 - y) < n.h / 2 + 1); if (hit) return { m, t: hit.t, s: hit.s, v: hit.v, tab, hit: true };
  const U = Score.used(vox(C.v, m)), ts = new Set(b.pts.slice(0, -1).map(p => p[0])); if (U < barLen(m)) ts.add(U);
  const own = t => { const q = Score.find(vox(C.v, m), t); return q.beat ? q.at : t; }; let t = 0, best = 1e9; ts.forEach(k => { const q = Math.abs(xAt(m, k) - x); if (q < best) { best = q; t = own(k); } });
  const s = Math.max(1, Math.min(S.tuning.length, Math.round((y - b.ty) / b.str) + 1)), step = 38 - Math.round((y - b.sy) / (b.gap / 2));
  return { m, t, s, v: C.v, tab, step, p: Score.stepPitch(step, S.measures[m].key) };
}
const canWrite = h => h && !h.tab && !h.hit && $('#write').checked && !playing;
let press = null;
function ghost(h) {
  $('#ghost')?.remove(); if (!canWrite(h)) return; const b = B[h.m], g = box('', xAt(h.m, h.t) - 6, b.sy + (38 - h.step) * b.gap / 2 - b.gap / 2, 13, b.gap, vcol(C.v)); g.id = 'ghost';
  const to = Score.places(S, h.p + S.capo, h.m, h.t, Score.busy(S, h.m, h.t))[0]; g.append(make('span', { textContent: Score.name(h.p, S.measures[h.m].key) + (to ? `, string ${to.s}, fret ${to.f}` : ': out of reach') })); $('#over').append(g);
}
$('#score').onpointerdown = e => {
  if (e.button || !S) return; const h = spot(e); if (!h) return; e.preventDefault(); $('#scorewrap').focus({ preventScroll: true }); press = { h, x: e.clientX, y: e.clientY, drag: false };
  $('#score').setPointerCapture(e.pointerId); if (e.shiftKey) { press.done = true; extend(() => { C.m = h.m; C.t = h.t; }); }
};
$('#score').onpointermove = e => {
  if (!press) return ghost(spot(e)); if (press.done && !press.drag) return; if (!press.drag && Math.abs(e.clientX - press.x) < 7) return;
  if (!press.drag) { press.drag = true; $('#ghost')?.remove(); if (playing) stop(); C = { ...C, m: press.h.m, t: press.h.t, v: press.h.v }; sel = null; settle(); sel = { all: false, v: C.v, a: { m: C.m, t: C.t }, b: { m: C.m, t: C.t } }; }
  const h = spot(e); if (h) { const q = Score.find(vox(sel.v, h.m), h.t); sel = { ...sel, b: { m: h.m, t: q.beat ? q.at : h.t } }; marks(); }
};
$('#score').onpointerup = e => {
  const p = press; press = null; if (!p || p.done) return; if (p.drag) { C = { ...C, ...sel.b }; return moved(true); }
  const h = p.h; if (playing) { stop(); } if (canWrite(h)) { C = { ...C, m: h.m, t: h.t }; sel = null; settle(); return writePitch(h.p); }
  C = { ...C, m: h.m, t: h.t, v: h.v, s: h.tab || h.hit ? h.s : C.s }; moved(); if (h.hit) hear();
};
$('#score').onpointercancel = () => { press = null; }; $('#score').onpointerleave = () => $('#ghost')?.remove();
$('#score').ondblclick = e => { const h = spot(e); if (h && !canWrite(h)) { pickMeasures(h.m); moved(true); } };

/* ---------- guitar neck ---------- */
const svgel = (tag, a, text) => { const e = document.createElementNS('http://www.w3.org/2000/svg', tag); for (const k in a) e.setAttribute(k, a[k]); if (text !== undefined) e.textContent = text; return e; };
let nk = null;
function buildNeck() {
  const N = S.tuning.length, X = 74, T = 16, W = 1200 - X - 14, gap = 138 / (N - 1), F = 19, full = 1 - 2 ** (-F / 12), fx = f => X + W * (1 - 2 ** (-f / 12)) / full, low = T + gap * (N - 1);
  const svg = svgel('svg', { viewBox: '0 0 1200 190', role: 'img', 'aria-label': 'Guitar neck. Click a fret to write that note.' }); svg.append(svgel('rect', { x: X, y: T - 8, width: W, height: low - T + 16, rx: 3, fill: '#2b211a' }));
  [3, 5, 7, 9, 12, 15, 17, 19].forEach(f => (f === 12 ? [T + gap, low - gap] : [(T + low) / 2]).forEach(y => svg.append(svgel('circle', { cx: (fx(f - 1) + fx(f)) / 2, cy: y, r: 5, fill: '#463a30' }))));
  for (let f = 0; f <= F; f++) { svg.append(svgel('line', { x1: fx(f), x2: fx(f), y1: T - 8, y2: low + 8, stroke: f ? '#7d7166' : '#e8dfd2', 'stroke-width': f ? 2 : 6 })); if (f) svg.append(svgel('text', { x: (fx(f - 1) + fx(f)) / 2, y: 184, 'text-anchor': 'middle', 'font-size': 14, fill: '#a39c93' }, f)); }
  S.tuning.forEach((p, i) => { const y = T + gap * i; svg.append(svgel('line', { x1: X, x2: 1186, y1: y, y2: y, stroke: '#c9bca9', 'stroke-width': 1 + i * .4 }), svgel('text', { x: 14, y: y + 5, 'text-anchor': 'middle', 'font-size': 14, fill: '#a39c93' }, Score.name(p, 'C').replace(/-?\d/, ''))); });
  const g = svgel('g', {}); svg.append(g); $('#neck').replaceChildren(svg); nk = { g, fx, T, gap, X, key: S.tuning.join() };
  svg.onclick = e => {
    if (playing) stop(); const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(svg.getScreenCTM().inverse()), s = Math.max(1, Math.min(N, Math.round((p.y - T) / gap) + 1)); let f = 0; if (p.x > X) { f = 1; while (f < F && p.x > fx(f)) f++; }
    sel = null; if (noteHere()?.s === s && noteHere().f === f) return erase(); setFret(s, f);
  };
}
/* the 3D guitar, loaded only when it is first shown */
let g3 = null, g3wait = null;
const load3 = () => { if (g3 && S && line) { g3.load(line.notes.map(n => ({ string: n.s, fret: n.f, voice: VOICES[n.v], on: n.on, off: n.off, lh: n.lh || 0, rh: n.rh || '' })), S.tuning, S.capo || 0); look3(); } };
const look3 = () => { if (g3 && !playing && S) g3.update(timeOf(C.m, C.t) + .012, true); };
async function show3() {
  const on = !!S && $('#g3on').checked; $('#g3c').hidden = !on; if (!on) { g3wait = g3 || g3wait; g3 = null; return; } if (g3) return;
  try {
    if (!g3wait) { const { Guitar3D } = await import('./view3d.js'); g3wait ||= new Guitar3D($('#g3canvas'), Object.fromEntries(VOICES.map((v, i) => [v, LOOKS.dark.v[i]]))); g3wait.view(recall('c-g3view', 'fretboard')); }
    if (!S || !$('#g3on').checked) return; g3 = g3wait; g3.set('hands', $('#g3hands').checked); g3.size(); load3();
  } catch (e) { $('#g3c').hidden = true; $('#g3on').checked = false; status('The 3D guitar needs WebGL, which this browser has turned off'); }
}
function neck(list) {
  if (!list) look3();
  if (!S || $('#neck').hidden) return; if (nk?.key !== S.tuning.join()) buildNeck();
  if (!list) { list = []; [0, 1, 2].forEach(v => { const q = Score.find(vox(v), C.t); q.beat?.n.forEach(n => list.push({ s: n.s, f: n.f, v, dim: !q.exact || v !== C.v })); }); }
  nk.g.replaceChildren(...list.filter(n => n.f <= 19).flatMap(n => { const x = n.f ? (nk.fx(n.f - 1) + nk.fx(n.f)) / 2 : nk.X - 24, y = nk.T + nk.gap * (n.s - 1); return [svgel('circle', { cx: x, cy: y, r: n.dim ? 9 : 12, fill: LOOKS.dark.v[n.v], opacity: n.dim ? .6 : 1 }), svgel('text', { x, y: y + 5, 'text-anchor': 'middle', 'font-size': 13, 'font-weight': 700, fill: '#14100c' }, n.f)]; }));
}

/* ---------- side panel and toolbar ---------- */
const btn = (text, fn, props = {}) => { const b = make('button', { textContent: text, ...props }); b.onclick = () => { fn(); $('#scorewrap').focus({ preventScroll: true }); }; return b; };
const press2 = (e, on) => e.setAttribute('aria-pressed', !!on);
function side() {
  $$('[data-voice]').forEach(b => press2(b, +b.dataset.voice === C.v)); $$('[data-d]').forEach(b => press2(b, +b.dataset.d === L.d)); press2($('#dot'), L.dots); press2($('#trip'), L.tup); $('#undo').disabled = !undo.length; $('#redo').disabled = !redo.length;
  const p = $('#panel'), y = p.scrollTop; p.replaceChildren(); if (!S) return;
  const X = S.measures[C.m], n = noteHere(), q = here(), card = (title, ...k) => p.append(make('div', { className: 'card' }, make('h2', { textContent: title }), ...k));
  $$('[data-tab]').forEach(b => press2(b, b.dataset.tab === tab));
  if (sel) {
    const a = first().m + 1, b = last().m + 1, k = within().length;
    card(sel.all ? (a === b ? `Measure ${a} selected` : `Measures ${a} to ${b} selected`) : `${k} ${VOICES[sel.v]} beat${k === 1 ? '' : 's'} selected`,
      make('div', { className: 'pair' }, btn('Copy', () => copy()), btn('Cut', () => copy(true)), btn('Paste', paste)), make('p', { className: 'lab', textContent: 'Move the notes' }),
      make('div', { className: 'pair' }, btn('Half step up', () => transpose(1)), btn('Half step down', () => transpose(-1)), btn('Octave up', () => transpose(12)), btn('Octave down', () => transpose(-12))),
      make('div', { className: 'pair' }, btn('Turn into rests', erase), sel.all ? btn('Delete measures', dropMeasures) : btn('Remove beats', pull)));
  }
  const beat = X.time[1], place = `Measure ${C.m + 1}, beat ${beats(C.t / (Score.WHOLE / beat) + 1).replace(/ beats?/, '')}`, name = b => (b.dots ? 'Dotted ' : '') + (b.dots ? DNAME[b.d].toLowerCase() : DNAME[b.d]) + (b.tup ? ' triplet' : '');
  if (tab === 'note') if (n) {
    const real = Score.pitch(S, n), alt = Score.places(S, real, C.m, C.t, new Set([...Score.busy(S, C.m, C.t)].filter(s => s !== n.s))).sort((a, b) => a.s - b.s);
    card(`${Score.name(real - S.capo, X.key, n.acc)}, string ${n.s}, fret ${n.f}`, make('p', { textContent: `${place}. ${name(q.beat)}${n.tie ? ', tied' : ''}` + (S.capo ? `. Sounds ${Score.name(real, X.key)}` : '') }),
      alt.length > 1 ? make('p', { className: 'lab', textContent: 'Play it on' }) : null, alt.length > 1 ? make('div', { className: 'opts' }, ...alt.map(o => { const b = btn(`String ${o.s}, fret ${o.f}`, () => o.s !== n.s && restring(o.s)); press2(b, o.s === n.s); return b; })) : null,
      ...(n.q || []).map((f, k) => make('div', { className: 'flag' }, make('div', { textContent: `${KINDS[f.kind] || 'Doubt'}: ${f.why}` }), btn('Checked', () => change(own => { const x = beatHere(own).n.find(x => x.s === C.s); x.q.splice(k, 1); if (!x.q.length) delete x.q; })))),
      make('p', { className: 'lab', textContent: 'Voice' }), make('div', { className: 'opts' }, ...VNAME.map((w, v) => { const b = btn(w, () => toVoice(v)); press2(b, v === C.v); return b; })),
      make('div', { className: 'pair' }, [1, 3, 6, 8, 10].includes((real - S.capo) % 12) ? btn('Sharp or flat', respell) : null, btn('Delete note', erase)));
  } else card(place, make('p', { textContent: q.beat ? `${q.beat.n.length ? name(q.beat) : name(q.beat) + ' rest'}, string ${C.s}` : `Empty, string ${C.s}` }), make('p', { textContent: `Type a fret number to write a ${VOICES[C.v]} note.` }));
  if (tab === 'note') { markCard(card, n, q); chordCard(card, X); }
  if ($('#hard').checked) { const l = hardList(), here = l.filter(x => x.m === C.m && Math.abs(x.t - C.t) < 1); if (l.length) card(`Hard to play (${l.length})`, ...(here.length ? here.map(x => make('p', { textContent: x.why })) : [make('p', { textContent: 'Marked with a triangle under the tablature. These are estimates, so trust your own hands first.' })]), make('div', { className: 'pair' }, btn('Previous', () => step(-1, l)), btn('Next', () => step(1, l)))); }
  const left = doubtList(); if (left.length) card(`Doubts (${left.length})`, make('p', { textContent: 'Notes with a dotted line need your check.' }), make('div', { className: 'pair' }, btn('Previous', () => step(-1)), btn('Next', () => step(1)), sel ? btn('Selection is right', () => change(own => within().forEach(x => own(x.m).v[x.v][x.i].n.forEach(n => delete n.q)))) : null));
  if (tab === 'measure') {
  const bad = Score.check(X);
  card(`Measure ${C.m + 1} of ${S.measures.length}`, ...bad.map(x => { const d = make('div', { className: 'flag' }, make('div', { textContent: `${VNAME[x.v]}: ${beats(x.beats)} too ${x.diff > 0 ? 'many' : 'few'}` })); if (x.diff < 0) d.append(btn('Fill with rests', () => change(own => Score.pad(own(C.m).v[x.v], barLen(C.m))))); return d; }),
    make('div', { className: 'pair' }, btn('Add before', () => addMeasure(C.m)), btn('Add after', () => addMeasure(C.m + 1))), make('div', { className: 'pair' }, btn('Select', () => { pickMeasures(C.m); moved(true); }), btn('Paste', paste), btn('Delete', () => { sel = null; dropMeasures(); })));
  repeatCard(card, X);
  card('Score', make('p', { textContent: `Here: ${X.key.replace('m', '')} ${X.key.endsWith('m') ? 'minor' : 'major'}, ${X.time.join('/')}, ${tempoAt(C.m)} a minute` }), make('p', { textContent: `Strings ${S.tuning.map(t => Score.name(t, 'C')).join(' ')}${S.capo ? `, capo ${S.capo}` : ''}` }), make('div', { className: 'pair' }, btn('Whole score', () => ask(false)), btn('Change from here', askChange), btn('Earlier versions', versions)), S.imported ? make('div', { className: 'pair' }, btn('What the import changed', () => tell(S.imported))) : null);
  }
  p.scrollTop = y;
}
/* ---------- export ---------- */
function hand(data, type, ext, title = S.title) { const a = make('a', { href: URL.createObjectURL(new Blob([data], { type })), download: (title.replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().replace(/\.+$/, '') || 'Score') + ext }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000); status(`Saved ${a.download} in your downloads`); }
async function exportAs(kind) {
  $('#out').open = false; if (!S) return; if (playing) stop();
  try {
    if (kind === 'pdf') {
      status('Drawing the PDF. A long piece can take a minute...'); const T = S, opts = { lh: $('#fing').checked, rh: $('#rfing').checked, names: $('#names').checked };
      const r = await fetch('/api/scores/pdf', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ score: S, opts }) }); if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || r.statusText);
      hand(await r.blob(), 'application/pdf', '.pdf', T.title);
    }
    if (kind === 'mid') hand(Export.midi(S), 'audio/midi', '.mid');
    if (kind === 'musicxml') hand(Export.xml(S), 'application/vnd.recordare.musicxml+xml', '.musicxml');
    if (kind === 'gp') hand(new alphaTab.exporter.Gp7Exporter().export(build(true), set), 'application/octet-stream', '.gp');
  } catch (e) { status('Not exported: ' + e.message); }
}
/* ---------- markings ---------- */
let tab = recall('c-tab', 'note'); if (tab !== 'measure') tab = 'note';
const TNAME = { h: 'Slur', sl: 'Slide', v: 'Vibrato', nh: 'Natural harmonic', ah: 'Artificial harmonic', st: 'Staccato', x: 'Muted', pm: 'Damped', ap: 'Rest stroke', ac: 'Accent' }, FNAME = { ras: 'Rasgueado', arp: 'Rolled chord', golpe: 'Hit on the body' };
const marked = () => sel ? within().map(x => vox(x.v, x.m)[x.i].n).flat().filter(n => !n.tie) : noteHere() ? [noteHere()] : [];
/** Change the note under the cursor, or every struck note in the selection. */
function onNotes(fn) {
  if (!marked().length) return status('Put the cursor on a note first'), false;
  return change(own => { if (sel) within().forEach(x => own(x.m).v[x.v][x.i].n.forEach(n => { if (!n.tie) fn(n); })); else fn(beatHere(own).n.find(n => n.s === C.s)); });
}
const forget = (n, kind) => { if (n.q) n.q = n.q.filter(f => f.kind !== kind); if (!n.q?.length) delete n.q; };
const setLeft = k => onNotes(n => { if (k && n.f) n.lh = k; else delete n.lh; forget(n, 'lh'); }), setRight = k => onNotes(n => { if (k) n.rh = k; else delete n.rh; forget(n, 'rh'); });
function setTech(k) {
  const l = marked(), on = l.length && l.every(n => n.tech?.includes(k)); if (!onNotes(n => { const t = (n.tech || []).filter(x => x !== k && !(k === 'nh' && x === 'ah') && !(k === 'ah' && x === 'nh')); if (!on) t.push(k); if (t.length) n.tech = t; else delete n.tech; }) || on || sel || k !== 'h' && k !== 'sl') return;
  const q = here(); let nx = vox()[q.i + 1]; if (!nx && C.m + 1 < S.measures.length) nx = vox(C.v, C.m + 1)[0]; if (!nx?.n.some(n => n.s === C.s && !n.tie)) status(`The ${k === 'h' ? 'slur' : 'slide'} shows once the next note is on the same string`);
}
function setFx(k) {
  const l = targets(); if (!l.length) return status('Put the cursor on a beat first'); const at = x => vox(x.v, x.m)[x.i], on = l.every(x => at(x).fx?.includes(k));
  change(own => { l.forEach(x => { const b = own(x.m).v[x.v][x.i], f = (b.fx || []).filter(y => y !== k && !(k === 'ras' && y === 'arp') && !(k === 'arp' && y === 'ras')); if (!on && (k === 'golpe' || b.n.length > 1)) f.push(k); if (f.length) b.fx = f; else delete b.fx; }); if (!on && !l.some(x => at(x).fx?.includes(k))) return 'This needs a chord of two notes or more'; }) && !on && !sel && hear();
}
const choices = (l, on, fn, names) => make('div', { className: 'opts' }, ...l.map(k => { const b = btn(names ? names[k] : k || 'None', () => fn(k)); press2(b, on(k)); return b; }));
function markCard(card, n, q) {
  const l = marked(), all = fn => l.length && l.every(fn), T = targets(); if (!T.length) return;
  card('Markings', ...(l.length ? [make('p', { textContent: 'Left-hand finger' }), choices([0, 1, 2, 3, 4], k => all(n => (n.lh || 0) === k), setLeft), make('p', { className: 'lab', textContent: 'Right-hand finger' }), choices(['', 'p', 'i', 'm', 'a'], k => all(n => (n.rh || '') === k), setRight), make('p', { className: 'lab', textContent: 'How it is played' }), choices(Object.keys(TNAME), k => all(n => n.tech?.includes(k)), setTech, TNAME)] : []),
    make('p', { className: 'lab', textContent: 'The whole beat' }), choices(Object.keys(FNAME), k => T.every(x => vox(x.v, x.m)[x.i].fx?.includes(k)), setFx, FNAME));
}
/** Put a name at the cursor in a measure's list of chords or positions, or take it away. */
const setName = (field, name) => change(own => { const X = own(C.m), l = (X[field] || []).filter(c => c.t !== C.t); if (name) l.push({ t: C.t, name }); l.sort((a, b) => a.t - b.t); if (l.length) X[field] = l; else delete X[field]; });
function suggest() {
  const ps = [0, 1, 2].flatMap(v => { const q = Score.find(vox(v), C.t); return q.beat ? q.beat.n.map(n => S.tuning[n.s - 1] + n.f) : []; }); let more = ps;
  if (new Set(ps.map(p => p % 12)).size < 3) { const end = C.t + Score.WHOLE / S.measures[C.m].time[1]; more = [0, 1, 2].flatMap(v => { let t = 0; return vox(v).flatMap(q => { const a = t; t += Score.len(q); return a < end && t > C.t ? q.n.map(n => S.tuning[n.s - 1] + n.f) : []; }); }); }
  const n = more.length && (Score.chordName(more, S.measures[C.m].key) || Score.chordName(ps, S.measures[C.m].key)); if (!n) return status('No common chord fits these notes'); setName('ch', n); status(`Suggested ${n} from the notes here`);
}
const ROMAN = ['', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII', 'XIII', 'XIV'];
function chordCard(card, X) {
  const c = X.ch?.find(c => c.t === C.t), p = X.pos?.find(c => c.t === C.t), i = make('input', { type: 'text', id: 'chord', value: c?.name || '', maxLength: 38, placeholder: 'Am7(9)', autocomplete: 'off', spellcheck: false }); i.setAttribute('aria-label', 'Chord name here');
  i.onchange = () => { const v = i.value.trim(); if (v !== (c?.name || '')) setName('ch', v); }; i.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); i.blur(); $('#scorewrap').focus({ preventScroll: true }); } if (e.key === 'Escape') { i.value = c?.name || ''; $('#scorewrap').focus({ preventScroll: true }); } };
  const r = /^(½?C)?([IVX]+)$/.exec(p?.name || ''), kind = make('select'), f = make('select'); [['', 'No position'], ['P', 'Position'], ['C', 'Barre'], ['½C', 'Half barre']].forEach(([v, t]) => kind.append(make('option', { value: v, textContent: t }))); ROMAN.slice(1).forEach(k => f.append(make('option', { value: k, textContent: k })));
  if (p && !r) kind.append(make('option', { value: 'own', textContent: p.name })); kind.value = p ? r ? r[1] || 'P' : 'own' : ''; const fr = noteHere()?.f, low = Math.min(...[0, 1, 2].flatMap(v => Score.find(vox(v), C.t).beat?.n.map(n => n.f).filter(Boolean) || [])); f.value = r ? r[2] : ROMAN[Number.isFinite(low) ? Math.min(14, low) : 1]; f.disabled = !kind.value || kind.value === 'own'; kind.setAttribute('aria-label', 'Position or barre'); f.setAttribute('aria-label', 'Fret');
  kind.onchange = f.onchange = () => { if (kind.value !== 'own') setName('pos', kind.value && (kind.value === 'P' ? '' : kind.value) + f.value); };
  card('Chord and position here', c?.why ? make('div', { className: 'flag' }, make('div', { textContent: c.why }), btn('Checked', () => change(own => { delete own(C.m).ch.find(x => x.t === C.t).why; }))) : null, make('div', { className: 'line' }, i, btn('Suggest', suggest)), make('div', { className: 'line' }, kind, f));
}
const tempoAt = m => { while (m > 0 && !S.measures[m].tempo) m--; return S.measures[m].tempo; };
const setRep = (m, fn) => change(own => { const X = own(m), r = { ...X.rep }; fn(r); ['open', 'close', 'alt'].forEach(k => { if (!r[k]) delete r[k]; }); if (Object.keys(r).length) X.rep = r; else delete X.rep; });
function repeatCard(card, X) {
  const r = X.rep || {}, m = C.m, chk = (text, on, fn) => { const i = make('input', { type: 'checkbox', checked: !!on }); i.onchange = () => fn(i.checked); return make('label', { className: 'sw' }, text, i); }, times = make('input', { type: 'number', min: 2, max: 20, value: r.close || 2 }), sec = make('input', { type: 'text', value: X.sec || '', maxLength: 60, placeholder: 'A, B, Coda' });
  times.onchange = () => { const k = Math.round(+times.value); if (k >= 2 && k <= 20) setRep(m, r => { r.close = k; }); }; sec.setAttribute('aria-label', 'Section name'); times.setAttribute('aria-label', 'Times played'); sec.onchange = () => change(own => { const w = own(m); if (sec.value.trim()) w.sec = sec.value.trim(); else delete w.sec; });
  const most = Math.max(...X.v.map(Score.used)), full = Score.WHOLE * X.time[0] / X.time[1];
  card('Repeats and sections', sel ? btn('Repeat the selected measures', () => { const a = first().m, b = last().m; change(own => { own(a).rep = { ...S.measures[a].rep, open: true }; own(b).rep = { ...S.measures[b].rep, close: S.measures[b].rep?.close || 2 }; }); }) : null,
    chk('Repeat starts here', r.open, on => setRep(m, r => { r.open = on; })), chk('Repeat ends here', r.close, on => setRep(m, r => { r.close = on ? 2 : 0; })), r.close ? make('div', { className: 'line' }, 'Played', times, 'times') : null,
    make('p', { className: 'lab', textContent: 'Only on this time through' }), choices([1, 2, 3, 4], k => (r.alt || 0) >> k - 1 & 1, k => setRep(m, r => { r.alt = (r.alt || 0) ^ 1 << k - 1; })),
    make('div', { className: 'line' }, 'Section', sec), X.pickup || most > 0 && most < full ? chk('Pickup measure', X.pickup, on => change(own => { const w = own(m); if (on) w.pickup = most; else delete w.pickup; })) : null);
}
function askChange() {
  const X = S.measures[sel ? first().m : C.m]; fillKeys('#g-key'); const t = X.time.join('/'); $('#g-time').replaceChildren(...(TIMES.includes(t) ? TIMES : [...TIMES, t]).map(k => make('option', { value: k, textContent: k })));
  $('#g-key').value = X.key; $('#g-time').value = t; $('#g-tempo').value = tempoAt(sel ? first().m : C.m); $('#g-until').options[2].disabled = !sel; $('#g-until').value = sel ? 'sel' : 'next'; $('#g-err').hidden = true; $('#chgh').textContent = `Change from measure ${(sel ? first().m : C.m) + 1}`; $('#chg').showModal();
}
function applyChange(e) {
  e.preventDefault(); const a = sel ? first().m : C.m, X = S.measures[a], key = $('#g-key').value, time = $('#g-time').value.split('/').map(Number), tempo = +$('#g-tempo').value, until = $('#g-until').value, N = S.measures.length, was = tempoAt(a); let why = '';
  if (!(tempo >= 20 && tempo <= 400)) why = 'The tempo must be between 20 and 400.';
  const stop = same => { if (until === 'sel') return last().m; if (until === 'end') return N - 1; let k = a; while (k + 1 < N && same(S.measures[k + 1])) k++; return k; }, newKey = key !== X.key, newTime = String(time) !== String(X.time);
  if (!why && (newKey || newTime || tempo !== was)) {
    const kEnd = stop(x => x.key === X.key), tEnd = stop(x => String(x.time) === String(X.time));
    if (!change(own => {
      if (newKey) for (let k = a; k <= kEnd; k++) own(k).key = key;
      if (tempo !== was) { if (until === 'sel' && last().m + 1 < N && !S.measures[last().m + 1].tempo) own(last().m + 1).tempo = was; if (until !== 'next') for (let k = a + 1; k <= (until === 'sel' ? last().m : N - 1); k++) if (S.measures[k].tempo) delete own(k).tempo; if (a && tempoAt(a - 1) === tempo) delete own(a).tempo; else own(a).tempo = tempo; }
      if (newTime) { if ($('#g-fit').checked) { const out = Import.refit(S.measures.slice(a, tEnd + 1), time); if (typeof out === 'string') { why = out; return false; } S.measures.splice(a, tEnd + 1 - a, ...out); C = { ...C, m: a, t: 0 }; sel = null; } else for (let k = a; k <= tEnd; k++) { const w = own(k); w.time = [...time]; delete w.pickup; } }
    })) why ||= 'Nothing was changed.';
  }
  if (why) { $('#g-err').textContent = why; $('#g-err').hidden = false; } else $('#chg').close();
}
const fillKeys = id => $(id).replaceChildren(make('optgroup', { label: 'Major' }, ...Object.keys(Score.MAJ).map(k => make('option', { value: k, textContent: k + ' major' }))), make('optgroup', { label: 'Minor' }, ...Object.keys(Score.MIN).map(k => make('option', { value: k, textContent: k.slice(0, -1) + ' minor' }))));
const KINDS = { pitch: 'Note', string: 'String and fret', lh: 'Left hand', rh: 'Right hand', rhythm: 'Rhythm', voice: 'Voice' };
let dl = [], dlFor = null;
function doubtList() {
  if (dlFor === S.measures && dl.of?.length === S.measures.length && dl.of.every((x, i) => x === S.measures[i])) return dl;
  dl = []; S.measures.forEach((X, m) => X.v.forEach((bs, v) => { let t = 0; bs.forEach(q => { q.n.forEach(n => { if (open2(n).length) dl.push({ m, v, t, s: n.s }); }); t += Score.len(q); }); })); dl.sort((a, b) => a.m - b.m || a.t - b.t || a.s - b.s); dl.of = [...S.measures]; dlFor = S.measures; return dl;
}
let hl = [], hlOf = [];                                               // the playability warnings of the score as it is now
function hardList() { if (hlOf.length !== S.measures.length || hlOf.some((x, i) => x !== S.measures[i])) { hl = Score.hard(S); hlOf = [...S.measures]; } return hl; }
function step(dir, l = doubtList()) {
  const cmp = x => x.m - C.m || x.t - C.t || x.s - C.s; if (!l.length) return;
  const x = dir > 0 ? l.find(x => cmp(x) > 0) || l[0] : l.findLast(x => cmp(x) < 0) || l[l.length - 1]; C = { m: x.m, v: x.v, t: x.t, s: x.s }; moved();
}
const setVoice = v => { C.v = v; typed = null; moved(); };

/* ---------- sound ---------- */
let ac, syn, playing = false, pos = 0, raf, feeder, queue = [], z0 = 0, p0 = 0, range = null;
const sounding = () => S.tuning.map(t => t + S.capo), asNote = n => ({ string: n.s, fret: Score.sounds(n), voice: VOICES[n.v], on: n.on, off: n.off, ...(n.tech ? { tech: n.tech } : {}) });
function sound() { if (!syn) { ac = new AudioContext(); let s = {}; try { s = JSON.parse(recall('sound', '{}')); } catch {} syn = new Nylon(ac, s); } return ac.resume(); }
function hear() { if (!$('#hear').checked || playing) return; const q = here(); if (!q.beat) return; const n = noteHere(); sound(); if (q.beat.fx?.includes('golpe')) knock(ac.currentTime + .01); if (n) strike(ac.currentTime + .01, { ...n, v: C.v, on: 0, off: .7 }, .7); }
/** Pluck a note and shape it: vibrato, a slide towards the next note, a slur without a new pluck, an accent. */
function strike(when, n, len) {
  syn.pluck(when, asNote(n), len, 0, sounding()); const k = n.tech || [], x = syn.str[n.s]; if (!x || !n.soft && !n.to && !k.some(t => t === 'v' || t === 'ac' || t === 'ap')) return;
  const g = x.g.gain, bend = x.s.detune, end = x.end - .4, level = { melody: 1, inner: .55, bass: .85 }[VOICES[n.v]];
  if (n.soft || k.includes('ac') || k.includes('ap')) { const v = level * (n.soft ? .62 : 1) * (k.includes('ac') || k.includes('ap') ? 1.4 : 1); g.cancelScheduledValues(when); if (n.soft) { g.setValueAtTime(0, when); g.linearRampToValueAtTime(v, when + .012); } else g.setValueAtTime(v, when); g.setTargetAtTime(0, Math.max(end, when + .02), .045); }
  const slide = n.to ? Math.min(.16, len * .4) : 0, wait = Math.min(.18, len * .25), sway = len - slide - wait;
  if (k.includes('v') && sway > .12) { const N = Math.ceil(sway * 60), c = new Float32Array(N); for (let i = 0; i < N; i++) { const t = i / (N - 1); c[i] = 20 * Math.sin(2 * Math.PI * 5.4 * t * sway) * Math.min(1, t * 5) * Math.min(1, (1 - t) * 8); } bend.setValueCurveAtTime(c, when + wait, sway); }
  if (slide) { const a = when + len - slide + .002; bend.setValueAtTime(0, a); bend.linearRampToValueAtTime(n.to * 100, when + len); }
}
function knock(when) {                                                // a hit on the guitar's body: a low thump and the click of the finger
  const o = ac.createOscillator(), g = ac.createGain(), n = ac.createBufferSource(), f = ac.createBiquadFilter(), h = ac.createGain(), b = ac.createBuffer(1, ac.sampleRate * .06, ac.sampleRate), d = b.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * Math.exp(-i / ac.sampleRate / .008);
  o.frequency.setValueAtTime(190, when); o.frequency.exponentialRampToValueAtTime(95, when + .05); g.gain.setValueAtTime(1.1, when); g.gain.exponentialRampToValueAtTime(.001, when + .16); o.connect(g).connect(syn.in); o.start(when); o.stop(when + .18);
  n.buffer = b; f.type = 'bandpass'; f.frequency.value = 1500; f.Q.value = .7; h.gain.value = .9; n.connect(f).connect(h).connect(syn.in); n.start(when); taps.add(o).add(n); n.onended = () => { taps.delete(o); taps.delete(n); };
}
const taps = new Set();
const barOf = m => line?.bars.find(b => b.m === m), timeOf = (m, t) => { const b = barOf(m); return b ? b.on + t * b.sec : 0; };      // the first time a measure is played
function barAt(s) { const b = line.bars; let a = 0, z = b.length - 1; while (a < z) { const k = (a + z + 1) >> 1; b[k].on <= s + 1e-6 ? a = k : z = k - 1; } return a; }
const rate = () => $('#speed').value / 100;
function loopRange() { const a = sel ? first() : { m: C.m, t: 0 }, z = sel ? last() : a; if (sel && !sel.all) { const q = Score.find(vox(sel.v, z.m), z.t); return [timeOf(a.m, a.t), timeOf(z.m, q.beat ? q.at + Score.len(q.beat) : z.t)]; } return [timeOf(a.m, 0), timeOf(z.m, barOf(z.m)?.len || 0)]; }
async function play(from) {
  if (!S || playing) return; line = Score.timeline(S); if (!line.notes.length && !line.hits.length) return status('There are no notes to play yet');
  playing = true; await sound(); if (!playing) return; range = $('#loop').checked ? loopRange() : null; pos = from ?? pos; if (range && (pos < range[0] || pos >= range[1] - .02)) pos = range[0]; if (pos >= line.end - .05) pos = 0;
  $('#play').setAttribute('aria-label', 'Pause'); $('#play use').setAttribute('href', '#i-pause'); $('#ghost')?.remove(); syn.prepare(line.notes.map(asNote), 0, sounding()); start(ac.currentTime + .06); feeder = setInterval(feed, 40); frame();
}
let q0 = 0, qp = 0, ahead = false;                                     // the pass whose notes are being handed out; ahead: it is already the next time round the loop
const pass = from => { queue = [...line.notes, ...line.hits].filter(n => n.on >= from - .01 && (!range || n.on < range[1] - .001)).sort((a, b) => a.on - b.on); };
function start(when) { z0 = q0 = when; p0 = qp = pos; ahead = false; pass(pos); }
function feed() {                                                     // hands notes to the sound ahead of time, on its own timer, so slow drawing cannot delay them
  if (!playing) return; const r = rate(), now = ac.currentTime, end = range ? range[1] : line.end; pos = p0 + Math.max(0, now - z0) * r;
  if (range && pos >= end) { if (!ahead) round(r); z0 = q0; p0 = qp; ahead = false; pos = p0 + Math.max(0, now - z0) * r; } else if (!range && pos >= line.end) return stop();
  const out = () => { while (queue.length && q0 + (queue[0].on - qp) / r < now + .25) { const n = queue.shift(); if (n.hit) { knock(Math.max(now, q0 + (n.on - qp) / r)); continue; } strike(Math.max(now, q0 + (n.on - qp) / r), n, (n.off - n.on) / r); } };
  out(); if (range && !ahead && !queue.length && pos + .25 * r >= end) { round(r); out(); }
}
function round(r) { q0 = z0 + (range[1] - p0) / r; qp = range[0]; ahead = true; pass(qp); }
function pace2() { const now = ac.currentTime; p0 = pos; z0 = now; if (ahead) q0 = now + (range[1] - pos) / rate(); else { q0 = z0; qp = p0; } }
function frame() { if (!playing) return; feed(); if (!playing) return; place(); raf = requestAnimationFrame(frame); }
function stop() { if (!playing) return; playing = false; clearInterval(feeder); cancelAnimationFrame(raf); syn?.hush(); taps.forEach(x => { try { x.stop(); } catch {} }); taps.clear(); $('#play').setAttribute('aria-label', 'Play'); $('#play use').setAttribute('href', '#i-play'); pos = timeOf(C.m, C.t); place(); marks(); neck(); }
let lastBar = -1;
function place() {
  const h = $('#head'), mm = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`, end = line?.end || 0, k = $('#seek'), f = end ? pos / end * 100 : 0;
  $('#clock').textContent = `${mm(pos)} / ${mm(end)}`; k.style.setProperty('--p', f + '%'); if (document.activeElement !== k || playing) k.value = f * 10; if (!h) return; h.hidden = !playing; if (!playing) { lastBar = -1; return; }
  const k2 = barAt(pos), now = line.bars[k2], m = now.m, b = B[m]; if (!b) return; const x = xAt(m, (pos - now.on) / now.sec); h.style.transform = `translate(${x}px,${b.sy - 10}px)`; h.style.height = b.bottom - b.sy + 20 + 'px';
  g3?.update(pos); if (k2 !== lastBar) { lastBar = k2; reveal(); }
  if (!$('#neck').hidden) { const on = new Map(); for (const n of line.notes) { if (n.on > pos) break; if (n.off > pos) on.set(n.s, n); } const key = [...on.values()].map(n => n.on + '/' + n.s).join(); if (key !== place.key) { place.key = key; neck([...on.values()]); } }
}

/* ---------- opening, making and setting up scores ---------- */
async function open(id) {
  if (sid && !await save()) { $('#piece').value = sid; return; } if (playing) stop();
  const r = await api('/api/score/' + encodeURIComponent(id)); S = r.score; sid = r.id; rev = r.rev; undo = []; redo = []; sel = null; dirty = false; C = { m: 0, v: 0, t: 0, s: 1 }; L = { d: 8 }; store('score', id); show();
  status(''); $('#scorewrap').scrollTop = 0; settle(); draw(); $('#scorewrap').focus({ preventScroll: true });
}
function show() { $('#blank').hidden = !!S; $('#score').hidden = !S; ['tools', 'setup', 'out'].forEach(k => { $('#' + k).hidden = !S; }); $('#piece').hidden = !S; $('#sub').textContent = S?.composer || ''; $('#neck').hidden = !S || !$('#neckon').checked; show3(); }
async function list(want) {
  const l = await api('/api/scores'), el = $('#piece'); el.replaceChildren(...l.map(p => make('option', { value: p.id, textContent: p.title }))); want ||= recall('score', '');
  const id = l.some(p => p.id === want) ? want : l[0]?.id; if (id) { el.value = id; if (id !== sid) await open(id); } else show();
}
const readTuning = t => { const l = t.trim().split(/[\s,]+/).map(x => { const m = /^([A-Ga-g])([#b]?)(-?\d)$/.exec(x); return m ? { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 }[m[1].toLowerCase()] + (m[2] === '#' ? 1 : m[2] ? -1 : 0) + (+m[3] + 1) * 12 : NaN; }); return l.length >= 4 && l.length <= 8 && l.every(x => x >= 16 && x <= 90) ? l : null; };
let fresh = true;
function ask(isNew) {
  fresh = isNew; const X = S?.measures[0], pick = (s, l, v) => { $(s).replaceChildren(...l.map(k => make('option', { value: k, textContent: k }))); if (v && !l.includes(v)) $(s).append(make('option', { value: v, textContent: v })); if (v) $(s).value = v; };
  $('#dlgh').textContent = isNew ? 'New score' : 'Score settings'; $('#ok').textContent = isNew ? 'Create' : 'Apply'; $('#f-mbox').hidden = !isNew; $('#f-keep').hidden = isNew; $('#f-err').hidden = true;
  fillKeys('#f-key');
  $('#f-key').value = isNew ? 'C' : X.key; pick('#f-time', TIMES, isNew ? '2/4' : X.time.join('/')); $('#f-tempo').value = isNew ? 90 : X.tempo; $('#f-measures').value = 8; $('#f-title').value = isNew ? '' : S.title; $('#f-composer').value = isNew ? '' : S.composer; $('#f-capo').value = isNew ? 0 : S.capo;
  const t = isNew ? TUNINGS.Standard : S.tuning; $('#f-tuning').value = t.map(p => Score.name(p, 'C')).join(' '); $('#f-preset').replaceChildren(...[...Object.keys(TUNINGS), 'Custom'].map(k => make('option', { value: k, textContent: k }))); preset(); $('#f-mixed').hidden = isNew || new Set(S.measures.map(x => x.key + x.time)).size < 2; $('#dlg').showModal(); $('#f-title').focus();
}
const preset = () => { const t = readTuning($('#f-tuning').value); $('#f-preset').value = Object.keys(TUNINGS).find(k => String(TUNINGS[k]) === String(t)) || 'Custom'; };
async function apply(e) {
  e.preventDefault(); const wrong = t => { $('#f-err').textContent = t; $('#f-err').hidden = false; }, v = k => $('#f-' + k).value, tuning = readTuning(v('tuning')), tempo = +v('tempo'), capo = +v('capo'), n = +v('measures');
  if (!v('title').trim()) return wrong('Give the score a title.'); if (!tuning) return wrong('Write each string as a letter and an octave, such as E4 B3 G3 D3 A2 E2.');
  if (!(tempo >= 20 && tempo <= 400)) return wrong('The tempo must be between 20 and 400.'); if (!(Number.isInteger(capo) && capo >= 0 && capo <= 12)) return wrong('The capo must be between 0 and 12.'); if (fresh && !(Number.isInteger(n) && n >= 1 && n <= 400)) return wrong('Start with 1 to 400 measures.');
  const o = { title: v('title').trim(), composer: v('composer').trim(), key: v('key'), time: v('time').split('/').map(Number), tempo, capo, tuning, measures: n };
  if (fresh) { try { if (sid && !await save()) return wrong('The open score could not be saved first.'); const r = await api('/api/scores', { score: Score.create(o) }); $('#dlg').close(); await list(r.id); } catch (x) { wrong(x.message); } return; }
  let lost = 0, old = S.measures[0]; $('#dlg').close();
  change(own => {
    S.title = o.title; S.composer = o.composer; S.capo = o.capo; const key = o.key !== old.key, time = String(o.time) !== String(old.time);
    if (key || time) S.measures.forEach((x, m) => { const w = own(m); if (key) w.key = o.key; if (time) w.time = [...o.time]; }); if (tempo !== old.tempo) own(0).tempo = tempo;
    if (String(tuning) !== String(S.tuning)) { S.measures.forEach((x, m) => own(m)); lost = Score.retune(S, tuning, $('input[name=keep]:checked').value === '1'); }
  });
  $('#sub').textContent = S.composer; const op = $('#piece').selectedOptions[0]; if (op) op.textContent = S.title; if (lost) status(`Notes removed because this tuning can't play them: ${lost}. Undo brings them back.`);
}
/* ---------- importing ---------- */
let got = null;                                                       // the file being imported: { parts, make(part, options) }
const nameOf = f => f.replace(/\.[^.]+$/, '').replace(/_/g, ' ');
async function askImport() {
  got = null; $('#i-err').hidden = true; $('#i-one').hidden = false; $('#i-two').hidden = true; $('#i-ok').hidden = true; $('#i-file').value = ''; if (!$('#imp').open) $('#imp').showModal();
  const box = $('#i-pieces'); box.replaceChildren(); let l = []; try { l = await api('/api/pieces'); } catch {}
  if (!l.length) box.append(make('p', { textContent: 'No transcriptions yet.' })); l.forEach(p => { const b = make('button', { type: 'button', textContent: p.title }); b.onclick = () => takePiece(p.id); box.append(b); });
}
const wrong2 = t => { $('#i-err').textContent = t; $('#i-err').hidden = !t; };
async function takeFile(file) {
  if (!file) return; if (!$('#imp').open) await askImport(); wrong2('');
  try {
    if (file.size > 30e6) throw new Error('This file is too large for a score.'); const bytes = new Uint8Array(await file.arrayBuffer()), ext = (/\.([^.]+)$/.exec(file.name) || [])[1]?.toLowerCase(), title = nameOf(file.name);
    if (['mscz', 'mscx', 'sib', 'musx', 'ptb', 'tg', 'pdf'].includes(ext)) throw new Error(`Compose cannot read .${ext} files. ${ext === 'pdf' ? 'Use a Guitar Pro, MusicXML or MIDI file.' : 'Open it in the program it came from and export it as MusicXML.'}`);
    if (ext === 'mid' || ext === 'midi') { const mid = Import.readMidi(bytes); got = { parts: Import.midiParts(mid), make: (p, o) => Import.fromMidi(mid, p, { ...o, name: file.name }), title }; }
    else { const cfg = new alphaTab.Settings(); if (/^gp[345]$/.test(ext)) cfg.importer.encoding = 'windows-1252'; let x; try { x = alphaTab.importer.ScoreLoader.loadScoreFromBytes(bytes, cfg); } catch (e) { console.warn(e); throw new Error('This file could not be read. Compose takes Guitar Pro, MusicXML and MIDI files.'); } got = { parts: Import.parts(alphaTab, x), make: (p, o) => Import.fromFile(alphaTab, x, p, { ...o, name: file.name }), title: x.title?.trim() || title }; }
    if (!got.parts.length) throw new Error('There are no notes for a guitar in this file.'); secondStep();
  } catch (e) { wrong2(e.message); }
}
async function takePiece(id) { wrong2(''); try { const P = await api('/api/piece/' + encodeURIComponent(id)); got = { parts: [{ name: 'Guitar', notes: P.notes.length }], make: () => Import.fromPiece(P), title: P.title }; secondStep(); } catch (e) { wrong2(e.message); } }
function secondStep() {
  $('#i-one').hidden = true; $('#i-two').hidden = false; $('#i-ok').hidden = false; $('#i-title').value = got.title.slice(0, 120); $('#i-part').replaceChildren(...got.parts.map((p, i) => make('option', { value: i, textContent: `${p.name}, ${p.notes} notes` }))); $('#i-pbox').hidden = got.parts.length < 2; $('#i-low').checked = !!got.parts[0].lower; convert();
}
function convert() {
  const p = got.parts[$('#i-part').value]; $('#i-lbox').hidden = p.tab !== false; got.out = null; wrong2('');
  try { got.out = got.make(p, { lower: $('#i-low').checked }); $('#i-rep').replaceChildren(...report(got.out.score.imported)); } catch (e) { console.error(e); $('#i-rep').replaceChildren(); wrong2(e.message); } $('#i-ok').disabled = !got.out;
}
const report = x => x.report.length ? [make('ul', {}, ...x.report.map(t => make('li', { textContent: t })))] : [make('p', { textContent: 'Everything in the file was kept.' })];
const tell = x => { $('#repfrom').textContent = x.from; $('#replist').replaceChildren(...report(x)); $('#rep').showModal(); };
async function finishImport(e) {
  e.preventDefault(); if (!got?.out) return; const t = $('#i-title').value.trim(); if (!t) return wrong2('Give the score a title.'); $('#i-ok').disabled = true;
  try { if (sid && !await save()) throw new Error('The open score could not be saved first.'); const r = await api('/api/scores', { score: { ...got.out.score, title: t } }); $('#imp').close(); await list(r.id); } catch (x) { wrong2(x.message); } $('#i-ok').disabled = false;
}
async function versions() {
  await save(); const l = await api(`/api/score/${sid}/versions`), box = $('#oldlist'); box.replaceChildren();
  if (!l.length) box.append(make('p', { textContent: 'No earlier versions yet.' }));
  l.forEach(k => { const [, y, mo, d, h, mi, s] = /(\d{4})(\d\d)(\d\d)-(\d\d)(\d\d)(\d\d)/.exec(k), b = make('button', { type: 'button', textContent: new Date(y, mo - 1, d, h, mi, s).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) }); b.onclick = async () => { try { const r = await api(`/api/score/${sid}/versions/${k}`); change(() => { S = r.score; C = { ...C, m: 0, t: 0 }; sel = null; }); $('#old').close(); } catch (e) { status(e.message); } }; box.append(b); }); $('#old').showModal();
}
const KEYS = { Writing: [['0 to 24', 'Write a fret on the string the cursor is on'], ['Arrows', 'Move between beats and strings'], ['W H Q E S T', 'Whole, half, quarter, eighth, sixteenth, thirty-second'], ['. and /', 'Dotted, triplet'], ['R', 'Rest'], ['L', 'Tie to the note before'], ['V or Alt+1, 2, 3', 'Change voice'], ['I', 'Insert a rest before this beat']],
  Markings: [['Shift+1, 2, 3, 4', 'Left-hand finger (Shift+0 clears it)'], ['Shift+P, I, M, A', 'Right-hand finger'], ['Shift+S, Shift+L', 'Slur, slide'], ['Shift+V, Shift+H', 'Vibrato, natural harmonic'], ['Shift+R, X', 'Rest stroke, muted'], ['C', 'Type a chord name']],
  Changing: [['Delete', 'Remove the note or empty the selection'], ['Backspace', 'Take the beat out'], ['Alt+Up, Alt+Down', 'Move a half step'], ['Shift+Alt+Up, Down', 'Move an octave'], ['Ctrl+Up, Ctrl+Down', 'Same note on another string'], ['Ctrl+Z, Ctrl+Y', 'Undo, redo']],
  Selecting: [['Shift+arrows or drag', 'Select beats in this voice'], ['M or double-click', 'Select the whole measure'], ['Ctrl+A', 'Select everything'], ['Ctrl+C, X, V', 'Copy, cut, paste'], ['Ctrl+Enter', 'Add a measure after this one'], ['Esc', 'Clear the selection']],
  Moving: [['Space', 'Play from the cursor, or stop'], ['Ctrl+Left, Right', 'Previous or next measure'], ['Home, End', 'First or last measure'], ['?', 'This list']] };
const run = fn => e => { fn(e); $('#scorewrap').focus({ preventScroll: true }); };
addEventListener('keydown', e => {
  if (!S || $('dialog[open]')) return; const T = e.target, typing = T.matches('input[type=text],input[type=number],select,textarea'), k = e.key, c = e.ctrlKey || e.metaKey, a = e.altKey, s = e.shiftKey, low = k.toLowerCase(); if (typing) return;
  if ((k === ' ' || k === 'Enter') && T.matches('button,a,summary,input')) return; if (T.type === 'range' && /^(Arrow|Home|End|Page)/.test(k)) return;
  const did = (() => {
    if (c && !a) switch (low) {
      case 'z': return s ? swap(redo, undo, 'redo') : swap(undo, redo, 'undo'), 1; case 'y': return swap(redo, undo, 'redo'), 1; case 'c': return copy(), 1; case 'x': return copy(true), 1; case 'v': return paste(), 1; case 's': return save().then(ok => ok && status('Saved')), 1;
      case 'a': return pickMeasures(0, S.measures.length - 1), moved(true), 1; case 'arrowup': return otherString(-1), 1; case 'arrowdown': return otherString(1), 1; case 'enter': return addMeasure(C.m + 1), 1;
      case 'arrowleft': return jump(C.t ? C.m : Math.max(0, C.m - 1), s), 1; case 'arrowright': return jump(Math.min(S.measures.length - 1, C.m + 1), s), 1; default: return 0; }
    if (a) { if (/^Digit[123]$/.test(e.code)) return setVoice(+e.code[5] - 1), 1; if (k === 'ArrowUp') return transpose(s ? 12 : 1), 1; if (k === 'ArrowDown') return transpose(s ? -12 : -1), 1; return 0; }
    if (/^\d$/.test(k)) return digit(+k), 1; if (s && /^Digit[0-4]$/.test(e.code)) return setLeft(+e.code[5]), 1;
    if (s && 'pima'.includes(low)) return setRight(low), 1; const tk = s && { s: 'h', l: 'sl', v: 'v', h: 'nh', r: 'ap' }[low] || low === 'x' && 'x'; if (tk) return setTech(tk), 1; if (low === 'c') { tab = 'note'; side(); $('#chord')?.focus(); $('#chord')?.select(); return 1; } if (DKEY[low]) return setLength({ d: DKEY[low] }), 1;
    switch (low) {
      case 'arrowleft': return go(-1, s), 1; case 'arrowright': return go(1, s), 1; case 'arrowup': C.s--; return moved(!!sel), 1; case 'arrowdown': C.s++; return moved(!!sel), 1; case 'home': return jump(0, s), 1; case 'end': return jump(S.measures.length - 1, s), 1;
      case '.': return setLength({ dots: L.dots ? 0 : 1 }), 1; case '/': return setLength({ tup: L.tup ? null : [3, 2] }), 1; case 'r': return rest(), 1; case 'l': return tie(), 1; case 'v': return setVoice((C.v + 1) % 3), 1; case 'i': return insert(), 1; case 'm': return pickMeasures(C.m), moved(true), 1;
      case 'delete': return erase(), 1; case 'backspace': return pull(), 1; case 'escape': sel = null; return moved(), 1; case ' ': return playing ? stop() : play(), 1; case '?': return $('#keys').showModal(), 1; } return 0;
  })(); if (did) e.preventDefault();
});
(async () => {
  Object.entries(DGLYPH).forEach(([d, g]) => { const b = make('button', { textContent: g, title: `${DNAME[d]} (${Object.keys(DKEY).find(k => DKEY[k] === +d).toUpperCase()})` }); b.dataset.d = d; b.setAttribute('aria-label', DNAME[d]); b.onclick = run(() => setLength({ d: +d })); $('#durs').append(b); });
  Object.entries(KEYS).forEach(([h, l]) => { $('#keylist').append(make('h3', { textContent: h })); l.forEach(([k, t]) => $('#keylist').append(make('kbd', { textContent: k }), make('span', { textContent: t }))); });
  [['neckon', '1', 'c-neck'], ['g3on', '0', 'c-g3'], ['g3hands', '0', 'c-g3hands'], ['hard', '1', 'c-hard'], ['vcol', '1', 'c-col'], ['fing', '1', 'c-fing'], ['rfing', '0', 'c-rfing'], ['names', '1', 'c-names'], ['doubts', '1', 'c-doubts'], ['paper', '0', 'paper'], ['write', '1', 'c-write'], ['hear', '1', 'c-hear'], ['loop', '0', 'c-loop']].forEach(([id, d, k]) => { const e = $('#' + id); e.checked = recall(k, d) === '1'; e.addEventListener('change', () => { store(k, e.checked ? '1' : '0'); if (S && ['vcol', 'paper', 'fing', 'rfing', 'names'].includes(id)) { sheet(); draw(); } if (S && (id === 'doubts' || id === 'hard')) { doubtMarks(); side(); } if (id === 'g3on') { if (e.checked && $('#neckon').checked) { $('#neckon').checked = false; store('c-neck', '0'); } show(); reveal(); } if (id === 'g3hands') g3?.set('hands', e.checked); if (id === 'neckon') { if (e.checked && $('#g3on').checked) { $('#g3on').checked = false; store('c-g3', '0'); } show(); neck(); } if (id === 'loop' && playing) stop(); }); });
  const sheet = () => $('#scorewrap').classList.toggle('paper', $('#paper').checked); sheet();
  $$('[data-voice]').forEach(b => b.onclick = run(() => setVoice(+b.dataset.voice))); $('#dot').onclick = run(() => setLength({ dots: L.dots ? 0 : 1 })); $('#trip').onclick = run(() => setLength({ tup: L.tup ? null : [3, 2] })); $('#rest').onclick = run(rest); $('#tie').onclick = run(tie);
  $('#undo').onclick = run(() => swap(undo, redo, 'undo')); $('#redo').onclick = run(() => swap(redo, undo, 'redo')); $('#new').onclick = $('#new2').onclick = () => ask(true); $('#setup').onclick = () => ask(false); $('#help').onclick = () => $('#keys').showModal();
  $('#ok').onclick = apply; $('#g-ok').onclick = applyChange; $$('[data-view]').forEach(b => { press2(b, b.dataset.view === recall('c-g3view', 'fretboard')); b.onclick = run(() => { store('c-g3view', b.dataset.view); $$('[data-view]').forEach(x => press2(x, x === b)); g3?.view(b.dataset.view); }); }); $$('[data-out]').forEach(b => b.onclick = run(() => exportAs(b.dataset.out))); $$('[data-tab]').forEach(b => b.onclick = run(() => { tab = b.dataset.tab; store('c-tab', tab); $('#panel').scrollTop = 0; side(); })); $('#import').onclick = $('#import2').onclick = askImport; $('#i-ok').onclick = finishImport; $('#i-back').onclick = askImport; $('#i-pick').onclick = () => $('#i-file').click(); $('#i-file').onchange = e => takeFile(e.target.files[0]); $('#i-part').onchange = () => { $('#i-low').checked = !!got.parts[$('#i-part').value].lower; convert(); }; $('#i-low').onchange = convert;
  addEventListener('dragover', e => { if ([...e.dataTransfer.types].includes('Files')) e.preventDefault(); }); addEventListener('drop', e => { if (e.dataTransfer.files.length) { e.preventDefault(); if (!$('dialog[open]:not(#imp)')) takeFile(e.dataTransfer.files[0]); } }); $('#f-preset').onchange = e => { const t = TUNINGS[e.target.value]; if (t) $('#f-tuning').value = t.map(p => Score.name(p, 'C')).join(' '); }; $('#f-tuning').oninput = preset;
  $('#piece').onchange = e => open(e.target.value).catch(x => status(x.message)); $('#play').onclick = run(() => playing ? stop() : play());
  const pace = () => { const k = $('#speed'); $('#speedv').textContent = k.value + '%'; k.style.setProperty('--p', (k.value - k.min) / (k.max - k.min) * 100 + '%'); }; pace(); $('#speed').oninput = () => { if (playing) pace2(); pace(); };
  $('#seek').oninput = e => { if (!line) return; const s = e.target.value / 1000 * line.end, on = playing, b = line.bars[barAt(s)], m = b.m; if (on) stop(); C.m = m; C.t = 0; sel = null; const w = (s - b.on) / b.sec; C.t = Math.min(barLen(m) - 1, w); moved(); pos = s; place(); if (on) play(s); };
  addEventListener('beforeunload', e => { if (dirty || saving) { save(); e.preventDefault(); } }); document.addEventListener('visibilitychange', () => { if (document.hidden) save(); });
  document.addEventListener('pointerdown', e => { ['#show', '#out'].forEach(k => { const d = $(k); if (d.open && !d.contains(e.target)) d.open = false; }); });
  const ask4 = new URLSearchParams(location.search).get('piece'); if (ask4) history.replaceState(null, '', 'compose.html');
  try { await list(); if (ask4) { await askImport(); await takePiece(ask4); } } catch (e) { show(); $('#blank h2').textContent = 'Restart the app to use Compose'; $('#blank p').textContent = 'Close the black start.bat window, then open start.bat again.'; ['new', 'new2', 'import', 'import2'].forEach(k => { $('#' + k).hidden = true; }); status(e.message); }
})();
