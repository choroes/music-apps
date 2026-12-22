'use strict';
const $ = id => document.getElementById(id), audio = $('audio');
const KEYS = ['C','G','D','A','E','B','F#','Db','Ab','Eb','Bb','F','Am','Em','Bm','F#m','C#m','G#m','D#m','Bbm','Fm','Cm','Gm','Dm'];
const NAMES = ['C','C♯','D','E♭','E','F','F♯','G','A♭','A','B♭','B'];
let pid = null, piece = null, score = null, rows = [], undo = [], sel = null, written = false, token = 0, chain = Promise.resolve();

async function call(url, body, opts) {
  const r = await fetch(url, body === undefined ? opts : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({ error: 'The app did not answer as expected.' }));
  if (!r.ok) throw Error(j.error || 'Something went wrong.');
  return j;
}
function complain(e) { $('error').hidden = !e; $('error').textContent = e ? (e instanceof TypeError ? 'The app is not running. Start it again with start.bat.' : e.message) : ''; }

// ---------- pieces ----------
for (const k of KEYS) $('key').append(new Option(k.endsWith('m') ? k.slice(0, -1).replace('b', '♭').replace('#', '♯') + ' minor' : k.replace('b', '♭').replace('#', '♯') + ' major', k));
async function list() {
  const L = await call('/api/pieces'); $('list').replaceChildren(...L.map(p => { const b = document.createElement('button'); b.textContent = p.title; if (p.id === pid) b.setAttribute('aria-current', 'true'); b.onclick = () => open(p.id).catch(complain); return b; }));
  return L;
}
async function open(id) {
  await chain; const t = ++token; pause(); closeEdit(); $('empty').hidden = true; $('work').hidden = false; $('score').classList.add('busy');
  try {
    const r = await call('/api/piece/' + id); if (t !== token) return;
    pid = id; undo = []; audio.src = '/media/' + id; location.hash = id; show(r); $('score').scrollTop = 0; complain(); await list();
  } finally { if (t === token) $('score').classList.remove('busy'); }
}
function show(r) {
  piece = r.piece; score = r.score; const old = [...$('score').querySelectorAll('.row')];
  for (const k of ['title', 'composer', 'by']) if (document.activeElement !== $(k)) $(k).value = piece[k];
  $('time').value = score.time; $('key').value = score.key; $('undo').disabled = !undo.length;
  const n = score.notes.filter(n => n.flags.length).length; $('doubts').textContent = n ? n + (n === 1 ? ' note' : ' notes') + ' to check' : 'No doubts left'; $('next').disabled = !n;
  $('pdf').href = `/api/export/${pid}/pdf${$('marks').checked ? '?marks=1' : ''}`; $('xml').href = `/api/export/${pid}/musicxml`; $('mid').href = `/api/export/${pid}/mid`;
  rows = r.lines.map((l, i) => {
    let d = old[i];
    if (!d || d.svgText !== l.svg) { const e = document.createElement('div'); e.className = 'row'; e.innerHTML = l.svg; e.svgText = l.svg; d ? d.replaceWith(e) : $('score').append(e); d = e; }
    return { el: d, a: l.a, b: l.b, xs: null };
  });
  old.slice(rows.length).forEach(e => e.remove()); move();
}
// Corrections are sent one after another, so a quick second click never overwrites the first.
function change(fn, remember = true) {
  const t = token;
  chain = chain.then(async () => {
    if (t !== token || !piece) return;
    const before = JSON.stringify(piece), next = JSON.parse(before); fn(next); if (JSON.stringify(next) === before) return;
    $('score').classList.add('busy');
    try { const r = await call('/api/piece/' + pid, next); if (remember) undo.push(before); show(r); complain(); reselect(); } catch (e) { complain(e); }
    $('score').classList.remove('busy');
  });
  return chain;
}
const edit = (id, fn) => change(p => { const e = p.edits[id] = p.edits[id] || {}; fn(e, p); });
$('undo').onclick = () => { const s = undo.pop(); if (s) { const names = { title: piece.title, composer: piece.composer, by: piece.by }; change(p => { const o = JSON.parse(s); Object.assign(p, o, names); }, false); } };
for (const k of ['title', 'composer', 'by']) $(k).onchange = () => change(p => { p[k] = $(k).value; }, false).then(list).catch(complain);
$('marks').onchange = () => { $('pdf').href = `/api/export/${pid}/pdf${$('marks').checked ? '?marks=1' : ''}`; };
$('time').onchange = () => change(p => { const c = x => x.endsWith('/8'); if (c($('time').value) !== c(score.time)) delete p.setup.tempo; delete p.setup.shift; p.setup.time = $('time').value; });
$('key').onchange = () => change(p => { p.setup.key = $('key').value; });
const shift = d => change(p => { p.setup.time = score.time; const n = parseInt(score.time) / (score.beat === 36 ? 3 : 1); p.setup.shift = ((p.setup.shift || 0) + d + n) % n; });
$('barL').onclick = () => shift(-1); $('barR').onclick = () => shift(1);
const beat = f => change(p => { const t = Math.round(score.tempo * f); if (t < 25 || t > 280) throw Error('The beat cannot go further that way.'); p.setup.tempo = t; p.setup.time = score.time; delete p.setup.shift; });
$('half').onclick = () => beat(.5); $('twice').onclick = () => beat(2);

// ---------- correcting a note ----------
const noteEls = id => $('score').querySelectorAll(`[data-id="${id}"]`), find = id => score?.notes.find(n => n.id === id);
function pick(id, scroll) {
  const n = find(id); if (!n) return closeEdit(); sel = id; mark();
  $('eName').textContent = NAMES[n.pitch % 12] + (Math.floor(n.pitch / 12) - 1) + (n.hand === 'R' ? ', right hand.' : ', left hand.'); $('eWhy').textContent = n.flags.map(f => f.why).join(' ');
  const el = noteEls(id)[0]; if (!el) return closeEdit(); $('edit').hidden = false;
  if (scroll) el.closest('.row').scrollIntoView({ block: 'center' });
  const m = document.querySelector('main').getBoundingClientRect(), r = el.getBoundingClientRect(), w = $('edit').offsetWidth, h = $('edit').offsetHeight;
  const below = r.bottom - m.top + 14, y = below + h > m.height - 70 ? r.top - m.top - h - 14 : below;
  $('edit').style.left = Math.max(8, Math.min(m.width - w - 8, r.left - m.left - w / 3)) + 'px'; $('edit').style.top = Math.max(8, y) + 'px';
}
function mark() { $('score').querySelectorAll('.sel').forEach(e => e.classList.remove('sel')); if (sel) noteEls(sel).forEach(e => e.classList.add('sel')); }
function closeEdit() { sel = null; mark(); $('edit').hidden = true; }
function reselect() { if (sel) find(sel) ? pick(sel) : closeEdit(); }
const LEN = [3, 6, 9, 12, 18, 24, 36, 48, 72, 96, 144];
function act(what) {
  const n = find(sel); if (!n) return; const id = n.id;
  if (what === 'up' || what === 'down') { const q = n.pitch + (what === 'up' ? 1 : -1); if (q < 21 || q > 108) return; pluck(q, .5); return edit(id, e => { e.pitch = q; e.ok = true; }); }
  if (what === 'hand') return edit(id, e => { e.hand = n.hand === 'R' ? 'L' : 'R'; e.ok = true; });
  if (what === 'early' || what === 'late') return edit(id, e => { e.move = (e.move || 0) + (what === 'late' ? 6 : -6); e.ok = true; });
  if (what === 'short' || what === 'long') { const L = what === 'long' ? LEN.find(x => x > n.d) : LEN.findLast(x => x < n.d); if (L) return edit(id, e => { e.len = L; e.ok = true; }); return; }
  if (what === 'ok') { const later = score.notes.filter(o => o.flags.length && o.id !== id && (o.t > n.t || o.t === n.t && o.pitch > n.pitch))[0]; return edit(id, e => { e.ok = true; }).then(() => { if (sel === id) later ? pick(later.id, true) : closeEdit(); }); }
  if (what === 'gone') { closeEdit(); return edit(id, e => { e.gone = true; }); }
  if (what === 'add') { let k = 0; while (piece.edits['a' + k]) k++; const q = Math.min(108, n.pitch + 4); pluck(q, .5); sel = 'a' + k;
    const e0 = piece.edits[id] || {}; return edit('a' + k, e => { e.add = { on: n.on, off: Math.max(n.off, n.on + .05), pitch: q, vel: n.vel }; e.hand = n.hand; if (e0.move) e.move = e0.move; }); }
  if (what === 'hear') { audio.currentTime = Math.max(0, n.on - 1); return play(); }
}
$('edit').onclick = e => { const b = e.target.closest('[data-do]'); if (b) act(b.dataset.do); };
$('next').onclick = () => { const L = score.notes.filter(n => n.flags.length), c = find(sel); const n = (c && L.find(o => o.t > c.t || o.t === c.t && o.pitch > c.pitch)) || L[0]; if (n) pick(n.id, true); };
$('score').onclick = e => {
  const g = e.target.closest('[data-id]'); if (g) { pick(g.dataset.id); const n = find(sel); if (n && audio.paused) pluck(n.pitch, .5); return; }
  closeEdit(); const r = rows.find(r => r.el.contains(e.target)); if (!r) return;
  const x = e.clientX, xs = places(r), bx = r.el.getBoundingClientRect().left; let i = xs.findIndex(p => p[1] + bx > x); if (i < 0) i = xs.length - 1; if (i > 0 && x - bx - xs[i - 1][1] < xs[i][1] + bx - x) i--;
  audio.currentTime = Math.max(0, timeAt(xs[i][0])); move();
};

// ---------- where the music is ----------
const measure = () => parseInt(score.time) / (score.beat === 36 ? 3 : 1) * score.beat;
function timeAt(t) { const B = score.beatTimes, x = (t - score.beatOffset) / score.beat, i = Math.max(0, Math.min(B.length - 2, Math.floor(x))); return B[i] + (x - i) * (B[i + 1] - B[i]); }
function tickAt(s) { const B = score.beatTimes; let a = 0, b = B.length - 1; while (b - a > 1) { const m = a + b >> 1; B[m] <= s ? a = m : b = m; } return (a + (s - B[a]) / (B[a + 1] - B[a])) * score.beat + score.beatOffset; }
function places(r) {
  if (r.xs && r.w === r.el.clientWidth) return r.xs;
  const L = r.el.getBoundingClientRect(), at = new Map(), M = measure(); r.w = r.el.clientWidth;
  for (const e of r.el.querySelectorAll('[data-t]')) { const b = e.getBoundingClientRect(), t = +e.dataset.t, x = b.left + b.width / 2 - L.left; if (b.width && (!at.has(t) || x < at.get(t))) at.set(t, x); }
  if (!at.has(r.a * M)) at.set(r.a * M, Math.min(...at.values(), L.width) - 10);
  at.set(r.b * M, L.width - 24); const xs = [...at].sort((p, q) => p[0] - q[0]); let hi = 0; for (const p of xs) hi = p[1] = Math.max(hi, p[1]);
  return r.xs = xs;
}
let shown = null;
function move() {
  if (!score || !rows.length) return; const t = tickAt(audio.currentTime), M = measure(), r = rows.find(r => t < r.b * M) || rows[rows.length - 1], xs = places(r), L = $('line');
  let i = xs.findIndex(p => p[0] > t); if (i < 0) i = xs.length - 1; if (!i) i = 1; const [a, b] = [xs[i - 1], xs[i]], x = a[1] + (b[1] - a[1]) * Math.max(0, Math.min(1, (t - a[0]) / (b[0] - a[0] || 1)));
  L.style.display = 'block'; L.style.left = r.el.offsetLeft + x + 'px'; L.style.top = r.el.offsetTop + 'px'; L.style.height = r.el.offsetHeight + 'px';
  if (r !== shown && !audio.paused) { const s = $('score'), y = r.el.offsetTop; if (y < s.scrollTop || y + r.el.offsetHeight > s.scrollTop + s.clientHeight - 40) s.scrollTo({ top: y - 20, behavior: 'smooth' }); }
  shown = r; const f = s => Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0'); $('clock').textContent = f(audio.currentTime) + ' / ' + f(audio.duration || 0);
  if (document.activeElement !== $('seek') || !audio.paused) { $('seek').max = audio.duration || 1; $('seek').value = audio.currentTime; }
}
new ResizeObserver(() => { move(); if (sel) pick(sel); }).observe($('score'));

// ---------- sound ----------
let ctx = null, out = null, from = 0;
function sound() {
  if (!ctx) { ctx = new AudioContext(); out = ctx.createDynamicsCompressor(); const g = ctx.createGain(); g.gain.value = .5; out.connect(g).connect(ctx.destination); }
  if (ctx.state === 'suspended') ctx.resume(); return ctx;
}
function pluck(p, secs, at = 0, vel = 80) {                       // a plain piano-like tone, only meant for checking notes
  const c = sound(), t = Math.max(c.currentTime, at || c.currentTime), f = 440 * 2 ** ((p - 69) / 12), g = c.createGain(), v = .05 + .22 * vel / 127, fade = Math.max(.35, 2.6 - (p - 40) / 26);
  g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(v, t + .004); g.gain.setTargetAtTime(0, t + .004, fade / 2.2); g.gain.setTargetAtTime(0, t + secs, .07); g.connect(out);
  [[1, 1], [2, .45], [3, .22], [4, .1]].forEach(([k, a]) => { if (f * k > 12000) return; const o = c.createOscillator(), h = c.createGain(); o.frequency.value = f * k; h.gain.value = a; o.connect(h).connect(g); o.start(t); o.stop(t + secs + .5); });
}
function play() { sound(); audio.playbackRate = +$('speed').value; audio.preservesPitch = true; audio.muted = written; from = audio.currentTime - .01; audio.play().catch(complain); }
function pause() { audio.pause(); }
function frame() {
  if (audio.paused) return; move();
  if (written && score) { const now = audio.currentTime, to = now + .12 * audio.playbackRate; for (const n of score.notes) { const s = timeAt(n.t); if (s >= from && s < to) pluck(n.pitch, Math.max(.1, (timeAt(n.t + n.d) - s) / audio.playbackRate), ctx.currentTime + Math.max(0, s - now) / audio.playbackRate, n.vel); } from = Math.max(from, to); }
  requestAnimationFrame(frame);
}
audio.onplay = () => { $('play').textContent = 'Pause'; requestAnimationFrame(frame); }; audio.onpause = () => { $('play').textContent = 'Play'; move(); }; audio.onseeked = () => { from = audio.currentTime - .01; move(); }; audio.onloadedmetadata = move;
audio.onerror = () => { if (pid) complain(Error('The recording could not be played.')); };
$('play').onclick = () => audio.paused ? play() : pause(); $('seek').oninput = () => { audio.currentTime = +$('seek').value; }; $('speed').onchange = () => { audio.playbackRate = +$('speed').value; };
function source(w) { written = w; audio.muted = w; if (w) sound(); from = audio.currentTime; $('hearRec').setAttribute('aria-pressed', !w); $('hearNotes').setAttribute('aria-pressed', w); }
$('hearRec').onclick = () => source(false); $('hearNotes').onclick = () => source(true);
document.addEventListener('keydown', e => {
  if (/INPUT|SELECT|TEXTAREA/.test(e.target.tagName) && e.target.type !== 'range' && e.target.type !== 'checkbox' || !piece) return;
  if (e.key === ' ' && e.target.tagName !== 'BUTTON') { e.preventDefault(); audio.paused ? play() : pause(); }
  else if (e.key === 'z' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); $('undo').click(); }
  else if (sel && e.key === 'Escape') closeEdit(); else if (sel && e.key === 'ArrowUp') { e.preventDefault(); act('up'); } else if (sel && e.key === 'ArrowDown') { e.preventDefault(); act('down'); } else if (sel && e.key === 'Delete') act('gone');
});

// ---------- a new recording ----------
async function send(f) {
  if (!f) return; complain(); $('job').hidden = false; $('jobText').textContent = 'Reading the file...'; $('jobBar').removeAttribute('value'); $('jobStop').textContent = 'Stop';
  try { await call('/api/upload', undefined, { method: 'POST', headers: { 'X-Piano-App': '1', 'X-Name': encodeURIComponent(f.name) }, body: f }); poll(); } catch (e) { $('jobText').textContent = e.message; $('jobStop').textContent = 'Close'; }
}
let timer = 0;
async function poll() {
  clearTimeout(timer); let j; try { j = await call('/api/job'); } catch { timer = setTimeout(poll, 3000); return; }
  if (!j.state) { $('job').hidden = true; return; }
  $('job').hidden = false; $('jobText').textContent = (j.title ? j.title + ': ' : '') + j.text; j.part ? $('jobBar').value = j.part : $('jobBar').removeAttribute('value'); $('jobBar').hidden = j.state !== 'running'; $('open').disabled = j.state === 'running';
  if (j.state === 'running') { $('jobStop').textContent = 'Stop'; timer = setTimeout(poll, 1000); }
  else if (j.state === 'done') { await call('/api/job/clear', {}); $('job').hidden = true; open(j.piece).catch(complain); }
  else $('jobStop').textContent = 'Close';
}
$('jobStop').onclick = async () => { if ($('jobStop').textContent === 'Close') { $('job').hidden = true; $('open').disabled = false; call('/api/job/clear', {}).catch(complain); } else { await call('/api/job/stop', {}).catch(complain); poll(); } };
$('open').onclick = () => $('file').click(); $('file').onchange = () => { send($('file').files[0]); $('file').value = ''; };
addEventListener('dragover', e => { e.preventDefault(); document.body.classList.add('drop'); }); addEventListener('dragleave', e => { if (!e.relatedTarget) document.body.classList.remove('drop'); });
addEventListener('drop', e => { e.preventDefault(); document.body.classList.remove('drop'); if (!$('open').disabled) send(e.dataTransfer.files[0]); });

(async () => { const L = await list(); poll(); const h = location.hash.slice(1); if (L.length) await open(L.some(p => p.id === h) ? h : L[0].id); })().catch(complain);
