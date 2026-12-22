'use strict';
/* The pedalboard on screen: a shelf to take pedals from, and the row they stand in. Drag to place or reorder, turn the knobs, step on the switch.
   It edits Sound.now.chain and tells the running sound through `live()`, which returns the synth once there is one. */
/** Turning a knob, the same everywhere: the pointer line faces the mouse all the way around, the wheel works only after a click. cy: where the knob's centre is in its picture. */
function turnable(el, svg, { cy = .5, get, put, moved, done }) {
  let held = false, roll = 0;
  const aim = e => {
    const b = svg.getBoundingClientRect(), x = e.clientX - b.left - b.width / 2, y = e.clientY - b.top - b.height * cy; if (Math.hypot(x, y) < 6) return;
    const a = Math.max(-135, Math.min(135, Math.atan2(x, -y) * 180 / Math.PI)); if (!held || Math.abs(a - (2.7 * get() - 135)) < 200) put((a + 135) / 2.7); moved?.();        // straight across the gap at the bottom it stays at the end it was on
  };
  el.addEventListener('pointerdown', e => { if (e.button) return; el.setPointerCapture(e.pointerId); el.classList.add('held'); if (svg.contains(e.target)) aim(e); held = true; });
  el.addEventListener('pointermove', e => { if (held && el.hasPointerCapture(e.pointerId)) aim(e); });
  const end = () => { if (!held) return; held = false; el.classList.remove('held'); done?.(); }; el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end);
  el.addEventListener('wheel', e => { if (document.activeElement !== el) return; e.preventDefault(); roll -= e.deltaY * (e.deltaMode ? 33 : 1) / 25; const n = Math.trunc(roll); if (n) { roll -= n; put(get() + n); } }, { passive: false });
}
class RigView {
  constructor(box, { live, changed, tryIt }) {
    this.box = box; this.live = live; this.changed = changed; const E = RigView.el;
    this.shelf = E('div', { className: 'shelf', role: 'group' }); this.shelf.setAttribute('aria-label', 'Add a pedal');
    this.row = E('div', { className: 'row-board' }); this.scroll = E('div', { className: 'board' }, this.row); this.say = E('p', { className: 'sr' }); this.say.setAttribute('role', 'status');
    this.shelf.append(E('span', { className: 'hint', textContent: 'Add' }), ...Object.entries(Rig.PEDALS).map(([t, p]) => { const b = E('button', { title: p.tip }, E('i'), p.name); b.style.setProperty('--c', p.col); b.onclick = () => { if (!this.dragged) this.add(t); }; b.onpointerdown = e => this.grab(e, b, t); return b; }));
    if (tryIt) this.shelf.append(E('button', { className: 'try', textContent: 'Try the sound', onclick: tryIt })); box.classList.add('rig'); box.append(this.shelf, this.scroll, this.say); this.draw();
  }
  static el(tag, props = {}, ...kids) { const e = Object.assign(document.createElement(tag), props); e.append(...kids.filter(k => k != null)); return e; }
  static svg(tag, at) { const e = document.createElementNS('http://www.w3.org/2000/svg', tag); for (const k in at) e.setAttribute(k, at[k]); return e; }
  get list() { return Sound.now.chain; }
  save(structure) { Sound.keep(); if (structure) this.live()?.chain.load(this.list); this.changed?.(); }

  /** Where a new pedal usually goes: gain before the amp, echo and room after it. */
  spot(type) {
    const rank = { dynamics: 0, filter: 1, pitch: 1, drive: 2, amp: 4, mod: 5, space: 6 }, kind = b => b.type === 'amp' ? 'amp' : Rig.PEDALS[b.type].kind, r = type === 'eq' ? 3 : rank[Rig.PEDALS[type].kind];
    let i = 0; this.list.forEach((b, k) => { if (rank[kind(b)] <= r) i = k + 1; }); const a = this.list.findIndex(b => b.type === 'amp'); return r < 4 ? Math.min(i, a) : Math.max(i, a + 1);
  }
  add(type, at = this.spot(type)) { if (this.list.length > 20) { this.say.textContent = 'The board is full'; return; } const b = Rig.make(type); this.list.splice(at, 0, b); this.save(true); this.draw(); const e = this.at(b.id); e?.scrollIntoView({ block: 'nearest', inline: 'nearest' }); e?.focus({ preventScroll: true }); this.say.textContent = `${Rig.PEDALS[type].name} added, place ${at + 1} of ${this.list.length}`; }
  remove(id) { const i = this.list.findIndex(b => b.id === id); if (i < 0 || this.list[i].type === 'amp') return; const [b] = this.list.splice(i, 1); this.save(true); this.draw(); (this.row.querySelectorAll('.block')[Math.min(i, this.list.length - 1)])?.focus({ preventScroll: true }); this.say.textContent = `${Rig.PEDALS[b.type].name} removed`; }
  move(id, to) { const i = this.list.findIndex(b => b.id === id); to = Math.max(0, Math.min(this.list.length - 1, to)); if (i < 0 || to === i) return; const [b] = this.list.splice(i, 1); this.list.splice(to, 0, b); this.save(true); this.draw(); this.at(id)?.focus({ preventScroll: true }); this.say.textContent = `Moved to place ${to + 1} of ${this.list.length}`; }
  at(id) { return this.row.querySelector(`[data-id="${id}"]`); }

  draw() {
    const x = this.scroll.scrollLeft, E = RigView.el, bass = Sound.family === 'bass'; this.row.replaceChildren(E('div', { className: 'jack', textContent: bass ? 'Bass' : 'Guitar' }), ...this.list.flatMap(b => [E('i', { className: 'cable' }), b.type === 'amp' ? this.amp(b) : this.pedal(b)]), E('i', { className: 'cable' }), E('div', { className: 'jack', textContent: 'Out' })); this.scroll.scrollLeft = x;
  }
  shell(b, name, cls) {
    const E = RigView.el, e = E('div', { className: 'block ' + cls + (b.on ? '' : ' off'), tabIndex: 0 }); e.dataset.id = b.id; e.setAttribute('role', 'group'); e.setAttribute('aria-label', `${name}. Alt and the arrow keys move it${b.type === 'amp' ? '' : ', Delete removes it'}`);
    e.onpointerdown = ev => { if (!ev.target.closest('.knob,button,select')) this.grab(ev, e, null, b.id); };
    e.onkeydown = ev => { if (ev.target !== e) return; const i = this.list.indexOf(b); if (ev.altKey && ev.key === 'ArrowLeft') { ev.preventDefault(); this.move(b.id, i - 1); } if (ev.altKey && ev.key === 'ArrowRight') { ev.preventDefault(); this.move(b.id, i + 1); } if (ev.key === 'Delete' || ev.key === 'Backspace') { ev.preventDefault(); this.remove(b.id); } if (ev.key === 'Enter') { ev.preventDefault(); this.flip(b, e); } }; return e;
  }
  flip(b, e) { b.on = !b.on; e.classList.toggle('off', !b.on); e.querySelector('.foot,.power')?.setAttribute('aria-pressed', b.on); Sound.keep(); this.live()?.chain.on(b.id, b.on); this.changed?.(); }
  pedal(b) {
    const E = RigView.el, p = Rig.PEDALS[b.type], e = this.shell(b, p.name, 'pedal n' + Object.keys(p.knobs).length), foot = E('button', { className: 'foot', title: 'On or off', onclick: () => this.flip(b, e) }, E('i')), x = E('button', { className: 'x', textContent: '×', title: 'Take it off the board', onclick: () => this.remove(b.id) });
    e.style.setProperty('--c', p.col); e.title = p.tip; foot.setAttribute('aria-label', p.name + ' on'); foot.setAttribute('aria-pressed', b.on); x.setAttribute('aria-label', 'Remove ' + p.name);
    e.append(x, E('div', { className: 'pots' }, ...Object.entries(p.knobs).map(([k, d]) => this.knob(b, k, d))), E('div', { className: 'name' }, E('i', { className: 'led' }), p.name), foot); return e;
  }
  amp(b) {
    const E = RigView.el, a = Rig.AMPS[b.model], e = this.shell(b, 'Amp', 'amp'), pick = (field, all, label) => { const s = E('select', { title: label }); s.setAttribute('aria-label', label); const fam = Sound.family, list = Object.entries(all), mine = list.filter(([, x]) => x.for === fam || x.for === 'any'), rest = list.filter(([, x]) => x.for !== fam && x.for !== 'any'); s.append(...mine.map(([k, x]) => E('option', { value: k, textContent: x.name })), E('optgroup', { label: fam === 'bass' ? 'Made for guitar' : 'Made for bass' }, ...rest.map(([k, x]) => E('option', { value: k, textContent: x.name })))); s.value = b[field]; s.onchange = () => { b[field] = s.value; this.save(true); this.draw(); this.at(b.id)?.querySelectorAll('select')[field === 'model' ? 0 : 1].focus(); }; return s; };
    const power = E('button', { className: 'power', title: 'Amp on or off', onclick: () => this.flip(b, e) }, E('i', { className: 'led' })); power.setAttribute('aria-label', 'Amp on'); power.setAttribute('aria-pressed', b.on); e.style.setProperty('--c', a.col); e.style.setProperty('--cloth', a.cloth); e.title = a.tip;
    const K = Object.entries(Rig.AMP).filter(([k]) => k !== 'mic' && (!a.flat || k === 'master')); e.append(E('div', { className: 'head' }, E('div', { className: 'top' }, pick('model', Rig.AMPS, 'Amp'), power), E('div', { className: 'pots' }, ...K.map(([k, d]) => this.knob(b, k, d)))), E('div', { className: 'cab' }, pick('cab', Rig.CABS, 'Speaker'), Rig.CABS[b.cab].top ? this.knob(b, 'mic', Rig.AMP.mic) : null)); return e;
  }
  knob(b, k, [name, start, say]) {
    const E = RigView.el, S = RigView.svg, el = E('div', { className: 'knob', tabIndex: 0 }), svg = S('svg', { viewBox: '0 0 40 40' }), hand = S('line', { x1: 20, x2: 20, y1: 5, y2: 14 }), val = E('span'); svg.append(S('circle', { cx: 20, cy: 20, r: 17.5, class: 'rim' }), S('circle', { cx: 20, cy: 20, r: 13.5, class: 'cap' }), hand); el.append(svg, val);
    el.setAttribute('role', 'slider'); el.setAttribute('aria-valuemin', 0); el.setAttribute('aria-valuemax', 100); el.setAttribute('aria-label', name); el.title = 'Drag the pointer around the knob, or click it and scroll. Double-click puts it back.'; const held = () => el.classList.contains('held'); let back;
    const show = num => { const v = b.v[k]; hand.setAttribute('transform', `rotate(${-135 + 2.7 * v} 20 20)`); el.setAttribute('aria-valuenow', v); el.setAttribute('aria-valuetext', say(v)); val.textContent = num ? say(v) : name; el.classList.toggle('num', !!num); };
    const put = v => { v = Math.round(Math.max(0, Math.min(100, v))); if (v !== b.v[k]) { b.v[k] = v; this.live()?.chain.turn(b.id, k, v); clearTimeout(this.later); this.later = setTimeout(() => this.save(), 200); } show(true); clearTimeout(back); back = setTimeout(() => { if (!held() && document.activeElement !== el && !el.matches(':hover')) show(); }, 900); };
    el.onpointerenter = el.onfocus = () => show(true); el.onpointerleave = el.onblur = () => { if (!held()) show(); };
    el.addEventListener('pointerdown', e => e.stopPropagation()); turnable(el, svg, { get: () => b.v[k], put, moved: () => show(true), done: () => { if (!el.matches(':hover')) show(); } }); el.ondblclick = () => put(start);
    el.onkeydown = e => { const d = { ArrowUp: 2, ArrowRight: 2, ArrowDown: -2, ArrowLeft: -2, PageUp: 10, PageDown: -10 }[e.key]; if (d && !e.altKey) { e.preventDefault(); e.stopPropagation(); put(b.v[k] + d); } }; show(); return el;
  }

  /* dragging: from the shelf (type) or along the row (id) */
  grab(e, from, type, id) {
    if (e.button) return; this.dragged = false; const x0 = e.clientX, y0 = e.clientY; let ghost = null, mark = null, last = e, raf = 0, to = -1;
    const place = () => {                                              // the gap under the pointer
      const l = [...this.row.querySelectorAll('.block')], r = this.scroll.getBoundingClientRect(); if (type && (last.clientY < r.top - 20 || last.clientY > r.bottom + 30)) return -1;
      let i = 0; l.forEach((b, k) => { const q = b.getBoundingClientRect(); if (last.clientX > q.left + q.width / 2) i = k + 1; }); return i;
    };
    const tick = () => { raf = 0; if (!ghost) return; const r = this.scroll.getBoundingClientRect(), d = last.clientX < r.left + 50 ? -9 : last.clientX > r.right - 50 ? 9 : 0; if (d) { this.scroll.scrollLeft += d; raf = requestAnimationFrame(tick); } to = place(); const cables = this.row.querySelectorAll('.cable'); cables.forEach((c, i) => c.classList.toggle('here', i === to)); };
    const move = ev => {
      last = ev; if (!ghost) { if (Math.hypot(ev.clientX - x0, ev.clientY - y0) < 6) return; this.dragged = true; const src = type ? this.pedal(Rig.make(type)) : from, r = from.getBoundingClientRect(); ghost = type ? src : from.cloneNode(true); ghost.classList.add('ghost'); const w = type ? 120 : r.width; ghost.style.width = w + 'px'; ghost.style.height = (type ? this.scroll.clientHeight - 24 : r.height) + 'px'; this.off = type ? [w / 2, 60] : [x0 - r.left, y0 - r.top]; this.box.append(ghost); if (!type) from.classList.add('gone'); }
      ghost.style.transform = `translate(${ev.clientX - this.off[0]}px,${ev.clientY - this.off[1]}px)`; if (!raf) raf = requestAnimationFrame(tick);
    };
    const end = ev => {
      removeEventListener('pointermove', move); removeEventListener('pointerup', end); removeEventListener('pointercancel', end); removeEventListener('keydown', esc, true); cancelAnimationFrame(raf); if (!ghost) return; last = ev.clientX === undefined ? last : ev; to = ev.type === 'pointerup' ? place() : -1; ghost.remove(); ghost = null; from.classList.remove('gone'); this.row.querySelectorAll('.here').forEach(c => c.classList.remove('here')); setTimeout(() => { this.dragged = false; });
      if (to < 0) return; if (type) this.add(type, to); else { const i = this.list.findIndex(b => b.id === id); this.move(id, to > i ? to - 1 : to); }
    };
    const esc = ev => { if (ev.key === 'Escape') { ev.preventDefault(); end(ev); } };
    addEventListener('pointermove', move); addEventListener('pointerup', end); addEventListener('pointercancel', end); addEventListener('keydown', esc, true);
  }
}
