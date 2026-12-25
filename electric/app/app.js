'use strict';
const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
const VOICES = ['melody', 'inner', 'bass'], VCOL = { melody: '#f0743a', inner: '#3fa9c9', bass: '#a184ea' };
const KINDS = { pitch: 'Note', string: 'String and fret', lh: 'Left hand', rh: 'Picking hand', rhythm: 'Rhythm', voice: 'Voice' };
const TECH = { b: 'Bend, whole step', bh: 'Bend, half step', h: 'Hammer-on or pull-off to the next note', sl: 'Slide to the next note', v: 'Vibrato', pm: 'Palm mute', x: 'Dead note', tp: 'Tapped', nh: 'Natural harmonic', ah: 'Pinch harmonic', ac: 'Accent', st: 'Staccato' };
const VLAB = { melody: 'Main', inner: 'Second', bass: 'Low' };
const TOP = () => Inst.frets(P.tuning);
const NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'G#', 'A', 'Bb', 'B'];
const doubts = n => n.flags.filter(f => f.kind !== 'rh' || $('#rhf').checked || $('#dkind').value === 'rh');
let P, pid, sel = null, undo = [], dirty = false, map = [], pos = 0;     // pos = seconds in the recording
const MLEN = () => P.time[0] * 16 / P.time[1];
const pname = p => NAMES[p % 12] + (Math.floor(p / 12) - 1);
const note = () => P.notes.find(n => n.id === sel);
const status = t => { $('#status').textContent = t; };
const api = async (path, body) => {
  const r = await fetch(path, body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || r.statusText);
  return r;
};
const store = (k, v) => { try { localStorage.setItem(k, v); } catch {} }, recall = (k, d) => { try { return localStorage.getItem(k) ?? d; } catch { return d; } };

let drawn = [], ticket = 0, timer;
function draw(wait = 0) { clearTimeout(timer); timer = setTimeout(engrave, wait); }
async function engrave() {
  const my = ++ticket; status('Drawing the score...');
  let L;
  try { L = await (await api('/api/engrave', { piece: P, opts: { lh: $('#lhf').checked, rh: $('#rhf').checked } })).json(); }
  catch (e) { if (my === ticket) status('The score could not be drawn: ' + e.message); return; }
  if (my !== ticket) return;
  const box = $('#score');
  const divs = [...box.querySelectorAll('.sys')], fresh = [], add = document.createDocumentFragment();
  L.forEach((svg, i) => {
    if (drawn[i] === svg) return;
    let d = divs[i];
    if (!d) { d = document.createElement('div'); d.className = 'sys'; add.append(d); }
    d.innerHTML = svg; fresh.push(d.querySelector('svg'));
  });
  box.append(add);
  // read every size first and write afterwards, so the browser lays the page out once and not once per line
  fresh.map(s => [s, s.viewBox.baseVal.width, s.getBBox()]).forEach(([s, w, b]) => {
    s.removeAttribute('width'); s.removeAttribute('height'); s.setAttribute('viewBox', `0 ${b.y - .5} ${w} ${b.height + 1}`);
  });
  [...box.querySelectorAll('.sys')].slice(L.length).forEach(d => d.remove());
  drawn = L; paint(); measure(); status(dirty ? news ? 'Unsaved' + news : 'Unsaved changes' : ''); news = ''; place(true);
}
function paint() {
  const col = colour(), by = new Map(P.notes.map(n => [n.id, n]));
  $$('.sys').forEach(d => { d.classList.toggle('voice', col === 'voice'); d.classList.toggle('doubt', col === 'doubt'); });
  $$('#score g[data-id]').forEach(g => {
    const n = by.get(g.dataset.id); if (!n) return;
    g.dataset.v = n.voice; g.dataset.d = doubts(n).length ? 1 : 0; g.classList.toggle('sel', n.id === sel);
  });
}
const colour = () => $('[data-col][aria-pressed=true]')?.dataset.col || 'voice';
function measure() {
  const base = $('#score').getBoundingClientRect(); map = [];
  $$('.sys').forEach((d, line) => {
    const r = d.getBoundingClientRect(), at = new Map();
    d.querySelectorAll('g[data-id]').forEach(g => { const b = g.getBoundingClientRect(), t = +g.dataset.t, x = b.left + b.width / 2 - base.left; if (!at.has(t) || x < at.get(t)) at.set(t, x); });
    const pts = [...at].sort((a, b) => a[0] - b[0]); if (!pts.length) return;
    map.push({ line, top: r.top - base.top, h: r.height, right: r.right - base.left - r.width * .021, left: pts[0][1], pts });
  });
  map.forEach(m => { m.a = m.line * 5 * MLEN(); m.b = Math.min(P.measures, (m.line + 1) * 5) * MLEN(); });
}
function timeAt(t) {
  const b = P.beatTimes, x = (t - P.beatOffset) / 4, i = Math.max(0, Math.min(b.length - 2, Math.floor(x)));
  return b[i] + (x - i) * (b[i + 1] - b[i]);
}
function tickAt(s) {
  const b = P.beatTimes; let lo = 0, hi = b.length - 2;
  while (lo < hi) { const m = (lo + hi + 1) >> 1; b[m] <= s ? lo = m : hi = m - 1; }
  return P.beatOffset + 4 * (lo + (s - b[lo]) / (b[lo + 1] - b[lo]));
}
let shown = -1, at = null, clock = '';                              // what is on screen; unchanged parts are not touched, so each frame stays cheap
function place(jump) {
  vid.at(jump === 'seek');
  const t = tickAt(pos), m = map.find(m => t < m.b) || map[map.length - 1], el = $('#line');
  if (m) {
    const p = [[m.a, Math.min(m.left, m.pts[0][1])], ...m.pts, [m.b, m.right]]; let i = 0;
    while (i < p.length - 2 && p[i + 1][0] <= t) i++;
    const [t0, x0] = p[i], [t1, x1] = p[i + 1], x = t1 > t0 ? x0 + (x1 - x0) * Math.max(0, Math.min(1, (t - t0) / (t1 - t0))) : x0;
    el.hidden = false; el.style.transform = `translateX(${x - 1}px)`; if (at !== m) { at = m; el.style.top = m.top - 4 + 'px'; el.style.height = m.h + 8 + 'px'; }
    if (m.line !== shown || jump === 'seek') {
      shown = m.line; const w = $('#scorewrap');
      if (playing || jump === 'seek') { const y = Math.min(m.top - 8, Math.max(m.top - w.clientHeight * .22, m.top + m.h + 10 - w.clientHeight)); if (m.top < w.scrollTop + 8 || m.top + m.h > w.scrollTop + w.clientHeight - m.h * .5) w.scrollTo({ top: y, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); }
    }
  }
  const mm = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
  const c = `${mm(pos)} / ${mm(end())}`; if (c !== clock) $('#clock').textContent = clock = c; if (document.activeElement !== $('#seek') || playing) { const v = pos / end() * 1000; if (playing && Math.abs(v - $('#seek').value) < .7) return neck(), void g3?.update(pos, jump === 'seek'); $('#seek').value = v; $('#seek').style.setProperty('--p', v / 10 + '%'); }
  neck(); g3?.update(pos, jump === 'seek');
}
const end = () => Math.max(1, Math.min($('#rec').duration || 1e9, timeAt(P.measures * MLEN()) + .5));
function seek(s) { const on = playing; if (on) stop(); pos = Math.max(0, Math.min(end(), s)); place('seek'); if (on) play(); }
let dots = [], nk = {};
const SVGNS = 'http://www.w3.org/2000/svg';
const svgel = (tag, at, text) => { const e = document.createElementNS(SVGNS, tag); for (const k in at) e.setAttribute(k, at[k]); if (text !== undefined) e.textContent = text; return e; };
function buildNeck() {
  const box = $('#neck'), bar = document.createElement('div'); bar.className = 'neckbar';
  VOICES.forEach(v => { const s = document.createElement('span'), b = document.createElement('b'); b.style.background = VCOL[v]; s.append(b, VLAB[v]); bar.append(s); });
  const hint = document.createElement('span'); hint.textContent = 'Bright: just played. Faded: still ringing.';
  const lab = document.createElement('label'), ck = document.createElement('input');
  ck.type = 'checkbox'; ck.id = 'nf'; ck.checked = recall('nf', '1') === '1'; ck.onchange = () => { store('nf', ck.checked ? '1' : '0'); neck(); };
  lab.append(ck, ' Finger numbers'); bar.append(hint, lab);
  const N = P.tuning.length, cap = P.capo || 0, L = 70, T = 16, W = 1200 - L - 14, gap = 138 / (N - 1);
  const frets = Math.min(24, Math.max(12, ...P.notes.map(n => n.fret + cap))), full = 1 - 2 ** (-frets / 12);
  const fx = f => L + W * (1 - 2 ** (-f / 12)) / full, bottom = T + gap * (N - 1);
  const svg = svgel('svg', { viewBox: '0 0 1200 190', role: 'img', 'aria-label': 'Neck with the sounding notes' });
  const lefty = $('#lefty').checked, mx = x => lefty ? 1200 - x : x, art = svgel('g', lefty ? { transform: 'translate(1200 0) scale(-1 1)' } : {}); svg.append(art);
  art.append(svgel('rect', { x: L, y: T - 8, width: W, height: bottom - T + 16, fill: '#2b211a' }));
  [3, 5, 7, 9, 12, 15, 17, 19, 21, 24].filter(f => f <= frets).forEach(f => {
    const x = (fx(f - 1) + fx(f)) / 2;
    (f % 12 === 0 ? [T + gap, bottom - gap] : [(T + bottom) / 2]).forEach(y => art.append(svgel('circle', { cx: x, cy: y, r: 5, fill: '#463a30' })));
  });
  for (let f = 0; f <= frets; f++) {
    art.append(svgel('line', { x1: fx(f), x2: fx(f), y1: T - 8, y2: bottom + 8, stroke: f ? '#7d7166' : '#e8dfd2', 'stroke-width': f ? 2 : 6 }));
    if (f) svg.append(svgel('text', { x: mx((fx(f - 1) + fx(f)) / 2), y: 184, 'text-anchor': 'middle', 'font-size': 14, fill: '#b1a89d' }, f > cap ? f - cap : ''));
  }
  if (cap) { const x = (fx(cap - 1) + fx(cap)) / 2 + 8; art.append(svgel('rect', { x: L, y: T - 8, width: x - L, height: bottom - T + 16, fill: '#0008' }), svgel('rect', { x: x - 7, y: T - 13, width: 14, height: bottom - T + 26, rx: 6, fill: '#6b7077', stroke: '#111' })); svg.append(svgel('text', { x: mx(x), y: 184, 'text-anchor': 'middle', 'font-size': 13, fill: '#e8dfd2' }, 'capo')); }
  const marks = P.tuning.map((p, i) => {
    const y = T + gap * i;
    art.append(svgel('line', { x1: L, x2: 1186, y1: y, y2: y, stroke: '#c9bca9', 'stroke-width': 1 + i * .4 }));
    svg.append(svgel('text', { x: mx(14), y: y + 5, 'text-anchor': 'middle', 'font-size': 14, fill: '#b1a89d' }, NAMES[(p + cap) % 12]));
    return y;
  }).map(y => {
    const c = svgel('circle', { cy: y, r: 10, visibility: 'hidden' }), t = svgel('text', { y: y + 5, 'text-anchor': 'middle', 'font-size': 14, 'font-weight': 700, fill: '#14100c', visibility: 'hidden' });
    art.append(c); svg.append(t); return { c, t };
  });
  box.replaceChildren(bar, svg);
  Electric.link(P.notes.filter(n => n.string <= N)); nk = { fx, T, gap, L, marks, mx, cap }; dots = [...P.notes].sort((a, b) => a.on - b.on); neck(); g3?.load(P.notes, P.tuning, P.capo || 0); syn?.prepare(P.notes, P.cents || 0, OPEN());
}
function neck() {
  if ($('#neck').hidden || !nk.marks) return;
  let lo = 0, hi = dots.length;                                     // the notes struck so far
  while (lo < hi) { const m = (lo + hi) >> 1; dots[m].on <= pos + .02 ? lo = m + 1 : hi = m; }
  const last = new Array(nk.marks.length).fill(null); let left = last.length;
  for (let i = lo - 1; i >= 0 && left && dots[i].on > pos - 30; i--) { const s = dots[i].string - 1; if (!last[s]) { last[s] = dots[i]; left--; } }
  const nums = $('#nf').checked;
  nk.marks.forEach(({ c, t }, s) => {
    const n = last[s], on = n && n.off > pos;
    c.setAttribute('visibility', on ? 'visible' : 'hidden'); t.setAttribute('visibility', on && nums ? 'visible' : 'hidden');
    if (!on) return;
    const f = n.fret + nk.cap, x = n.fret ? (nk.fx(f - 1) + nk.fx(f)) / 2 : nk.cap ? (nk.fx(f - 1) + nk.fx(f)) / 2 + 8 : nk.L - 24, age = pos - n.on, fresh = age < .18;
    const o = !heard(n.voice) ? .15 : fresh ? 1 : Math.max(.42, 1 - (age - .18) / Math.max(.3, n.off - n.on - .18) * .58);
    c.setAttribute('cx', x); c.setAttribute('r', fresh ? 13 : 10); c.setAttribute('fill', VCOL[n.voice]); c.setAttribute('opacity', o);
    t.setAttribute('x', nk.mx(x)); t.setAttribute('opacity', heard(n.voice) ? Math.max(.75, o) : .2); t.textContent = n.fret ? n.lh || '' : 0;
  });
}

let g3 = null, g3wait = null;                                        // the 3D guitar loads only when it is first shown
const reveal = () => { if (P && !playing) place('seek'); };           // the score area changed height: keep the current line in sight
async function guitar3d(on) {
  $('#g3').hidden = !on; reveal(); if (!on) { const g = g3; g3 = null; g3wait = g || g3wait; return; }
  if (g3wait) g3 = g3wait;
  if (!g3) try {
    const { Guitar3D } = await import('./view3d.js'); if (g3 || recall('stagev', 'guitar') !== 'guitar') return;
    const g = new Guitar3D($('#g3box'), VCOL); $$('[data-g3]').forEach(c => g.set(c.dataset.g3, c.checked)); g.pick(recall('picking', 'pick')); g.finish(recall('finish', 'sunburst')); g.view(recall('g3view', 'player')); if ($('#lefty').checked) g.mirror(true); g.heard = heard; g3 = g;
  } catch (e) { console.error(e); $('#g3no').hidden = false; $('#g3no').textContent = 'The 3D view could not start on this computer. The flat neck, under Display, still works.'; return; }
  if (P) { g3.load(P.notes, P.tuning, P.capo || 0); g3.size(); g3.update(pos, true); }
}
let ac, playing = false, src = 'rec', raf, z0 = 0, p0 = 0, settled = false, queue = [];
let syn = null;
function synth() {                                                  // the synth is made on first use
  if (!syn) { ac = ac || new AudioContext(); syn = new Electric(ac); VOICES.forEach(v => syn.voice(v, heard(v))); if (P) syn.prepare(P.notes, P.cents || 0, OPEN()); }
  return syn;
}
const pluck = (when, n, len) => syn.pluck(when, n, len, P.cents || 0, OPEN());
const loopEnds = () => { const a = Math.max(1, Math.min(P.measures, +$('#from').value || 1)), b = Math.max(a, Math.min(P.measures, +$('#to').value || a)); return [Math.max(0, timeAt((a - 1) * MLEN()) - .02), timeAt(b * MLEN())]; };
let waiting = false, run = 0, lag = .06;                             // lag: how long the recording takes to start, measured at each start
const setSpeed = v => { const s = $('#speed'); s.value = v; s.oninput({ target: s }); if ($('#rec')) $('#rec').playbackRate = v / 100; };
let news = '';                                                       // said once the new score is drawn
const OPEN = () => P.tuning.map(p => p + (P.capo || 0));              // what the open strings sound like: frets count from the capo
const face = on => { $('#play use').setAttribute('href', on ? '#i-pause' : '#i-play'); $('#play').setAttribute('aria-label', on ? 'Pause' : 'Play'); };
let beat;
function nowAt(a, rate) {
  const t = ac.currentTime - z0; if (a.paused) return p0 + t * rate; if (a.currentTime - p0 < .02 && t < 1) return p0 + (t - lag) * rate;
  if (!settled && t > .4) { settled = true; lag = Math.max(0, Math.min(.3, t - (a.currentTime - p0) / rate)); } return a.currentTime;
}
function ahead() {                                                 // hand the synth its notes a little early, on a clock of its own, so a slow picture never delays the sound
  if (!playing || waiting) return; const a = $('#rec'), rate = +$('#speed').value / 100, p = nowAt(a, rate), stopAt = $('#loop').checked ? loopEnds()[1] : 1e9;
  beatsAhead(p, rate, stopAt); if (src === 'rec') return;
  while (queue.length && queue[0].on < p + .3 * rate && queue[0].on < stopAt - .01) { const n = queue.shift(); pluck(ac.currentTime + Math.max(.005, (n.on - p) / rate), n, Math.min(8, n.off - n.on) / rate); }
}
async function play(again) {
  ac = ac || new AudioContext(); if (src !== 'rec') synth(); await ac.resume(); const my = ++run;
  if ($('#loop').checked) { const [a, b] = loopEnds(); if (pos < a - .05 || pos >= b - .05) pos = a; }
  if (pos >= end() - .1) pos = 0;
  const a = $('#rec'); a.playbackRate = +$('#speed').value / 100; a.preservesPitch = true; a.currentTime = pos; a.muted = src === 'draft';
  const go = again === true ? 0 : countIn(pos, a.playbackRate);
  if (go) {                                                        // clicks first, then the music
    playing = waiting = true; face(true); place('seek'); status('Count-in...'); await new Promise(r => setTimeout(r, Math.max(0, go - lag - ac.currentTime) * 1000)); if (my !== run) return; waiting = false; status(dirty ? 'Unsaved changes' : '');
  }
  z0 = ac.currentTime; p0 = pos; if (!P.silent) try { await a.play(); } catch { if (my !== run) return; if (src !== 'draft') { playing = false; face(false); return status('The recording could not be played.'); } }
  if (my !== run) return;
  playing = true; face(true); settled = false;
  queue = P.notes.filter(n => n.on >= pos - .02).sort((x, y) => x.on - y.on); clearInterval(beat); beatsFrom(pos); beat = setInterval(ahead, 40); ahead(); frame();
}
function frame() {
  if (!playing || waiting) return;
  const a = $('#rec'), rate = +$('#speed').value / 100;
  pos = a.paused ? p0 + (ac.currentTime - z0) * rate : a.currentTime;
  if ($('#loop').checked) { const [s, e] = loopEnds(); if (pos >= e) { stop(); pos = s; faster(); play(true); return; } }
  if (pos >= end() - .03 || a.ended) { stop(); pos = 0; place('seek'); return; }
  place(); raf = requestAnimationFrame(frame);
}
function stop() { run++; if (waiting) status(dirty ? 'Unsaved changes' : ''); playing = waiting = false; drums?.hush(); clearInterval(beat); cancelAnimationFrame(raf); $('#rec').pause(); syn?.hush(); face(false); place(); }

function change(fn) {
  undo.push(JSON.stringify([P, sel])); if (undo.length > 60) undo.shift();
  fn(); dirty = true; $('#undo').disabled = false; status('Unsaved changes'); refresh(200);
}
function refresh(wait = 0) { guitarText(); side(); buildNeck(); draw(wait); paint(); }
function setMeasure(m) { $('#mno').textContent = m; }
function pick(id, go = true) { sel = id; tab('edit'); const n = note(); if (n) { setMeasure(Math.floor(n.t / MLEN()) + 1); if (go && !playing) { pos = Math.max(0, n.on); place('seek'); } } paint(); side(); }
const make = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
function side() {
  const dk = $('#dkind'), k = dk.value || 'all', many = f => P.notes.filter(n => n.flags.some(f)).length;
  dk.replaceChildren(make('option', { value: 'all', textContent: `All but the picking hand (${many(f => f.kind !== 'rh')})` }));
  Object.entries(KINDS).forEach(([a, b]) => { const c = many(f => f.kind === a); if (c) dk.append(make('option', { value: a, textContent: `${b} (${c})` })); });
  dk.value = [...dk.options].some(o => o.value === k) ? k : 'all';
  const n = note(), el = $('#panel'); el.replaceChildren();
  if (!n) { el.append(make('h2', { textContent: 'No note selected' }), make('p', { textContent: 'Click a note or a tab number to check or correct it.' })); return chords(); }
  const inM = n.t % MLEN(), strings = P.tuning.map((_, i) => i + 1);
  el.append(make('h2', { textContent: `${pname(n.pitch - (P.capo || 0))}, string ${n.string}, fret ${n.fret}` }),
    make('p', { textContent: `Measure ${Math.floor(n.t / MLEN()) + 1}, beat ${Math.floor(inM / 4) + 1}, sixteenth ${inM % 4 + 1}` + (P.capo ? `. Sounds ${pname(n.pitch)} with the capo` : '') }));
  n.flags.forEach((f, i) => {
    const b = make('button', { textContent: 'Checked' }); b.onclick = () => change(() => note().flags.splice(i, 1));
    el.append(make('div', { className: 'flag' }, make('div', { textContent: `${KINDS[f.kind] || f.kind}: ${f.why}` }), b));
  });
  const pickField = (label, f, opts, v) => {
    const s = make('select'); opts.forEach(([a, b]) => s.append(make('option', { value: a, textContent: b }))); s.value = String(v);
    s.onchange = () => edit(f, s.value); return make('label', {}, label, s);
  };
  const numField = (label, f, min, max, v) => { const i = make('input', { type: 'number', min, max, value: v }); i.onchange = () => edit(f, i.value); return make('label', {}, label, i); };
  el.append(make('div', { className: 'grid' },
    pickField('String', 'string', strings.map(x => [x, `${x} (${pname(P.tuning[x - 1])})`]), n.string),
    numField('Fret', 'fret', 0, 24, n.fret),
    pickField('Left hand', 'lh', [[0, 'none'], [1, '1'], [2, '2'], [3, '3'], [4, '4']], n.lh),
    pickField('Picking hand', 'rh', [['', 'none'], ...'pima'].map(x => Array.isArray(x) ? x : [x, x]), n.rh),
    numField('Starts on sixteenth', 'pos', 1, MLEN(), inM + 1),
    numField('Length in sixteenths', 'd', 1, 32, n.d),
    pickField('Voice', 'voice', VOICES.map(v => [v, VLAB[v]]), n.voice)));
  el.append(make('div', { className: 'techs' }, ...Object.entries(TECH).map(([a, b]) => {
    const c = make('input', { type: 'checkbox', checked: (n.tech || []).includes(a) });
    c.onchange = () => change(() => { const n = note(), s = new Set(n.tech || []); c.checked ? s.add(a) : s.delete(a); n.tech = [...s]; });
    return make('label', {}, c, ' ' + b);
  })));
  const same = make('button', { id: 'same', textContent: 'Same note, other string' }), add = make('button', { id: 'add', textContent: 'Add a note here' }), del = make('button', { id: 'del', textContent: 'Delete' });
  same.onclick = () => {
    const n = note(), busy = P.notes.filter(m => m !== n && m.t === n.t).map(m => m.string);
    const c = strings.filter(s => !busy.includes(s) && n.pitch - OPEN()[s - 1] >= 0 && n.pitch - OPEN()[s - 1] <= 24), s = c[(c.indexOf(n.string) + 1) % c.length];
    if (!s || s === n.string) return status('No other free string can play this note.');
    change(() => { n.string = s; n.fret = n.pitch - OPEN()[s - 1]; if (P.base) n.mine = true; if (!n.fret) n.lh = 0; });
  };
  add.onclick = () => {
    const n = note(), busy = P.notes.filter(m => m.t === n.t).map(m => m.string), s = strings.find(x => !busy.includes(x));
    if (!s) return status('All strings are already used here.');
    const id = 'u' + Date.now();
    change(() => { P.notes.push({ id, t: n.t, d: n.d, pitch: OPEN()[s - 1], voice: n.voice, string: s, fret: 0, lh: 0, rh: '', on: n.on, off: n.off, acc: null, flags: [], tech: [] }); sel = id; });
  };
  del.onclick = () => change(() => { P.notes = P.notes.filter(x => x.id !== sel); sel = null; });
  el.append(make('div', { className: 'row' }, same, add, del));
  chords();
}
function edit(f, v) {
  const n = note(), old = { ...n };
  if (['string', 'fret', 'pos', 'd', 'lh'].includes(f)) v = parseInt(v, 10);
  if (Number.isNaN(v)) return side();
  const m0 = Math.floor(n.t / MLEN()) * MLEN();
  if (f === 'fret') v = Math.max(0, Math.min(24, v));
  if (f === 'pos') v = m0 + Math.max(1, Math.min(MLEN(), v)) - 1;
  if (f === 'd') v = Math.max(1, Math.min(32, v));
  const s2 = f === 'string' ? v : n.string, t2 = f === 'pos' ? v : n.t;
  if (P.notes.some(m => m !== n && m.t === t2 && m.string === s2)) { side(); return status('Another note already uses that string at that moment.'); }
  change(() => {
    if (f === 'pos') { n.t = v; n.on = timeAt(v); n.off = n.on + (old.off - old.on); }
    else if (f === 'd') P.notes.filter(m => m.t === n.t && m.voice === n.voice).forEach(m => m.d = v);
    else n[f] = v;
    if (f === 'rh') n.flags = n.flags.filter(x => x.kind !== 'rh');      // picked by a person: no longer a guess
    if (f === 'string' || f === 'fret') { n.pitch = OPEN()[n.string - 1] + n.fret; delete n.orig; if (P.base) n.mine = true; if (!n.fret) n.lh = 0; if (n.pitch !== old.pitch) n.acc = [1, 3, 6, 8, 10].includes((n.pitch - (P.capo || 0)) % 12) ? (P.key.includes('b') || /^(F|Dm|Gm|Cm|Fm)$/.test(P.key) ? 'flat' : 'sharp') : null; }
  });
}
function chords() {
  const m = +$('#mno').textContent - 1, el = $('#chords'), list = P.chords.filter(c => Math.floor(c.t / MLEN()) === m); el.replaceChildren();
  if (!list.length) el.append(make('p', { textContent: 'No chord change here.' }));
  list.forEach(c => {
    const i = make('input', { type: 'text', value: c.name, maxLength: 39 }); i.setAttribute('aria-label', 'Chord name');
    i.onchange = () => change(() => { if (i.value.trim()) { c.name = i.value.trim(); c.flag = ''; } else P.chords = P.chords.filter(x => x !== c); });
    const r = make('div', { className: 'row' }, i, make('span', { textContent: `sixteenth ${c.t % MLEN() + 1}` }));
    if (c.flag) r.append(make('small', { textContent: c.flag })); el.append(r);
  });
  const n = note();
  if (n && !P.chords.some(c => c.t === n.t)) {
    const b = make('button', { textContent: 'Add chord at selected note' });
    b.onclick = () => change(() => { P.chords.push({ t: n.t, name: 'N.C.', flag: '' }); P.chords.sort((a, b) => a.t - b.t); setMeasure(Math.floor(n.t / MLEN()) + 1); }); el.append(b);
  }
}
function step(dir) {
  const k = $('#dkind').value, l = P.notes.filter(n => n.flags.some(f => k === 'all' ? f.kind !== 'rh' : f.kind === k)).sort((a, b) => a.t - b.t || b.pitch - a.pitch);
  if (!l.length) return status('No doubts of this kind are left.');
  const i = l.findIndex(n => n.id === sel); pick(l[i < 0 ? (dir > 0 ? 0 : l.length - 1) : (i + dir + l.length) % l.length].id);
}
function tab(k) { store('tab', k); $('#p-sound').hidden = k !== 'sound'; $('#p-practice').hidden = k !== 'practice'; $('#p-edit').hidden = k !== 'edit'; $('#keep').hidden = k !== 'edit'; $$('[data-tab]').forEach(b => b.setAttribute('aria-pressed', b.dataset.tab === k)); }
function loopMark() {                                               // the looped stretch, shown on the progress line
  const el = $('#lit'); if (!P || !$('#loop').checked) return el.removeAttribute('style');
  const [s, e] = loopEnds(), w = `100% - 14px`; el.style.left = `calc(7px + (${w}) * ${s / end()})`; el.style.width = `calc((${w}) * ${(e - s) / end()})`;
}

/* ---------- sound panel ---------- */
const PICK = v => Sound.family === 'bass' ? (v < 34 ? 'Thumb' : v < 67 ? 'Fingers' : 'Pick') : v < 34 ? 'Fingers' : v < 67 ? 'Soft pick' : 'Hard pick';
const KNOBS = {
  spot: ['Pickup', v => v < 25 ? 'Neck' : v < 45 ? 'Near neck' : v < 60 ? 'Middle' : v < 80 ? 'Near bridge' : 'Bridge'], place: ['Pick', v => `${Math.round(2.5 + (Sound.family === 'bass' ? 15 : 12) * (1 - v / 100))} cm`], nail: ['Attack', PICK],
  tone: ['Tone', v => v < 34 ? 'Dark' : v < 67 ? 'Rounded' : 'Open'], vol: ['Guitar', v => v + '%'], volume: ['Loudness', v => v + '%'],
};
const HINT = { spot: 'Where the pickup sits: warm at the neck, sharp at the bridge', place: 'Distance from the bridge to where you pick', nail: 'What touches the string, and how hard', vol: 'The volume knob on the instrument. Turning it down also cleans up a driven amp', volume: 'How loud everything is, without changing the sound' };
let rigview = null, soundShow = () => {};
const sameSound = (a, b) => a.pickup === b.pickup && Sound.KEYS.every(k => a[k] === b[k]) && JSON.stringify(a.chain.map(x => [x.type, x.on, x.model, x.cab, x.v])) === JSON.stringify(b.chain.map(x => [x.type, x.on, x.model, x.cab, x.v]));
/** Show the sounds of the instrument the open piece is for. */
function instrument() {
  const f = Inst.family(P?.tuning || Inst.TUNINGS.guitar.Standard), was = Sound.family; if (syn) syn.use(f); Sound.family = f; const w = f === 'bass' ? 'Bass' : 'Guitar'; $('#instname').textContent = $('#stg').textContent = w; $('#sevenl').textContent = f === 'bass' ? '5 strings' : '7 strings';
  $('[data-how]').hidden = f === 'bass'; KNOBS.vol[0] = w; soundShow(was !== f); if (was !== f) rigview?.draw(); if (g3 && was !== f) g3.view(g3.name);
}
function buildSound() {
  Sound.read(); const draw = {}, now = () => Sound.now; let later, held = false;       // held: a knob is being turned, so the heavy work waits
  const redo = () => { clearTimeout(later); later = setTimeout(() => P && syn?.prepare(P.notes, P.cents || 0, OPEN()), 250); };
  const put = (k, v) => { v = Math.round(Math.max(0, Math.min(100, v))); const o = k === 'volume' ? Sound.all : now(); if (v === o[k]) return; o[k] = v; Sound.keep(); draw[k](); marks(); if (syn) { syn.change(k); if (!held) redo(); else { clearTimeout(later); later = setTimeout(redo, 600); } } };
  const all = () => ({ ...(tones()[pid] && P && !P.silent ? { [LIKE]: [Sound.fit(tones()[pid], Sound.family), false] } : {}), ...Object.fromEntries(Object.entries(Rig.PRESETS[Sound.family]).map(([n, s]) => [n, [Sound.fit(s, Sound.family), false]])), ...Object.fromEntries(Object.entries(Sound.all.saved[Sound.family]).map(([n, s]) => [n, [Sound.fit(s, Sound.family), true]])) });
  let L = {}; const marks = () => $$('#styles [data-s]').forEach(b => b.setAttribute('aria-pressed', !!L[b.dataset.s] && sameSound(L[b.dataset.s][0], now())));
  const list = () => {
      L = all(); $('#styles').replaceChildren(...Object.entries(L).map(([n, [s, mine]]) => { const b = make('button', { textContent: n, className: mine ? 'mine' : '' }); b.dataset.s = n; b.onclick = () => { Sound.all[Sound.family] = { ...Sound.fit(JSON.parse(JSON.stringify(s)), Sound.family) }; Sound.keep(); syn?.reload(); redo(); soundShow(); rigview?.draw(); if (!playing) taste(); };
      if (mine) { b.title = 'Right-click or press Delete to remove it'; const drop = e => { e.preventDefault(); const was = Sound.all.saved[Sound.family][n]; delete Sound.all.saved[Sound.family][n]; Sound.keep(); list(); const back = make('button', { textContent: `Bring back ${n}` }); back.onclick = () => { Sound.all.saved[Sound.family][n] = was; Sound.keep(); list(); }; $('#styles').append(back); }; b.oncontextmenu = drop; b.onkeydown = e => { if (e.key === 'Delete') drop(e); }; } return b; })); marks();
  };
  for (const [k, [, say]] of Object.entries(KNOBS)) {
    const el = make('div', { className: 'knob', tabIndex: 0, title: (HINT[k] ? HINT[k] + '. ' : '') + 'Drag the pointer around the knob, or click it and scroll. Double-click puts it back.' }), svg = svgel('svg', { viewBox: '0 0 70 62' }), val = make('span'), head = make('b');
    const arc = (a, b) => { const q = t => { const r = (t - 90) * Math.PI / 180; return `${(35 + 28 * Math.cos(r)).toFixed(2)} ${(33 + 28 * Math.sin(r)).toFixed(2)}`; }; return `M${q(a)}A28 28 0 ${b - a > 180 ? 1 : 0} 1 ${q(b)}`; };
    const on = svgel('path', { stroke: 'var(--acc)', 'stroke-width': 3, 'stroke-linecap': 'round' }), hand = svgel('line', { x1: 35, x2: 35, y1: 14.5, y2: 22, stroke: '#fff', 'stroke-width': 2.6, 'stroke-linecap': 'round' }), get = () => k === 'volume' ? Sound.all.volume : now()[k];
    svg.append(svgel('path', { d: arc(-135, 135), stroke: '#3a3632', 'stroke-width': 3, 'stroke-linecap': 'round' }), on, svgel('circle', { cx: 35, cy: 33, r: 21.5, fill: '#2f2b28', stroke: '#4b4540' }), svgel('circle', { cx: 35, cy: 32, r: 17, fill: '#3b3733' }), hand);
    el.append(svg, head, val); el.setAttribute('role', 'slider'); el.setAttribute('aria-valuemin', 0); el.setAttribute('aria-valuemax', 100); $('#k1').append(el);
    draw[k] = () => { const v = get(), a = -135 + 2.7 * v; head.textContent = KNOBS[k][0]; el.setAttribute('aria-label', KNOBS[k][0]); on.setAttribute('d', arc(-135, Math.max(-134.5, a))); hand.setAttribute('transform', `rotate(${a} 35 33)`); val.textContent = say(v); el.setAttribute('aria-valuenow', v); el.setAttribute('aria-valuetext', say(v)); };
    turnable(el, svg, { cy: 33 / 62, get, put: v => { held = true; put(k, v); held = false; }, done: () => { draw[k](); if (syn) redo(); } }); el.ondblclick = () => put(k, k === 'volume' ? 80 : Sound.start(Sound.family)[k]);
    el.onkeydown = e => { const d = { ArrowUp: 2, ArrowRight: 2, ArrowDown: -2, ArrowLeft: -2, PageUp: 10, PageDown: -10 }[e.key]; if (d) { e.preventDefault(); put(k, get() + d); } };
  }
  soundShow = () => {
    Object.values(draw).forEach(f => f()); list(); g3?.refresh(); $('#pickups').replaceChildren(...Object.entries(Electric.PICKUPS).filter(([, p]) => p.for === Sound.family).map(([k, p]) => { const b = make('button', { textContent: p.name }); b.setAttribute('aria-pressed', now().pickup === k); b.onclick = () => { now().pickup = k; Sound.keep(); syn?.change('pickup'); redo(); soundShow(); }; return b; }));
  };
  globalThis.Rig3 = () => Sound.now.pickup;                            // the 3D instrument wears the pickups that are heard
  $('#tonego').onclick = copyTone; soundShow(); rigview = new RigView($('#rig'), { live: () => syn, changed: () => marks(), tryIt: () => taste() }); $('#try').onclick = () => taste(); $('#openrig').onclick = () => stage('rig');
  $('#keepsound').onclick = () => { $('#sname').value = ''; $('#sbad').hidden = true; $('#sdlg').showModal(); };
  $('#sok').onclick = e => { e.preventDefault(); const n = $('#sname').value.trim(), bad = t => { $('#sbad').textContent = t; $('#sbad').hidden = false; }; if (!n) return bad('Give the sound a name.'); if (Rig.PRESETS[Sound.family][n] || n === LIKE || n === '__proto__') return bad('A ready-made sound has that name. Choose another.'); Sound.all.saved[Sound.family][n] = JSON.parse(JSON.stringify(now())); Sound.keep(); list(); $('#sdlg').close(); };
}
let tasting = 0;
/* ---------- the tone of the recording ---------- */
const LIKE = 'Like the recording', tones = () => { try { return JSON.parse(recall('tones', '{}')) || {}; } catch { return {}; } };
let copying = null;                                                  // the piece whose tone is being copied, and whether to stop
function toneFits() { $('#copytone').hidden = !P || !!P.silent || !!P.shifted; if (!copying) { $('#tonego').textContent = tones()[pid] ? "Copy the recording's tone again" : "Copy the recording's tone"; $('#tonesay').hidden = true; } }
/** Finds the knobs that sound most like the open piece's recording, and turns them. */
async function copyTone() {
  if (copying) { copying.stop = true; return; } if (!P || P.silent || P.shifted) return;
  const me = copying = { id: pid, stop: false }, f = Sound.family, go = $('#tonego'), say = $('#tonesay'), tell = (t, ...more) => { say.hidden = !t; say.replaceChildren(t, ...more); }; go.textContent = 'Stop'; tell('Listening to the recording...');
  try {
    const r = await Match.run({ notes: JSON.parse(JSON.stringify(P.notes)), open: OPEN(), cents: P.cents || 0, family: f, url: `/media/${encodeURIComponent(me.id)}`, stopped: () => me.stop, progress: x => { if (!me.stop) tell(`Trying out sounds, ${Math.round(x * 100)}%. You can go on playing.`); } });
    store('tones', JSON.stringify({ ...tones(), [me.id]: r.sound })); if (copying === me) copying = null; if (pid !== me.id || Sound.family !== f) return toneFits();
    const was = JSON.parse(JSON.stringify(Sound.all[f])), set = s => { Sound.all[f] = Sound.fit(JSON.parse(JSON.stringify(s)), f); Sound.keep(); syn?.reload(); if (syn) syn.prepare(P.notes, P.cents || 0, OPEN()); soundShow(); rigview?.draw(); }; set(r.sound); toneFits();
    const back = make('button', { textContent: 'Bring back my sound' }); back.onclick = () => { set(was); toneFits(); }; tell(r.parts.colour < 4.5 ? 'The knobs, pedals and amp are now set like the recording. ' : 'Your knobs are set as close as the app could get, which is not very close here. ', back);
  } catch (e) { if (copying === me) copying = null; toneFits(); if (pid === me.id && !copying) tell(me.stop ? 'Stopped. Your sound is unchanged.' : 'The tone could not be copied: ' + e.message); }
}
async function taste() { if (playing) stop(); const s = synth(); await ac.resume(); clearTimeout(tasting); s.use(Sound.family); s.taste(); }       // a short riff, whatever piece is open
function hearing() {
  $('#shifted').hidden = !(P?.shifted && src !== 'draft'); const p = $('#hearing p'); $('#tosynth').hidden = src !== 'rec'; $$('[data-src]').forEach(b => { b.disabled = !!P?.silent && b.dataset.src !== 'draft'; b.setAttribute('aria-pressed', b.dataset.src === src); });
  p.textContent = P?.silent ? 'This piece has no recording. You\'re hearing the synth, through your pedals and amp.' : src === 'rec' ? "You're hearing the recording. The pedals and knobs shape the synth." : src === 'draft' ? 'You\'re hearing the synth, played from the score through your pedals and amp.' : 'You\'re hearing the recording and the synth together.';
}
/** What stands above the score: the 3D instrument, the pedalboard or nothing. */
function stage(k) { store('stagev', k); $$('[data-stage]').forEach(b => b.setAttribute('aria-pressed', b.dataset.stage === k)); $('#rig').hidden = k !== 'rig'; vid.see(); guitar3d(k === 'guitar'); }
async function load(id) {
  if (playing) stop();
  P = await (await api('/api/piece/' + encodeURIComponent(id))).json(); pid = id; sel = null; undo = []; dirty = false; pos = 0; src = P.silent ? 'draft' : recall('src', 'draft'); instrument(); $('#empty')?.remove(); drawn = []; shown = -1; map = [];
  $$('.sys').forEach(d => d.remove()); $('#undo').disabled = true; store('piece', id);
  $('#from').max = $('#to').max = P.measures; if (P.silent) { $('#rec').removeAttribute('src'); $('#rec').load(); } else $('#rec').src = `/media/${encodeURIComponent(id)}`; $('#scorewrap').scrollTop = 0; setMeasure(1); refresh(); loopMark(); practiceFits(); vid.open(); if (copying && copying.id !== id) { copying.stop = true; copying = null; } toneFits(); soundShow();
  if (recall('tonefor', '') === id && !P.silent) { store('tonefor', ''); copyTone(); }
}
async function list(select) {
  const L = await (await api('/api/pieces')).json(), el = $('#piece'); el.hidden = false; el.replaceChildren();
  L.forEach(p => { const o = document.createElement('option'); o.value = p.id; o.textContent = p.title; el.append(o); });
  const want = select || recall('piece', ''); el.value = L.some(p => p.id === want) ? want : L[0]?.id; if (L.length) return load(el.value); el.hidden = true; $('#empty')?.remove(); const go = make('button', { textContent: 'New from link', className: 'primary' }), wr = make('button', { textContent: 'Write or import a score' }); go.onclick = () => $('#new').click(); wr.onclick = () => { location.href = 'compose.html'; }; $('#scorewrap').append(make('div', { id: 'empty' }, make('h2', { textContent: 'Nothing here yet' }), make('p', { textContent: 'Transcribe a recording, or write a score yourself. The pedalboard works already.' }), make('div', { className: 'row' }, go, wr)));
}
/* ---------- the guitar: strings, tuning, capo ---------- */
const TUNINGS = Inst.ALL;
const readTuning = t => { const l = t.trim().split(/[\s,]+/).map(x => { const m = /^([A-Ga-g])([#b]?)(\d)$/.exec(x); return m ? { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 }[m[1].toLowerCase()] + (m[2] === '#' ? 1 : m[2] ? -1 : 0) + (+m[3] + 1) * 12 : NaN; }); return l.length >= 4 && l.length <= 8 && l.every(x => x >= 20 && x <= 76) ? l : null; };
const tuneName = t => Object.keys(TUNINGS).find(k => String(TUNINGS[k]) === String(t));
function guitarText() {
  $('#sub').textContent = [P.setup, P.composer, P.performer && P.performer !== P.composer && 'played by ' + P.performer, P.madeWith].filter(Boolean).join(', '); $('#seven').checked = P.tuning.length > Inst.usual(P.tuning); instrument();
  $('#gnow').textContent = P.setup || 'Standard'; hearing();
}
async function retune(o) {
  const was = JSON.stringify([P, sel]), id = pid; status('Changing the tuning...'); if (playing) stop();
  const Q = await (await api('/api/retune', { piece: P, ...o })).json(); if (id !== pid) return; undo.push(was); if (undo.length > 60) undo.shift();
  const low = X => new Set(X.notes.filter(n => n.orig).map(n => n.id)), a = low(P), b = low(Q), raised = [...b].filter(x => !a.has(x)).length, back = [...a].filter(x => !b.has(x)).length;
  const s = (n, t) => `. ${n} low ${n === 1 ? 'note' : 'notes'} ${t}`; news = (raised ? s(raised, 'moved up an octave') : back ? s(back, 'at the real pitch') : '');
  P = Q; dirty = true; $('#undo').disabled = false; refresh(); place('seek');
}
function buildGuitar() {
  const d = $('#gdlg'), p = $('#gpre'), t = $('#gtun'), fail = e => { status('The tuning could not be changed: ' + e.message); guitarText(); }, bad = x => { $('#gbad').textContent = x; $('#gbad').hidden = !x; };
  p.onchange = () => { if (TUNINGS[p.value]) t.value = TUNINGS[p.value].map(pname).join(' '); else t.focus(); };
  t.oninput = () => { const v = readTuning(t.value); p.value = v && tuneName(v) || 'Custom'; };
  $('#gset').onclick = () => { if (!P) return; $('#show').open = false; bad(''); p.replaceChildren(...[...Object.keys(Inst.TUNINGS[Inst.family(P.tuning)]), 'Custom'].map(k => make('option', { value: k, textContent: k }))); t.value = P.tuning.map(pname).join(' '); t.oninput(); $('#gcapo').value = P.capo || 0; $('input[name=keepg][value=sound]').checked = true; $('#gback').hidden = !P.base; d.showModal(); };
  $('#gok').onclick = e => {
    e.preventDefault(); const v = readTuning(t.value), c = +$('#gcapo').value; if (!v) return bad('Write 4 to 8 strings, highest first, each as a letter and an octave, such as E4 B3 G3 D3 A2 E2.'); if (Inst.bass(v) !== Inst.bass(P.tuning)) return bad(`This piece is for ${Inst.bass(P.tuning) ? 'bass' : 'guitar'}. Its strings would be out of range.`);
    if (!(Number.isInteger(c) && c >= 0 && c <= 12)) return bad('The capo must be between 0 and 12.'); d.close(); retune({ tuning: v, capo: c, keep: $('input[name=keepg]:checked').value }).catch(fail);
  };
  $('#gback').onclick = e => { e.preventDefault(); d.close(); retune({ restore: true }).catch(fail); };
  $('#seven').onchange = e => { if (P) retune({ tuning: Inst.extra(P.tuning), capo: P.capo || 0, keep: 'sound' }).catch(fail); };
}
async function save() { try { await api('/api/piece/' + encodeURIComponent(pid), P); dirty = false; status('Saved'); return true; } catch (e) { status('Not saved: ' + e.message); return false; } }
async function watch() {
  const j = await (await api('/api/job')).json(), el = $('#job');
  if (!j.state) { el.hidden = true; return; }
  const text = j.title ? `${j.title}: ${j.text}` : j.text; el.hidden = false;
  if (j.state === 'running') {                                            // keep the same elements, so that the bar moves smoothly
    if (!$('#jobBar')) el.replaceChildren(make('div', { id: 'jobText' }), make('progress', { id: 'jobBar', max: 100, ariaLabel: 'Progress of this step' }), make('div', { id: 'jobStep' }), make('button', { textContent: 'Stop', onclick: () => api('/api/job/stop', {}) }));
    const bar = $('#jobBar'), known = j.part != null; $('#jobText').textContent = text; known ? bar.value = j.part : bar.removeAttribute('value');
    $('#jobStep').textContent = j.step ? `Step ${j.step} of ${j.steps}` + (known ? `, ${j.part}%` : '') : ''; return void setTimeout(watch, 1500);
  }
  el.replaceChildren(make('div', { textContent: text }));
  const b = document.createElement('button'); b.textContent = j.state === 'done' ? 'Open it' : 'Close';
  b.onclick = async () => { await api('/api/job/clear', {}); el.hidden = true; if (j.state === 'done') { if (dirty && !await save()) return; if (j.piece) store('tonefor', j.piece); list(j.piece); } }; el.append(b);
}
(async () => {
  const press = (attr, v) => $$(`[data-${attr}]`).forEach(x => x.setAttribute('aria-pressed', x.dataset[attr] === v));
  press('col', recall('col', 'voice')); src = recall('src', 'draft'); press('src', src); buildSound(); buildPractice(); buildGuitar(); hearing(); tab('sound');
  [['lhf', '1'], ['rhf', '0'], ['neckon', '0']].forEach(([k, d]) => { $('#' + k).checked = recall(k, d) === '1'; });
  $('#neck').hidden = !$('#neckon').checked;
  $$('[data-g3]').forEach(c => { c.checked = recall('g3' + c.dataset.g3, c.dataset.g3 === 'hands' ? '0' : '1') === '1'; c.onchange = () => { store('g3' + c.dataset.g3, c.checked ? '1' : '0'); g3?.set(c.dataset.g3, c.checked); }; });
  press('picking', recall('picking', 'pick')); $$('[data-picking]').forEach(b => b.onclick = () => { store('picking', b.dataset.picking); press('picking', b.dataset.picking); g3?.pick(b.dataset.picking); });
  press('view', recall('g3view', 'player')); $$('[data-view]').forEach(b => b.onclick = () => { store('g3view', b.dataset.view); press('view', b.dataset.view); g3?.view(b.dataset.view); });
  $$('[data-stage]').forEach(b => b.onclick = () => stage(b.dataset.stage)); stage(recall('stagev', 'guitar'));
  $('#finish').append(...Object.entries({ sunburst: 'Sunburst', black: 'Black', white: 'White', red: 'Red', blue: 'Blue', green: 'Sea green', natural: 'Natural wood' }).map(([k, t]) => make('option', { value: k, textContent: t }))); $('#finish').value = recall('finish', 'sunburst'); $('#finish').onchange = e => { store('finish', e.target.value); (g3 || g3wait)?.finish(e.target.value); };
  try { await list(); } catch (e) { status('The piece could not be opened: ' + e.message); }
  $$('[data-col]').forEach(b => b.onclick = () => { store('col', b.dataset.col); press('col', b.dataset.col); paint(); });
  const listen = v => { if (P?.silent) return; const on = playing; if (on) stop(); src = v; store('src', v); press('src', v); hearing(); if (on) play(); };
  $$('[data-src]').forEach(b => b.onclick = () => listen(b.dataset.src)); $('#tosynth').onclick = () => { listen('draft'); if (!playing) play(); };
  $$('[data-tab]').forEach(b => b.onclick = () => tab(b.dataset.tab));
  $('#paper').checked = recall('paper', '0') === '1'; const sheet = () => { store('paper', $('#paper').checked ? '1' : '0'); $('#scorewrap').classList.toggle('paper', $('#paper').checked); }; $('#paper').onchange = sheet; sheet();
  ['loop', 'from', 'to'].forEach(k => $('#' + k).addEventListener('change', loopMark)); $('#rec').addEventListener('loadedmetadata', () => { loopMark(); place(); });
  addEventListener('pointerdown', e => { if (!e.target.closest('#show')) $('#show').open = false; });
  const grip = $('#grip'), size = v => { v = Math.max(20, Math.min(78, v)); store('stage', v.toFixed(1)); $('#left').style.setProperty('--stage', v + '%'); return v; }; let part = size(+recall('stage', '50') || 50), held = false;
  grip.onpointerdown = e => { held = true; grip.setPointerCapture(e.pointerId); }; grip.onpointerup = grip.onpointercancel = () => { if (held) { held = false; reveal(); } };
  grip.onpointermove = e => { if (held) { const L = $('#left').getBoundingClientRect(), top = $($('#rig').hidden ? '#g3' : '#rig').getBoundingClientRect().top; part = size((e.clientY - top) / L.height * 100 + ($('#neck').hidden ? 0 : 14)); } };
  grip.onkeydown = e => { const d = { ArrowUp: -3, ArrowDown: 3 }[e.key]; if (d) { e.preventDefault(); part = size(part + d); reveal(); } };
  $('#lhf').onchange = $('#rhf').onchange = e => { store(e.target.id, e.target.checked ? '1' : '0'); draw(); paint(); };
  $('#neckon').onchange = e => { store('neckon', e.target.checked ? '1' : '0'); $('#neck').hidden = !e.target.checked; neck(); reveal(); };
  $('#dkind').onchange = () => paint(); $('#next').onclick = () => step(1); $('#prev').onclick = () => step(-1);
  $('#save').onclick = save; $('#play').onclick = () => playing ? stop() : play(); $('#seek').oninput = e => seek(e.target.value / 1000 * end());
  $('#speed').oninput = e => { $('#speedv').textContent = e.target.value + '%'; e.target.style.setProperty('--p', (e.target.value - 40) / 1.1 + '%'); }; setSpeed(100);
  $('#lefty').checked = recall('lefty', '0') === '1'; $('#lefty').onchange = () => { store('lefty', $('#lefty').checked ? '1' : '0'); g3?.mirror($('#lefty').checked); if (P) buildNeck(); };
  $('#speed').onchange = () => { if (playing) { stop(); play(); } };
  $('#undo').onclick = () => { if (!undo.length) return; [P, sel] = JSON.parse(undo.pop()); $('#undo').disabled = !undo.length; dirty = true; refresh(); };
  $('#piece').onchange = async e => { const v = e.target.value; if (dirty && !await save()) { e.target.value = pid; return; } load(v); };
  $('#pdf').onclick = async () => {
    status('Making the PDF...');
    try {
      const u = URL.createObjectURL(await (await api('/api/pdf', { piece: P, opts: { lh: $('#lhf').checked, rh: $('#rhf').checked } })).blob()), a = make('a', { href: u, download: P.title.replace(/[\\/:*?"<>|]/g, '') + '.pdf' });
      a.click(); setTimeout(() => URL.revokeObjectURL(u), 10000); status('The PDF is in your downloads.');
    } catch (e) { status('The PDF could not be made: ' + e.message); }
  };
  $('#score').onclick = e => {
    const base = $('#score').getBoundingClientRect(), x = e.clientX, y = e.clientY; let best = null, d0 = 13;
    $$('#score g[data-id]').forEach(g => { const b = g.getBoundingClientRect(), d = Math.hypot(b.left + b.width / 2 - x, b.top + b.height / 2 - y); if (d < d0) { d0 = d; best = g; } });
    if (best) return pick(best.dataset.id);
    const m = map.find(m => y - base.top >= m.top - 10 && y - base.top <= m.top + m.h + 10); if (!m) return;
    const p = [[m.a, m.left], ...m.pts, [m.b, m.right]], X = x - base.left; let i = 0; while (i < p.length - 2 && p[i + 1][1] <= X) i++;
    const f = p[i + 1][1] > p[i][1] ? Math.max(0, Math.min(1, (X - p[i][1]) / (p[i + 1][1] - p[i][1]))) : 0, t = p[i][0] + f * (p[i + 1][0] - p[i][0]);
    setMeasure(Math.floor(t / MLEN()) + 1); chords(); seek(timeAt(t));
  };
  fetch('import.js', { method: 'HEAD' }).then(r => { $('#tocompose').hidden = !r.ok; }).catch(() => {});
  $('#tocompose').onclick = async () => { if (!P || (dirty && !await save())) return; stop(); location.href = 'compose.html?piece=' + encodeURIComponent(pid); };
  fetch('compose.html', { method: 'HEAD' }).then(r => {              // the switch between the app's two main parts appears once the second one is installed
    if (!r.ok) return; const here = make('a', { href: './', textContent: 'Play' }); here.setAttribute('aria-current', 'page'); $('#modes').append(here, make('a', { href: 'compose.html', textContent: 'Compose' }));
  }).catch(() => {});
  for (const [f, w] of [['guitar', 'Guitar'], ['bass', 'Bass']]) $('#lt').append(make('optgroup', { label: w }, ...Object.keys(Inst.TUNINGS[f]).map(k => make('option', { value: k, textContent: k }))));
  const dlg = $('#dlg'), wrong = t => { dlg.querySelector('[role=alert]')?.remove(); if (t) { const p = make('p', { textContent: t }); p.setAttribute('role', 'alert'); dlg.querySelector('.end').before(p); } };
  let ais = null;                                                       // the AI apps on this computer; null until the server has answered
  const aiNote = () => {
    const on = $('input[name=mode]:checked').value === 'ai', a = ais?.find(x => x.id === $('#ai').value); $('#aibox').hidden = !on;
    $('#aino').textContent = !ais ? 'Looking for it on this computer...' : !a ? '' : !a.installed ? `${a.name} needs ${a.app}, which isn't installed on this computer. The README says how to get it.`
      : a.signedIn === false ? `${a.app} is installed, but it looks signed out. Open a terminal, run "${a.login}", and come back.` : `Uses ${a.app} on this computer, with your own account.`;
  };
  $$('input[name=mode]').forEach(r => r.addEventListener('change', aiNote));
  $('#ai').onchange = () => { store('ai', $('#ai').value); aiNote(); };
  $('#new').onclick = async () => {
    wrong(''); ais = null; aiNote(); dlg.showModal();
    try { ais = (await (await api('/api/tools')).json()).ai; } catch { ais = []; }
    const has = k => ais.some(x => x.id === k && x.installed), mine = recall('ai', '');
    if (!$('#aibox').matches(':focus-within')) $('#ai').value = mine && (has(mine) || !ais.some(x => x.installed)) ? mine : (ais.find(x => x.installed && x.signedIn !== false) || ais.find(x => x.installed) || { id: 'claude' }).id;
    aiNote();
  };
  $('#go').onclick = async e => {
    e.preventDefault(); wrong('');
    try {
      await api('/api/job', { url: $('#url').value.trim(), title: $('#ttl').value.trim(), bpb: +$('#bpb').value, tuning: TUNINGS[$('#lt').value] || null, capo: Math.round(+$('#lc').value) || 0, mode: $('input[name=mode]:checked').value === 'ai' ? $('#ai').value : 'model', bass: $('#lt').selectedOptions[0].parentElement.label === 'Bass' });
      dlg.close(); $('#url').value = $('#ttl').value = ''; watch();
    } catch (x) { wrong(x.message); }
  };
  addEventListener('resize', () => { if (P) { measure(); place(); } });
  addEventListener('keydown', e => { if (e.code === 'Space' && !/INPUT|SELECT|BUTTON|TEXTAREA/.test(e.target.tagName)) { e.preventDefault(); $('#play').click(); } });
  addEventListener('beforeunload', e => { if (dirty) e.preventDefault(); });
  watch();
})();
