/**
 * panel.js - DOM builders and input plumbing shared by the newer instruments.
 * Builds on ui/Knob.js, ui/Keyboard.js, ui/Wheel.js and engine/MidiManager.js.
 */
import { Knob } from '../../ui/Knob.js';
import { Keyboard } from '../../ui/Keyboard.js';
import { PitchWheel, ModWheel } from '../../ui/Wheel.js';
import { MidiManager, midiNoteName } from '../engine/MidiManager.js';
import { downloadText, pickFile } from './presetStore.js';
import { clearCommunitySource } from './communityPreset.js';

export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
export const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
export const noteToMidi = (name) => { const m = /^([A-G]#?)(-?\d+)$/.exec(name); return m ? (parseInt(m[2], 10) + 1) * 12 + NOTE_NAMES.indexOf(m[1]) : NaN; };
export { midiNoteName };
export const KEY_TO_SEMI = { a: 0, w: 1, s: 2, e: 3, d: 4, f: 5, t: 6, g: 7, y: 8, h: 9, u: 10, j: 11, k: 12, o: 13, l: 14, p: 15, ';': 16, "'": 17 };

export function el(tag, className, parent, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  if (parent) parent.appendChild(node);
  return node;
}

export function section(parent, title, subtitle) {
  const sec = el('section', 'pn-section', parent);
  const h = el('h2', '', sec, title);
  if (subtitle) el('span', '', h, subtitle);
  const body = el('div', 'pn-body', sec);
  return { sec, body };
}

export function knob(parent, opts) {
  const k = new Knob({ size: 46, ...opts, defaultValue: opts.defaultValue ?? opts.value });
  k.el.classList.add('pn-knob');
  parent.appendChild(k.el);
  return k;
}

export function button(parent, label, onClick, lit = false) {
  const b = el('button', 'pn-button', parent, label);
  b.type = 'button';
  b.classList.toggle('lit', lit);
  b.addEventListener('click', () => onClick(b));
  return b;
}

/** Toggle button: returns element with getValue()/setValue(v, silent). */
export function toggle(parent, label, initial, onChange) {
  let value = !!initial;
  const b = button(parent, label, () => { value = !value; b.classList.toggle('lit', value); onChange(value); }, value);
  b.setAttribute('aria-pressed', String(value));
  b.getValue = () => value;
  b.setValue = (v, silent) => { value = !!v; b.classList.toggle('lit', value); b.setAttribute('aria-pressed', String(value)); if (!silent) onChange(value); };
  return b;
}

export function select(parent, label, options, value, onChange) {
  const wrap = el('label', 'pn-select', parent);
  el('span', '', wrap, label);
  const s = el('select', '', wrap);
  options.forEach((o) => { const opt = el('option', '', s, o.label ?? String(o)); opt.value = String(o.value ?? o); });
  s.value = String(value);
  s.addEventListener('change', () => onChange(s.value));
  wrap.setValue = (v, silent) => { s.value = String(v); if (!silent) onChange(s.value); };
  wrap.select = s;
  return wrap;
}

export function display(parent) {
  const d = el('div', 'pn-display', parent);
  const top = el('div', '', d);
  const bottom = el('small', '', d);
  let timer = 0;
  return {
    el: d,
    set(a, b = '') { top.textContent = a; bottom.textContent = b; },
    flash(msg, ms = 1500) { const prev = bottom.textContent; bottom.textContent = msg; clearTimeout(timer); timer = setTimeout(() => { if (bottom.textContent === msg) bottom.textContent = prev; }, ms); },
  };
}

/**
 * Performance input: on-screen keyboard (+ optional wheels), computer keys,
 * MIDI with pending notes until the engine starts, and all-notes-off.
 * handlers: { noteOn(midi, vel, source), noteOff(midi, source), bend(v), mod(v), sustain(down), aftertouch(v), cc(cc,val), program(n), allOff() }
 */
export function performance(parent, { octaves = 4, startOctave = 2, notes = null, wheels = true, started = () => true, handlers, midiStatusEl, octaveShift = true, octaveLimits = [-3, 3], onOctave = null, extraComputerKeys = {} }) {
  const keybed = el('section', `pn-keybed${wheels ? '' : ' pn-keybed--nowheels'}`, parent);
  let pitchWheel = null;
  let modWheel = null;
  if (wheels) {
    const w = el('div', 'pn-wheels', keybed);
    pitchWheel = new PitchWheel({ onChange: (v) => handlers.bend?.(v) });
    modWheel = new ModWheel({ onChange: (v) => handlers.mod?.(v) });
    w.append(pitchWheel.el, modWheel.el);
  }
  const wrap = el('div', '', keybed);
  const keyboard = new Keyboard({ startOctave, octaves, notes, onNoteOn: (n, v) => noteOn(noteToMidi(n), v, 'ui'), onNoteOff: (n) => noteOff(noteToMidi(n), 'ui') });
  wrap.appendChild(keyboard.el);
  const held = new Map();
  const pending = new Map();
  const compKeys = new Map();
  let compOct = 0;
  const setOctave = (next) => { compOct = clamp(next, octaveLimits[0], octaveLimits[1]); onOctave?.(compOct); };
  const light = (midi, on) => keyboard.setKeyActive(midiNoteName(midi), on);
  function noteOn(midi, vel, source, channel = 1) {
    if (midi < 0 || midi > 127) return;
    held.set(midi, vel);
    light(midi, true);
    if (!started()) { pending.set(midi, vel); return; }
    handlers.noteOn(midi, vel, source, channel);
  }
  function noteOff(midi, source, channel = 1) {
    if (!held.has(midi)) return;
    held.delete(midi);
    pending.delete(midi);
    light(midi, false);
    if (started()) handlers.noteOff(midi, source, channel);
  }
  function allOff() {
    [...held.keys()].forEach((m) => light(m, false));
    held.clear(); pending.clear(); compKeys.clear();
    if (started()) handlers.allOff?.();
  }
  function flushPending() { pending.forEach((v, m) => handlers.noteOn(m, v, 'pending')); pending.clear(); }
  const typing = (t) => ['INPUT', 'TEXTAREA', 'SELECT'].includes(t?.tagName);
  window.addEventListener('keydown', (e) => {
    if (typing(e.target) || e.ctrlKey || e.metaKey || e.altKey) return;
    const key = e.key.toLowerCase();
    if (pitchWheel && key === 'tab') { e.preventDefault(); if (!e.repeat) pitchWheel.setExternalValue(1); return; }
    if (pitchWheel && e.key === 'Shift' && e.location === 1) { if (!e.repeat) pitchWheel.setExternalValue(-1); return; }
    if (modWheel && (key === 'arrowup' || key === 'arrowdown') && !e.target?.closest?.('.oi-knob, .oi-wheel, button, [role=slider]')) { e.preventDefault(); modWheel.setExternalValue(clamp(modWheel.value + (key === 'arrowup' ? 0.05 : -0.05), 0, 1)); return; }
    if (e.key === 'Escape') { allOff(); return; }
    if (e.repeat) return;
    if (octaveShift && (key === '-' || key === '_')) { setOctave(compOct - 1); return; }
    if (octaveShift && (key === '=' || key === '+')) { setOctave(compOct + 1); return; }
    const semi = KEY_TO_SEMI[key] ?? extraComputerKeys[key];
    if (semi === undefined || compKeys.has(key)) return;
    e.preventDefault();
    const midi = 48 + compOct * 12 + semi;
    compKeys.set(key, midi);
    noteOn(midi, 0.8, 'keys');
  });
  window.addEventListener('keyup', (e) => {
    const key = e.key.toLowerCase();
    if (pitchWheel && (key === 'tab' || e.key === 'Shift')) pitchWheel.springReturnToCenter();
    const midi = compKeys.get(key);
    if (midi === undefined) return;
    compKeys.delete(key);
    noteOff(midi, 'keys');
  });
  window.addEventListener('blur', () => { compKeys.forEach((m) => noteOff(m, 'keys')); compKeys.clear(); pitchWheel?.springReturnToCenter(); });

  const midi = new MidiManager({
    onNoteOn: (n, v, channel) => noteOn(n, v, 'midi', channel),
    onNoteOff: (n, channel) => noteOff(n, 'midi', channel),
    onPitchBend: (_r, v, channel) => pitchWheel ? pitchWheel.setExternalValue(v) : handlers.bend?.(v, channel),
    onModWheel: (v) => modWheel ? modWheel.setExternalValue(v) : handlers.mod?.(v),
    onSustain: (d) => { if (started()) handlers.sustain?.(d); },
    onAftertouch: (v, channel) => { if (started()) handlers.aftertouch?.(v, channel); },
    onExpression: (v, channel) => { if (started()) handlers.expression?.(v, channel); },
    onPolyAftertouch: (n, v, channel) => { if (started()) handlers.polyAftertouch?.(n, v, channel); },
    onClock: () => { if (started()) handlers.clock?.(); },
    onStart: () => { if (started()) handlers.start?.(); },
    onContinue: () => { if (started()) handlers.continue?.(); },
    onStop: () => { if (started()) handlers.stop?.(); },
    onProgramChange: (p) => handlers.program?.(p),
    onControlChange: (cc, v, channel) => { if (started()) handlers.cc?.(cc, v, channel); },
    onAllNotesOff: () => allOff(),
    onAllSoundOff: () => allOff(),
    onResetControllers: () => { pitchWheel?.setExternalValue(0); modWheel?.setExternalValue(0); if (started()) handlers.sustain?.(false); },
    onConnectionChange: (c, _n, names) => { if (midiStatusEl) { midiStatusEl.textContent = c ? `MIDI: ${names.join(', ')}` : 'MIDI: no device'; midiStatusEl.classList.toggle('is-on', c); } },
  });
  midi.init().then((ok) => { if (midiStatusEl && !ok) midiStatusEl.textContent = midi.supported ? 'MIDI: permission not granted' : 'MIDI: not supported'; else if (midiStatusEl && !midi.isConnected) midiStatusEl.textContent = 'MIDI: no device'; });
  return { keybed, keyboard, pitchWheel, modWheel, midi, noteOn, noteOff, allOff, flushPending, setOctave, held };
}

/** Starts audio from a trusted pointer or keyboard gesture, with retry feedback. */
export function power(id, start, onReady, onError) {
  const node = document.getElementById(id);
  if (!node) throw new Error('Power control #' + id + ' is missing from the page.');
  let busy = false; const status = node.querySelector('small');
  const go = async (event) => {
    if (event?.type === 'keydown' && !['Enter', ' '].includes(event.key)) return false;
    if (event?.type === 'keydown') event.preventDefault();
    if (busy) return false;
    busy = true; node.classList.add('is-starting'); node.setAttribute('aria-busy', 'true');
    if (status) status.textContent = 'STARTING AUDIO ENGINE…';
    try {
      await start();
      node.classList.add('is-off');
      node.classList.remove('is-starting');
      node.removeAttribute('aria-busy');
      onReady?.();
      busy = false;
      return true;
    } catch (err) {
      const detail = String(err?.message || err || 'Unknown audio error');
      if (status) status.textContent = 'AUDIO START FAILED · ' + detail;
      node.setAttribute('aria-label', 'Retry power on. ' + detail);
      node.classList.remove('is-starting'); node.removeAttribute('aria-busy'); busy = false;
      onError?.(err);
      return false;
    }
  };
  // A native button click is trusted for mouse, touch, and keyboard activation.
  // Avoid starting on pointerdown and then receiving a second click for the same
  // gesture; the single click path is especially reliable on touch devices.
  node.addEventListener('click', (event) => { void go(event); });
  // Hardware-panel switches call this same handler directly from their trusted
  // click callback. This avoids synthetic clicks on the visually hidden button,
  // which browsers may reject as an AudioContext user-activation gesture.
  return go;
}

/**
 * Preset UI: factory list + user store, with save/rename/delete/export/import.
 * opts: { factory: [{name,data}], store, apply(data,name), capture() -> data, display }
 */
export function presetBar(parent, opts) {
  const { factory, store, apply, capture, display: disp, filename = 'preset' } = opts;
  const body = el('div', 'pn-body', parent);
  let current = { kind: 'factory', index: 0 };
  const options = () => [
    ...factory.map((p, i) => ({ value: `f:${i}`, label: `${String(i + 1)}  ${p.name}` })),
    ...store.items.map((it) => ({ value: `u:${it.id}`, label: `U  ${it.name}` })),
  ];
  const sel = select(body, 'PRESET', options(), 'f:0', (v) => load(v));
  sel.select.dataset.overturePresetSelector = 'true';
  const refresh = (value) => { const s = sel.select; s.replaceChildren(); options().forEach((o) => { const opt = el('option', '', s, o.label); opt.value = o.value; }); if (value) s.value = value; };
  sel.select.getCommunityPresetSelection = () => {
    if (current.kind === 'factory') {
      const item = factory[current.index];
      return item ? { kind: 'factory', index: current.index, value: `f:${current.index}`, name: item.name } : null;
    }
    const item = store.get(current.id);
    return item ? { kind: 'user', id: item.id, value: `u:${item.id}`, name: item.name } : null;
  };
  sel.select.restoreCommunityPresetSelection = (selection) => {
    let value = selection.value || '';
    if (selection.kind === 'factory') {
      let index = Number.isInteger(selection.index) ? selection.index : -1;
      if (index < 0 || index >= factory.length || (selection.name && factory[index]?.name !== selection.name)) index = factory.findIndex((item) => item.name === selection.name);
      if (index < 0) return false;
      value = `f:${index}`;
      current = { kind: 'factory', index };
    } else {
      const userItem = (selection.id && store.get(selection.id)) || store.items.find((entry) => entry.name === selection.name);
      if (userItem) {
        value = `u:${userItem.id}`;
        current = { kind: 'user', id: userItem.id };
      } else {
        const factoryIndex = factory.findIndex((item) => item.name === selection.name);
        if (factoryIndex < 0) return false;
        value = `f:${factoryIndex}`;
        current = { kind: 'factory', index: factoryIndex };
      }
    }
    if (!options().some((option) => option.value === value)) refresh(value);
    sel.select.value = value;
    return true;
  };
  function load(v) {
    clearCommunitySource();
    if (v.startsWith('f:')) { const i = Number(v.slice(2)); current = { kind: 'factory', index: i }; apply(JSON.parse(JSON.stringify(factory[i].data)), factory[i].name); }
    else { const it = store.get(v.slice(2)); if (!it) return; current = { kind: 'user', id: it.id }; apply(JSON.parse(JSON.stringify(it.data)), it.name); }
    sel.select.value = v;
  }
  const row = el('div', 'pn-buttons', body);
  button(row, 'SAVE', () => {
    const existing = current.kind === 'user' ? store.get(current.id) : null;
    const name = prompt('Preset name', existing?.name || 'My preset');
    if (name === null) return;
    const it = store.save(name, capture(), existing?.id);
    current = { kind: 'user', id: it.id };
    refresh(`u:${it.id}`);
    disp?.flash('SAVED');
  });
  button(row, 'RENAME', () => { if (current.kind !== 'user') { disp?.flash('SAVE FIRST'); return; } const it = store.get(current.id); const n = prompt('New name', it.name); if (n) { store.rename(it.id, n); refresh(`u:${it.id}`); } });
  button(row, 'DELETE', () => { if (current.kind !== 'user') { disp?.flash('FACTORY PRESET'); return; } if (!confirm('Delete this preset?')) return; store.remove(current.id); refresh('f:0'); load('f:0'); });
  button(row, 'EXPORT', () => downloadText(`${filename}.json`, store.exportJSON({ name: current.kind === 'user' ? store.get(current.id).name : factory[current.index].name, data: capture() })));
  button(row, 'IMPORT', () => pickFile('.json,application/json', (text) => {
    try { const { name, data } = store.parseImport(text); const it = store.save(name, data); refresh(`u:${it.id}`); load(`u:${it.id}`); disp?.flash('IMPORTED'); }
    catch (err) { disp?.flash(String(err.message).toUpperCase().slice(0, 30), 3000); alert(err.message); }
  }));
  button(row, 'PANIC', () => opts.panic?.());
  return { load, refresh, get current() { return current; } };
}

export function footer(parent, text) { el('footer', 'pn-footer', parent, text); }
export const midiVel = (v) => (v > 1 ? v / 127 : v);
