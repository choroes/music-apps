'use strict';
// Practice tools: video in step with the sound, tempo that rises on each loop, voices on and off, metronome, count-in and a drummer.

/* ---------- drums: small drawn sounds, no samples ---------- */
class Drums {
  constructor(ac) {
    this.ac = ac; this.level = .7; const n = ac.sampleRate * .5 | 0, b = this.noise = ac.createBuffer(1, n, ac.sampleRate), d = b.getChannelData(0); let s = 5;
    for (let i = 0; i < n; i++) { s = s * 16807 % 2147483647; d[i] = s / 1073741823.5 - 1; } this.fresh();
  }
  fresh() { this.out = this.ac.createGain(); this.out.gain.value = this.level; this.out.connect(this.ac.destination); }
  volume(v) { this.level = v; this.out.gain.setTargetAtTime(v, this.ac.currentTime, .02); }
  hush() { const o = this.out; o.gain.setTargetAtTime(0, this.ac.currentTime, .012); setTimeout(() => o.disconnect(), 120); this.fresh(); }
  tone(t, f0, f1, dur, vol, type = 'sine') {
    const o = this.ac.createOscillator(), g = this.ac.createGain(); o.type = type; o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f1, t + dur * .5);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + .003); g.gain.exponentialRampToValueAtTime(.0008, t + dur); o.connect(g).connect(this.out); o.start(t); o.stop(t + dur + .02);
  }
  hiss(t, type, f, q, dur, vol) {
    const s = this.ac.createBufferSource(), b = this.ac.createBiquadFilter(), g = this.ac.createGain(); s.buffer = this.noise; b.type = type; b.frequency.value = f; b.Q.value = q;
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + .002); g.gain.exponentialRampToValueAtTime(.0008, t + dur); s.connect(b).connect(g).connect(this.out); s.start(t, (t * 7.3) % .2); s.stop(t + dur + .02);
  }
  hit(k, t, v = 1) {
    ({
      hi: () => this.tone(t, 1900, 1750, .05, .5, 'triangle'), lo: () => this.tone(t, 1250, 1150, .045, .34, 'triangle'),
      k: () => { this.tone(t, 155, 47, .34, 1.05 * v); this.tone(t, 420, 90, .035, .4 * v); this.hiss(t, 'lowpass', 2600, .7, .012, .3 * v); },
      s: () => { this.tone(t, 235, 176, .15, .5 * v, 'triangle'); this.hiss(t, 'highpass', 1500, .7, .2, .5 * v); this.hiss(t, 'bandpass', 3600, 1, .1, .5 * v); },
      g: () => this.hiss(t, 'bandpass', 2600, .8, .07, .16), h: () => this.hiss(t, 'highpass', 7600, .9, .045, .26 * v), o: () => { this.hiss(t, 'highpass', 6800, .8, .3, .24 * v); this.hiss(t, 'bandpass', 9000, 3, .25, .12 * v); },
      r: () => { this.tone(t, 5300, 5200, .22, .05 * v, 'triangle'); this.hiss(t, 'bandpass', 8200, 4, .26, .17 * v); },
    })[k]?.();
  }
}
/* One 4/4 measure in sixteenths; a 2/4 measure plays the first half. k kick, s snare, g ghost note; h closed hat, o open hat, r ride, capitals louder.
   swing: the off eighths come late, as in a shuffle. */
const RHYTHMS = {
  Rock: { drum: 'k...s..kk.k.s...', cym: 'H.h.H.h.H.h.H.h.' }, 'Hard rock': { drum: 'k.k.s...k.k.s..k', cym: 'O...O...O...O...' }, Shuffle: { drum: 'k...s...k.k.s...', cym: 'H.h.H.h.H.h.H.h.', swing: true }, 'Slow blues': { drum: 'k.....k.s...k...', cym: 'R.r.R.r.R.r.R.r.', swing: true },
  Funk: { drum: 'k.k.s..g.gk.s..g', cym: 'HhHhHhHhHhHhHhoh' }, Disco: { drum: 'k...K...k...K...', cym: 'h.o.h.o.h.o.h.o.' }, Metal: { drum: 'kkkkSkkkkkkkSkkk', cym: 'R...R...R...R...' }, 'Half-time': { drum: 'k.....k.s.....k.', cym: 'H...H...H...H...' }, Ballad: { drum: 'k.......s.k.....', cym: 'R...r...R...r...' },
};

/* ---------- what is switched on ---------- */
const pr = { up: 0, goal: 100, click: false, count: false, rhythm: '', drum: true, cym: true, vol: 70, mute: [], solo: [] };
try { Object.assign(pr, JSON.parse(recallP('practice') || '{}'), { mute: [], solo: [] }); } catch {}
function recallP(k) { try { return localStorage.getItem(k); } catch { return null; } }
const keep = () => store('practice', JSON.stringify({ ...pr, mute: [], solo: [] }));
const heard = v => pr.solo.length ? pr.solo.includes(v) : !pr.mute.includes(v);
let drums = null, tickN = 0;
const kit = () => { if (!drums) { drums = new Drums(ac); drums.volume(pr.vol / 100 * 1.1); } return drums; };
const beatLen = () => 16 / P.time[1], fits = () => MLEN() % 8 === 0;

function beatsFrom(p) { tickN = Math.ceil(tickAt(p) - .15); }
function beatsAhead(p, rate, stopAt) {                             // follows the recording's own beats, so it breathes with the player
  const pat = fits() && RHYTHMS[pr.rhythm]; if (!pr.click && !pat) { beatsFrom(p); return; }
  for (; tickN < P.measures * MLEN(); tickN++) {
    const t = timeAt(tickN); if (t >= p + .3 * rate || t >= stopAt - .01) break; if (t < p - .03) continue;
    const when = ac.currentTime + Math.max(.002, (t - p) / rate), k = ((tickN % MLEN()) + MLEN()) % MLEN(), d = kit();
    if (pr.click && k % beatLen() === 0) d.hit(k ? 'lo' : 'hi', when);
    if (pat) for (const i of ['drum', 'cym']) { const c = pat[i][k % 16]; if (!pr[i] || c === '.') continue; const late = pat.swing && k % 4 === 2 ? (timeAt(tickN + .667) - t) / rate : 0, l = c.toLowerCase(); d.hit(l, when + late, c === l ? .8 : 1.1); if (l === 'k' && (c === 'K' || pat.drum[k % 16] === 'K')) d.hit('s', when + late, .8); if (c === 'S') d.hit('k', when + late, .8); }
  }
}
function countIn(p, rate) {                                        // one measure of clicks before the music; returns when it starts, in audio time
  if (!pr.count) return 0;
  const M = MLEN(), T = tickAt(p), one = (timeAt(T + M) - timeAt(T)) / M / rate, t0 = ac.currentTime + .08, d = kit();
  for (let k = Math.ceil(T - M - .05); k < T - .05; k++) { const m = ((k % M) + M) % M; if (m % beatLen() === 0) d.hit(m ? 'lo' : 'hi', t0 + Math.max(0, k - (T - M)) * one); }
  return t0 + M * one;
}
function faster() { const s = $('#speed'), v = +s.value; if (pr.up && v < pr.goal) setSpeed(Math.min(pr.goal, v + pr.up)); }

/* ---------- video ---------- */
const vid = {
  on: false, seen: 0, shape: 16 / 9,
  see() { $('#vid').hidden = !this.on || !P || !!P.silent || !$('#rig').hidden; },
  show(on) { this.on = on; this.see(); if (on && P) this.open(); else { this.id = null; $('#video').removeAttribute('src'); $('#video').load(); } },
  open() { this.see(); if (!this.on || P.silent) return; if (this.id === pid) return this.at(true); this.id = pid; const v = $('#video'); $('#vidno').hidden = true; v.hidden = false; v.src = '/video/' + encodeURIComponent(pid); },
  at(jump) {                                                       // the sound leads; the picture is nudged when it drifts
    const v = $('#video'); if (!this.on || v.hidden || !v.readyState) return; const d = v.currentTime - pos, rate = +$('#speed').value / 100;
    if (!playing || waiting || jump) { if (!v.paused && (!playing || waiting)) v.pause(); if (Math.abs(d) > .02 && !v.seeking) v.currentTime = Math.min(pos, (v.duration || 1e9) - .05); if (v.seeking && Math.abs(d) > .02) this.again = true; if (!playing || waiting) return; }
    if (v.paused) { v.playbackRate = rate; v.play().catch(() => {}); return; }
    const now = performance.now(); if (now - this.seen < 250 || v.seeking) return; this.seen = now;
    if (Math.abs(d) > .4) { v.currentTime = pos + .05; v.playbackRate = rate; } else v.playbackRate = Math.abs(d) > .025 ? rate * (1 - Math.max(-.15, Math.min(.15, d * .8))) : rate;
  },
};

/* ---------- panel ---------- */
function voicesChanged() {
  VOICES.forEach(v => { syn?.voice(v, heard(v)); $('#score').classList.toggle('off-' + v, !heard(v)); });
  $$('[data-mute]').forEach(b => b.setAttribute('aria-pressed', pr.mute.includes(b.dataset.mute))); $$('[data-solo]').forEach(b => b.setAttribute('aria-pressed', pr.solo.includes(b.dataset.solo)));
  if (g3) { g3.heard = heard; if (!playing) g3.update(pos, true); } neck();
}
function practiceFits() { const ok = !P || fits(); $('#rhythms').querySelectorAll('button').forEach(b => { b.disabled = !ok && b.dataset.r !== ''; }); $('#rhyno').hidden = ok; }
function buildPractice() {
  VOICES.forEach(v => {
    const flip = (list, other) => () => { pr[list] = pr[list].includes(v) ? pr[list].filter(x => x !== v) : [...pr[list], v]; voicesChanged(); };
    const s = make('button', { textContent: 'Solo' }), m = make('button', { textContent: 'Mute' }), dot = make('b'); s.dataset.solo = m.dataset.mute = v; dot.style.background = VCOL[v];
    s.setAttribute('aria-label', 'Solo ' + v); m.setAttribute('aria-label', 'Mute ' + v); s.onclick = flip('solo'); m.onclick = flip('mute');
    $('#voices').append(make('div', { className: 'vrow' }, dot, make('span', { textContent: { melody: 'Main', inner: 'Second', bass: 'Low notes' }[v] }), s, m));
  });
  const bind = (id, k) => { const c = $('#' + id); c.checked = pr[k]; c.onchange = () => { pr[k] = c.checked; keep(); }; }; bind('click', 'click'); bind('count', 'count'); bind('drum', 'drum'); bind('cym', 'cym');
  const num = (id, k, lo, hi) => { const i = $('#' + id); i.value = pr[k]; i.onchange = () => { pr[k] = i.value = Math.max(lo, Math.min(hi, Math.round(+i.value) || 0)); keep(); }; }; num('up', 'up', 0, 30); num('goal', 'goal', 40, 150);
  const vol = $('#dvol'), fill = () => vol.style.setProperty('--p', vol.value + '%'); vol.value = pr.vol; fill(); vol.oninput = () => { pr.vol = +vol.value; fill(); drums?.volume(pr.vol / 100 * 1.1); keep(); };
  ['', ...Object.keys(RHYTHMS)].forEach(r => { const b = make('button', { textContent: r || 'Off' }); b.dataset.r = r; b.onclick = () => { pr.rhythm = r; keep(); mark(); }; $('#rhythms').append(b); });
  const mark = () => { $$('[data-r]').forEach(b => b.setAttribute('aria-pressed', b.dataset.r === pr.rhythm)); $('#players').hidden = !pr.rhythm; }; mark();

  const box = $('#vid'), v = $('#video'); v.muted = true; v.onerror = () => { if (!v.getAttribute('src')) return; v.hidden = true; $('#vidno').hidden = false; }; v.onloadeddata = () => { vid.shape = v.videoWidth / v.videoHeight || 16 / 9; vid.lay(); vid.at(true); }; v.onseeked = () => { if (vid.again) { vid.again = false; vid.at(true); } };
  let s = { x: 16, y: 76, w: 288 }; try { s = { ...s, ...JSON.parse(recallP('vidbox') || '{}') }; } catch {}
  const lay = () => { const L = $('#left').getBoundingClientRect(); s.w = Math.max(160, Math.min(s.w, L.width - 32, (L.height - 20) * vid.shape)); s.x = Math.max(4, Math.min(s.x, L.width - s.w - 4)); s.y = Math.max($('header').offsetHeight + 4, Math.min(s.y, L.height - s.w / vid.shape - 4)); box.style.cssText = `left:${s.x}px;top:${s.y}px;width:${s.w}px;aspect-ratio:${vid.shape}`; }; vid.lay = lay;
  let from = null; box.onpointerdown = e => { if (e.target.closest('button')) return; from = [e.clientX, e.clientY, { ...s }, e.target.id === 'vidsize']; box.setPointerCapture(e.pointerId); };
  box.onpointermove = e => { if (!from) return; const dx = e.clientX - from[0], dy = e.clientY - from[1]; if (from[3]) s.w = from[2].w + Math.max(dx, dy * vid.shape); else { s.x = from[2].x + dx; s.y = from[2].y + dy; } lay(); };
  box.onpointerup = box.onpointercancel = () => { if (from) store('vidbox', JSON.stringify(s)); from = null; }; addEventListener('resize', lay); lay();
  const sw = $('#vidon'), set = on => { sw.checked = on; store('vidon', on ? '1' : '0'); vid.show(on); lay(); }; sw.onchange = () => set(sw.checked); $('#vidx').onclick = () => set(false); set(recall('vidon', '1') === '1');
}
