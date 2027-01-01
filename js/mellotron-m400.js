import { WorkletEngine } from './shared/workletEngine.js';
import { PresetStore, num } from './shared/presetStore.js';
import { el, knob, select, display, performance, power, presetBar, footer } from './shared/panel.js';
import { MELLOTRON_PRESETS } from './data/mellotronPresets.js';
import { consumeCommunityInstrumentPreset, createCommunityShareButton } from './shared/communityPreset.js';

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const NOTES = Array.from({ length: 47 }, (_, i) => {
  const midi = 43 + i; return `${NOTE_NAMES[midi % 12]}${Math.floor(midi / 12) - 1}`;
});
const FRAMES = [
  { value: 0, label: '1 · CLASSIC M400' },
  { value: 1, label: '2 · CHOIR FRAME' },
  { value: 2, label: '3 · STRINGS FRAME' },
  { value: 3, label: '4 · BRASS FRAME' },
  { value: 4, label: '5 · WOODWIND FRAME' },
  { value: 5, label: '6 · ORGAN & BELLS' },
];
const TRACKS = [
  { value: 0, label: 'A · LOWER TRACK' },
  { value: 1, label: 'B · MIDDLE TRACK' },
  { value: 2, label: 'C · UPPER TRACK' },
];
const SOUND_NAMES = [
  ['3 Violins', 'Flute', 'Cello'],
  ['8 Voice Choir', 'Male Choir', 'Female Choir'],
  ['String Section', 'Orchestra', 'Muted Strings'],
  ['Brass', 'Trombone', 'Tenor Sax'],
  ['Flute', 'Oboe', 'Clarinet'],
  ['Church Organ', 'Vibraphone', 'Orchestral Bells'],
];
// The hardware has 35 keys (G-F). NOTES keeps all 47, and the octave switch
// chooses which 35 of them are on the keyboard.
const KEYS_SHOWN = 35;
const RANGES = [
  { offset: 0, label: 'G2–F5' },
  { offset: 12, label: 'G3–F6' },
];
const TRACK_LETTERS = ['A', 'B', 'C'];
const SVG_NS = 'http://www.w3.org/2000/svg';
const DEF = { frame: 0, track: 0, volume: .72, tone: .68, pitch: 0 };
const validate = (data) => {
  if (!data || typeof data !== 'object') throw new Error('Not an M400 frame.');
  return {
    frame: Math.round(num(data.frame, 0, FRAMES.length - 1, 0)),
    track: Math.round(num(data.track, 0, 2, 0)),
    volume: num(data.volume, 0, 1, .72),
    tone: num(data.tone, 0, 1, .68),
    pitch: num(data.pitch, -1, 1, 0),
  };
};

/** Printed scale on the control plate, using the same 264 degree sweep as ui/Knob.js. */
function knobDial(parent, marks) {
  const dial = el('div', 'm400-dial', parent);
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 100 100');
  svg.setAttribute('aria-hidden', 'true');
  const point = (t, r) => {
    const rad = (-132 + t * 264 - 90) * (Math.PI / 180);
    return [50 + r * Math.cos(rad), 50 + r * Math.sin(rad)];
  };
  for (let i = 0; i <= 10; i += 1) {
    const [x1, y1] = point(i / 10, 33);
    const [x2, y2] = point(i / 10, i % 5 ? 36.5 : 38.5);
    const tick = document.createElementNS(SVG_NS, 'line');
    Object.entries({ x1, y1, x2, y2 }).forEach(([k, v]) => tick.setAttribute(k, v.toFixed(2)));
    svg.appendChild(tick);
  }
  marks.forEach(([t, text]) => {
    const [x, y] = point(t, 46);
    const label = document.createElementNS(SVG_NS, 'text');
    label.setAttribute('x', x.toFixed(2));
    label.setAttribute('y', (y + 3).toFixed(2));
    label.textContent = text;
    svg.appendChild(label);
  });
  dial.appendChild(svg);
  return dial;
}

function panelKnob(parent, marks, opts) {
  const dial = knobDial(parent, marks);
  const control = knob(dial, { size: 46, ...opts });
  // Crop away the hidden LED ring so the knob body fills the control.
  control.el.querySelector('svg').setAttribute('viewBox', '17 17 66 66');
  return control;
}

/** The three-position A / B / C head selector, with the same setValue contract as select(). */
function trackSelector(parent, value, onChange) {
  const root = el('div', 'm400-selector', parent);
  root.setAttribute('role', 'radiogroup');
  root.setAttribute('aria-label', 'THREE-TRACK HEAD: playback track');
  const dial = el('div', 'm400-selector__dial', root);
  const rotor = el('button', 'm400-selector__knob', dial);
  rotor.type = 'button';
  rotor.tabIndex = -1;
  rotor.setAttribute('aria-hidden', 'true');
  rotor.title = 'Turn to the next track';
  el('i', '', rotor);
  let current = value;
  const stops = TRACKS.map((track) => {
    const stop = el('button', `m400-selector__stop m400-selector__stop--${track.value}`, dial, TRACK_LETTERS[track.value]);
    stop.type = 'button';
    stop.setAttribute('role', 'radio');
    stop.setAttribute('aria-label', track.label);
    stop.title = track.label;
    return stop;
  });
  el('span', 'm400-plate__label', root, 'TRACK');
  const render = () => {
    dial.dataset.track = String(current);
    stops.forEach((stop, i) => {
      stop.setAttribute('aria-checked', String(i === current));
      stop.tabIndex = i === current ? 0 : -1;
    });
  };
  const setValue = (next, silent) => {
    current = Math.min(2, Math.max(0, Math.round(Number(next)) || 0));
    render();
    if (!silent) onChange(current);
  };
  stops.forEach((stop, i) => stop.addEventListener('click', () => setValue(i)));
  rotor.addEventListener('click', () => setValue((current + 1) % 3));
  root.addEventListener('keydown', (event) => {
    const step = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[event.key];
    if (!step) return;
    // Keep the arrows on the selector rather than the page or performance keys.
    event.preventDefault();
    event.stopPropagation();
    setValue(current + step);
    stops[current].focus();
  });
  dial.addEventListener('wheel', (event) => {
    event.preventDefault();
    if (event.deltaY) setValue(current + (event.deltaY < 0 ? 1 : -1));
  }, { passive: false });
  render();
  return { el: root, setValue };
}

class MellotronApp {
  constructor() {
    this.engine = new WorkletEngine(new URL('./engine/MellotronProcessor.js?v=20261104-declick', import.meta.url).href, 'mellotron-processor');
    this.patch = { ...DEF }; this.ui = {};
    this.store = new PresetStore({ key: 'overture.mellotron-m400.frames', version: 1, validate });
    this.build();
    this.perf = performance(this.keywell, { notes: NOTES, wheels: false, started: () => this.engine.started, midiStatusEl: this.midi, handlers: {
      noteOn: (n, v) => this.engine.noteOn(n, v), noteOff: (n) => this.engine.noteOff(n), bend: (v) => this.engine.setPitchBend(v),
      sustain: () => {}, allOff: () => this.engine.allNotesOff(), program: (p) => this.presets.load(`f:${p % MELLOTRON_PRESETS.length}`),
      cc: (cc, value) => { if (cc === 7) this.ui.volume.setValue(value / 127); if (cc === 74) this.ui.tone.setValue(value / 127); },
    } });
    this.setRange(0);
    power('mellotron-power', () => this.engine.start(), () => { this.lamp.classList.add('is-lit'); this.perf.flushPending(); this.display.set('M400 READY', 'TAPE TRANSPORT ENGAGED'); });
    this.presets.load('f:0');
    const community = consumeCommunityInstrumentPreset('mellotron-m400', validate);
    if (community) {
      this.patch = community.data;
      this.refresh();
      this.display.set('COMMUNITY FRAME', community.title);
    }
  }
  setRange(index) {
    const { keyboard } = this.perf;
    // A key that is about to be hidden would never receive its pointerup.
    if (keyboard._activePointerNote) keyboard._releasePointerNote();
    const shown = NOTES.slice(RANGES[index].offset, RANGES[index].offset + KEYS_SHOWN);
    const whiteWidth = 100 / shown.filter((note) => !note.includes('#')).length;
    const blackWidth = whiteWidth * 0.62;
    const keys = new Map([...keyboard.el.children].map((key) => [key.dataset.note, key]));
    keys.forEach((key) => { key.style.display = 'none'; });
    let whites = 0;
    shown.forEach((note) => {
      const key = keys.get(note);
      const black = note.includes('#');
      key.style.display = '';
      key.style.left = `${black ? whites * whiteWidth - blackWidth / 2 : whites * whiteWidth}%`;
      key.style.width = `${black ? blackWidth : whiteWidth}%`;
      if (!black) whites += 1;
    });
    this.rangeButtons.forEach((button, i) => button.setAttribute('aria-pressed', String(i === index)));
  }
  set(key, value) {
    this.patch[key] = value;
    this.engine.post({ t: 'param', key, value });
    this.updateTapeReadout();
  }
  updateTapeReadout() {
    const sound = SOUND_NAMES[this.patch.frame]?.[this.patch.track] || 'UNASSIGNED TAPE';
    this.tapeName.textContent = sound.toUpperCase();
    this.tapeTrack.textContent = `TRACK ${TRACK_LETTERS[this.patch.track]} / FRAME ${this.patch.frame + 1}`;
    this.tape.dataset.track = String(this.patch.track);
    this.stationNames.forEach((node, i) => {
      node.textContent = SOUND_NAMES[this.patch.frame]?.[i] || '';
      node.parentElement.classList.toggle('is-selected', i === this.patch.track);
    });
    this.display.set(sound.toUpperCase(), `FRAME ${this.patch.frame + 1} · TRACK ${TRACK_LETTERS[this.patch.track]}`);
  }
  build() {
    const root = document.getElementById('mellotron-m400-root');
    const page = el('div', 'pn-page m400-page', root);
    this.shell = el('div', 'm400-instrument', page);

    // ---- Cabinet: only what is on the real instrument ----------------------
    const cabinet = el('section', 'm400-cabinet', this.shell);
    cabinet.setAttribute('aria-label', 'Mellotron M400');
    const lid = el('div', 'm400-lid', cabinet);
    const badge = el('div', 'm400-badge', lid);
    el('strong', '', badge, 'mellotron');
    el('span', '', badge, 'MODEL 400');

    const deck = el('div', 'm400-deck', cabinet);
    const plate = el('div', 'm400-plate', deck);
    plate.setAttribute('role', 'group');
    plate.setAttribute('aria-label', 'M400 control panel');
    const lamp = el('div', 'm400-lamp', plate);
    this.lamp = el('i', '', lamp);
    el('span', 'm400-plate__label', lamp, 'POWER');
    this.ui.track = trackSelector(plate, DEF.track, (v) => this.set('track', v));
    const knobs = el('div', 'm400-plate__knobs', plate);
    const percent = (v) => `${Math.round(v * 100)}%`;
    const scale = [[0, '0'], [0.5, '5'], [1, '10']];
    this.ui.volume = panelKnob(knobs, scale, { label: 'VOLUME', min: 0, max: 1, value: DEF.volume, formatValue: percent, onChange: (v) => this.set('volume', v) });
    this.ui.tone = panelKnob(knobs, scale, { label: 'TONE', min: 0, max: 1, value: DEF.tone, formatValue: percent, onChange: (v) => this.set('tone', v) });
    this.ui.pitch = panelKnob(knobs, [[0, '−'], [0.5, '0'], [1, '+']], { label: 'PITCH', min: -1, max: 1, value: DEF.pitch, formatValue: (v) => `${v >= 0 ? '+' : ''}${(v * 8).toFixed(1)}%`, onChange: (v) => this.set('pitch', v) });
    this.keywell = el('div', 'm400-keywell', deck);
    el('div', 'm400-cheek', deck).setAttribute('aria-hidden', 'true');

    const front = el('div', 'm400-front', cabinet);
    const jack = el('div', 'm400-jack', front);
    jack.setAttribute('aria-hidden', 'true');
    el('i', '', jack);
    el('span', '', jack, 'VOLUME PEDAL');
    el('div', 'm400-maker', front, 'STREETLY ELECTRONICS · ENGLAND');
    const feet = el('div', 'm400-feet', cabinet);
    feet.setAttribute('aria-hidden', 'true');
    el('i', '', feet); el('i', '', feet);

    // The one Overture control beside the cabinet: it moves the 35 keys.
    const range = el('div', 'm400-range', this.shell);
    range.setAttribute('role', 'group');
    range.setAttribute('aria-label', 'Keyboard octave');
    el('span', '', range, 'KEYBOARD OCTAVE');
    this.rangeButtons = RANGES.map(({ label }, i) => {
      const button = el('button', '', range, label);
      button.type = 'button';
      button.addEventListener('click', () => this.setRange(i));
      return button;
    });

    // ---- Tape frame tray: Overture's library, readout and memory -----------
    const tray = el('div', 'm400-tray', this.shell);

    const frame = el('section', 'm400-card m400-card--frame', tray);
    const frameTitle = el('h2', '', frame, 'TAPE FRAME');
    el('span', '', frameTitle, 'VIRTUAL FRAME LIBRARY');
    this.ui.frame = select(frame, 'INSTALLED FRAME', FRAMES, DEF.frame, (v) => this.set('frame', Number(v)));
    const stations = el('ul', 'm400-stations', frame);
    this.stationNames = TRACK_LETTERS.map((letter, i) => {
      const item = el('li', '', stations);
      const pick = el('button', '', item);
      pick.type = 'button';
      pick.addEventListener('click', () => { this.ui.track.setValue(i); });
      el('b', '', pick, letter);
      return el('span', '', pick);
    });

    const monitor = el('section', 'm400-card m400-card--monitor', tray);
    const monitorTitle = el('h2', '', monitor, 'TAPE HEAD MONITOR');
    this.midi = el('span', 'pn-midi', monitorTitle, 'MIDI: searching…');
    this.display = display(monitor);
    this.tapeName = el('strong', 'm400-sr', monitor);
    this.tapeTrack = el('span', 'm400-sr', monitor);
    // A tape carries three tracks side by side, A nearest the bottom edge.
    this.tape = el('div', 'm400-tape', monitor);
    this.tape.setAttribute('aria-hidden', 'true');
    ['C', 'B', 'A'].forEach((letter) => el('span', '', this.tape, letter));
    el('i', '', this.tape);

    const memory = el('section', 'm400-card m400-card--memory', tray);
    const memoryTitle = el('h2', '', memory, 'FRAME MEMORY');
    el('span', '', memoryTitle, 'OVERTURE TAPE REGISTRATIONS');
    this.presets = presetBar(memory, { factory: MELLOTRON_PRESETS, store: this.store, display: this.display, filename: 'mellotron-m400-frame', panic: () => this.perf.allOff(), apply: (data, name) => { this.patch = validate(data); this.refresh(); this.display.set(`FRAME  ${name}`, 'TAPE HEAD READY'); }, capture: () => ({ ...this.patch }) });
    createCommunityShareButton(memory, {
      instrumentId: 'mellotron-m400', className: 'pn-button',
      getData: () => validate(this.patch), getAudioOutput: () => this.engine.output,
      getTitle: () => 'Mellotron M400 frame',
    });

    footer(this.shell, 'M400 · 35 KEYS · OCTAVE SWITCH COVERS G2-F6 · THREE SELECTABLE TAPE TRACKS · FINITE 8-SECOND REPLAY · ESC PANIC');
    this.updateTapeReadout();
  }
  refresh() {
    Object.entries(this.patch).forEach(([key, value]) => { if (this.ui[key]?.setValue) this.ui[key].setValue(value, true); });
    this.engine.post({ t: 'patch', patch: this.patch });
    this.updateTapeReadout();
  }
}
new MellotronApp();
