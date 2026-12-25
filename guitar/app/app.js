'use strict';
const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
const VOICES = ['melody', 'inner', 'bass'], VCOL = { melody: '#f0743a', inner: '#3fa9c9', bass: '#a184ea' };
const KINDS = { pitch: 'Note', string: 'String and fret', lh: 'Left hand', rh: 'Right hand', rhythm: 'Rhythm', voice: 'Voice' };
const TECH = { arp: 'Rolled chord (arpeggio)', ras: 'Rasgueado', tr: 'Tremolo', ap: 'Rest stroke', ac: 'Accent', h: 'Slur from this note', sl: 'Slide from this note', v: 'Vibrato', nh: 'Natural harmonic', ah: 'Artificial harmonic', st: 'Staccato', x: 'Muted', pm: 'Damped (pizzicato)' };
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
  VOICES.forEach(v => { const s = document.createElement('span'), b = document.createElement('b'); b.style.background = VCOL[v]; s.append(b, v); bar.append(s); });
  const hint = document.createElement('span'); hint.textContent = 'Bright: just played. Faded: still ringing.';
  const lab = document.createElement('label'), ck = document.createElement('input');
  ck.type = 'checkbox'; ck.id = 'nf'; ck.checked = recall('nf', '1') === '1'; ck.onchange = () => { store('nf', ck.checked ? '1' : '0'); neck(); };
  lab.append(ck, ' Finger numbers'); bar.append(hint, lab);
  const N = P.tuning.length, cap = P.capo || 0, L = 70, T = 16, W = 1200 - L - 14, gap = 138 / (N - 1);
  const frets = Math.min(19, Math.max(12, ...P.notes.map(n => n.fret + cap))), full = 1 - 2 ** (-frets / 12);
  const fx = f => L + W * (1 - 2 ** (-f / 12)) / full, bottom = T + gap * (N - 1);
  const svg = svgel('svg', { viewBox: '0 0 1200 190', role: 'img', 'aria-label': 'Guitar neck with the sounding notes' });
  const lefty = $('#lefty').checked, mx = x => lefty ? 1200 - x : x, art = svgel('g', lefty ? { transform: 'translate(1200 0) scale(-1 1)' } : {}); svg.append(art);
  art.append(svgel('rect', { x: L, y: T - 8, width: W, height: bottom - T + 16, fill: '#2b211a' }));
  [3, 5, 7, 9, 12, 15, 17, 19].filter(f => f <= frets).forEach(f => {
    const x = (fx(f - 1) + fx(f)) / 2;
    (f === 12 ? [T + gap, bottom - gap] : [(T + bottom) / 2]).forEach(y => art.append(svgel('circle', { cx: x, cy: y, r: 5, fill: '#463a30' })));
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
  nk = { fx, T, gap, L, marks, mx, cap }; dots = [...P.notes].sort((a, b) => a.on - b.on); neck(); g3?.load(P.notes, P.tuning, P.capo || 0, P.hits || []); syn?.prepare(P.notes, P.cents || 0, OPEN());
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
  $('#g3').hidden = !on; $('#views').hidden = !on; reveal(); if (!on) { const g = g3; g3 = null; g3wait = g || g3wait; return; }
  if (g3wait) g3 = g3wait;
  if (!g3) try {
    const { Guitar3D } = await import('./view3d.js'); if (g3 || !$('#g3on').checked) return;
    const g = new Guitar3D($('#g3box'), VCOL); $$('[data-g3]').forEach(c => g.set(c.dataset.g3, c.checked)); g.view(recall('g3view', 'player')); if ($('#lefty').checked) g.mirror(true); g.heard = heard; g3 = g;
  } catch (e) { console.error(e); $('#g3no').hidden = false; $('#g3no').textContent = 'The 3D view could not start on this computer. The flat neck still works.'; return; }
  if (P) { g3.load(P.notes, P.tuning, P.capo || 0, P.hits || []); g3.size(); g3.update(pos, true); }
}
let ac, playing = false, src = 'rec', raf, z0 = 0, p0 = 0, settled = false, queue = [];
let syn = null;
function synth() {                                                  // the synthesized guitar is made on first use
  if (!syn) { ac = ac || new AudioContext(); let s = {}; try { s = JSON.parse(recall('sound', '{}')); } catch {} syn = new Nylon(ac, s); VOICES.forEach(v => syn.voice(v, heard(v))); if (P) syn.prepare(P.notes, P.cents || 0, OPEN()); }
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
// The timing below is the same as in hands.js, so the hands and the sound stay together.
const ONCE = ['arp', 'ras'];                                         // marks that belong to the whole chord
function sounds() {                                                 // what the synth plays: the notes, with rolled chords, tremolo, ornaments and body hits played out
  const by = new Map(), out = []; P.notes.forEach(n => by.has(n.t) ? by.get(n.t).push(n) : by.set(n.t, [n]));
  by.forEach(g => {
    const k = ONCE.find(k => g.some(n => n.tech?.includes(k))), gap = { arp: .03, ras: .05 / Math.max(1, g.length - 1) }[k], ons = g.map(n => n.on), flat = gap && Math.max(...ons) - Math.min(...ons) < .02, up = [...g].sort((a, b) => b.string - a.string);
    g.forEach(n => {
      const on = n.on + (flat ? up.indexOf(n) * gap : 0); (n.grace || []).forEach((x, i, l) => { const a = x.on ?? on - (l.length - i) * .07; out.push({ ...x, voice: n.voice, on: a, off: Math.max(a + .05, l[i + 1]?.on ?? on - (l.length - i - 1) * .07) }); });
      if (flat && k === 'ras') return [0, .045, .09].forEach((d, i) => out.push({ ...n, on: on + d, off: i < 2 ? on + d + .045 : Math.max(n.off, on + .2) }));      // three quick sweeps: a, m, i
      if (!n.tech?.includes('tr')) return out.push(on === n.on ? n : { ...n, on, off: Math.max(n.off, on + .1) });
      const N = Math.max(2, Math.round((n.off - on) / .09)), d = (n.off - on) / N; for (let i = 0; i < N; i++) out.push({ ...n, on: on + i * d, off: on + (i + 1) * d });
    });
  });
  (P.hits || []).forEach(h => out.push({ hit: true, on: h.on ?? timeAt(h.t) })); return out.sort((a, b) => a.on - b.on);
}
function knock(when) {                                              // a hand on the guitar's body: a low thump and the click of the finger
  const o = ac.createOscillator(), g = ac.createGain(), s = ac.createBufferSource(), f = ac.createBiquadFilter(), c = ac.createGain(), b = knock.b ||= (() => { const b = ac.createBuffer(1, ac.sampleRate * .06 | 0, ac.sampleRate), d = b.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; return b; })();
  o.frequency.setValueAtTime(165, when); o.frequency.exponentialRampToValueAtTime(95, when + .08); g.gain.setValueAtTime(0, when); g.gain.linearRampToValueAtTime(1.6, when + .003); g.gain.exponentialRampToValueAtTime(.001, when + .2);
  s.buffer = b; f.type = 'bandpass'; f.frequency.value = 900; c.gain.setValueAtTime(1.1, when); c.gain.exponentialRampToValueAtTime(.001, when + .05); o.connect(g).connect(syn.in); s.connect(f).connect(c).connect(syn.in); o.start(when); o.stop(when + .25); s.start(when); s.stop(when + .06);
}
function nowAt(a, rate) {
  const t = ac.currentTime - z0; if (a.paused) return p0 + t * rate; if (a.currentTime - p0 < .02 && t < 1) return p0 + (t - lag) * rate;
  if (!settled && t > .4) { settled = true; lag = Math.max(0, Math.min(.3, t - (a.currentTime - p0) / rate)); } return a.currentTime;
}
function ahead() {                                                 // hand the synth its notes a little early, on a clock of its own, so a slow picture never delays the sound
  if (!playing || waiting) return; const a = $('#rec'), rate = +$('#speed').value / 100, p = nowAt(a, rate), stopAt = $('#loop').checked ? loopEnds()[1] : 1e9;
  beatsAhead(p, rate, stopAt); if (src === 'rec') return;
  while (queue.length && queue[0].on < p + .3 * rate && queue[0].on < stopAt - .01) { const n = queue.shift(); if (n.hit) { knock(ac.currentTime + Math.max(.005, (n.on - p) / rate)); continue; } pluck(ac.currentTime + Math.max(.005, (n.on - p) / rate), n, Math.min(2.5, n.off - n.on) / rate); }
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
  queue = sounds().filter(n => n.on >= pos - .02); clearInterval(beat); beatsFrom(pos); beat = setInterval(ahead, 40); ahead(); frame();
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
  dk.replaceChildren(make('option', { value: 'all', textContent: `All but right hand (${many(f => f.kind !== 'rh')})` }));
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
    numField('Fret', 'fret', 0, 19, n.fret),
    pickField('Left hand', 'lh', [[0, 'none'], [1, '1'], [2, '2'], [3, '3'], [4, '4']], n.lh),
    pickField('Right hand', 'rh', [['', 'none'], ...'pima'].map(x => Array.isArray(x) ? x : [x, x]), n.rh),
    numField('Starts on sixteenth', 'pos', 1, MLEN(), inM + 1),
    numField('Length in sixteenths', 'd', 1, 32, n.d),
    pickField('Voice', 'voice', VOICES.map(v => [v, v]), n.voice)));
  el.append(make('div', { className: 'techs' }, ...Object.entries(TECH).map(([a, b]) => {
    const all = ONCE.includes(a), group = () => all ? P.notes.filter(m => m.t === note().t) : [note()], c = make('input', { type: 'checkbox', checked: all ? P.notes.some(m => m.t === n.t && m.tech?.includes(a)) : (n.tech || []).includes(a) });
    c.onchange = () => {
      if (all && c.checked && group().length < 2) { side(); return status('This mark needs a chord: two or more notes struck together.'); }
      change(() => group().forEach(m => { const s = new Set(m.tech || []); if (all) ONCE.forEach(k => s.delete(k)); c.checked ? s.add(a) : s.delete(a); m.tech = [...s]; }));
    };
    return make('label', {}, c, ' ' + b);
  })));
  const hit = make('input', { type: 'checkbox', checked: (P.hits || []).some(h => h.t === n.t) });
  hit.onchange = () => change(() => { const n = note(); P.hits = (P.hits || []).filter(h => h.t !== n.t); if (hit.checked) P.hits.push({ t: n.t, on: Math.round(timeAt(n.t) * 1000) / 1000 }); P.hits.sort((a, b) => a.t - b.t); });
  el.querySelector('.techs').append(make('label', {}, hit, ' Hit on the body here'));
  el.append(make('h3', { textContent: 'Quick notes before it' })); (n.grace || []).forEach((g, i) => {
    const s = make('select'), f = make('input', { type: 'number', min: 0, max: 19, value: g.fret }), x = make('button', { textContent: 'Remove' }); strings.forEach(k => s.append(make('option', { value: k, textContent: `String ${k}` }))); s.value = g.string; s.setAttribute('aria-label', 'String'); f.setAttribute('aria-label', 'Fret');
    const set = () => change(() => { const g = note().grace[i]; g.string = +s.value; g.fret = Math.max(0, Math.min(19, Math.round(+f.value) || 0)); g.pitch = OPEN()[g.string - 1] + g.fret; delete g.lh; if (P.base) note().mine = true; }); s.onchange = f.onchange = set;
    x.onclick = () => change(() => { const n = note(); n.grace.splice(i, 1); if (!n.grace.length) delete n.grace; }); el.append(make('div', { className: 'grace' }, s, make('label', {}, 'fret ', f), x));
  });
  const quick = make('button', { textContent: 'Add a quick note' }); quick.onclick = () => { if ((note().grace || []).length >= 8) return; change(() => { const n = note(), f = Math.min(19, n.fret + 2); (n.grace ||= []).push({ string: n.string, fret: f, pitch: OPEN()[n.string - 1] + f }); }); }; el.append(make('div', { className: 'row' }, quick));
  const same = make('button', { id: 'same', textContent: 'Same note, other string' }), add = make('button', { id: 'add', textContent: 'Add a note here' }), del = make('button', { id: 'del', textContent: 'Delete' });
  same.onclick = () => {
    const n = note(), busy = P.notes.filter(m => m !== n && m.t === n.t).map(m => m.string);
    const c = strings.filter(s => !busy.includes(s) && n.pitch - OPEN()[s - 1] >= 0 && n.pitch - OPEN()[s - 1] <= 19), s = c[(c.indexOf(n.string) + 1) % c.length];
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
  if (f === 'fret') v = Math.max(0, Math.min(19, v));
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
const PLACE = v => `${Math.round((.27 - .2 * v / 100) * 65)} cm`;
const KNOBS = {
  tone: ['Tone', v => v < 34 ? 'Warm' : v < 67 ? 'Balanced' : 'Bright', 'k1'], place: ['Pluck', PLACE, 'k1'], nail: ['Attack', v => v < 30 ? 'Flesh' : v < 65 ? 'Flesh and nail' : 'Nail', 'k1'],
  body: ['Body', v => v + '%', 'k2'], reverb: ['Reverb', v => v ? v + '%' : 'Off', 'k2'], volume: ['Volume', v => v + '%', 'k2'],
};
const HINT = { place: 'Distance from the bridge to the plucking finger' };
function buildSound() {
  let set = { ...Nylon.START }; try { set = { ...set, ...JSON.parse(recall('sound', '{}')) }; } catch {}
  const draw = {}, marks = () => $$('#styles button').forEach(b => b.setAttribute('aria-pressed', Object.entries(Nylon.STYLES[b.textContent]).every(([k, v]) => set[k] === v)));
  let later, held = false; const ready = () => { clearTimeout(later); later = setTimeout(() => P && syn?.prepare(P.notes, P.cents || 0, OPEN()), 250); };      // heavy work, so never while a knob is held
  const put = (k, v) => {
    v = Math.round(Math.max(0, Math.min(100, v))); if (v === set[k]) return; set[k] = v; store('sound', JSON.stringify(set)); draw[k](); marks();
    if (syn) { syn.change(k, v); if (!held) ready(); }
  };
  for (const [k, [name, say, box]] of Object.entries(KNOBS)) {
    const el = make('div', { className: 'knob', tabIndex: 0, title: (HINT[k] ? HINT[k] + '. ' : '') + 'Drag the pointer around the knob, or click it and scroll. Double-click puts it back.' }), svg = svgel('svg', { viewBox: '0 0 70 62' }), val = make('span');
    const arc = (a, b) => { const q = t => { const r = (t - 90) * Math.PI / 180; return `${(35 + 28 * Math.cos(r)).toFixed(2)} ${(33 + 28 * Math.sin(r)).toFixed(2)}`; }; return `M${q(a)}A28 28 0 ${b - a > 180 ? 1 : 0} 1 ${q(b)}`; };
    const on = svgel('path', { stroke: 'var(--acc)', 'stroke-width': 3, 'stroke-linecap': 'round' }), hand = svgel('line', { x1: 35, x2: 35, y1: 14.5, y2: 22, stroke: '#fff', 'stroke-width': 2.6, 'stroke-linecap': 'round' });
    svg.append(svgel('path', { d: arc(-135, 135), stroke: '#3a3632', 'stroke-width': 3, 'stroke-linecap': 'round' }), on, svgel('circle', { cx: 35, cy: 33, r: 21.5, fill: '#2f2b28', stroke: '#4b4540' }), svgel('circle', { cx: 35, cy: 32, r: 17, fill: '#3b3733' }), hand);
    el.append(svg, make('b', { textContent: name }), val); el.setAttribute('role', 'slider'); el.setAttribute('aria-valuemin', 0); el.setAttribute('aria-valuemax', 100); el.setAttribute('aria-label', name); $('#' + box).append(el);
    draw[k] = () => { const v = set[k], a = -135 + 2.7 * v; on.setAttribute('d', arc(-135, Math.max(-134.5, a))); hand.setAttribute('transform', `rotate(${a} 35 33)`); val.textContent = say(v); el.setAttribute('aria-valuenow', v); el.setAttribute('aria-valuetext', say(v)); }; draw[k]();
    // The white line points at the mouse, all the way around. Straight across the gap at the bottom it stays at the end it was on.
    const aim = e => {
      const b = svg.getBoundingClientRect(), x = e.clientX - b.left - b.width / 2, y = e.clientY - b.top - b.height * 33 / 62; if (Math.hypot(x, y) < 7) return;
      const a = Math.max(-135, Math.min(135, Math.atan2(x, -y) * 180 / Math.PI)); if (Math.abs(a - (2.7 * set[k] - 135)) < 200 || !held) put(k, (a + 135) / 2.7);
      val.textContent = k === 'place' ? say(set[k]) : set[k] + '%';
    };
    el.onpointerdown = e => { if (e.button) return; el.setPointerCapture(e.pointerId); el.classList.add('held'); if (svg.contains(e.target)) aim(e); held = true; };
    el.onpointermove = e => { if (held && el.hasPointerCapture(e.pointerId)) aim(e); };
    el.onpointerup = el.onpointercancel = () => { if (!held) return; held = false; el.classList.remove('held'); draw[k](); if (syn) ready(); }; el.ondblclick = () => put(k, Nylon.START[k]);
    let roll = 0; el.addEventListener('wheel', e => {                 // only after a click on the knob, so scrolling the panel doesn't turn it
      if (document.activeElement !== el) return; e.preventDefault(); roll -= e.deltaY * (e.deltaMode ? 33 : 1) / 25; const n = Math.trunc(roll); if (n) { roll -= n; put(k, set[k] + n); }
    }, { passive: false });
    el.onkeydown = e => { const d = { ArrowUp: 2, ArrowRight: 2, ArrowDown: -2, ArrowLeft: -2, PageUp: 10, PageDown: -10 }[e.key]; if (d) { e.preventDefault(); put(k, set[k] + d); } };
  }
  Object.entries(Nylon.STYLES).forEach(([name, s]) => { const b = make('button', { textContent: name }); b.onclick = () => { Object.entries(s).forEach(([k, v]) => put(k, v)); if (!playing) taste(); }; $('#styles').append(b); }); marks();
  $('#try').onclick = taste;
}
async function taste() {                                            // a slow D major chord, in the piece's tuning
  if (playing) stop(); const s = synth(); await ac.resume(); const t = ac.currentTime + .08; s.hush();
  [[4, 0, 'bass'], [3, 2, 'inner'], [2, 3, 'inner'], [1, 2, 'melody'], [2, 3, 'inner'], [3, 2, 'inner']].forEach(([string, fret, voice], i) => s.pluck(t + i * .24, { string, fret, voice }, 2.6 - i * .1, P?.cents || 0, [64, 59, 55, 50, 45, 40]));
}
function hearing() {
  $('#shifted').hidden = !(P?.shifted && src !== 'draft');
  const p = $('#hearing p'); $('#tosynth').hidden = src !== 'rec'; $$('[data-src]').forEach(b => { b.disabled = !!P?.silent && b.dataset.src !== 'draft'; b.setAttribute('aria-pressed', b.dataset.src === src); });
  p.textContent = P?.silent ? 'This piece has no recording. You\'re hearing the synth guitar, played from the score.' : src === 'rec' ? "You're hearing the recording. These controls shape the synth guitar." : src === 'draft' ? 'You\'re hearing the synth guitar, played from the score.' : 'You\'re hearing the recording and the synth guitar together.';
}
async function load(id) {
  if (playing) stop();
  P = await (await api('/api/piece/' + encodeURIComponent(id))).json(); pid = id; sel = null; undo = []; dirty = false; pos = 0; src = P.silent ? 'draft' : recall('src', 'rec'); drawn = []; shown = -1; map = [];
  $$('.sys').forEach(d => d.remove()); $('#undo').disabled = true; store('piece', id);
  $('#from').max = $('#to').max = P.measures; if (P.silent) { $('#rec').removeAttribute('src'); $('#rec').load(); } else $('#rec').src = `/media/${encodeURIComponent(id)}`; $('#scorewrap').scrollTop = 0; setMeasure(1); refresh(); loopMark(); practiceFits(); vid.open();
}
async function list(select) {
  const L = await (await api('/api/pieces')).json(), el = $('#piece'); el.replaceChildren();
  L.forEach(p => { const o = document.createElement('option'); o.value = p.id; o.textContent = p.title; el.append(o); });
  const want = select || recall('piece', ''); el.value = L.some(p => p.id === want) ? want : L[0]?.id; if (L.length) await load(el.value);
}
/* ---------- the guitar: strings, tuning, capo ---------- */
const TUNINGS = { Standard: [64, 59, 55, 50, 45, 40], 'Drop D': [64, 59, 55, 50, 45, 38], 'Drop D and G': [64, 59, 55, 50, 43, 38], DADGAD: [62, 57, 55, 50, 45, 38], '7 strings, low C': [64, 59, 55, 50, 45, 40, 36], '7 strings, low B': [64, 59, 55, 50, 45, 40, 35], '7 strings, low A': [64, 59, 55, 50, 45, 40, 33] };
const readTuning = t => { const l = t.trim().split(/[\s,]+/).map(x => { const m = /^([A-Ga-g])([#b]?)(\d)$/.exec(x); return m ? { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 }[m[1].toLowerCase()] + (m[2] === '#' ? 1 : m[2] ? -1 : 0) + (+m[3] + 1) * 12 : NaN; }); return l.length >= 6 && l.length <= 8 && l.every(x => x >= 24 && x <= 76) ? l : null; };
const tuneName = t => Object.keys(TUNINGS).find(k => String(TUNINGS[k]) === String(t));
function guitarText() {
  $('#sub').textContent = [P.setup, P.composer, P.performer && P.performer !== P.composer && 'played by ' + P.performer, P.madeWith].filter(Boolean).join(', '); $$('[data-strings]').forEach(b => b.setAttribute('aria-pressed', +b.dataset.strings === P.tuning.length));
  $('#gnow').textContent = P.setup || 'Standard'; hearing();
}
async function retune(o) {
  const was = JSON.stringify([P, sel]), id = pid; status('Changing the guitar...'); if (playing) stop();
  const Q = await (await api('/api/retune', { piece: P, ...o })).json(); if (id !== pid) return; undo.push(was); if (undo.length > 60) undo.shift();
  const low = X => new Set(X.notes.filter(n => n.orig).map(n => n.id)), a = low(P), b = low(Q), raised = [...b].filter(x => !a.has(x)).length, back = [...a].filter(x => !b.has(x)).length;
  const s = (n, t) => `. ${n} low ${n === 1 ? 'note' : 'notes'} ${t}`; news = (raised ? s(raised, 'moved up an octave') : back ? s(back, 'at the real pitch') : '');
  P = Q; dirty = true; $('#undo').disabled = false; refresh(); place('seek');
}
function buildGuitar() {
  const d = $('#gdlg'), p = $('#gpre'), t = $('#gtun'), fail = e => { status('The guitar could not be changed: ' + e.message); guitarText(); }, bad = x => { $('#gbad').textContent = x; $('#gbad').hidden = !x; };
  p.replaceChildren(...[...Object.keys(TUNINGS), 'Custom'].map(k => make('option', { value: k, textContent: k }))); p.onchange = () => { if (TUNINGS[p.value]) t.value = TUNINGS[p.value].map(pname).join(' '); else t.focus(); };
  t.oninput = () => { const v = readTuning(t.value); p.value = v && tuneName(v) || 'Custom'; };
  $('#gset').onclick = () => { if (!P) return; $('#show').open = false; bad(''); t.value = P.tuning.map(pname).join(' '); t.oninput(); $('#gcapo').value = P.capo || 0; $('input[name=keepg][value=sound]').checked = true; $('#gback').hidden = !P.base; d.showModal(); };
  $('#gok').onclick = e => {
    e.preventDefault(); const v = readTuning(t.value), c = +$('#gcapo').value; if (!v) return bad('Write 6 to 8 strings, highest first, each as a letter and an octave, such as E4 B3 G3 D3 A2 E2.');
    if (!(Number.isInteger(c) && c >= 0 && c <= 12)) return bad('The capo must be between 0 and 12.'); d.close(); retune({ tuning: v, capo: c, keep: $('input[name=keepg]:checked').value }).catch(fail);
  };
  $('#gback').onclick = e => { e.preventDefault(); d.close(); retune({ restore: true }).catch(fail); };
  $$('[data-strings]').forEach(b => b.onclick = () => {
    const N = +b.dataset.strings, first = P?.base?.tuning; if (!P || N === P.tuning.length) return;
    if (first?.length === N && P.base.capo === (P.capo || 0) && String(first.slice(0, 6)) === String(P.tuning.slice(0, 6))) return void retune({ restore: true }).catch(fail);      // back to the guitar the piece was written for, with its own fingering
    retune({ tuning: N === 7 && P.tuning.length === 6 ? [...P.tuning, first?.[6] ?? 36] : P.tuning.slice(0, N), capo: P.capo || 0, keep: 'sound' }).catch(fail);
  });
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
  b.onclick = async () => { await api('/api/job/clear', {}); el.hidden = true; if (j.state === 'done') { if (dirty && !await save()) return; list(j.piece); } }; el.append(b);
}
(async () => {
  const press = (attr, v) => $$(`[data-${attr}]`).forEach(x => x.setAttribute('aria-pressed', x.dataset[attr] === v));
  press('col', recall('col', 'voice')); src = recall('src', 'rec'); press('src', src); buildSound(); buildPractice(); buildGuitar(); hearing(); tab('sound');
  [['lhf', '1'], ['rhf', '0'], ['neckon', '1']].forEach(([k, d]) => { $('#' + k).checked = recall(k, d) === '1'; });
  if (recall('g3on', null) === null) { store('g3on', '1'); store('neckon', '0'); $('#neckon').checked = false; }       // the 3D guitar takes the flat neck's place the first time
  $('#g3on').checked = recall('g3on', '1') === '1'; $('#neck').hidden = !$('#neckon').checked;
  $$('[data-g3]').forEach(c => { c.checked = recall('g3' + c.dataset.g3, c.dataset.g3 === 'hands' ? '0' : '1') === '1'; c.onchange = () => { store('g3' + c.dataset.g3, c.checked ? '1' : '0'); g3?.set(c.dataset.g3, c.checked); }; });
  press('view', recall('g3view', 'player')); $$('[data-view]').forEach(b => b.onclick = () => { store('g3view', b.dataset.view); press('view', b.dataset.view); g3?.view(b.dataset.view); });
  $('#g3on').onchange = e => { store('g3on', e.target.checked ? '1' : '0'); guitar3d(e.target.checked); }; if ($('#g3on').checked) guitar3d(true);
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
  grip.onpointermove = e => { if (held) { const L = $('#left').getBoundingClientRect(), top = $('#g3').getBoundingClientRect().top; part = size((e.clientY - top) / L.height * 100 + ($('#neck').hidden ? 0 : 14)); } };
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
    if (!r.ok) return; const here = make('a', { href: './', textContent: 'Transcribe' }); here.setAttribute('aria-current', 'page'); $('#modes').append(here, make('a', { href: 'compose.html', textContent: 'Compose' }));
  }).catch(() => {});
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
      await api('/api/job', { url: $('#url').value.trim(), title: $('#ttl').value.trim(), bpb: +$('#bpb').value, tuning: TUNINGS[$('#lt').value] || null, capo: Math.round(+$('#lc').value) || 0, mode: $('input[name=mode]:checked').value === 'ai' ? $('#ai').value : 'model' });
      dlg.close(); $('#url').value = $('#ttl').value = ''; watch();
    } catch (x) { wrong(x.message); }
  };
  addEventListener('resize', () => { if (P) { measure(); place(); } });
  addEventListener('keydown', e => { if (e.code === 'Space' && !/INPUT|SELECT|BUTTON|TEXTAREA/.test(e.target.tagName)) { e.preventDefault(); $('#play').click(); } });
  addEventListener('beforeunload', e => { if (dirty) e.preventDefault(); });
  watch();
})();
