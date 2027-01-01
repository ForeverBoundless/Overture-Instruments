/** nord-c2d.js - Nord C2D combo organ page. Sound: js/engine/NordC2DEngine.js
 *  Faceplate: a fixed 1640px-wide chassis (bordeaux wood cheeks, matt-black top panel, two 61-key waterfall manuals)
 *  that is scaled to fit the window. Layout and styling live in css/nord-c2d.css. */
import { Keyboard } from '../ui/Keyboard.js';
import { NordC2DEngine } from './engine/NordC2DEngine.js?v=20261231-panel-r6';
import { MidiManager } from './engine/MidiManager.js';
import { consumeCommunityInstrumentPreset, createCommunityShareButton, clearCommunitySource } from './shared/communityPreset.js';

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

function validateCommunityNord(data) {
  if (!data || typeof data !== 'object' || !Array.isArray(data.manuals) || data.manuals.length !== 2) {
    throw new Error('This is not a Nord C2D registration.');
  }
  const manual = (source) => {
    if (!source || !Array.isArray(source.drawbars) || source.drawbars.length !== 9 || !source.banks) {
      throw new Error('A Nord C2D manual must contain two nine-drawbar banks.');
    }
    const bank = (key) => {
      const values = source.banks[key];
      if (!Array.isArray(values) || values.length !== 9) throw new Error('A Nord C2D drawbar bank is incomplete.');
      return values.map((value) => clamp(Number(value) || 0, 0, 8));
    };
    return {
      ...source,
      drawbars: source.drawbars.map((value) => clamp(Number(value) || 0, 0, 8)),
      banks: { A: bank('A'), B: bank('B') },
      vibrato: ['OFF','V1','V2','V3','C1','C2','C3'].includes(source.vibrato) ? source.vibrato : 'C3',
      activeBank: source.activeBank === 'B' ? 'B' : 'A',
      percussion: !!source.percussion,
      percussionDb9Mute: !!source.percussionDb9Mute,
      percussionHarmonic: Number(source.percussionHarmonic) === 2 ? 2 : 3,
      percussionLevel: source.percussionLevel === 'Soft' ? 'Soft' : 'Normal',
      percussionDecayMode: source.percussionDecayMode === 'Fast' ? 'Fast' : 'Slow',
    };
  };
  const copy = JSON.parse(JSON.stringify(data));
  return {
    ...copy,
    model: ['B3','VX','Farf','Pipe'].includes(copy.model) ? copy.model : 'B3',
    manuals: copy.manuals.map(manual),
    pipe: {
      stops: Array.from({ length: 21 }, (_, i) => !!copy.pipe?.stops?.[i]),
      couplers: Array.from({ length: 7 }, (_, i) => !!copy.pipe?.couplers?.[i]),
      tremulant: !!copy.pipe?.tremulant,
    },
    pedal: {
      enabled: !!copy.pedal?.enabled,
      drawbars: Array.from({ length: 2 }, (_, i) => clamp(Number(copy.pedal?.drawbars?.[i]) || 0, 0, 8)),
      synthBass: !!copy.pedal?.synthBass,
      pluck: clamp(Number(copy.pedal?.pluck) || 0, 0, 8),
      release: clamp(Number(copy.pedal?.release) || 0, 0, 8),
    },
    octaveShift: Array.from({ length: 2 }, (_, i) => clamp(Number(copy.octaveShift?.[i]) || 0, -2, 2)),
  };
}
// Tonewheel, transistor and pipe organs are not touch sensitive: every key
// speaks at the same level whatever its MIDI velocity or input method.
const ORGAN_VELOCITY = 0.85;
const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const noteName = (midi) => `${NOTE_NAMES[midi % 12]}${Math.floor(midi / 12) - 1}`;
const makeChromaticMap = (keys, startMidi) => keys.map((key, index) => [key, noteName(startMidi + index)]);
const UPPER_MAP = makeChromaticMap('q2w3er5t6y7ui9o0p[=]'.split(''), 48);
const LOWER_MAP = makeChromaticMap('zsxdcvgbhnjm,l.;/'.split(''), 36);
const COMPUTER_KEY_MAP = new Map([
  ...UPPER_MAP.map(([key, note]) => [key, { note, manual: 1 }]),
  ...LOWER_MAP.map(([key, note]) => [key, { note, manual: 0 }]),
]);

/* ---- hardware vocabulary ------------------------------------------------------------------------------------- */
const CHASSIS_WIDTH = 1720;
const BAR_HEIGHT = 228;      // drawbar travel box (design px)
const BAR_CAP = 34;          // drawbar cap height
// Engine value 0 = drawbar fully out (Hammond 8, loudest); 8 = fully in (0, silent).
const BAR_COLORS = ['brown', 'brown', 'white', 'white', 'black', 'white', 'black', 'black', 'white'];
const FOOT_LABELS = ["16'", "5 1/3'", "8'", "4'", "2 2/3'", "2'", "1 3/5'", "1 1/3'", "1'"];
const frac = (n, d) => `<span class="c2d-fr"><b>${n}</b><i>${d}</i></span>`;
const FOOT_HTML = ["16'", `5${frac(1, 3)}'`, "8'", "4'", `2${frac(2, 3)}'`, "2'", `1${frac(3, 5)}'`, `1${frac(1, 3)}'`, "1'"];
// Each drawbar prints only what it does in the organ model in use.
const named = (name, foot) => `<b>${name}</b><span>${foot}</span>`;
const LEGENDS = {
  B3: FOOT_HTML,
  VX: [FOOT_HTML[0], FOOT_HTML[2], FOOT_HTML[3], FOOT_HTML[4], FOOT_HTML[5], FOOT_HTML[7], FOOT_HTML[8], named('Filter', ''), named('Bright', '')],
  Farf: ['Bass', 'Strings', 'Flute', 'Oboe', 'Trmpt', 'Strings', 'Flute', 'Strings', 'Bright']
    .map((name, i) => named(name, ["16'", "16'", "8'", "8'", "8'", "8'", "4'", "4'", "2\u2154'"][i])),
};
// Pipe stop names, shortened to fit a drawbar column; the full name is the tooltip. Indexed like engine.pipe.stops.
const PIPE_SHORT = [
  ['Princ.', "8'"], ['Gamba', "8'"], ['Gedkt.', "8'"], ['Octava', "4'"], ['Rohrfl.', "4'"], ['Qvinta', "3'"], ['Octava', "2'"], ['Mixtur', 'III-IV'], ['Trmpt', "8'"],
  ['Fugara', "8'"], ['Rohrfl.', "8'"], ['Princ.', "4'"], ['Spitzfl.', "4'"], ['Nasat', "3'"], ['Fl\u00f6te', "2'"], ['Vox', 'Cel.'], ['Scharf', 'II-III'], ['Oboe', "8'"],
];
const MODELS = [['B3', 'B3'], ['VX', 'VOX'], ['Farf', 'FARF'], ['Pipe', 'PIPE']];
const SPEAKERS = ['ROTARY', 'TWIN', 'JC'];
const MODEL_LINE = { B3: 'B3 TONEWHEEL', VX: 'VOX TRANSISTOR', Farf: 'FARFISA COMBO', Pipe: 'PIPE ORGAN' };
const VIB_MODES = ['V1', 'V2', 'V3', 'C1', 'C2', 'C3'];  // vibrato 1-3, chorus 1-3
const PIPE_DIVISIONS = [
  { label: 'SWELL \u00b7 UPPER MANUAL', offset: 9, stops: ["Fugara 8'", "Rohrfl\u00f6te 8'", "Principal 4'", "Spitzfl\u00f6te 4'", "Nasat 3'", "Fl\u00f6te 2'", 'Vox Celeste', 'Scharf II-III', "Oboe 8'"] },
  { label: 'PEDAL', offset: 18, stops: ["Subbass 16'", "Fagot 16'", "Gedackt 8'"] },
  { label: 'GREAT \u00b7 LOWER MANUAL', offset: 0, stops: ["Principal 8'", "Gamba 8'", "Gedackt 8'", "Octava 4'", "Rohrfl\u00f6te 4'", "Qvinta 3'", "Octava 2'", 'Mixtur III-IV', "Trumpet 8'"] },
];
const PIPE_COUPLERS = ['PED/GR LOW', 'SW 16/GR', 'SW/GR', 'SWELL 16', 'SWELL 4', 'SW/PED', 'GR/PED'];

/* ---- tiny DOM helpers ---------------------------------------------------------------------------------------- */
const h = (tag, cls = '', parent = null, text = null) => {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== null) node.textContent = text;
  if (parent) parent.appendChild(node);
  return node;
};
const SVG_NS = 'http://www.w3.org/2000/svg';
const svg = (tag, attrs = {}, parent = null) => {
  const node = document.createElementNS(SVG_NS, tag);
  Object.entries(attrs).forEach(([key, value]) => node.setAttribute(key, value));
  if (parent) parent.appendChild(node);
  return node;
};
/** A silk-screened section box: a thin outline with its legend breaking the top edge. */
function box(parent, title, cls = '') {
  const section = h('section', `c2d-box ${cls}`.trim(), parent);
  const heading = h('h2', '', section, title);
  const body = h('div', 'c2d-box-body', section);
  return { section, heading, body };
}
/** A Nord-style rubber button with its red LED above and its legend printed below. */
function makeKey(parent, label, { onPress = null, title = '', momentary = false, cls = '', ariaLabel = '' } = {}) {
  if (momentary) cls = `${cls} c2d-key--push`;
  const wrap = h('div', `c2d-key ${cls}`.trim(), parent);
  if (!momentary) h('i', 'c2d-led', wrap);
  const btn = h('button', 'c2d-btn', wrap);
  btn.type = 'button';
  const legend = h('span', 'c2d-legend', wrap, label);
  btn.setAttribute('aria-label', ariaLabel || label);
  if (title) btn.title = title;
  const api = {
    wrap, btn,
    set(on) { wrap.classList.toggle('is-on', !!on); if (!momentary) btn.setAttribute('aria-pressed', on ? 'true' : 'false'); },
    get on() { return wrap.classList.contains('is-on'); },
    disable(disabled) { btn.disabled = !!disabled; wrap.classList.toggle('is-disabled', !!disabled); },
  };
  if (!momentary) btn.setAttribute('aria-pressed', 'false');
  if (momentary) {
    const hold = (value) => wrap.classList.toggle('is-held', value);
    btn.addEventListener('pointerdown', () => hold(true));
    ['pointerup', 'pointerleave', 'pointercancel', 'blur'].forEach((type) => btn.addEventListener(type, () => hold(false)));
  }
  btn.addEventListener('click', () => onPress?.(api));
  // The printed legend is part of the button's hit area, so the whole key is easy to hit.
  legend.addEventListener('click', () => { if (!btn.disabled) btn.click(); });
  return api;
}
let knobSerial = 0;
/** Black skirted knob with a printed 0-10 scale. Drag vertically, scroll, use the arrow keys, double-click to reset. */
function makeKnob(parent, { label, value = 0, defaultValue = value, size = 58, onInput = () => {}, format = (v) => `${Math.round(v * 100)}`, ariaLabel = label }) {
  const wrap = h('div', 'c2d-knob', parent);
  wrap.style.setProperty('--k', `${size}px`);
  const dial = h('div', 'c2d-dial', wrap);
  dial.tabIndex = 0;
  dial.setAttribute('role', 'slider');
  dial.setAttribute('aria-label', ariaLabel);
  dial.setAttribute('aria-valuemin', '0');
  dial.setAttribute('aria-valuemax', '1');
  const art = svg('svg', { viewBox: '0 0 100 100', 'aria-hidden': 'true' }, dial);
  const gid = `c2dk${++knobSerial}`;
  const defs = svg('defs', {}, art);
  const top = svg('radialGradient', { id: `${gid}t`, cx: '36%', cy: '30%', r: '78%' }, defs);
  [['0%', '#5d5e63'], ['45%', '#2c2c30'], ['100%', '#111113']].forEach(([offset, color]) => svg('stop', { offset, 'stop-color': color }, top));
  const skirt = svg('linearGradient', { id: `${gid}s`, x1: 0, y1: 0, x2: 0, y2: 1 }, defs);
  [['0%', '#404044'], ['100%', '#0b0b0c']].forEach(([offset, color]) => svg('stop', { offset, 'stop-color': color }, skirt));
  const polar = (angle, radius) => [50 + radius * Math.sin(angle * Math.PI / 180), 50 - radius * Math.cos(angle * Math.PI / 180)];
  for (let i = 0; i <= 10; i += 1) {
    const angle = -135 + i * 27;
    const major = i === 0 || i === 5 || i === 10;
    const [x1, y1] = polar(angle, 35);
    const [x2, y2] = polar(angle, major ? 43 : 40);
    svg('line', { x1, y1, x2, y2, class: major ? 'c2d-tick c2d-tick--major' : 'c2d-tick' }, art);
  }
  [[-135, '0'], [135, '10']].forEach(([angle, text]) => {
    const [x, y] = polar(angle, 47);
    svg('text', { x, y: y + 6, 'text-anchor': 'middle', class: 'c2d-scale-text' }, art).textContent = text;
  });
  svg('circle', { cx: 52, cy: 54, r: 28, fill: '#000', opacity: 0.5 }, art);
  svg('circle', { cx: 50, cy: 50, r: 28, fill: `url(#${gid}s)`, stroke: '#000', 'stroke-width': 1.2 }, art);
  for (let i = 0; i < 40; i += 1) {
    const [x1, y1] = polar(i * 9, 24.5);
    const [x2, y2] = polar(i * 9, 27.5);
    svg('line', { x1, y1, x2, y2, stroke: i % 2 ? 'rgba(255,255,255,.10)' : 'rgba(0,0,0,.6)', 'stroke-width': 0.9 }, art);
  }
  svg('circle', { cx: 50, cy: 50, r: 23, fill: `url(#${gid}t)`, stroke: 'rgba(255,255,255,.14)', 'stroke-width': 1 }, art);
  const pointer = svg('g', {}, art);
  svg('line', { x1: 50, y1: 42, x2: 50, y2: 27, class: 'c2d-pointer' }, pointer);
  h('span', 'c2d-legend', wrap, label);

  let current = clamp(value, 0, 1);
  const render = () => {
    pointer.setAttribute('transform', `rotate(${-135 + current * 270} 50 50)`);
    dial.setAttribute('aria-valuenow', current.toFixed(3));
    dial.setAttribute('aria-valuetext', format(current));
    dial.title = `${ariaLabel}: ${format(current)}`;
  };
  const set = (next, silent = false) => {
    const n = clamp(Number(next) || 0, 0, 1);
    const changed = Math.abs(n - current) > 1e-9;
    current = n;
    render();
    if (!silent && changed) onInput(current);
    return current;
  };
  let pointerId = null; let startY = 0; let startValue = 0;
  dial.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 && event.button !== 2) return;
    pointerId = event.pointerId;
    dial.setPointerCapture?.(pointerId);
    startY = event.clientY; startValue = current;
    dial.classList.add('is-turning');
    dial.focus({ preventScroll: true });
    event.preventDefault();
  });
  dial.addEventListener('pointermove', (event) => {
    if (pointerId !== event.pointerId) return;
    const travel = event.shiftKey || event.buttons === 2 ? 600 : 150;
    set(startValue + (startY - event.clientY) / travel);
  });
  const release = (event) => {
    if (pointerId !== event.pointerId) return;
    dial.releasePointerCapture?.(pointerId);
    pointerId = null;
    dial.classList.remove('is-turning');
  };
  dial.addEventListener('pointerup', release);
  dial.addEventListener('pointercancel', release);
  dial.addEventListener('contextmenu', (event) => event.preventDefault());
  dial.addEventListener('dblclick', () => set(defaultValue));
  dial.addEventListener('wheel', (event) => { event.preventDefault(); set(current - Math.sign(event.deltaY) * (event.shiftKey ? 0.005 : 0.02)); }, { passive: false });
  dial.addEventListener('keydown', (event) => {
    const step = event.shiftKey ? 0.1 : 0.01;
    const moves = { ArrowRight: step, ArrowUp: step, ArrowLeft: -step, ArrowDown: -step, PageUp: 0.1, PageDown: -0.1 };
    if (event.key in moves) { event.preventDefault(); set(current + moves[event.key]); }
    else if (event.key === 'Home') { event.preventDefault(); set(0); }
    else if (event.key === 'End') { event.preventDefault(); set(1); }
  });
  render();
  return { wrap, dial, set, get value() { return current; } };
}

class NordC2D {
  constructor() {
    this.engine = new NordC2DEngine();
    this.octaves = [0, 0];
    this.keyboards = [];
    this.computerNotes = new Map();
    this.pendingMidiNotes = new Map();
    this.sliderSetters = {};
    this.knobs = {};
    this.keys = {};
    this.bars = [{ A: [], B: [] }, { A: [], B: [] }];   // [manual][bank][drawbar]
    this.pedalBars = [];
    this.legendCells = [];
    this.saving = [false, false];
    this.fx = { reverbOn: true, driveOn: false };
    this.vibMode = 'C3';
    this.programName = 'B3 DRAWBARS';
    this.flashText = '';
    this.flashTimer = 0;
    this.scale = 1;
    this._build();
    this.initPatch = JSON.stringify(this.captureCommunityPatch());
    this._loadProgram(1);
    window.addEventListener('pagehide', () => { if (this.engine.program.live) this._save('nord-c2d-live', this.captureCommunityPatch()); });
    const community = consumeCommunityInstrumentPreset('nord-c2d', validateCommunityNord);
    if (community) this.applyCommunityPatch(community.data, community.title);
    this._bindComputerKeyboard();
    this._bindPower();
    this.midi = new MidiManager({
      onNoteOn: (note, velocity, channel) => this._midiNoteOn(note, velocity, channel),
      onNoteOff: (note, channel) => this._midiNoteOff(note, channel),
      onSustain: (down) => { if (this.engine.started) this.engine.setSustain(down); },
      onExpression: (value) => { this.engine.setExpression(value); if (this.fxState.delaySwell) { this.fxState.amount = value; this.knobs.amount.set(value, true); this._applyFx(); } },
      onVolume: (value) => this.sliderSetters.master?.(value),
      onModWheel: (value) => this._setRotor(value >= 0.5 ? 'Fast' : 'Slow'),
      onAllNotesOff: () => this._midiAllNotesOff(),
      onResetControllers: () => { this.engine.setExpression(1); if (this.engine.started) this.engine.setSustain(false); },
      onProgramChange: (program) => this._selectMidiProgram(program),
    });
    this.midi.init();
  }

  /* ================================================================ build ================================================================ */
  _build() {
    const root = document.getElementById('nord-c2d-root');
    const stage = h('div', 'c2d-stage', root);
    const fit = h('div', 'c2d-fit', stage);
    const chassis = h('main', 'c2d-chassis', fit);
    chassis.dataset.model = this.engine.model;
    this.shell = chassis;
    h('div', 'c2d-cheek c2d-cheek--left', chassis);
    const body = h('div', 'c2d-body', chassis);
    h('div', 'c2d-cheek c2d-cheek--right', chassis);

    const panel = h('div', 'c2d-panel', body);
    this._buildPanel(panel);
    body.appendChild(this._buildManual('UPPER MANUAL', 1));
    body.appendChild(this._buildManual('LOWER MANUAL', 0));
    this._buildPedalKeyboard(body);
    h('div', 'c2d-lip', body);

    const foot = h('footer', 'c2d-foot', root);
    foot.textContent = 'COMPUTER KEYBOARD: UPPER Q\u2013], LOWER Z\u2013/  \u2022  MIDI CHANNEL 1: SWELL, 2: GREAT, 3: PEDALS';

    createCommunityShareButton(foot, { instrumentId: 'nord-c2d', className: 'c2d-share', getData: () => this.captureCommunityPatch(), getAudioOutput: () => this.engine.expression, getTitle: () => 'Nord C2D registration' });
    this._fitToStage(stage, fit, chassis);
    this._syncAll();
  }

  _fitToStage(stage, fit, chassis) {
    const apply = () => {
      const natural = chassis.offsetWidth || CHASSIS_WIDTH;
      const available = stage.clientWidth || natural;
      const scale = clamp(available / natural, 0.2, 1.35);
      this.scale = scale;
      chassis.style.transform = `scale(${scale})`;
      fit.style.width = `${Math.round(natural * scale)}px`;
      fit.style.height = `${Math.round(chassis.offsetHeight * scale)}px`;
    };
    let frame = 0;
    const schedule = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(apply); };
    if (typeof ResizeObserver === 'function') {
      const observer = new ResizeObserver(schedule);
      observer.observe(stage);
      observer.observe(chassis);
    }
    window.addEventListener('resize', schedule);
    apply();
  }

  _group(parent, title, cls) { return box(parent, title, cls).body; }

  _buildPanel(panel) {
    this.menu = null; this.storing = false;
    this.fxState = { delayOn: false, time: 0.3, feedback: 1, amount: 0.3, eqOn: false, eq: [0, 0, 0], speaker: 'ROTARY', delaySwell: false };
    this.presetSel = [0, 0]; this.stopLeds = [];
    const knob = (parent, name, label, value, apply) => {
      const k = makeKnob(parent, { label, value, size: 44, onInput: (v) => { apply(v); this._flash(`${label} ${Math.round(v * 100)}`); } });
      k.dial._oiMidi = { id: `nord::${name}`, label, group: 'OUTPUT', get: () => k.value, set: (t) => k.set(t) };
      this.knobs[name] = k; this.sliderSetters[name] = (v) => k.set(v);
      return k;
    };
    this._makeKnobControl = knob;
    const key = (parent, name, label, onPress, options = {}) => (this.keys[name] = makeKey(parent, label, { onPress, ...options }));
    const push = (parent, name, label, onPress, options = {}) => key(parent, name, label, onPress, { momentary: true, ...options });

    /* ---- row 1: what is playing ---- */
    const row1 = h('div', 'c2d-strip', panel);
    const brand = h('div', 'c2d-brand', row1);
    const logo = h('div', 'c2d-nameplate', brand);
    const img = h('img', '', logo); img.src = '/ui/Logos/Nord_logo.png'; img.alt = 'Nord';
    h('b', '', logo, 'C2D');
    knob(brand, 'master', 'MASTER', 0.5, (v) => { this.engine.masterLevel = v; if (this.engine.output) this.engine.output.gain.value = v; });
    this.engine.masterLevel = 0.5;

    const model = this._group(row1, 'ORGAN MODEL');
    MODELS.forEach(([id, label]) => key(model, `model_${id}`, label, () => this._setModel(id)));
    const speaker = this._group(row1, 'SPEAKER');
    SPEAKERS.forEach((id) => key(speaker, `speaker_${id}`, id, () => this._setSpeaker(id)));
    const rotor = this._group(row1, 'ROTARY SPEED', 'c2d-box--rotor');
    key(rotor, 'rotorStop', 'STOP', () => this._setRotor('Stop'));
    key(rotor, 'rotorSlow', 'SLOW', () => this._setRotor('Slow'));
    key(rotor, 'rotorFast', 'FAST', () => this._setRotor('Fast'));

    const prog = this._group(row1, 'PROGRAM', 'c2d-box--program');
    key(prog, 'live', 'LIVE', () => this._setLive(true), { title: 'A scratch registration that saves itself' });
    key(prog, 'prog', 'PROG', () => this._setLive(false), { title: 'Numbered programs' });
    push(prog, 'down', '\u25bc', () => this._step(-1), { ariaLabel: 'Previous program or value' });
    this.lcd = h('div', 'c2d-lcd', prog);
    this.lcd.setAttribute('role', 'status');
    this.lcd1 = h('div', 'c2d-lcd-line', this.lcd);
    this.lcd2 = h('div', 'c2d-lcd-line', this.lcd);
    push(prog, 'up', '\u25b2', () => this._step(1), { ariaLabel: 'Next program or value' });
    key(prog, 'store', 'STORE', () => this._storeProgram(false), { title: 'Press twice to store; \u25b2\u25bc picks the slot' });
    push(prog, 'storeAs', 'NAME', () => this._storeProgram(true), { title: 'Name the program, then press STORE' });
    key(prog, 'sound', 'SOUND', () => this._openMenu('sound'), { title: 'Key click and crosstalk; \u25b2\u25bc changes the value' });
    key(prog, 'system', 'SYSTEM', () => this._openMenu('system'), { title: 'Key bounce and memory protect; \u25b2\u25bc changes the value' });
    push(prog, 'panic', 'PANIC', () => { this._midiAllNotesOff(); this._flash('ALL NOTES OFF'); }, { title: 'Silence all notes' });

    /* ---- row 2: how it sounds ---- */
    const row2 = h('div', 'c2d-strip', panel);
    const vibBox = box(row2, 'VIBRATO / CHORUS', 'c2d-box--vib');
    this.vibTitle = vibBox.heading;
    const vib = vibBox.body;
    ['V1', 'V2', 'V3', 'C1', 'C2', 'C3'].forEach((mode) => key(vib, `vib_${mode}`, mode, () => this._setVibMode(mode)));
    h('i', 'c2d-divider', vib);
    key(vib, 'vibUpper', 'SWELL', () => this._toggleVib(1), { title: 'Vibrato on the upper manual' });
    key(vib, 'vibLower', 'GREAT', () => this._toggleVib(0), { title: 'Vibrato on the lower manual' });

    const percBox = box(row2, 'PERCUSSION', 'c2d-box--perc');
    this.percTitle = percBox.heading;
    const upper = () => this.engine.manuals[1];
    [['percOn', 'ON', () => { upper().percussion = !upper().percussion; }],
      ['percSoft', 'SOFT', () => { upper().percussionLevel = upper().percussionLevel === 'Soft' ? 'Normal' : 'Soft'; }],
      ['percFast', 'FAST', () => { upper().percussionDecayMode = upper().percussionDecayMode === 'Fast' ? 'Slow' : 'Fast'; }],
      ['percThird', 'THIRD', () => { upper().percussionHarmonic = upper().percussionHarmonic === 3 ? 2 : 3; }],
    ].forEach(([name, label, change]) => key(percBox.body, name, label, () => { change(); this._syncPercussion(); }));

    const couplers = this._group(row2, 'PIPE COUPLERS', 'c2d-box--couplers');
    PIPE_COUPLERS.forEach((label, i) => key(couplers, `coupler${i}`, label, () => this._coupler(i)));

    const effect = (name, title, initial) => {
      const group = this._group(row2, title, `c2d-box--${name}`);
      const set = (v) => (name === 'drive' ? this.engine.setDrive(v) : this.engine.setReverb(v));
      knob(group, name, title, initial, (v) => { set(v); this.keys[name].set(v > 0); });
      key(group, name, 'ON', () => {
        const on = !this.keys[name].on;
        if (on && !this.knobs[name].value) this.knobs[name].set(initial, true);
        set(on ? this.knobs[name].value : 0); this.keys[name].set(on);
      }, { ariaLabel: `${title} on` });
    };
    effect('drive', 'DRIVE', 0.3);

    const eq = this._group(row2, 'EQ');
    ['BASS', 'MID', 'TREBLE'].forEach((label, i) => knob(eq, `eq${i}`, label, 0.5, (v) => { this.fxState.eq[i] = (v - 0.5) * 30; this._applyFx(); }));
    key(eq, 'eqOn', 'ON', () => { this.fxState.eqOn = !this.fxState.eqOn; this._applyFx(); }, { ariaLabel: 'EQ on' });

    const delay = this._group(row2, 'DELAY');
    let tapped = 0;
    push(delay, 'tap', 'TAP', () => {
      const now = performance.now(); const gap = (now - tapped) / 1000; tapped = now;
      if (gap > 0.05 && gap < 1.5) { this.fxState.time = gap; this.knobs.tempo.set(1 - gap / 1.5, true); this._applyFx(); this._flash(`DELAY ${Math.round(gap * 1000)} MS`); }
    }, { title: 'Tap twice to set the echo time' });
    knob(delay, 'tempo', 'TEMPO', 0.8, (v) => { this.fxState.time = Math.max(0.05, 1.5 * (1 - v)); this._applyFx(); });
    knob(delay, 'amount', 'AMOUNT', 0.3, (v) => { this.fxState.amount = v; this._applyFx(); });
    push(delay, 'feedback', 'REPEAT 1', () => { this.fxState.feedback = (this.fxState.feedback % 3) + 1; this._applyFx(); }, { title: 'Echo feedback: 1, 2 or 3' });
    key(delay, 'delaySwell', 'EXPR.', () => { this.fxState.delaySwell = !this.fxState.delaySwell; this._applyFx(); }, { title: 'The expression pedal sets the delay amount' });
    key(delay, 'delayOn', 'ON', () => { this.fxState.delayOn = !this.fxState.delayOn; this._applyFx(); }, { ariaLabel: 'Delay on' });

    effect('reverb', 'REVERB', 0.18);

    /* ---- row 3: drawbars ---- */
    const draw = h('div', 'c2d-draw', panel);
    this.setLeds = { 1: {}, 0: {} };
    this.setBoxes = { 1: {}, 0: {} };
    const set = (manual, bank) => {
      const title = `${manual ? 'SWELL' : 'GREAT'} ${bank}`;
      const { section, body } = box(draw, title, 'c2d-set');
      this.setBoxes[manual][bank] = section;
      this.setLeds[manual][bank] = makeKey(body, 'USE', { cls: 'c2d-rank', onPress: () => this._selectBank(manual, bank), ariaLabel: `Play ${title} drawbars` });
      const bars = h('div', 'c2d-bars', body);
      FOOT_LABELS.forEach((footage, index) => {
        const bar = this._makeBar(bars, {
          index, color: BAR_COLORS[index], ariaLabel: `${title} ${footage} drawbar`, flashName: `${title} ${footage}`,
          midi: { id: `nord::${manual}:${bank}:${index}`, label: `${footage} drawbar`, group: title },
          read: () => this.engine.manuals[manual].banks[bank][index],
          write: (v) => { this.engine.setBankDrawbar(manual, bank, index, this._snap(v)); this._syncPipe(); return this.engine.manuals[manual].banks[bank][index]; },
        });
        const number = (manual ? 9 : 0) + index;
        this.stopLeds.push({ b: h('i', 'c2d-stop-led', bar.foot), number, manual, bank });
        this.legendCells.push({ index, number, bar });
        this.bars[manual][bank][index] = bar;
      });
    };
    set(1, 'A'); set(1, 'B');
    const pedalSet = box(draw, 'PEDAL', 'c2d-set c2d-set--pedal');
    this.pedalSet = pedalSet.section;
    h('div', 'c2d-rank-space', pedalSet.body);
    const pbars = h('div', 'c2d-bars', pedalSet.body);
    this.pedalLabels = [];
    [0, 1].forEach((index) => {
      const bar = this._makeBar(pbars, {
        index, color: 'brown', ariaLabel: `Pedal ${index ? "8'" : "16'"} drawbar`, flashName: `PEDAL ${index ? "8'" : "16'"}`,
        midi: { id: `nord::pedal:${index}`, label: 'Pedal drawbar', group: 'PEDAL' },
        read: () => this.engine.pedal.drawbars[index],
        write: (v) => { this.engine.setPedalDrawbar(index, v); this._syncPipe(); return this.engine.pedal.drawbars[index]; },
      });
      (index ? [20] : [18, 19]).forEach((number) => this.stopLeds.push({ b: h('i', 'c2d-stop-led', bar.foot), number }));
      this.pedalBars[index] = bar;
    });
    set(0, 'A'); set(0, 'B');
  }

  /** Farfisa registers and pipe stops are switches: anything pushed in beyond the half-way point is off. */
  _snap(value) {
    const v = clamp(Math.round(value), 0, 8);
    return ['Farf', 'Pipe'].includes(this.engine.model) ? (v >= 4 ? 8 : 0) : v;
  }

  _makeBar(parent, { index, color, ariaLabel, midi, flashName, read, write }) {
    const wrap = h('div', 'c2d-bw', parent);
    const top = h('div', 'c2d-bt', wrap);
    const foot = h('div', 'c2d-stop-leds', wrap);
    const bar = h('div', `c2d-bar c2d-bar--${color}`, wrap);
    bar.tabIndex = 0;
    bar.setAttribute('role', 'slider');
    bar.setAttribute('aria-orientation', 'vertical');
    bar.setAttribute('aria-label', ariaLabel);
    bar.setAttribute('aria-valuemin', '0');
    bar.setAttribute('aria-valuemax', '8');
    h('div', 'c2d-slot', bar);
    const cap = h('div', 'c2d-bcap', bar);
    let value = read();
    const render = (next) => {
      value = clamp(Number(next) || 0, 0, 8);
      const hammond = 8 - value;
      bar.style.setProperty('--t', hammond / 8);
      bar.setAttribute('aria-valuenow', String(hammond));
      bar.setAttribute('aria-valuetext', String(hammond));
      cap.textContent = String(hammond);
    };
    const commit = (next) => {
      const stored = write(Math.round(clamp(next, 0, 8)));
      render(stored);
      this._flash(`${flashName} = ${8 - stored}`);
    };
    let pointerId = null; let grab = 0;
    const target = (clientY) => {
      const rect = bar.getBoundingClientRect();
      const k = rect.height / BAR_HEIGHT;
      const cap = BAR_CAP * k;
      const t = clamp((clientY - grab - rect.top - cap / 2) / (rect.height - cap), 0, 1);
      return 8 - t * 8;
    };
    bar.addEventListener('pointerdown', (event) => {
      if (event.button !== 0) return;
      pointerId = event.pointerId;
      bar.setPointerCapture?.(pointerId);
      const rect = bar.getBoundingClientRect();
      const k = rect.height / BAR_HEIGHT;
      const capCenter = rect.top + ((8 - value) / 8) * (rect.height - BAR_CAP * k) + (BAR_CAP * k) / 2;
      grab = Math.abs(event.clientY - capCenter) <= (BAR_CAP * k) / 2 ? event.clientY - capCenter : 0;
      bar.classList.add('is-drag');
      bar.focus({ preventScroll: true });
      commit(target(event.clientY));
      event.preventDefault();
    });
    bar.addEventListener('pointermove', (event) => { if (pointerId === event.pointerId) commit(target(event.clientY)); });
    const release = (event) => {
      if (pointerId !== event.pointerId) return;
      bar.releasePointerCapture?.(pointerId);
      pointerId = null;
      bar.classList.remove('is-drag');
    };
    bar.addEventListener('pointerup', release);
    bar.addEventListener('pointercancel', release);
    bar.addEventListener('keydown', (event) => {
      const moves = { ArrowUp: 1, ArrowDown: -1 };
      if (event.key in moves) { event.preventDefault(); commit(value + moves[event.key]); }
      else if (event.key === 'Home') { event.preventDefault(); commit(8); }
      else if (event.key === 'End') { event.preventDefault(); commit(0); }
    });
    // Legacy MIDI-learn behaviour: 0..1 maps straight onto the engine value, so 1 is fully pushed in.
    bar._oiMidi = { id: midi.id, label: midi.label, group: midi.group, get: () => value / 8, set: (t) => commit(t * 8) };
    render(value);
    return { el: bar, top, foot, render, get value() { return value; } };
  }

  _buildManual(label, index) {
    const section = h('section', `c2d-manual c2d-manual--${index ? 'upper' : 'lower'}`);
    const side = h('div', 'c2d-side', section);
    h('h3', 'c2d-side-title', side, `${label} \u00b7 ${index ? 'SWELL' : 'GREAT'}`);
    const presets = h('div', 'c2d-side-row', side);
    this.keys[`preset${index}`] = [1, 2, 3].map((n) => makeKey(presets, `PRESET ${n}`, { ariaLabel: `${label} preset ${n}`, onPress: () => this._preset(index, n) }));
    const tools = h('div', 'c2d-side-row', side);
    this.keys[`save${index}`] = makeKey(tools, 'SAVE', { title: 'Press SAVE, then a preset number, to keep the current drawbars there', ariaLabel: `${label} save preset`, onPress: () => this._armSave(index) });
    makeKey(tools, 'OCT \u2212', { momentary: true, ariaLabel: `${label} octave down`, onPress: () => this._setOctave(index, this.octaves[index] - 1) });
    makeKey(tools, 'OCT +', { momentary: true, ariaLabel: `${label} octave up`, onPress: () => this._setOctave(index, this.octaves[index] + 1) });
    this.octOut = this.octOut || [];
    this.octOut[index] = h('div', 'c2d-note', side);

    const bed = h('div', 'c2d-keybed', section);
    const keyboard = new Keyboard({ startOctave: 2, octaves: 5, onNoteOn: (note, velocity) => this._noteOn(index, note, velocity), onNoteOff: (note) => this._noteOff(index, note) });
    keyboard.el.setAttribute('aria-label', `${label} keyboard, C2 to C7`);
    bed.appendChild(keyboard.el);
    this.keyboards[index] = keyboard;
    return section;
  }

  _buildPedalKeyboard(parent) {
    const section = h('section', 'c2d-pedalrow', parent);
    const side = h('div', 'c2d-side', section);
    h('h3', 'c2d-side-title', side, 'PEDALS');
    const bass = h('div', 'c2d-side-row', side);
    this.keys.synthBass = makeKey(bass, 'SYNTH BASS', { onPress: () => this._toggleSynthBass() });
    const knob = (name, label, field) => this._makeKnobControl(bass, name, label, this.engine.pedal[field] / 8,
      (v) => this.engine.setBassSettings({ [field]: Math.round(v * 8) }));
    knob('pluck', 'PLUCK', 'pluck');
    knob('release', 'RELEASE', 'release');
    this.bassNote = h('div', 'c2d-note', side);
    const tools = h('div', 'c2d-side-row', side);
    makeKey(tools, 'SAVE', { momentary: true, title: 'Remember the two pedal drawbars', ariaLabel: 'Save pedal drawbars', onPress: () => this._savePedal() });
    makeKey(tools, 'RECALL', { momentary: true, title: 'Bring back the saved pedal drawbars', ariaLabel: 'Recall pedal drawbars', onPress: () => this._recallPedal() });
    this.keys.split = makeKey(tools, 'CH3\u2192GREAT', { title: 'Send MIDI channel 3 to the lower manual instead of the pedals', onPress: () => {
      this.engine.setGreatSplit(!this.engine.greatSplit); this.keys.split.set(this.engine.greatSplit);
    } });

    const notes = Array.from({ length: 25 }, (_, index) => noteName(36 + index));
    this.pedalKeyboard = new Keyboard({
      notes,
      onNoteOn: (note) => this.engine.noteOnPedal(note, ORGAN_VELOCITY),
      onNoteOff: (note) => this.engine.noteOffPedal(note),
    });
    this.pedalKeyboard.el.setAttribute('aria-label', 'Pedalboard, 25 pedals, C2 to C4');
    const board = h('div', 'c2d-pedal-keys', section);
    h('div', 'c2d-pedal-rail', board);
    board.appendChild(this.pedalKeyboard.el);
    h('div', 'c2d-pedal-toe', board);
  }

  /* ================================================================ display ================================================================ */
  _renderLcd() {
    const engine = this.engine;
    const index = String(engine.program.index);
    this.lcd1.textContent = `${index} ${this.programName}`.slice(0, 16);
    this.lcd2.textContent = (this.flashText || MODEL_LINE[engine.model] || '').slice(0, 16);
    this.lcd.title = `${index} ${this.programName}`;
    this.keys.store.set(this.storing);
    this.keys.sound.set(this.menu?.kind === 'sound');
    this.keys.system.set(this.menu?.kind === 'system');
    [0, 1].forEach((m) => this.keys[`save${m}`]?.set(this.saving[m]));
  }

  _flash(text, duration = 1600, keepMenu = false) {
    // Any other message takes the display, so the arrows must stop editing the hidden menu.
    if (!keepMenu) this.menu = null;
    this.flashText = String(text).toUpperCase();
    this._renderLcd();
    clearTimeout(this.flashTimer);
    this.flashTimer = setTimeout(() => {
      this.flashText = '';
      this.menu = null;
      this.storing = false;
      this.saving = [false, false];
      this._renderLcd();
    }, duration);
  }

  _load(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } }

  _save(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } }

  _syncAll() {
    this.keys.split.set(!!this.engine.greatSplit);
    this.keys.reverb.set(this.engine.reverb > 0); this.keys.drive.set(this.engine.drive > 0);
    ['reverb', 'drive'].forEach((n) => { if (this.engine[n] > 0) this.knobs[n].set(this.engine[n], true); });
    this.knobs.master.set(this.engine.masterLevel, true);
    ['pluck', 'release'].forEach((n) => this.knobs[n].set(this.engine.pedal[n] / 8, true));
    const f = this.fxState;
    this.knobs.tempo.set(1 - f.time / 1.5, true); this.knobs.amount.set(f.amount, true);
    f.eq.forEach((v, i) => this.knobs[`eq${i}`].set(v / 30 + 0.5, true));
    this._applyFx();
    this.keys.live.set(!!this.engine.program.live); this.keys.prog.set(!this.engine.program.live);
    this._syncModel();
    [0, 1].forEach((i) => this._syncOctave(i));
    this._renderLcd();
  }

  _applyFx() {
    const f = this.fxState;
    this.engine.setPanelFx(f);
    this.keys.delayOn.set(f.delayOn); this.keys.eqOn.set(f.eqOn); this.keys.delaySwell.set(f.delaySwell);
    this.keys.feedback.wrap.querySelector('.c2d-legend').textContent = `REPEAT ${f.feedback}`;
    SPEAKERS.forEach((id) => this.keys[`speaker_${id}`].set(f.speaker === id));
  }

  _setSpeaker(speaker) {
    this.fxState.speaker = speaker;
    this.engine.setRotaryEnabled(speaker === 'ROTARY');
    this._applyFx(); this._syncRotor();
  }

  /** Grey out what the current model ignores, and say why. */
  _syncAvailability() {
    const { model, pedal } = this.engine;
    const pipe = model === 'Pipe';
    const synth = model === 'VX' || model === 'Farf' || (model === 'B3' && pedal.synthBass);
    const knob = (name, on) => {
      this.knobs[name].wrap.classList.toggle('is-disabled', !on);
      this.knobs[name].dial.tabIndex = on ? 0 : -1;
    };
    ['percOn', 'percSoft', 'percFast', 'percThird'].forEach((n) => this.keys[n].disable(model !== 'B3'));
    this.percTitle.textContent = model !== 'B3' ? 'PERCUSSION \u00b7 B3 ONLY'
      : this.engine.manuals[1].percussion && this.engine.manuals[1].activeBank !== 'B' ? 'PERCUSSION \u00b7 USE SWELL B' : 'PERCUSSION';
    ['rotorStop', 'rotorSlow', 'rotorFast'].forEach((n) => this.keys[n].disable(pipe));
    SPEAKERS.forEach((id) => this.keys[`speaker_${id}`].disable(pipe && id === 'ROTARY'));
    this.keys.drive.disable(pipe); knob('drive', !pipe);
    this.vibTitle.textContent = pipe ? 'TREMULANT' : 'VIBRATO / CHORUS';
    this.keys.synthBass.disable(model !== 'B3');
    this.keys.synthBass.set(model === 'B3' && pedal.synthBass);
    knob('pluck', synth); knob('release', !pipe);
    this.pedalSet.classList.toggle('is-unused', synth);
    this.bassNote.textContent = {
      B3: pedal.synthBass ? 'One-note synth bass. The pedal drawbars are not used.' : "Tonewheel pedals, mixed by the 16' and 8' drawbars.",
      VX: 'VOX pedals are a one-note synth bass.',
      Farf: 'Farfisa pedals are a one-note synth bass.',
      Pipe: 'Pedal drawbars switch the pipe stops.',
    }[model];
  }

  _syncModel() {
    const model = this.engine.model;
    this.shell.dataset.model = model;
    MODELS.forEach(([id]) => this.keys[`model_${id}`].set(id === model));
    this.legendCells.forEach(({ index, number, bar }) => {
      const legend = model === 'Pipe' ? named(...PIPE_SHORT[number]) : LEGENDS[model][index];
      // A bare footage is wrapped so its fraction stays on one line in the flex column.
      bar.top.innerHTML = legend.startsWith('<b>') ? legend : `<span>${legend}</span>`;
      bar.el.title = model === 'Pipe' ? PIPE_DIVISIONS[number < 9 ? 2 : 0].stops[number % 9] : '';
    });
    this.pedalBars.forEach((bar, i) => {
      bar.top.innerHTML = model !== 'Pipe' ? (i ? "8'" : "16'") : i ? named('Gedkt.', "8'") : named('Sub', "16'");
      bar.el.title = model !== 'Pipe' ? '' : i ? 'Gedackt 8' : 'Subbass 16, then Fagott 16';
    });
    this._syncBars(); this._syncBanks(); this._syncPercussion(); this._syncVibrato(); this._syncRotor(); this._syncPipe();
    this._renderLcd();
  }

  _syncBars() {
    [0, 1].forEach((m) => ['A', 'B'].forEach((b) => this.bars[m][b].forEach((bar, i) => bar.render(this.engine.manuals[m].banks[b][i]))));
    this.pedalBars.forEach((bar, i) => bar.render(this.engine.pedal.drawbars[i]));
  }

  _syncBanks() {
    [0, 1].forEach((m) => {
      const active = this.engine.manuals[m].activeBank;
      ['A', 'B'].forEach((b) => { this.setLeds[m][b].set(active === b); this.setBoxes[m][b].classList.toggle('is-active', active === b); });
      this.keys[`preset${m}`].forEach((k, i) => k.set(this.presetSel[m] === i + 1));
    });
    this._syncAvailability();
  }

  _syncPercussion() {
    const u = this.engine.manuals[1];
    this.keys.percOn.set(u.percussion); this.keys.percSoft.set(u.percussionLevel === 'Soft');
    this.keys.percFast.set(u.percussionDecayMode === 'Fast'); this.keys.percThird.set(u.percussionHarmonic !== 2);
    this._syncAvailability();
    this.engine.refreshPercussion();
  }

  _syncVibrato() {
    const manuals = this.engine.manuals;
    const active = [1, 0].map((i) => manuals[i].vibrato).find((mode) => VIB_MODES.includes(mode));
    if (active) this.vibMode = active;
    ['V1', 'V2', 'V3', 'C1', 'C2', 'C3'].forEach((mode) => this.keys[`vib_${mode}`].set(mode === this.vibMode));
    this.keys.vibUpper.set(manuals[1].vibrato !== 'OFF'); this.keys.vibLower.set(manuals[0].vibrato !== 'OFF');
  }

  _syncRotor() {
    const e = this.engine;
    const on = e.model !== 'Pipe' && e.rotaryEnabled;
    this.keys.rotorStop.set(on && e.rotaryBraked);
    this.keys.rotorSlow.set(on && !e.rotaryBraked && !e.rotary);
    this.keys.rotorFast.set(on && !e.rotaryBraked && e.rotary);
  }

  _syncPipe() {
    const pipe = this.engine.model === 'Pipe';
    if (pipe) {
      // The drawbars are the stops: pulled past half is on. The 16' pedal bar adds Subbass, then Fagott.
      const set = (i, on) => { if (this.engine.pipe.stops[i] !== on) this.engine.setPipeStop(i, on); };
      [0, 1].forEach((m) => this.engine.manuals[m].drawbars.forEach((v, i) => set((m ? 9 : 0) + i, v < 4)));
      const [low, high] = this.engine.pedal.drawbars;
      set(18, low <= 5); set(19, low <= 1); set(20, high < 4);
    }
    this.stopLeds.forEach(({ b, number, manual, bank }) => {
      b.classList.toggle('is-on', pipe && !!this.engine.pipe.stops[number] && (!bank || this.engine.manuals[manual].activeBank === bank));
    });
    PIPE_COUPLERS.forEach((_, i) => this.keys[`coupler${i}`].set(this.engine.pipe.couplers[i]));
  }

  _syncOctave(index) {
    const shift = this.octaves[index];
    this.keyboards[index]?.el.setAttribute('data-octave', String(shift));
    if (this.octOut?.[index]) this.octOut[index].textContent = `Octave: ${shift > 0 ? '+' : ''}${shift}`;
  }

  _coupler(i) { this.engine.setPipeCoupler(i, !this.engine.pipe.couplers[i]); this._syncPipe(); this._flash(PIPE_COUPLERS[i]); }

  _selectBank(manual, bank) {
    this.presetSel[manual] = 0;
    this.engine.setDrawbarBank(manual, bank);
    this._syncBanks(); this._syncPipe();
    this._flash(`${manual ? 'SWELL' : 'GREAT'} SET ${bank}`);
  }

  _armSave(manual) {
    const arm = !this.saving[manual];
    this.saving = [false, false];
    this.saving[manual] = arm;
    this._flash(arm ? 'PICK PRESET 1-3' : 'SAVE CANCELLED', 8000);
  }

  _preset(manual, n) {
    const k = `nord-c2d-preset-${manual}-${n}`;
    if (this.saving[manual]) {
      const ok = this._save(k, { bars: this.engine.manuals[manual].drawbars });
      this.saving[manual] = false;
      return this._flash(ok ? `PRESET ${n} SAVED` : 'SAVE FAILED');
    }
    const data = this._load(k) || { bars: [[8, 8, 0, 8, 8, 8, 8, 8, 8], [8, 8, 0, 0, 4, 8, 8, 8, 8], [0, 0, 0, 0, 0, 0, 0, 0, 0]][n - 1] };
    this.presetSel[manual] = n;
    this.engine.setDrawbarPreset(manual, data.bars);
    this._syncBanks(); this._syncPipe();
    this._flash(`${manual ? 'SWELL' : 'GREAT'} PRESET ${n}`);
  }

  _savePedal() { this._flash(this._save('nord-c2d-pedal', this.engine.pedal.drawbars) ? 'PEDAL SAVED' : 'SAVE FAILED'); }

  _recallPedal() {
    const saved = this._load('nord-c2d-pedal');
    if (!saved) return this._flash('NOTHING SAVED');
    saved.forEach((v, i) => this.engine.setPedalDrawbar(i, v));
    this._syncBars(); this._syncPipe();
    this._flash('PEDAL RECALLED');
  }

  _toggleSynthBass() { this.engine.setBassSettings({ synthBass: !this.engine.pedal.synthBass }); this._syncModel(); }

  _setModel(model) {
    this.engine.setModel(model);
    // The Pipe model bypasses the rotary cabinet; bring it back when leaving Pipe.
    this.engine.setRotaryEnabled(this.fxState.speaker === 'ROTARY');
    this._syncModel(); this._flash(MODEL_LINE[this.engine.model]);
  }

  _setVibMode(mode) {
    this.vibMode = mode;
    const on = [0, 1].filter((i) => this.engine.manuals[i].vibrato !== 'OFF');
    (on.length ? on : [0, 1]).forEach((i) => this.engine.setVibrato(i, mode));
    this._syncVibrato();
  }

  _toggleVib(i) { this.engine.setVibrato(i, this.engine.manuals[i].vibrato !== 'OFF' ? 'OFF' : this.vibMode); this._syncVibrato(); }

  _setRotor(state) {
    const e = this.engine;
    if (e.model === 'Pipe') return;
    this.fxState.speaker = 'ROTARY'; this._applyFx();
    if (state === 'Stop') { e.setRotaryEnabled(true); e.brakeRotary(); }
    else if (e.started) e.setRotary(state === 'Fast');
    else { e.rotary = state === 'Fast'; e.rotaryBraked = false; e.setRotaryEnabled(true); }
    this._syncRotor();
  }

  _setOctave(index, value) {
    this.octaves[index] = clamp(value, -2, 2);
    this.engine.setOctave(index, this.octaves[index]);
    this._syncOctave(index);
    this._flash(`OCTAVE ${this.octaves[index]}`);
  }

  /* Programs: 126 slots. LIVE is a single buffer that saves itself. */
  _factory(n) {
    const table = [['B3 DRAWBARS', 'B3', '888000000'], ['FULL ORGAN', 'B3', '888888888'], ['JAZZ PERC', 'B3', '888000000'], ['GOSPEL', 'B3', '888800008'], ['VOX COMBO', 'VX', '888800080'], ['FARF COMBO', 'Farf', '808080800'], ['PIPE PLENUM', 'Pipe', '888888880']];
    const [name, model, digits] = table[n - 1] || ['INIT', 'B3', '888000000'];
    const data = JSON.parse(this.initPatch);
    const bars = [...digits].map((d) => 8 - Number(d));
    data.model = model;
    data.manuals.forEach((m) => { m.banks = { A: [...bars], B: [...bars] }; m.drawbars = [...bars]; m.percussion = name === 'JAZZ PERC'; m.activeBank = name === 'JAZZ PERC' ? 'B' : 'A'; });
    data.pipe.stops = data.pipe.stops.map((_, i) => model === 'Pipe' && [0, 3, 6, 9, 11, 18].includes(i));
    return { name, data };
  }

  _loadProgram(index) {
    clearCommunitySource();
    const slot = this._load(`nord-c2d-program-${index}`);
    const { name, data } = slot?.data ? slot : this._factory(index);
    this.applyCommunityPatch(data, name);
    this.engine.program.index = index;
    this._renderLcd();
  }

  _setLive(live) {
    const program = this.engine.program;
    if (this.menu || this.storing) {
      this.menu = null; this.storing = false;
      this.flashText = ''; this._renderLcd();
    }
    if (program.live === live) return;
    if (program.live) this._save('nord-c2d-live', this.captureCommunityPatch());
    if (live) {
      const data = this._load('nord-c2d-live');
      if (data) this.applyCommunityPatch(data, 'LIVE');
      this.programName = 'LIVE';
    }
    program.live = live;
    if (!live) this._loadProgram(program.index);
    this._syncAll();
  }

  _openMenu(kind) {
    const items = {
      sound: [['KEY CLICK', ['Low', 'Normal', 'High', 'Higher'], () => this.engine.keyClick, (v) => this.engine.setKeyClick(v)],
        ['CROSSTALK', ['Clean', 'Vintage 1', 'Vintage 2', 'Vintage 3'], () => this.engine.crosstalk, (v) => this.engine.setCrosstalk(v)]],
      system: [['KEY BOUNCE', [true, false], () => this.engine.keyBounce, (v) => this.engine.setKeyClick(this.engine.keyClick, v)],
        ['MEM PROTECT', [true, false], () => this.engine.program.memoryProtect, (v) => { this.engine.program.memoryProtect = v; }]],
    }[kind];
    if (this.menu?.kind !== kind) this.menu = { kind, i: 0, items };
    else if (++this.menu.i >= items.length) this.menu = null;
    this._showMenu();
  }

  _showMenu() {
    if (!this.menu) { this.flashText = ''; return this._renderLcd(); }
    const [label, , get] = this.menu.items[this.menu.i];
    const v = get();
    this._flash(`${label.slice(0, 11)} ${typeof v === 'boolean' ? (v ? 'ON' : 'OFF') : v}`, 8000, true);
  }

  _step(delta) {
    if (this.menu) {
      const [, options, get, set] = this.menu.items[this.menu.i];
      set(options[(options.indexOf(get()) + delta + options.length) % options.length]);
      return this._showMenu();
    }
    const index = ((this.engine.program.index - 1 + delta + 126) % 126) + 1;
    if (this.storing) { this.engine.program.index = index; return this._flash(`STORE TO ${index}?`, 8000); }
    if (this.engine.program.live) return this._flash('PRESS PROG');
    this._loadProgram(index);
  }

  _selectMidiProgram(program) { this.engine.program.live = false; this._loadProgram(clamp(Number(program) + 1, 1, 126)); this._syncAll(); }

  /* First press picks the location, second confirms. NAME renames the program first. */
  _storeProgram(rename) {
    const program = this.engine.program;
    if (program.memoryProtect) return this._flash('SYSTEM: PROTECT', 2500);
    if (rename || !this.storing) {
      if (rename) {
        const name = window.prompt('Program name', this.programName);
        if (!name) return;
        this.programName = name.slice(0, 14).toUpperCase();
      }
      this.storing = true; this.menu = null;
      return this._flash(`STORE TO ${program.index}?`, 8000);
    }
    const ok = this._save(`nord-c2d-program-${program.index}`, { name: this.programName, data: this.captureCommunityPatch() });
    this.storing = false;
    program.live = false;
    this._syncAll();
    this._flash(ok ? 'PROGRAM STORED' : 'STORE FAILED', 2200);
  }

  /* ================================================================ MIDI + keyboard ================================================================ */
  _midiAllNotesOff() {
    this.pendingMidiNotes.clear();
    [...this.computerNotes.keys()].filter((key) => key.startsWith('midi:')).forEach((key) => {
      const held = this.computerNotes.get(key);
      const keyboard = held.manual === 'pedal' ? this.pedalKeyboard : this.keyboards[held.manual];
      keyboard?.setKeyActive(held.note, false);
      this.computerNotes.delete(key);
    });
    if (this.engine.started) this.engine.allNotesOff();
  }

  // MIDI channel 1 = upper (Swell) manual, channel 2 = lower (Great) manual,
  // channel 3 = lower manual while the Great split ("TO GREAT") is engaged.
  _midiManual(channel) {
    if (channel === 1) return 1;
    if (channel === 2) return 0;
    if (channel === 3) return this.engine.greatSplit ? 0 : 'pedal';
    return null;
  }

  _midiNoteName(note) {
    const names = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
    return `${names[note % 12]}${Math.floor(note / 12) - 1}`;
  }

  _midiNoteOn(note, velocity, channel) {
    const manual = this._midiManual(channel);
    if (manual === null) return;
    const noteName = this._midiNoteName(note);
    const key = `midi:${channel}:${note}`;
    this.computerNotes.set(key, { manual, note: noteName });
    if (!this.engine.started) {
      this.pendingMidiNotes.set(key, { manual, note: noteName, velocity });
      const keyboard = manual === 'pedal' ? this.pedalKeyboard : this.keyboards[manual];
      keyboard?.setKeyActive(noteName, true);
      return;
    }
    if (manual === 'pedal') {
      this.engine.noteOnPedal(noteName, ORGAN_VELOCITY);
      this.pedalKeyboard?.setKeyActive(noteName, true);
    } else this._noteOn(manual, noteName, velocity);
  }

  _midiNoteOff(note, channel) {
    const held = this.computerNotes.get(`midi:${channel}:${note}`);
    if (!held) return;
    this.pendingMidiNotes.delete(`midi:${channel}:${note}`);
    const keyboard = held.manual === 'pedal' ? this.pedalKeyboard : this.keyboards[held.manual];
    if (!this.engine.started) {
      keyboard?.setKeyActive(held.note, false);
      this.computerNotes.delete(`midi:${channel}:${note}`);
      return;
    }
    if (held.manual === 'pedal') {
      this.engine.noteOffPedal(held.note);
      this.pedalKeyboard?.setKeyActive(held.note, false);
    } else this._noteOff(held.manual, held.note);
    this.computerNotes.delete(`midi:${channel}:${note}`);
  }

  captureCommunityPatch() {
    return validateCommunityNord({
      model: this.engine.model,
      manuals: this.engine.manuals.map((manual) => ({
        ...manual,
        drawbars: [...manual.drawbars],
        banks: { A: [...manual.banks.A], B: [...manual.banks.B] },
      })),
      pedal: { enabled: !!this.engine.pedal.enabled, drawbars: [...this.engine.pedal.drawbars], synthBass: this.engine.pedal.synthBass, pluck: this.engine.pedal.pluck, release: this.engine.pedal.release },
      greatSplit: this.engine.greatSplit,
      crosstalk: this.engine.crosstalk,
      keyClick: this.engine.keyClick,
      keyBounce: this.engine.keyBounce,
      pipe: { stops: [...this.engine.pipe.stops], couplers: [...this.engine.pipe.couplers], tremulant: this.engine.pipe.tremulant },
      rotary: this.engine.rotary,
      rotaryEnabled: !!this.engine.rotaryEnabled,
      rotaryBraked: !!this.engine.rotaryBraked,
      reverb: this.engine.reverb,
      drive: this.engine.drive,
      masterLevel: this.engine.masterLevel,
      expressionLevel: this.engine.expressionLevel,
      octaveShift: [...this.engine.octaveShift],
      programIndex: this.engine.program.index,
      panelFx: { ...this.fxState, eq: [...this.fxState.eq] },
      presetSel: [...this.presetSel],
    });
  }

  applyCommunityPatch(raw, title = 'Community registration') {
    const patch = validateCommunityNord(raw);
    const engine = this.engine;
    if (patch.model === 'Pipe') {
      const stops = patch.pipe.stops;
      patch.manuals.forEach((m, n) => {
        const bars = m.drawbars.map((_, i) => (stops[(n ? 9 : 0) + i] ? 0 : 8));
        m.banks[m.activeBank] = bars; m.drawbars = [...bars];
      });
      patch.pedal.drawbars = [stops[19] ? 0 : stops[18] ? 4 : 8, stops[20] ? 0 : 8];
    }
    engine.setModel(patch.model);
    engine.setCrosstalk(patch.crosstalk || 'Vintage 3');
    engine.setKeyClick(patch.keyClick || 'Normal', patch.keyBounce !== false);
    engine.greatSplit = !!patch.greatSplit;
    engine.pedal = { ...engine.pedal, ...patch.pedal, drawbars: [...patch.pedal.drawbars], notes: new Map(), sustained: new Set() };
    engine.pipe = { stops: [...patch.pipe.stops], couplers: [...patch.pipe.couplers], tremulant: patch.pipe.tremulant };
    patch.manuals.forEach((source, index) => {
      const manual = engine.manuals[index];
      Object.assign(manual, source, {
        drawbars: [...source.drawbars],
        banks: { A: [...source.banks.A], B: [...source.banks.B] },
      });
      manual.activeBank = source.activeBank === 'B' ? 'B' : 'A';
      manual.percussion = !!source.percussion;
      engine.setDrawbarBank(index, manual.activeBank);
      engine.setVibrato(index, manual.vibrato);
      engine.octaveShift[index] = patch.octaveShift[index];
    });
    patch.pipe.stops.forEach((enabled, index) => engine.setPipeStop(index, enabled));
    patch.pipe.couplers.forEach((enabled, index) => engine.setPipeCoupler(index, enabled));
    engine.setGreatSplit(patch.greatSplit);
    engine.setExpression(patch.expressionLevel ?? 1);
    engine.setReverb(patch.reverb ?? .18);
    engine.setDrive(patch.drive ?? 0);
    engine.masterLevel = clamp(Number(patch.masterLevel) || 0, 0, 1);
    if (engine.output) engine.output.gain.value = engine.masterLevel;
    // Registrations that name a speaker follow it; older ones keep their own rotary switch.
    const rotaryOn = patch.panelFx?.speaker ? patch.panelFx.speaker === 'ROTARY' : !!patch.rotaryEnabled;
    engine.rotary = !!patch.rotary;
    engine.setRotaryEnabled(rotaryOn);
    engine.rotaryBraked = false;
    if (rotaryOn) engine.setRotary(!!patch.rotary);
    if (patch.rotaryBraked) engine.brakeRotary();
    engine.program.index = clamp(Number(patch.programIndex) || 1, 1, 126);
    this.fxState = { delayOn: false, time: 0.3, feedback: 1, amount: 0.3, eqOn: false, eq: [0, 0, 0], speaker: 'ROTARY', delaySwell: false, ...patch.panelFx };
    this.presetSel = [0, 0];
    (patch.presetSel || []).forEach((n, m) => { if (n) { this.presetSel[m] = n; engine.setDrawbarPreset(m, patch.manuals[m].drawbars); } });
    this.octaves = [...patch.octaveShift];
    this.programName = String(title).slice(0, 40).toUpperCase();
    this.flashText = '';
    this._syncAll();
  }

  _bindComputerKeyboard() {
    window.addEventListener('keydown', (event) => {
      if (event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(event.target?.tagName)) return;
      const key = event.key.toLowerCase();
      const entry = COMPUTER_KEY_MAP.get(key);
      if (!entry || this.computerNotes.has(key)) return;
      this.computerNotes.set(key, entry);
      this._noteOn(entry.manual, entry.note, 0.8);
      event.preventDefault();
    });
    window.addEventListener('keyup', (event) => {
      const held = this.computerNotes.get(event.key.toLowerCase());
      if (!held) return;
      this._noteOff(held.manual, held.note);
      this.computerNotes.delete(event.key.toLowerCase());
      event.preventDefault();
    });
  }

  async _bindPower() {
    const power = document.getElementById('nord-c2d-power');
    let powered = false;
    const start = async () => {
      if (powered) return;
      powered = true;
      await this.engine.start();
      // The rotary speed chosen before power-on is applied once the speaker exists.
      if (this.engine.rotaryBraked) this.engine.brakeRotary();
      else if (this.engine.rotaryEnabled) this.engine.setRotary(this.engine.rotary);
      this.pendingMidiNotes.forEach(({ manual, note, velocity }) => {
        if (manual === 'pedal') {
          this.engine.noteOnPedal(note, ORGAN_VELOCITY);
          this.pedalKeyboard?.setKeyActive(note, true);
        } else this._noteOn(manual, note, velocity);
      });
      this.pendingMidiNotes.clear();
      power.classList.add('is-off');
    };
    power.addEventListener('click', start);
    power.addEventListener('keydown', (event) => { if (event.key === 'Enter' || event.key === ' ') start(); });
  }

  _noteOn(index, note) {
    this.keyboards[index].setKeyActive(note, true);
    this.engine.noteOn(index, note, ORGAN_VELOCITY);
  }

  _noteOff(index, note) {
    this.keyboards[index].setKeyActive(note, false);
    this.engine.noteOff(index, note);
  }
}

new NordC2D();
