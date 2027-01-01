/** nord-c2d.js - Nord C2D combo organ page. Sound: js/engine/NordC2DEngine.js
 *  Faceplate: a fixed 1640px-wide chassis (bordeaux wood cheeks, matt-black top panel, two 61-key waterfall manuals)
 *  that is scaled to fit the window. Layout and styling live in css/nord-c2d.css. */
import { Keyboard } from '../ui/Keyboard.js';
import { NordC2DEngine } from './engine/NordC2DEngine.js?v=20261231-hammond-r2';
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
const CHASSIS_WIDTH = 1640;
const BAR_HEIGHT = 252;      // drawbar travel box (design px)
const BAR_CAP = 28;          // drawbar cap height
// Engine value 0 = drawbar fully out (Hammond 8, loudest); 8 = fully in (0, silent).
const BAR_COLORS = ['brown', 'brown', 'white', 'white', 'black', 'white', 'black', 'black', 'white'];
const FOOT_LABELS = ["16'", "5 1/3'", "8'", "4'", "2 2/3'", "2'", "1 3/5'", "1 1/3'", "1'"];
const frac = (n, d) => `<span class="c2d-fr"><b>${n}</b><i>${d}</i></span>`;
const FOOT_HTML = ["16'", `5${frac(1, 3)}'`, "8'", "4'", `2${frac(2, 3)}'`, "2'", `1${frac(3, 5)}'`, `1${frac(1, 3)}'`, "1'"];
// What each of the nine drawbars means in each organ model (see NordC2DEngine: VX_PARTIAL_RATIOS, FARF_REGISTERS).
const LEGENDS = {
  B3: { top: FOOT_HTML, sub: Array(9).fill('') },
  VX: { top: [FOOT_HTML[0], FOOT_HTML[2], FOOT_HTML[3], FOOT_HTML[4], FOOT_HTML[5], FOOT_HTML[7], FOOT_HTML[8], 'FILT.', 'BRIGHT'], sub: Array(9).fill('') },
  Farf: { top: [FOOT_HTML[0], FOOT_HTML[0], FOOT_HTML[2], FOOT_HTML[2], FOOT_HTML[2], FOOT_HTML[2], FOOT_HTML[3], FOOT_HTML[3], FOOT_HTML[4]], sub: ['BASS', 'STR', 'FLUTE', 'OBOE', 'TRMP', 'STR', 'FLUTE', 'STR', 'BRT'], names: ['Bass', 'Strings', 'Flute', 'Oboe', 'Trumpet', 'Strings', 'Flute', 'Strings', 'Bright'] },
  Pipe: { top: FOOT_HTML, sub: Array(9).fill('') },
};
const MODELS = [['B3', 'B3'], ['VX', 'VOX'], ['Farf', 'FARF'], ['Pipe', 'PIPE']];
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
  const wrap = h('div', `c2d-key ${cls}`.trim(), parent);
  h('i', 'c2d-led', wrap);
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
    this.fx = { reverbOn: true, driveOn: false };
    this.vibMode = 'C3';
    this.programName = 'B3 DRAWBARS';
    this.flashText = '';
    this.flashTimer = 0;
    this.scale = 1;
    this._build();
    const community = consumeCommunityInstrumentPreset('nord-c2d', validateCommunityNord);
    if (community) this.applyCommunityPatch(community.data, community.title);
    this._bindComputerKeyboard();
    this._bindPower();
    this.midi = new MidiManager({
      onNoteOn: (note, velocity, channel) => this._midiNoteOn(note, velocity, channel),
      onNoteOff: (note, channel) => this._midiNoteOff(note, channel),
      onSustain: (down) => { if (this.engine.started) this.engine.setSustain(down); },
      onExpression: (value) => this.engine.setExpression(value),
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
    this._buildHead(panel);
    const rowA = h('div', 'c2d-rowa', panel);
    this._buildModelBox(rowA);
    this._buildProgramBox(rowA);
    this._buildSystemBox(rowA);
    this._buildPedalBox(rowA);
    this._buildEffectsBox(rowA);
    this._buildPercussionBox(rowA);
    const rowB = h('div', 'c2d-rowb', panel);
    this._buildRail(rowB);
    const field = h('div', 'c2d-field', rowB);
    this._buildDrawbarField(field);
    this._buildPipeField(field);

    body.appendChild(this._buildManual('UPPER MANUAL', 1));
    body.appendChild(this._buildManual('LOWER MANUAL', 0));
    this._buildPedalKeyboard(body);
    h('div', 'c2d-lip', body);

    const foot = h('footer', 'c2d-foot', root);
    foot.textContent = 'NORD C2D \u2022 DUAL 61-KEY MANUALS \u2022 B3 / VOX / FARF / PIPE \u2022 COMPUTER KEYBOARD: UPPER Q\u2013], LOWER Z\u2013/';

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

  _buildHead(panel) {
    const head = h('header', 'c2d-head', panel);
    const logo = h('img', 'c2d-logo', head);
    logo.src = '/ui/Logos/Nord_logo.png';
    logo.alt = 'Nord';
    const title = h('div', 'c2d-title', head);
    h('b', '', title, 'c2d');
    h('span', '', title, 'COMBO ORGAN');
    const tag = h('div', 'c2d-tag', head);
    h('span', '', tag, 'DUAL MANUAL DRAWBAR ORGAN');
    h('span', '', tag, 'TONEWHEEL \u2022 TRANSISTOR \u2022 COMBO \u2022 PIPE');
  }

  _buildModelBox(parent) {
    const { body } = box(parent, 'ORGAN MODEL', 'c2d-box--model');
    this.modelKeys = {};
    MODELS.forEach(([value, label]) => {
      this.modelKeys[value] = makeKey(body, label, { onPress: () => this._setModel(value), ariaLabel: `${label} organ model` });
    });
  }

  _buildProgramBox(parent) {
    const { body } = box(parent, 'PROGRAM', 'c2d-box--program');
    this.lcd = h('div', 'c2d-lcd', body);
    this.lcd.setAttribute('role', 'status');
    this.lcd.setAttribute('aria-live', 'polite');
    this.lcd1 = h('div', 'c2d-lcd-line', this.lcd);
    this.lcd2 = h('div', 'c2d-lcd-line', this.lcd);
    const keys = h('div', 'c2d-program-keys', body);
    makeKey(keys, 'DOWN', { momentary: true, onPress: () => this._changeProgram('previous'), ariaLabel: 'Previous program' });
    makeKey(keys, 'UP', { momentary: true, onPress: () => this._changeProgram('next'), ariaLabel: 'Next program' });
    makeKey(keys, 'STORE', { momentary: true, onPress: () => this._storeProgram(), title: 'Store the registration (memory protect is on)' });
  }

  _buildSystemBox(parent) {
    const { body } = box(parent, 'SYSTEM', 'c2d-box--system');
    const field = (text, cls, options, selected, handler) => {
      const label = h('label', 'c2d-menu', body);
      h('span', '', label, text);
      const select = h('select', cls, label);
      options.forEach((option) => { const item = h('option', '', select, option); item.value = option; });
      select.value = selected;
      select.addEventListener('change', () => handler(select.value));
      return select;
    };
    this.crosstalkSelect = field('TONEWHEEL CROSSTALK', 'c2d-crosstalk', ['Clean', 'Vintage 1', 'Vintage 2', 'Vintage 3'], this.engine.crosstalk, (value) => { this.engine.setCrosstalk(value); this._flash(`XTALK ${value.toUpperCase()}`); });
    this.clickSelect = field('KEY CLICK', 'c2d-click', ['Low', 'Normal', 'High', 'Higher'], this.engine.keyClick, (value) => { this.engine.setKeyClick(value); this._flash(`CLICK ${value.toUpperCase()}`); });
    createCommunityShareButton(body, {
      instrumentId: 'nord-c2d', className: 'c2d-share',
      getData: () => this.captureCommunityPatch(),
      getAudioOutput: () => this.engine.expression,
      getTitle: () => 'Nord C2D registration',
    });
  }

  _buildPedalBox(parent) {
    const { body } = box(parent, 'PEDAL', 'c2d-box--pedal');
    this.keys.pedal = makeKey(body, 'PEDAL', {
      title: 'Show the optional pedal keys and route MIDI channel 3 to the pedal division',
      onPress: (key) => {
        this.engine.pedal.enabled = !this.engine.pedal.enabled;
        key.set(this.engine.pedal.enabled);
        this.shell.classList.toggle('is-pedal', !!this.engine.pedal.enabled);
      },
    });
    this.keys.split = makeKey(body, 'TO GREAT', {
      title: 'Play the pedal drawbars from the bottom of the lower manual',
      onPress: (key) => { this.engine.setGreatSplit(!this.engine.greatSplit); key.set(this.engine.greatSplit); },
    });
  }

  _buildEffectsBox(parent) {
    const { body } = box(parent, 'EFFECTS', 'c2d-box--fx');
    const group = (name, label, defaultValue, apply) => {
      const cell = h('div', 'c2d-fx', body);
      this.knobs[name] = makeKnob(cell, {
        label, value: defaultValue, defaultValue, size: 52, ariaLabel: label,
        onInput: (value) => {
          const flag = `${name}On`;
          if (!this.fx[flag]) { this.fx[flag] = true; this.keys[name].set(true); }
          apply(value);
          this._flash(`${label} ${Math.round(value * 100)}`);
        },
      });
      this.knobs[name].dial._oiMidi = { id: `nord::${name}`, label: name.toUpperCase(), group: 'OUTPUT', get: () => this.knobs[name].value, set: (t) => this.knobs[name].set(t) };
      this.sliderSetters[name] = (value) => this.knobs[name].set(value);
      this.keys[name] = makeKey(cell, 'ON', {
        ariaLabel: `${label} on or off`,
        onPress: (key) => {
          const flag = `${name}On`;
          this.fx[flag] = !this.fx[flag];
          if (this.fx[flag] && this.knobs[name].value <= 0.001) this.knobs[name].set(name === 'reverb' ? 0.18 : 0.3, true);
          apply(this.fx[flag] ? this.knobs[name].value : 0);
          key.set(this.fx[flag]);
          this._flash(`${label} ${this.fx[flag] ? 'ON' : 'OFF'}`);
        },
      });
    };
    group('reverb', 'REVERB', 0.18, (value) => this.engine.setReverb(value));
    group('drive', 'OVERDRIVE', 0, (value) => this.engine.setDrive(value));
  }

  _buildPercussionBox(parent) {
    const { body } = box(parent, 'PERCUSSION', 'c2d-box--perc');
    const upper = () => this.engine.manuals[1];
    this.keys.percOn = makeKey(body, 'ON', {
      title: 'Percussion sounds on the Swell B drawbar set (B3 model)',
      onPress: () => {
        upper().percussion = !upper().percussion;
        this._syncPercussion();
        this._flash(upper().percussion && upper().activeBank !== 'B' ? 'USE SWELL B SET' : `PERC ${upper().percussion ? 'ON' : 'OFF'}`);
      },
    });
    this.keys.percSoft = makeKey(body, 'SOFT', {
      onPress: () => { upper().percussionLevel = upper().percussionLevel === 'Soft' ? 'Normal' : 'Soft'; this._syncPercussion(); this._flash(`PERC ${upper().percussionLevel.toUpperCase()}`); },
    });
    this.keys.percFast = makeKey(body, 'FAST', {
      onPress: () => { upper().percussionDecayMode = upper().percussionDecayMode === 'Fast' ? 'Slow' : 'Fast'; this._syncPercussion(); this._flash(`PERC ${upper().percussionDecayMode.toUpperCase()}`); },
    });
    this.keys.percThird = makeKey(body, 'THIRD', {
      title: 'Lit: third harmonic. Unlit: second harmonic.',
      onPress: () => { upper().percussionHarmonic = upper().percussionHarmonic === 3 ? 2 : 3; this._syncPercussion(); this._flash(`PERC ${upper().percussionHarmonic === 3 ? 'THIRD' : 'SECOND'}`); },
    });
  }

  _buildRail(parent) {
    const rail = h('div', 'c2d-rail', parent);
    const vib = box(rail, 'VIB / CHORUS', 'c2d-box--vib');
    this.vibTitle = vib.heading;
    this.vibOptions = {};
    [['VIBRATO', ['V1', 'V2', 'V3'], 'vibrato'], ['CHORUS', ['C1', 'C2', 'C3'], 'chorus']].forEach(([name, modes, noun]) => {
      h('span', 'c2d-rowlabel', vib.body, name);
      modes.forEach((mode) => {
        this.vibOptions[mode] = makeKey(vib.body, mode, { onPress: () => this._setVibMode(mode), ariaLabel: `${mode} ${noun}` });
      });
    });
    h('span', 'c2d-rowlabel', vib.body, 'APPLY TO');
    this.keys.vibUpper = makeKey(vib.body, 'UPPER', { onPress: () => this._toggleVib(1), ariaLabel: 'Vibrato or chorus on the upper manual' });
    this.keys.vibLower = makeKey(vib.body, 'LOWER', { onPress: () => this._toggleVib(0), ariaLabel: 'Vibrato or chorus on the lower manual' });

    const lower = h('div', 'c2d-rail-low', rail);
    const rotor = box(lower, 'ROTOR SPEAKER', 'c2d-box--rotor');
    this.rotorKeys = {};
    [['Stop', 'STOP'], ['Slow', 'SLOW'], ['Fast', 'FAST']].forEach(([state, label]) => {
      this.rotorKeys[state] = makeKey(rotor.body, label, { onPress: () => this._setRotor(state), ariaLabel: `Rotor ${label.toLowerCase()}` });
    });
    const master = box(lower, 'MASTER', 'c2d-box--master');
    this.knobs.master = makeKnob(master.body, {
      label: 'LEVEL', value: 0.5, defaultValue: 0.5, size: 64, ariaLabel: 'Master level',
      onInput: (value) => {
        this.engine.masterLevel = value;
        if (this.engine.output) this.engine.output.gain.value = value;
        this._flash(`MASTER ${Math.round(value * 100)}`);
      },
    });
    this.engine.masterLevel = 0.5;
    this.knobs.master.dial._oiMidi = { id: 'nord::master', label: 'MASTER', group: 'OUTPUT', get: () => this.knobs.master.value, set: (t) => this.knobs.master.set(t) };
    this.sliderSetters.master = (value) => this.knobs.master.set(value);
  }

  _buildDrawbarField(field) {
    const wrapper = h('div', 'c2d-draw', field);
    const set = (title, sub, manual, bank, cls) => {
      const { section, heading, body } = box(wrapper, title, `c2d-set ${cls}`);
      if (sub) h('small', '', heading, sub);
      const led = h('i', 'c2d-led c2d-set-led', section);
      const bars = h('div', 'c2d-bars', body);
      const shortName = `${manual === 1 ? 'SW' : 'GR'}${bank}`;
      FOOT_LABELS.forEach((footage, index) => {
        const bar = this._makeBar(bars, {
          index, color: BAR_COLORS[index],
          ariaLabel: `${manual === 1 ? 'Swell' : 'Great'} ${bank} ${footage} drawbar`,
          midi: { id: `nord::${manual}:${bank}:${index}`, label: `${footage} drawbar`, group: `${manual === 1 ? 'UPPER' : 'LOWER'} MANUAL \u00b7 BANK ${bank}` },
          flashName: `${shortName} ${footage}`,
          read: () => this.engine.manuals[manual].banks[bank][index],
          write: (value) => {
            this.engine.setBankDrawbar(manual, bank, index, this._snap(value));
            return this.engine.manuals[manual].banks[bank][index];
          },
        });
        this.bars[manual][bank][index] = bar;
      });
      return led;
    };
    this.setLeds = { 1: {}, 0: {} };
    this.setLeds[1].A = set('SWELL A', '(PRESET)', 1, 'A', 'c2d-set--swell');
    this.setLeds[1].B = set('SWELL B', '(PERC)', 1, 'B', 'c2d-set--swell');
    const pedal = box(wrapper, 'PEDAL', 'c2d-set c2d-set--pedal');
    const pedalBars = h('div', 'c2d-bars c2d-bars--pedal', pedal.body);
    [0, 1].forEach((index) => {
      const footage = index === 0 ? "16'" : "8'";
      const bar = this._makeBar(pedalBars, {
        index: index === 0 ? 0 : 2, color: index === 0 ? 'brown' : 'white', pedal: true,
        ariaLabel: `Pedal ${footage} drawbar`,
        midi: { id: `nord::pedal:${index}`, label: `Pedal ${footage} drawbar`, group: 'PEDAL' },
        flashName: `PED ${footage}`,
        read: () => this.engine.pedal.drawbars[index],
        write: (value) => { this.engine.setPedalDrawbar(index, value); return this.engine.pedal.drawbars[index]; },
      });
      this.pedalBars[index] = bar;
    });
    this.setLeds[0].A = set('GREAT A', '(PRESET)', 0, 'A', 'c2d-set--great');
    this.setLeds[0].B = set('GREAT B', '', 0, 'B', 'c2d-set--great');
  }

  /** Farfisa registers and pipe stops are switches: anything pushed in beyond the half-way point is off. */
  _snap(value) {
    const v = clamp(Math.round(value), 0, 8);
    return this.engine.model === 'Farf' ? (v >= 4 ? 8 : 0) : v;
  }

  _makeBar(parent, { index, color, ariaLabel, midi, flashName, read, write, pedal = false }) {
    const wrap = h('div', 'c2d-bw', parent);
    const top = h('div', 'c2d-bt', wrap);
    const bar = h('div', `c2d-bar c2d-bar--${color}`, wrap);
    bar.tabIndex = 0;
    bar.setAttribute('role', 'slider');
    bar.setAttribute('aria-orientation', 'vertical');
    bar.setAttribute('aria-label', ariaLabel);
    bar.setAttribute('aria-valuemin', '0');
    bar.setAttribute('aria-valuemax', '8');
    h('div', 'c2d-slot', bar);
    const scale = h('div', 'c2d-scale', bar);
    for (let n = 1; n <= 8; n += 1) h('i', '', scale, String(n)).style.setProperty('--n', n);
    h('div', 'c2d-bcap', bar);
    const sub = h('div', 'c2d-bs', wrap);
    if (!pedal) this.legendCells.push({ index, top, sub });
    else { top.innerHTML = index === 0 ? "16'" : "8'"; }

    let value = read();
    const render = (next) => {
      value = clamp(Number(next) || 0, 0, 8);
      const hammond = 8 - value;
      bar.style.setProperty('--t', hammond / 8);
      bar.setAttribute('aria-valuenow', String(hammond));
      bar.setAttribute('aria-valuetext', String(hammond));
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
    return { el: bar, top, sub, render, get value() { return value; } };
  }

  _buildPipeField(field) {
    const pipe = h('div', 'c2d-pipe', field);
    this.stopKeys = [];
    this.couplerKeys = [];
    PIPE_DIVISIONS.forEach((division) => {
      const { body } = box(pipe, division.label, `c2d-pipe-group c2d-pipe-group--${division.offset === 18 ? 'pedal' : division.offset === 9 ? 'swell' : 'great'}`);
      division.stops.forEach((stop, index) => {
        const number = division.offset + index;
        const key = makeKey(body, stop, {
          cls: 'c2d-key--stop',
          onPress: () => {
            const enabled = !this.engine.pipe.stops[number];
            this.engine.setPipeStop(number, enabled);
            this._syncPipe();
            this._flash(`${stop.toUpperCase()} ${enabled ? 'ON' : 'OFF'}`);
          },
        });
        key.btn.dataset.stop = String(number);
        this.stopKeys[number] = key;
      });
    });
    const couplers = box(pipe, 'COUPLERS', 'c2d-pipe-couplers');
    PIPE_COUPLERS.forEach((name, index) => {
      const key = makeKey(couplers.body, name, {
        cls: 'c2d-key--stop',
        onPress: () => {
          const enabled = !this.engine.pipe.couplers[index];
          this.engine.setPipeCoupler(index, enabled);
          this._syncPipe();
          this._flash(`${name} ${enabled ? 'ON' : 'OFF'}`);
        },
      });
      key.btn.dataset.coupler = String(index);
      this.couplerKeys[index] = key;
    });
  }

  _buildManual(label, index) {
    const section = h('section', `c2d-manual c2d-manual--${index ? 'upper' : 'lower'}`);
    const side = h('div', 'c2d-side', section);
    const title = h('div', 'c2d-side-title', side);
    h('b', '', title, label);
    h('span', '', title, index ? 'SWELL' : 'GREAT');
    const banks = h('div', 'c2d-side-keys', side);
    this.keys[`bank${index}`] = {};
    ['A', 'B'].forEach((bank) => {
      this.keys[`bank${index}`][bank] = makeKey(banks, `DRWB ${bank}`, {
        ariaLabel: `${label} drawbar set ${bank}`,
        onPress: () => { this.engine.setDrawbarBank(index, bank); this._syncBanks(); this._flash(`${index ? 'SWELL' : 'GREAT'} SET ${bank}`); },
      });
    });
    const octave = h('div', 'c2d-oct', side);
    h('span', 'c2d-legend', octave, 'OCTAVE');
    const row = h('div', 'c2d-oct-row', octave);
    const down = h('button', 'c2d-btn c2d-btn--small', row, '\u2212');
    const readout = h('output', 'c2d-oct-out', row, 'OCT 0');
    const up = h('button', 'c2d-btn c2d-btn--small', row, '+');
    down.type = 'button'; up.type = 'button';
    down.setAttribute('aria-label', `${label} octave down`);
    up.setAttribute('aria-label', `${label} octave up`);
    down.addEventListener('click', () => this._setOctave(index, this.octaves[index] - 1));
    up.addEventListener('click', () => this._setOctave(index, this.octaves[index] + 1));
    this.keys[`oct${index}`] = readout;

    const bed = h('div', 'c2d-keybed', section);
    const keyboard = new Keyboard({ startOctave: 2, octaves: 5, onNoteOn: (note, velocity) => this._noteOn(index, note, velocity), onNoteOff: (note) => this._noteOff(index, note) });
    keyboard.el.setAttribute('aria-label', `${label} keyboard, C2 to C7`);
    bed.appendChild(keyboard.el);
    this.keyboards[index] = keyboard;
    return section;
  }

  _buildPedalKeyboard(parent) {
    const section = h('section', 'c2d-pedalrow', parent);
    const head = h('div', 'c2d-pedal-head', section);
    h('b', '', head, 'PEDALBOARD');
    h('span', '', head, '25 NOTES, C2 TO C4 \u2022 TOGGLE PEDAL ABOVE TO SHOW OR HIDE');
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
  }

  _flash(text, duration = 1600) {
    this.flashText = String(text).toUpperCase();
    this._renderLcd();
    clearTimeout(this.flashTimer);
    this.flashTimer = setTimeout(() => { this.flashText = ''; this._renderLcd(); }, duration);
  }

  /* ================================================================ state -> UI ================================================================ */
  _syncAll() {
    const engine = this.engine;
    this.crosstalkSelect.value = engine.crosstalk;
    this.clickSelect.value = engine.keyClick;
    this.keys.pedal.set(!!engine.pedal.enabled);
    this.keys.split.set(!!engine.greatSplit);
    this.shell.classList.toggle('is-pedal', !!engine.pedal.enabled);
    this._syncFx();
    this._syncModel();
    [0, 1].forEach((index) => this._syncOctave(index));
    this._renderLcd();
  }

  _syncFx() {
    const engine = this.engine;
    this.fx.reverbOn = engine.reverb > 0;
    this.fx.driveOn = engine.drive > 0;
    if (engine.reverb > 0) this.knobs.reverb.set(engine.reverb, true);
    if (engine.drive > 0) this.knobs.drive.set(engine.drive, true);
    this.keys.reverb.set(this.fx.reverbOn);
    this.keys.drive.set(this.fx.driveOn);
    this.knobs.master.set(engine.masterLevel, true);
  }

  _syncModel() {
    const engine = this.engine;
    const model = engine.model;
    this.shell.dataset.model = model;
    Object.entries(this.modelKeys).forEach(([value, key]) => key.set(value === model));
    const b3 = model === 'B3';
    ['percOn', 'percSoft', 'percFast', 'percThird'].forEach((name) => this.keys[name].disable(!b3));
    this.crosstalkSelect.disabled = !b3;
    this.clickSelect.disabled = !b3;
    Object.values(this.rotorKeys).forEach((key) => key.disable(model === 'Pipe'));
    this.vibTitle.textContent = model === 'Pipe' ? 'TREMULANT' : 'VIB / CHORUS';
    this._syncLegends();
    this._syncBars();
    this._syncBanks();
    this._syncPercussion();
    this._syncVibrato();
    this._syncRotor();
    this._syncPipe();
    this._renderLcd();
  }

  _syncLegends() {
    const legend = LEGENDS[this.engine.model] || LEGENDS.B3;
    this.legendCells.forEach(({ index, top, sub }) => {
      top.innerHTML = legend.top[index];
      sub.textContent = legend.sub[index];
      sub.title = legend.names ? legend.names[index] : '';
    });
  }

  _syncBars() {
    const engine = this.engine;
    [0, 1].forEach((manual) => ['A', 'B'].forEach((bank) => {
      this.bars[manual][bank].forEach((bar, index) => bar.render(engine.manuals[manual].banks[bank][index]));
    }));
    this.pedalBars.forEach((bar, index) => bar.render(engine.pedal.drawbars[index]));
  }

  _syncBanks() {
    [0, 1].forEach((manual) => {
      const active = this.engine.manuals[manual].activeBank;
      ['A', 'B'].forEach((bank) => {
        this.keys[`bank${manual}`][bank].set(active === bank);
        this.setLeds[manual][bank].parentElement.classList.toggle('is-active', active === bank);
        this.setLeds[manual][bank].classList.toggle('is-lit', active === bank);
      });
    });
  }

  _syncPercussion() {
    const upper = this.engine.manuals[1];
    this.keys.percOn.set(!!upper.percussion);
    this.keys.percSoft.set(upper.percussionLevel === 'Soft');
    this.keys.percFast.set(upper.percussionDecayMode === 'Fast');
    this.keys.percThird.set(upper.percussionHarmonic !== 2);
    this.engine.refreshPercussion();
  }

  _syncVibrato() {
    const manuals = this.engine.manuals;
    const active = [1, 0].map((index) => manuals[index].vibrato).filter((mode) => mode !== 'OFF');
    if (active.length && VIB_MODES.includes(active[0])) this.vibMode = active[0];
    Object.entries(this.vibOptions).forEach(([mode, key]) => key.set(mode === this.vibMode));
    this.keys.vibUpper.set(manuals[1].vibrato !== 'OFF');
    this.keys.vibLower.set(manuals[0].vibrato !== 'OFF');
  }

  _syncRotor() {
    const engine = this.engine;
    const state = !engine.rotaryEnabled || engine.rotaryBraked ? 'Stop' : engine.rotary ? 'Fast' : 'Slow';
    Object.entries(this.rotorKeys).forEach(([name, key]) => key.set(name === state));
  }

  _syncPipe() {
    const engine = this.engine;
    this.stopKeys.forEach((key, index) => key.set(!!engine.pipe.stops[index]));
    this.couplerKeys.forEach((key, index) => key.set(!!engine.pipe.couplers[index]));
  }

  _syncOctave(index) {
    this.keys[`oct${index}`].textContent = `OCT ${this.octaves[index] > 0 ? '+' : ''}${this.octaves[index]}`;
  }

  /* ================================================================ UI -> engine ================================================================ */
  _setModel(model) {
    this.engine.setModel(model);
    this._syncModel();
    this._flash(MODEL_LINE[this.engine.model]);
  }

  /** Pick V1-C3. If vibrato is off on both manuals, picking a type switches it on for both so the button always does something. */
  _setVibMode(mode) {
    this.vibMode = mode;
    const manuals = this.engine.manuals;
    const targets = [0, 1].filter((index) => manuals[index].vibrato !== 'OFF');
    (targets.length ? targets : [0, 1]).forEach((index) => this.engine.setVibrato(index, mode));
    this._syncVibrato();
    this._flash(this.engine.model === 'Pipe' ? `TREMULANT ${mode}` : `VIB/CHORUS ${mode}`);
  }

  _toggleVib(index) {
    const enabled = this.engine.manuals[index].vibrato !== 'OFF';
    this.engine.setVibrato(index, enabled ? 'OFF' : this.vibMode);
    this._syncVibrato();
    this._flash(`${index ? 'UPPER' : 'LOWER'} VIB ${enabled ? 'OFF' : 'ON'}`);
  }

  /** STOP bypasses the rotary effect, SLOW and FAST switch it on. The mod wheel acts as the half-moon switch. */
  _setRotor(state) {
    const engine = this.engine;
    if (engine.model === 'Pipe') return;
    if (state === 'Stop') engine.brakeRotary();
    else if (engine.started) engine.setRotary(state === 'Fast');
    else {
      engine.rotary = state === 'Fast';
      engine.rotaryBraked = false;
      engine.setRotaryEnabled(true);
    }
    this._syncRotor();
    this._flash(`ROTOR ${state}`);
  }

  _setOctave(index, value) {
    this.octaves[index] = clamp(value, -2, 2);
    this.engine.setOctave(index, this.octaves[index]);
    this._syncOctave(index);
  }

  _changeProgram(direction) {
    clearCommunitySource();
    this.engine.program.index = clamp(this.engine.program.index + (direction === 'next' ? 1 : -1), 1, 126);
    this.programName = this.engine.program.index <= 104 ? 'PROGRAM' : 'EMPTY';
    this.flashText = '';
    this._renderLcd();
  }

  _selectMidiProgram(program) {
    clearCommunitySource();
    this.engine.program.index = clamp(Number(program) + 1, 1, 126);
    this.programName = this.engine.program.index <= 104 ? 'PROGRAM' : 'EMPTY';
    this.flashText = '';
    this._renderLcd();
  }

  _storeProgram() {
    if (this.engine.program.memoryProtect) {
      this._flash('MEM. PROTECT ON', 2200);
      return;
    }
    localStorage.setItem(`nord-c2d-program-${this.engine.program.index}`, JSON.stringify({ model: this.engine.model, manuals: this.engine.manuals }));
    this._flash('PROGRAM STORED', 2200);
    this.engine.program.dirty = false;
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
    if (channel === 3 && this.engine.greatSplit) return 0;
    if (channel === 3 && this.engine.pedal.enabled) return 'pedal';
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
    });
  }

  applyCommunityPatch(raw, title = 'Community registration') {
    const patch = validateCommunityNord(raw);
    const engine = this.engine;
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
    engine.rotary = !!patch.rotary;
    engine.setRotaryEnabled(!!patch.rotaryEnabled);
    engine.rotaryBraked = false;
    if (patch.rotaryEnabled) engine.setRotary(!!patch.rotary);
    if (patch.rotaryBraked) engine.brakeRotary();
    engine.program.index = clamp(Number(patch.programIndex) || 1, 1, 126);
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
