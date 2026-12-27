/**
 * little-phatty.js - Moog Little Phatty emulator page.
 *
 * Builds the faceplate (four sound sections, each with one LED-ring knob shared
 * by its parameter buttons, as on the hardware), wires it to
 * LittlePhattyEngine, and feeds the on-screen keyboard, computer keyboard and
 * MIDI into the same engine calls.
 */

import { LittlePhattyEngine } from './engine/LittlePhattyEngine.js';
import { LittlePhattyPresetManager } from './engine/LittlePhattyPresetManager.js';
import { MidiManager } from './engine/MidiManager.js';
import { Knob } from '../ui/Knob.js';
import { PitchWheel, ModWheel } from '../ui/Wheel.js';
import { Keyboard } from '../ui/Keyboard.js';
import { PRESETS } from './data/littlePhattyPresets.js';
import { el, setLamp, hardwareButton, ledList, Lcd, valueKnob, fitInstrument } from './shared/littlePhattyPanel.js';
import { registerMidiTargetProvider } from './shared/midiMap.js';
import { consumeCommunityInstrumentPreset, createCommunityShareButton, clearCommunitySource } from './shared/communityPreset.js';

const MIDI_NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
function midiNoteToName(midi) {
  const name = MIDI_NOTE_NAMES[midi % 12];
  const octave = Math.floor(midi / 12) - 1;
  return `${name}${octave}`;
}

// Computer-keyboard piano mapping (two rows, matching common DAW/synth convention).
const KEY_TO_NOTE = {
  a: 'C3', w: 'C#3', s: 'D3', e: 'D#3', d: 'E3',
  f: 'F3', t: 'F#3', g: 'G3', y: 'G#3', h: 'A3', u: 'A#3', j: 'B3',
  k: 'C4', o: 'C#4', l: 'D4', p: 'D#4', ';': 'E4', "'": 'F4',
};

const pct = (v) => `${Math.round(v * 100)}%`;
const secs = (v) => `${v.toFixed(2)}s`;
const hz = (v) => `${Math.round(v)} Hz`;

function shapeLabel(v) {
  if (v < 0.08) return 'TRI';
  if (v < 0.28) return 'TRI/SAW';
  if (v < 0.4) return 'SAW';
  if (v < 0.6) return 'SAW/SQR';
  if (v < 0.7) return 'SQR';
  return `PW ${Math.round((1 - v) * 250)}\u00B5`;
}

const LFO_SOURCES = [['triangle', 'TRIANGLE'], ['square', 'SQUARE'], ['saw', 'SAW'], ['reverseSaw', 'RAMP'], ['sine', 'SINE'], ['sh', 'S & H']];
// value, printed name, parameter that holds this destination's amount
const LFO_DESTINATIONS = [
  ['pitch', 'PITCH', 'lfoToPitch'], ['filter', 'FILTER', 'lfoToFilter'], ['pulseWidth', 'WAVE (PW)', 'lfoToPW'],
  ['mix', 'MIX', 'lfoToMix'], ['amplitude', 'AMP', 'lfoToAmp'],
];

/**
 * Every editable sound parameter. `midiId` matches the ids MIDI MAP saved for
 * the earlier one-knob-per-parameter panel, so existing assignments still work.
 */
function parameterTable(engine) {
  const voice = () => engine.voice;
  const env = (which, part) => (v) => voice()[which].setADSR({ [part]: v });
  const time = (section, prefix, which, part, def, midiId) => ({
    section, name: `${prefix}.${part.toUpperCase()}`, label: `${which === 'filterEnv' ? 'Filter' : 'Volume'} ${part}`,
    min: 0.001, max: 4, def, format: secs, apply: env(which, part), midiId,
  });
  const level = (section, prefix, which, def, midiId) => ({
    section, name: `${prefix}.SUSTAIN`, label: `${which === 'filterEnv' ? 'Filter' : 'Volume'} sustain`,
    min: 0, max: 1, def, format: pct, apply: env(which, 'sustain'), midiId,
  });
  const lfo = (name, destination, midiId) => ({
    section: 'mod', name, label: `Modulation amount to ${destination === 'pulseWidth' ? 'wave' : destination}`,
    min: 0, max: 1, def: 0, format: pct, apply: (v) => engine.setLFODestinationBaseAmount(destination, v), midiId,
  });
  return {
    lfoRate: { section: 'mod', name: 'LFO RATE', label: 'LFO rate', min: 0.02, max: 20, def: 4, format: (v) => `${v.toFixed(2)} Hz`, apply: (v) => engine.setLFORate(v), midiId: 'MODULATION::RATE' },
    lfoToPitch: lfo('LFO>PITCH', 'pitch', 'MODULATION::TO PITCH'),
    lfoToFilter: lfo('LFO>FILTER', 'filter', 'MODULATION::TO FILTER'),
    lfoToPW: lfo('LFO>WAVE', 'pulseWidth', 'MODULATION::TO PW'),
    lfoToMix: lfo('LFO>MIX', 'mix', 'MODULATION::TO MIX'),
    lfoToAmp: lfo('LFO>AMP', 'amplitude', 'MODULATION::TO AMP'),

    osc1Shape: { section: 'osc', name: 'OSC1 WAVE', label: 'Oscillator 1 wave', min: 0, max: 1, def: 0.28, format: shapeLabel, apply: (v) => voice().osc1.setShape(v), midiId: 'OSCILLATORS::OSC1 SHAPE' },
    osc1Level: { section: 'osc', name: 'OSC1 LEVEL', label: 'Oscillator 1 level', min: 0, max: 1, def: 0.8, format: pct, apply: (v) => voice().mixer.setOsc1Level(v), midiId: 'OSCILLATORS::OSC1 LEVEL' },
    osc2Detune: { section: 'osc', name: 'OSC2 FREQ', label: 'Oscillator 2 frequency', min: -50, max: 50, def: 6, bipolar: true, format: (v) => `${v.toFixed(0)} cent`, apply: (v) => voice().osc2.setDetuneCents(v), midiId: 'OSCILLATORS::OSC2 TUNE' },
    osc2Shape: { section: 'osc', name: 'OSC2 WAVE', label: 'Oscillator 2 wave', min: 0, max: 1, def: 0.28, format: shapeLabel, apply: (v) => voice().osc2.setShape(v), midiId: 'OSCILLATORS::OSC2 SHAPE' },
    osc2Level: { section: 'osc', name: 'OSC2 LEVEL', label: 'Oscillator 2 level', min: 0, max: 1, def: 0.6, format: pct, apply: (v) => voice().mixer.setOsc2Level(v), midiId: 'OSCILLATORS::OSC2 LEVEL' },
    noiseLevel: { section: 'osc', name: 'NOISE', label: 'Noise level', min: 0, max: 1, def: 0, format: pct, apply: (v) => voice().mixer.setNoiseLevel(v), midiId: 'OSCILLATORS::NOISE' },
    glideTime: { section: 'osc', name: 'GLIDE RATE', label: 'Glide rate', min: 0, max: 2, def: 0.15, format: secs, apply: (v) => engine.glide.setTime(v), midiId: 'GLIDE' },

    cutoff: { section: 'filter', name: 'CUTOFF', label: 'Filter cutoff', min: 20, max: 12000, def: 4000, format: hz, apply: (v) => voice().setBaseCutoff(v), midiId: 'FILTER::CUTOFF' },
    resonance: { section: 'filter', name: 'RESONANCE', label: 'Filter resonance', min: 0, max: 1, def: 0.15, format: pct, apply: (v) => voice().filter.setResonance(v), midiId: 'FILTER::RESONANCE' },
    keyTrack: { section: 'filter', name: 'KB AMOUNT', label: 'Keyboard amount', min: 0, max: 1, def: 0.5, format: pct, apply: (v) => voice().setKeyTrackAmount(v), midiId: 'FILTER::KEY TRACK' },
    filterEnvAmount: { section: 'filter', name: 'EG AMT', label: 'Envelope amount', min: -8000, max: 8000, def: 3000, bipolar: true, format: hz, apply: (v) => voice().setFilterEnvAmount(v), midiId: 'FILTER::ENV AMT' },
    drive: { section: 'filter', name: 'OVERLOAD', label: 'Overload', min: 0, max: 1, def: 0.1, format: pct, apply: (v) => voice().filter.setDrive(v), midiId: 'FILTER::DRIVE' },

    fAttack: time('eg', 'F', 'filterEnv', 'attack', 0.004, 'ENVELOPE GENERATORS::ATTACK'),
    fDecay: time('eg', 'F', 'filterEnv', 'decay', 0.4, 'ENVELOPE GENERATORS::DECAY'),
    fSustain: level('eg', 'F', 'filterEnv', 0.3, 'ENVELOPE GENERATORS::SUSTAIN'),
    fRelease: time('eg', 'F', 'filterEnv', 'release', 0.4, 'ENVELOPE GENERATORS::RELEASE'),
    aAttack: time('eg', 'V', 'ampEnv', 'attack', 0.004, 'ENVELOPE GENERATORS::ATTACK#2'),
    aDecay: time('eg', 'V', 'ampEnv', 'decay', 0.25, 'ENVELOPE GENERATORS::DECAY#2'),
    aSustain: level('eg', 'V', 'ampEnv', 0.75, 'ENVELOPE GENERATORS::SUSTAIN#2'),
    aRelease: time('eg', 'V', 'ampEnv', 'release', 0.3, 'ENVELOPE GENERATORS::RELEASE#2'),

    masterVolume: { section: 'output', name: 'VOLUME', label: 'Master volume', min: 0, max: 1, def: 0.25, format: pct, apply: (v) => engine.setMasterVolume(v), midiId: 'OUTPUT::VOLUME' },
  };
}

class App {
  constructor() {
    this.engine = new LittlePhattyEngine();
    this.presetManager = new LittlePhattyPresetManager(this.engine, (patch) => this._syncPanelToPatch(patch));
    this.communityPreset = consumeCommunityInstrumentPreset('little-phatty', (patch) => {
      const required = ['osc1Shape', 'osc2Shape', 'osc1Level', 'osc2Level', 'noiseLevel', 'cutoff', 'resonance', 'drive', 'keyTrack', 'filterEnvAmount', 'ampEnv', 'filterEnv', 'lfoRate', 'lfoWaveform', 'glideTime'];
      if (!patch || typeof patch !== 'object' || required.some((key) => !(key in patch))) throw new Error('This is not a Little Phatty preset.');
      ['ampEnv', 'filterEnv'].forEach((key) => { if (!patch[key] || ['attack', 'decay', 'sustain', 'release'].some((part) => !Number.isFinite(Number(patch[key][part])))) throw new Error('The envelope data is incomplete.'); });
      return JSON.parse(JSON.stringify(patch));
    });
    // MIDI notes that arrive before the audio context is unlocked are held
    // here and sounded as soon as a real user gesture starts audio. (MIDI
    // input is not a user activation, so it must never try to start audio.)
    this._pendingMidiNotes = new Map();
    this._midiCutoffMsb = null;
    this.midi = new MidiManager({
      onNoteOn: (midiNote, vel) => this._handleMidiNoteOn(midiNote, vel),
      onNoteOff: (midiNote) => this._handleMidiNoteOff(midiNote),
      onPitchBend: (rangeSemi, normalized) => this._handleMidiPitchBend(normalized),
      onModWheel: (v) => this._handleModWheelInput(v, 'midi'),
      onSustain: (down) => { if (this.engine.started) this.engine.setSustain(down); },
      onVolume: (v) => this.params.masterVolume.setValue(v),
      onProgramChange: (num) => this._loadFactoryPreset(num % PRESETS.length),
      onAllNotesOff: () => this._midiAllNotesOff(),
      onResetControllers: () => this._midiResetControllers(),
      onControlChange: (cc, value) => this._handleMidiCC(cc, value),
      onConnectionChange: (connected, name) => this.lcd.showParameter('MIDI', connected ? String(name).slice(0, 11) : 'NONE'),
    });

    // Keyboard-held-note bookkeeping for pitch-bend spring-return and mod-hold semantics.
    this._pitchKeyState = { tabDown: false, shiftDown: false };
    this._modKeyState = { up: false, down: false };
    this._modHoldRAF = null;
    this._activeComputerKeys = new Set();
    this._startingNotes = new Set();

    this._outputOn = true;
    this._syncOn = false;
    this._retrigger = false;
    this._glideMemory = 0.15;
    this._lfoWave = 'triangle';
    this._lfoDestination = 'pitch';
    this._edited = new Set();

    this._buildParameters();
    this._buildUI();
    this._bindComputerKeyboard();
    this._bindScrollGuard();
    this._bindPowerButton();

    // Show the stored patch on the panel before audio starts; the engine
    // applies it at power-on.
    const initial = this.presetManager.peekLastSession();
    if (this.communityPreset?.data) {
      this._syncPanelToPatch(this.communityPreset.data);
      this.lcd.showPreset(0, this.communityPreset.title);
    } else if (initial?.patch) {
      this.presetManager.currentPresetId = initial.presetId;
      this.presetManager.currentPresetSource = initial.source;
      this._syncPanelToPatch(initial.patch);
      this._showCurrentPreset(initial.patch);
    }

    registerMidiTargetProvider(() => this._midiTargets());
    this.midi.init(); // safe no-op if unsupported/denied; never blocks keyboard input
  }

  // -------------------------------------------------------------------
  // Parameters: one value per control, shared by buttons, knobs, MIDI, presets
  // -------------------------------------------------------------------

  _buildParameters() {
    this.params = {};
    this._paramButtons = {};
    this._encoders = {};
    Object.entries(parameterTable(this.engine)).forEach(([key, spec]) => {
      const param = {
        ...spec,
        key,
        value: spec.def,
        setValue: (v, silent = false) => {
          param.value = Math.min(spec.max, Math.max(spec.min, v));
          this._refreshParameter(param);
          if (!silent) this._applyParameter(param);
        },
        normalized: () => (param.value - spec.min) / (spec.max - spec.min),
      };
      this.params[key] = param;
    });
  }

  _applyParameter(param) {
    if (param.key === 'glideTime' && param.value > 0) this._glideMemory = param.value;
    // Voice parameters only exist once audio runs; the panel keeps the value.
    if (this.engine.started) {
      param.apply(param.value);
      this._markEdited();
    }
    this.lcd.showParameter(param.name, param.format(param.value));
  }

  /** Redraw whatever shows this parameter: the section knob, lamps and pips. */
  _refreshParameter(param) {
    const encoder = this._encoders[param.section];
    if (encoder?.param === param) encoder.knob.setValue(param.normalized(), true);
    if (param.key === 'masterVolume') this._volumeKnob?.setValue(param.value, true);
    if (param.key === 'glideTime' && this._glideButton) {
      setLamp(this._glideButton, param.value > 0 ? 'red' : 'off');
      this._glideButton.setAttribute('aria-pressed', String(param.value > 0));
    }
    if (param.key.startsWith('lfoTo')) this._showDestinations();
  }

  /** Point a section's knob at one of its parameters, as pressing its button does. */
  _selectParameter(key, announce = true) {
    const param = this.params[key];
    const encoder = this._encoders[param.section];
    encoder.param = param;
    const knob = encoder.knob;
    knob.bipolar = !!param.bipolar;
    knob.label = param.label;
    knob.defaultValue = (param.def - param.min) / (param.max - param.min);
    knob.formatValue = (t) => param.format(param.min + t * (param.max - param.min));
    knob.el.setAttribute('aria-label', param.label);
    knob.setValue(param.normalized(), true);
    Object.entries(this._paramButtons).forEach(([otherKey, button]) => {
      if (this.params[otherKey].section !== param.section) return;
      setLamp(button, otherKey === key ? 'amber' : 'off');
      button.setAttribute('aria-pressed', String(otherKey === key));
    });
    if (param.section === 'mod') {
      const onAmount = key !== 'lfoRate';
      setLamp(this._amountButton, onAmount ? 'amber' : 'off');
      this._amountButton.setAttribute('aria-pressed', String(onAmount));
    }
    if (announce) this.lcd.showParameter(param.name, param.format(param.value));
  }

  _midiTargets() {
    return Object.values(this.params).map((param) => ({
      id: param.midiId,
      label: param.label,
      group: { mod: 'Modulation', osc: 'Oscillators', filter: 'Filter', eg: 'Envelope generators', output: 'Output' }[param.section],
      el: this._paramButtons[param.key] || null,
      get: () => param.normalized(),
      set: (t) => param.setValue(param.min + t * (param.max - param.min)),
    }));
  }

  // -------------------------------------------------------------------
  // Faceplate construction
  // -------------------------------------------------------------------

  _buildUI() {
    const root = document.getElementById('little-phatty-root');
    const stage = el('div', 'lph-stage', root);
    const fit = el('div', 'lph-fit', stage);
    const chassis = el('div', 'lph-chassis', fit);
    el('div', 'lph-cheek lph-cheek--left', chassis);
    el('div', 'lph-cheek lph-cheek--right', chassis);

    const panel = el('div', 'lph-panel', chassis);
    this._buildInterfaceSection(panel);
    this._buildModulationSection(panel);
    this._buildOscillatorSection(panel);
    this._buildFilterSection(panel);
    this._buildEnvelopeSection(panel);
    this._buildOutputSection(panel);

    this._buildDeck(chassis);
    el('div', 'lph-lip', chassis);

    ['lfoRate', 'osc1Shape', 'cutoff', 'fAttack'].forEach((key) => this._selectParameter(key, false));
    this._showSources();
    this._showDestinations();
    this._refreshParameter(this.params.glideTime);
    this._renderOctave();
    fitInstrument(stage, fit, chassis);
  }

  _section(panel, id, title) {
    const section = el('section', `lph-section lph-section--${id}`, panel);
    section.dataset.midiGroup = title;
    el('h2', 'lph-section-title', section, title);
    return section;
  }

  /** The big LED-ring knob at the top of a sound section. */
  _encoder(section, id) {
    const knob = new Knob({
      label: id, min: 0, max: 1, size: 112,
      onChange: (t) => { const p = this._encoders[id].param; p.setValue(p.min + t * (p.max - p.min)); },
    });
    knob.el.classList.add('lph-encoder');
    const encoder = { knob, param: null };
    // MIDI MAP's click-to-assign picks whichever parameter the knob is on.
    knob.el._oiMidi = { get id() { return encoder.param.midiId; }, get label() { return encoder.param.label; } };
    this._encoders[id] = encoder;
    section.appendChild(knob.el);
  }

  _paramButton(parent, key, legend, ariaLabel) {
    const button = hardwareButton(parent, legend, {
      ariaLabel: ariaLabel || this.params[key].label,
      toggle: true,
      onClick: () => this._selectParameter(key),
    });
    this._paramButtons[key] = button;
    return button;
  }

  _buildInterfaceSection(panel) {
    const section = el('section', 'lph-section lph-section--interface', panel);
    section.dataset.midiGroup = 'Interface';

    const brand = el('div', 'lph-brand', section);
    const logo = el('img', 'lph-logo', brand);
    logo.src = '/ui/Logos/Moog_Music_logo.png';
    logo.alt = 'Moog';
    const model = el('div', 'lph-model', brand);
    el('strong', '', model, 'little phatty');
    el('span', '', model, 'STAGE II');

    const screen = el('div', 'lph-screen', section);
    this.lcd = new Lcd(screen);
    this._buildPresetSelect(screen);

    const nav = el('div', 'lph-nav', section);
    const masterButton = hardwareButton(nav, 'MASTER', { toggle: true, onClick: () => this._toggleMasterMenu() });
    this._masterButton = masterButton;
    this._presetButton = hardwareButton(nav, 'PRESET', { ariaLabel: 'Preset: open the preset list', onClick: () => this._openPresetList() });
    setLamp(this._presetButton, 'amber');
    valueKnob(nav, 'VALUE', (delta) => this._stepPreset(delta));
    const cursor = el('div', 'lph-cursor', nav);
    el('span', 'lph-legend', cursor, 'CURSOR');
    [[-1, '\u25C0', 'Previous preset'], [1, '\u25B6', 'Next preset']].forEach(([delta, glyph, name]) => {
      const button = el('button', 'lph-button lph-button--small', cursor, glyph);
      button.type = 'button';
      button.setAttribute('aria-label', name);
      button.addEventListener('click', () => this._stepPreset(delta));
    });
    hardwareButton(nav, 'ENTER/STORE', { ariaLabel: 'Enter / store: save preset', onClick: () => this._openSaveDialog() });

    this._buildMasterMenu(section);

    const performance = el('div', 'lph-performance', section);
    const fine = new Knob({
      label: 'Fine tune', min: -300, max: 300, value: 0, defaultValue: 0, bipolar: true, size: 56,
      formatValue: (v) => `${v >= 0 ? '+' : ''}${(v / 100).toFixed(2)} st`,
      onChange: (v) => { this.engine.setFineTuneCents(v); this.lcd.showParameter('FINE TUNE', `${v >= 0 ? '+' : ''}${(v / 100).toFixed(2)}`); },
    });
    fine.el.classList.add('lph-pot');
    fine.el._oiMidi.id = 'Interface::Fine tune';
    el('span', 'lph-legend', fine.el, 'FINE TUNE');
    performance.appendChild(fine.el);

    this._glideButton = hardwareButton(performance, 'GLIDE', { toggle: true, onClick: () => this._toggleGlide() });
    this._octaveDown = hardwareButton(performance, 'OCT \u25BC', { ariaLabel: 'Octave down', onClick: () => this._stepOctave(-1) });
    this._octaveUp = hardwareButton(performance, 'OCT \u25B2', { ariaLabel: 'Octave up', onClick: () => this._stepOctave(1) });
  }

  _buildPresetSelect(screen) {
    const select = el('select', 'lph-preset-select', screen);
    select.setAttribute('aria-label', 'Preset');
    select.addEventListener('change', () => {
      const [kind, index] = select.value.startsWith('user:') ? ['user', Number(select.value.slice(5))] : ['factory', Number(select.value)];
      if (kind === 'user') this._loadUserPreset(index); else this._loadFactoryPreset(index);
      select.blur(); // give the computer keyboard back to the synth
    });
    this._presetSelect = select;
    select.dataset.overturePresetSelector = 'true';
    select.getCommunityPresetSelection = () => {
      const value = String(select.value);
      if (value.startsWith('user:')) {
        const index = Number(value.slice(5));
        const preset = this.presetManager.userPresets[index];
        return preset ? { kind: 'user', value, index, name: preset.name } : null;
      }
      const preset = PRESETS.find((item) => String(item.id) === value);
      return preset ? { kind: 'factory', value: String(preset.id), index: PRESETS.indexOf(preset), name: preset.name } : null;
    };
    select.restoreCommunityPresetSelection = (selection) => {
      if (selection.kind === 'user') {
        const index = this.presetManager.userPresets.findIndex((item) => item.name === selection.name);
        if (index < 0) return false;
        select.value = `user:${index}`;
        return true;
      }
      const preset = PRESETS.find((item, index) =>
        String(item.id) === String(selection.value)
        || (selection.name && item.name === selection.name)
        || (Number.isInteger(selection.index) && index === selection.index && (!selection.name || item.name === selection.name)));
      if (!preset) return false;
      select.value = String(preset.id);
      return true;
    };
    this._refreshPresetOptions();
    if (this.communityPreset?.presetSelection) select.restoreCommunityPresetSelection(this.communityPreset.presetSelection);
  }

  _refreshPresetOptions() {
    const select = this._presetSelect;
    select.textContent = '';
    if (select.replaceChildren) select.replaceChildren();
    const group = (label) => { const g = el('optgroup', '', select); g.label = label; return g; };
    const add = (parent, value, text) => { const option = el('option', '', parent, text); option.value = value; };
    const factory = group('Factory');
    PRESETS.forEach((p) => add(factory, String(p.id), `${p.id}  ${p.name}`));
    if (this.presetManager.userPresets.length) {
      const user = group('User');
      this.presetManager.userPresets.forEach((p, i) => add(user, `user:${i}`, `U${i + 1}  ${p.name || 'Untitled'}`));
    }
  }

  _openPresetList() {
    this._presetSelect.focus();
    try { this._presetSelect.showPicker?.(); } catch { /* picker needs a direct gesture; focus is enough */ }
  }

  _buildMasterMenu(section) {
    const menu = el('div', 'lph-master-menu', section);
    menu.hidden = true;
    const item = (label, onClick) => {
      const button = el('button', 'lph-menu-button', menu, label);
      button.type = 'button';
      button.addEventListener('click', () => onClick(button));
      return button;
    };
    this._renameItem = item('RENAME', () => this._openRenameDialog());
    this._deleteItem = item('DELETE', () => this._openDeleteDialog());
    item('EXPORT', () => this._exportPresets());
    item('IMPORT', () => this._openImportDialog());
    item('CONTRAST', () => document.body.classList.toggle('high-contrast'));
    createCommunityShareButton(menu, {
      instrumentId: 'little-phatty',
      className: 'lph-menu-button',
      getData: () => {
        if (!this.engine.started) throw new Error('Power on the Little Phatty before sharing its current sound.');
        return this.presetManager.captureCurrentPatch();
      },
      getAudioOutput: () => this.engine.limiter,
      getTitle: () => this.presetManager._lastAppliedPatch?.name || 'Little Phatty patch',
    });
    this._masterMenu = menu;
  }

  _toggleMasterMenu(open = this._masterMenu.hidden) {
    this._masterMenu.hidden = !open;
    setLamp(this._masterButton, open ? 'amber' : 'off');
    this._masterButton.setAttribute('aria-pressed', String(open));
    const userLoaded = this.presetManager.currentPresetSource === 'user';
    this._renameItem.disabled = !userLoaded;
    this._deleteItem.disabled = !userLoaded;
  }

  _buildModulationSection(panel) {
    const section = this._section(panel, 'mod', 'MODULATION');
    this._encoder(section, 'mod');

    const top = el('div', 'lph-row', section);
    this._paramButton(top, 'lfoRate', 'LFO RATE');
    this._amountButton = hardwareButton(top, 'AMOUNT', {
      ariaLabel: 'Modulation amount', toggle: true,
      onClick: () => this._selectParameter(this._amountKey()),
    });

    const routing = el('div', 'lph-routing', section);
    const source = el('div', 'lph-route', routing);
    hardwareButton(source, 'SOURCE', { ariaLabel: 'Next modulation source', onClick: () => this._setSource(this._nextOf(LFO_SOURCES, this._lfoWave)) });
    this._sourceList = ledList(source, LFO_SOURCES, (value) => this._setSource(value));
    const destination = el('div', 'lph-route', routing);
    hardwareButton(destination, 'DESTINATION', { ariaLabel: 'Next modulation destination', onClick: () => this._setDestination(this._nextOf(LFO_DESTINATIONS, this._lfoDestination)) });
    this._destinationList = ledList(destination, LFO_DESTINATIONS, (value) => this._setDestination(value));

    const retrigger = hardwareButton(destination, 'RETRIG', {
      ariaLabel: 'LFO retrigger', toggle: true, extraClass: 'lph-retrigger',
      onClick: () => {
        this._retrigger = !this._retrigger;
        setLamp(retrigger, this._retrigger ? 'red' : 'off');
        retrigger.setAttribute('aria-pressed', String(this._retrigger));
        if (this.engine.started) this.engine.setLFORetrigger(this._retrigger);
        this.lcd.showParameter('LFO RETRIG', this._retrigger ? 'ON' : 'OFF');
      },
    });
  }

  _buildOscillatorSection(panel) {
    const section = this._section(panel, 'osc', 'OSCILLATORS');
    this._encoder(section, 'osc');

    el('h3', 'lph-group-title', section, 'OSC 1');
    const osc1 = el('div', 'lph-row', section);
    this._paramButton(osc1, 'osc1Shape', 'WAVE');
    this._paramButton(osc1, 'osc1Level', 'LEVEL');

    el('h3', 'lph-group-title', section, 'OSC 2');
    const osc2 = el('div', 'lph-row', section);
    this._paramButton(osc2, 'osc2Detune', 'FREQ');
    this._paramButton(osc2, 'osc2Shape', 'WAVE');
    this._paramButton(osc2, 'osc2Level', 'LEVEL');

    el('h3', 'lph-group-title lph-group-title--blank', section, '\u00A0');
    const extras = el('div', 'lph-row', section);
    this._paramButton(extras, 'noiseLevel', 'NOISE');
    this._syncButton = hardwareButton(extras, '1\u20132 SYNC', { ariaLabel: 'Oscillator sync', toggle: true, onClick: () => this._setSync(!this._syncOn) });
    this._paramButton(extras, 'glideTime', 'GLIDE RATE');
  }

  _buildFilterSection(panel) {
    const section = this._section(panel, 'filter', 'FILTER');
    this._encoder(section, 'filter');
    const first = el('div', 'lph-row', section);
    this._paramButton(first, 'cutoff', 'CUTOFF');
    this._paramButton(first, 'resonance', 'RESONANCE');
    const second = el('div', 'lph-row', section);
    this._paramButton(second, 'keyTrack', 'KB AMOUNT');
    this._paramButton(second, 'filterEnvAmount', 'EG AMOUNT');
    const third = el('div', 'lph-row', section);
    this._paramButton(third, 'drive', 'OVERLOAD');
  }

  _buildEnvelopeSection(panel) {
    const section = this._section(panel, 'eg', 'ENVELOPE GENERATORS');
    this._encoder(section, 'eg');
    [['FILTER', 'f'], ['VOLUME', 'a']].forEach(([title, prefix]) => {
      el('h3', 'lph-group-title', section, title);
      const row = el('div', 'lph-row lph-row--adsr', section);
      ['Attack', 'Decay', 'Sustain', 'Release'].forEach((part) => this._paramButton(row, `${prefix}${part}`, part[0]));
    });
    const shape = el('div', 'lph-adsr-print', section);
    shape.innerHTML = '<svg viewBox="0 0 160 36" aria-hidden="true"><path d="M4 32 L34 5 L66 19 L118 19 L156 32"/></svg><span>ATTACK \u00B7 DECAY \u00B7 SUSTAIN \u00B7 RELEASE</span>';
  }

  _buildOutputSection(panel) {
    const section = this._section(panel, 'output', 'OUTPUT');
    const volume = new Knob({
      label: 'Master volume', min: 0, max: 1, value: this.params.masterVolume.value, defaultValue: 0.25, size: 68,
      formatValue: pct,
      onChange: (v) => this.params.masterVolume.setValue(v),
    });
    volume.el.classList.add('lph-pot');
    volume.el._oiMidi.id = this.params.masterVolume.midiId;
    el('span', 'lph-legend', volume.el, 'VOLUME');
    section.appendChild(volume.el);
    this._volumeKnob = volume;

    this._outputButton = hardwareButton(section, 'OUTPUT', {
      ariaLabel: 'Output on / off', toggle: true,
      onClick: () => {
        this._outputOn = !this._outputOn;
        this.engine.setOutputEnabled(this._outputOn);
        this._renderOutput();
        this.lcd.showParameter('OUTPUT', this._outputOn ? 'ON' : 'OFF');
      },
    });
    this._renderOutput();

    const jack = el('div', 'lph-jack', section);
    el('i', '', jack);
    el('span', 'lph-legend', jack, 'PHONES');
  }

  _renderOutput() {
    setLamp(this._outputButton, this._outputOn ? 'red' : 'off');
    this._outputButton.setAttribute('aria-pressed', String(this._outputOn));
  }

  _buildDeck(chassis) {
    const deck = el('div', 'lph-deck', chassis);

    const wheels = el('div', 'lph-wheels', deck);
    this.pitchWheel = new PitchWheel({ onChange: (v) => this.engine.setPitchBend(v) });
    this.modWheel = new ModWheel({ onChange: (v) => this.engine.setModWheel(v) });
    wheels.append(this.pitchWheel.el, this.modWheel.el);

    const keybed = el('div', 'lph-keybed', deck);
    this.keyboard = new Keyboard({
      startOctave: 2,
      octaves: 3,
      onNoteOn: (note, vel) => this._handleNoteOn(note, vel, 'mouse'),
      onNoteOff: (note) => this._handleNoteOff(note, 'mouse'),
    });
    keybed.appendChild(this.keyboard.el);
  }

  // -------------------------------------------------------------------
  // Switches
  // -------------------------------------------------------------------

  _nextOf(list, value) {
    return list[(list.findIndex(([v]) => v === value) + 1) % list.length][0];
  }

  _amountKey() {
    return LFO_DESTINATIONS.find(([value]) => value === this._lfoDestination)[2];
  }

  _setSource(value) {
    this._lfoWave = value;
    this._showSources();
    if (this.engine.started) {
      this.engine.setLFOWaveform(value);
      this._markEdited();
    }
    this.lcd.showParameter('SOURCE', LFO_SOURCES.find(([v]) => v === value)[1]);
  }

  _showSources() {
    this._sourceList?.show(this._lfoWave);
  }

  _setDestination(value) {
    this._lfoDestination = value;
    this._showDestinations();
    this._selectParameter(this._amountKey());
  }

  _showDestinations() {
    const routed = LFO_DESTINATIONS.filter(([, , key]) => this.params[key].value > 0).map(([value]) => value);
    this._destinationList?.show(this._lfoDestination, routed);
  }

  _setSync(enabled) {
    this._syncOn = enabled;
    this._renderSync();
    if (this.engine.started) {
      this.engine.voice.setOsc2SyncEnabled(enabled);
      // Sync locks Osc 2 an octave above Osc 1; turning it off returns it to
      // unison, leaving OSC 2 FREQ as the only remaining offset.
      this.engine.voice.setOsc2Ratio(enabled ? 2 : 1);
      this._markEdited();
    }
    this.lcd.showParameter('OSC2 SYNC', enabled ? 'ON' : 'OFF');
  }

  _renderSync() {
    setLamp(this._syncButton, this._syncOn ? 'red' : 'off');
    this._syncButton.setAttribute('aria-pressed', String(this._syncOn));
  }

  _toggleGlide() {
    const glide = this.params.glideTime;
    glide.setValue(glide.value > 0 ? 0 : this._glideMemory);
  }

  // -------------------------------------------------------------------
  // Octave control
  // -------------------------------------------------------------------

  _stepOctave(delta) {
    const next = Math.max(-3, Math.min(3, this.engine.getOctaveShift() + delta));
    this.engine.setOctaveShift(next);
    this._renderOctave();
    this.lcd.showParameter('OCTAVE', next > 0 ? `+${next}` : `${next}`);
  }

  /** Amber for one octave away, red for two or more. */
  _renderOctave() {
    const shift = this.engine.getOctaveShift();
    const lamp = (n) => (n >= 2 ? 'red' : n === 1 ? 'amber' : 'off');
    setLamp(this._octaveDown, lamp(-shift));
    setLamp(this._octaveUp, lamp(shift));
  }

  // -------------------------------------------------------------------
  // Preset loading + panel sync
  // -------------------------------------------------------------------

  _presetKey() {
    return `${this.presetManager.currentPresetSource}:${this.presetManager.currentPresetId}`;
  }

  _markEdited() {
    this.presetManager.rememberCurrentState();
    this._edited.add(this._presetKey());
    this._renderPresetState();
  }

  _renderPresetState() {
    const edited = this._edited.has(this._presetKey());
    this.lcd.setStatus(edited ? 'PANEL ACTIVE' : 'PRESET ACTIVE');
    setLamp(this._presetButton, edited ? 'red' : 'amber');
  }

  /** Show the current preset's number and name on the LCD and in the list. */
  _showCurrentPreset(patch = this.presetManager._lastAppliedPatch) {
    const { currentPresetId: id, currentPresetSource: source } = this.presetManager;
    const user = source === 'user';
    this._presetSelect.value = user ? `user:${id}` : String(id);
    const name = (user ? this.presetManager.userPresets[id]?.name : PRESETS[id]?.name) || patch?.name || 'Untitled';
    this._renderPresetState();
    this.lcd.showPreset(user ? `U${id + 1}` : id, name);
    if (this._masterMenu && !this._masterMenu.hidden) this._toggleMasterMenu(true);
  }

  _loadFactoryPreset(id) {
    clearCommunitySource();
    this.communityPreset = null;
    const patch = this.presetManager.loadFactory(id);
    if (!this.engine.started) this._syncPanelToPatch(patch);
    this._showCurrentPreset(patch);
  }

  _loadUserPreset(index) {
    const patch = this.presetManager.loadUser(index);
    if (!patch) return;
    if (!this.engine.started) this._syncPanelToPatch(patch);
    this._showCurrentPreset(patch);
  }

  /** VALUE and CURSOR walk the factory bank, then the user presets. */
  _stepPreset(delta) {
    const { currentPresetId: id, currentPresetSource: source, userPresets } = this.presetManager;
    const total = PRESETS.length + userPresets.length;
    const current = source === 'user' ? PRESETS.length + id : id;
    const next = (current + delta + total) % total;
    if (next < PRESETS.length) this._loadFactoryPreset(next); else this._loadUserPreset(next - PRESETS.length);
  }

  _syncPanelToPatch(patch) {
    const set = (key, value) => { if (Number.isFinite(value)) this.params[key].setValue(value, true); };
    ['osc1Shape', 'osc1Level', 'osc2Shape', 'osc2Level', 'osc2Detune', 'noiseLevel', 'cutoff', 'resonance', 'drive',
      'filterEnvAmount', 'keyTrack', 'lfoRate', 'lfoToPitch', 'lfoToFilter', 'lfoToPW', 'lfoToMix', 'lfoToAmp', 'glideTime']
      .forEach((key) => set(key, patch[key]));
    ['attack', 'decay', 'sustain', 'release'].forEach((part) => {
      const name = part[0].toUpperCase() + part.slice(1);
      set(`f${name}`, patch.filterEnv?.[part]);
      set(`a${name}`, patch.ampEnv?.[part]);
    });
    set('masterVolume', patch.masterVolume ?? 0.25);
    if (patch.glideTime > 0) this._glideMemory = patch.glideTime;
    if (LFO_SOURCES.some(([value]) => value === patch.lfoWaveform)) this._lfoWave = patch.lfoWaveform;
    this._showSources();
    this._showDestinations();
    // Presets do not store the sync switch, so a newly loaded one starts with it off.
    this._syncOn = false;
    this._renderSync();
    this.engine.voice?.setOsc2SyncEnabled(false);
  }

  // -------------------------------------------------------------------
  // Save / rename / delete / export / import
  // -------------------------------------------------------------------

  _openSaveDialog() {
    this._toggleMasterMenu(false);
    this._showModal('Store preset', (body, close) => {
      const input = el('input', '', body);
      input.type = 'text';
      input.maxLength = 40;
      input.placeholder = 'Preset name';
      this._modalAction(body, 'STORE', () => {
        if (!this.engine.started) return;
        const name = input.value.trim() || 'Untitled';
        const index = this.presetManager.saveAsUserPreset(name);
        this._refreshPresetOptions();
        this._loadUserPreset(index);
        this.lcd.showParameter('SAVED', name.slice(0, 10));
        close();
      });
      input.focus();
    });
  }

  _openRenameDialog() {
    const index = this.presetManager.currentPresetId;
    if (this.presetManager.currentPresetSource !== 'user') return;
    this._showModal('Rename preset', (body, close) => {
      const input = el('input', '', body);
      input.type = 'text';
      input.maxLength = 40;
      input.value = this.presetManager.userPresets[index]?.name || '';
      this._modalAction(body, 'RENAME', () => {
        this.presetManager.renameUserPreset(index, input.value.trim() || 'Untitled');
        this.presetManager._userSnapshots.delete(index);
        this._refreshPresetOptions();
        this._showCurrentPreset();
        close();
      });
      input.focus();
    });
  }

  _openDeleteDialog() {
    const index = this.presetManager.currentPresetId;
    if (this.presetManager.currentPresetSource !== 'user') return;
    this._showModal('Delete preset', (body, close) => {
      el('p', '', body, `Delete "${this.presetManager.userPresets[index]?.name}"? This cannot be undone.`);
      this._modalAction(body, 'DELETE', () => {
        this.presetManager.deleteUserPreset(index);
        // Later presets move up one, so cached edits by index are stale.
        this.presetManager._userSnapshots.clear();
        this._edited.clear();
        this._refreshPresetOptions();
        this._loadFactoryPreset(0);
        close();
      });
    });
  }

  _exportPresets() {
    const json = this.presetManager.exportJSON();
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'little-phatty-presets.json';
    a.click();
    URL.revokeObjectURL(url);
  }

  _openImportDialog() {
    this._showModal('Import presets (JSON)', (body, close) => {
      const textarea = el('textarea', '', body);
      textarea.placeholder = 'Paste preset JSON here';
      this._modalAction(body, 'IMPORT', () => {
        const ok = this.presetManager.importJSON(textarea.value);
        this.lcd.showParameter('IMPORT', ok ? 'SUCCESS' : 'FAILED');
        if (!ok) return;
        this._refreshPresetOptions();
        this._showCurrentPreset();
        close();
      });
    });
  }

  _modalAction(body, label, onClick) {
    const actions = el('div', 'lph-modal-actions', body);
    const button = el('button', 'lph-menu-button', actions, label);
    button.type = 'button';
    button.addEventListener('click', onClick);
  }

  _showModal(title, buildBody) {
    const backdrop = el('div', 'lph-modal-backdrop');
    const modal = el('div', 'lph-modal', backdrop);
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-label', title);
    el('h3', '', modal, title);
    const close = () => backdrop.remove();
    buildBody(modal, close);
    this._modalAction(modal, 'CLOSE', close);
    backdrop.addEventListener('click', (e) => { if (e.target === backdrop) close(); });
    document.body.appendChild(backdrop);
  }

  // -------------------------------------------------------------------
  // Power on / audio unlock
  // -------------------------------------------------------------------

  _bindPowerButton() {
    // Browsers only allow audio after a deliberate gesture: the power screen,
    // or playing a key.
    const unlock = async () => {
      if (this.engine.started) return;
      if (this._unlockPromise) return this._unlockPromise;
      this._unlockPromise = (async () => {
        await this.engine.start();
        if (this.communityPreset?.data) {
          const communityTitle = this.communityPreset.title;
          this.presetManager.userPresets.push({ ...this.communityPreset.data, name: communityTitle });
          this.presetManager._saveUserPresets();
          const communityIndex = this.presetManager.userPresets.length - 1;
          this._refreshPresetOptions();
          this._loadUserPreset(communityIndex);
          this.communityPreset = null;
        } else {
          this.presetManager.restoreLastSession();
          this._showCurrentPreset();
        }
        this.engine.setOutputEnabled(this._outputOn);
        this.engine.setLFORetrigger(this._retrigger);
        this._flushPendingMidiNotes();
        const powerOverlay = document.getElementById('power-overlay');
        if (powerOverlay) {
          powerOverlay.classList.add('power-overlay-hidden');
          setTimeout(() => powerOverlay.remove(), 520);
        }
        this.lcd.showParameter('AUDIO', 'READY', 1200);
      })();
      return this._unlockPromise;
    };
    this._unlockAudio = unlock;
    const powerOverlay = document.getElementById('power-overlay');
    if (powerOverlay) {
      const launchButton = document.getElementById('power-launcher-button');
      const status = document.getElementById('power-overlay-sub');
      const launch = () => {
        if (launchButton) launchButton.disabled = true;
        if (status) status.textContent = 'STARTING AUDIO ENGINE…';
        unlock().catch((error) => {
          this._unlockPromise = null;
          if (launchButton) launchButton.disabled = false;
          if (status) status.textContent = 'AUDIO START FAILED · ' + String(error?.message || error || 'Unknown audio error');
        });
      };
      // The whole faceplate is clickable; the button also provides a clear
      // keyboard-accessible launch target.
      powerOverlay.addEventListener('click', launch);
    }
  }


  // -------------------------------------------------------------------
  // Note routing (shared by mouse/computer-keyboard/MIDI)
  // -------------------------------------------------------------------

  _handleNoteOn(note, velocity, source) {
    if (!this.engine.started) {
      // A key released while audio is still starting must not sound afterwards.
      this._startingNotes.add(note);
      this._unlockAudio?.().then(() => {
        if (this._startingNotes.delete(note)) this._handleNoteOn(note, velocity, source);
      });
      return;
    }
    this.engine.noteOn(note, velocity);
    this.keyboard.setKeyActive(note, true);
  }

  _handleNoteOff(note, source) {
    this._startingNotes.delete(note);
    if (!this.engine.started) return;
    this.engine.noteOff(note);
    this.keyboard.setKeyActive(note, false);
  }

  // -------------------------------------------------------------------
  // MIDI input
  // -------------------------------------------------------------------

  _handleMidiNoteOn(midiNote, velocity) {
    const note = midiNoteToName(midiNote);
    if (!this.engine.started) {
      this._pendingMidiNotes.set(note, velocity);
      this.keyboard.setKeyActive(note, true);
      this.lcd.showParameter('AUDIO', 'CLICK TO START', 1800);
      return;
    }
    this.engine.noteOn(note, velocity);
    this.keyboard.setKeyActive(note, true);
  }

  _handleMidiNoteOff(midiNote) {
    const note = midiNoteToName(midiNote);
    if (this._pendingMidiNotes.delete(note)) this.keyboard.setKeyActive(note, false);
    this._handleNoteOff(note, 'midi');
  }

  _flushPendingMidiNotes() {
    this._pendingMidiNotes.forEach((velocity, note) => this._handleNoteOn(note, velocity, 'midi'));
    this._pendingMidiNotes.clear();
  }

  _midiAllNotesOff() {
    this._pendingMidiNotes.forEach((_, note) => this.keyboard.setKeyActive(note, false));
    this._pendingMidiNotes.clear();
    if (!this.engine.started) return;
    this.engine.allNotesOff();
    this.keyboard.el.querySelectorAll('.oi-key.active').forEach((key) => key.classList.remove('active'));
  }

  _midiResetControllers() {
    this.pitchWheel.setExternalValue(0);
    this._handleModWheelInput(0, 'midi');
    if (this.engine.started) this.engine.setSustain(false);
  }

  /**
   * Little Phatty Stage II MIDI CC map (User's Manual, "LP Stage II MIDI CC
   * messages"), applied to the controls this emulation exposes. Values go
   * through the knobs so the panel, LCD and engine stay in sync.
   */
  _handleMidiCC(cc, value) {
    // Knob handlers drive the live voice, which only exists once audio runs.
    if (!this.engine.started) return;
    const n = value / 127;
    const set = (key, v) => this.params[key]?.setValue(v);
    const time = (x) => 0.001 * Math.pow(4000, x); // 1 ms .. 4 s, matching the envelope knobs
    switch (cc) {
      case 3: set('lfoRate', 0.02 * Math.pow(1000, n)); break;
      case 5: set('glideTime', n * 2); break;
      case 9: set('osc1Shape', n); break;
      case 10: set('osc2Detune', -50 + n * 100); break;
      case 11: set('osc2Shape', n); break;
      case 15: set('osc1Level', n); break;
      case 16: set('osc2Level', n); break;
      case 18: set('drive', n); break;
      case 19: // Cutoff MSB; CC51 supplies the optional high-resolution LSB.
        this._midiCutoffMsb = value;
        set('cutoff', 20 * Math.pow(600, n));
        break;
      case 51:
        if (this._midiCutoffMsb !== null) set('cutoff', 20 * Math.pow(600, ((this._midiCutoffMsb << 7) | value) / 16383));
        break;
      case 21: set('resonance', n); break;
      case 22: set('keyTrack', n); break;
      case 23: set('fAttack', time(n)); break;
      case 24: set('fDecay', time(n)); break;
      case 25: set('fSustain', n); break;
      case 26: set('fRelease', time(n)); break;
      case 27: set('filterEnvAmount', value === 64 ? 0 : (n - 64 / 127) * (8000 / (63 / 127))); break;
      case 28: set('aAttack', time(n)); break;
      case 29: set('aDecay', time(n)); break;
      case 30: set('aSustain', n); break;
      case 31: set('aRelease', time(n)); break;
      case 77:
        if ((value >= 64) !== this._syncOn) this._setSync(value >= 64);
        break;
      default:
        break;
    }
  }

  // -------------------------------------------------------------------
  // Computer keyboard: piano keys, pitch bend (Tab/Shift, spring-loaded),
  // mod wheel (arrow keys, position-hold), octave (-/+).
  // -------------------------------------------------------------------

  /** Arrows and space play the instrument, so they must not scroll the page. */
  _bindScrollGuard() {
    window.addEventListener('keydown', (e) => {
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', ' '].includes(e.key)) {
        const onButton = e.key === ' ' && e.target?.tagName === 'BUTTON';
        if (!onButton && !this._isTypingTarget(e.target)) e.preventDefault();
      }
    });
  }

  _bindComputerKeyboard() {
    window.addEventListener('keydown', (e) => {
      // A focused knob or VALUE encoder has already used this key.
      if (e.defaultPrevented && e.key.startsWith('Arrow')) return;
      if (e.repeat) return;
      if (this._isTypingTarget(e.target)) return;

      const key = e.key.toLowerCase();

      if (key === 'tab') {
        e.preventDefault();
        this._pitchKeyState.tabDown = true;
        this._updatePitchFromKeys();
        return;
      }
      if (e.key === 'Shift' && e.location === KeyboardEvent.DOM_KEY_LOCATION_LEFT) {
        this._pitchKeyState.shiftDown = true;
        this._updatePitchFromKeys();
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        this._modKeyState.up = true;
        this._syncModHold();
        return;
      }
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        this._modKeyState.down = true;
        this._syncModHold();
        return;
      }
      if (key === '-' || key === '_') {
        this._stepOctave(-1);
        return;
      }
      if (key === '=' || key === '+') {
        this._stepOctave(1);
        return;
      }

      const note = KEY_TO_NOTE[key];
      if (note && !this._activeComputerKeys.has(key)) {
        this._activeComputerKeys.add(key);
        this._handleNoteOn(note, 0.85, 'keyboard');
      }
    });

    window.addEventListener('keyup', (e) => {
      const key = e.key.toLowerCase();

      if (key === 'tab') {
        this._pitchKeyState.tabDown = false;
        this._updatePitchFromKeys();
        return;
      }
      if (e.key === 'Shift' && e.location === KeyboardEvent.DOM_KEY_LOCATION_LEFT) {
        this._pitchKeyState.shiftDown = false;
        this._updatePitchFromKeys();
        return;
      }
      if (key === 'arrowup') {
        this._modKeyState.up = false;
        this._syncModHold();
        return;
      }
      if (key === 'arrowdown') {
        this._modKeyState.down = false;
        this._syncModHold();
        return;
      }

      const note = KEY_TO_NOTE[key];
      if (note && this._activeComputerKeys.has(key)) {
        this._activeComputerKeys.delete(key);
        this._handleNoteOff(note, 'keyboard');
      }
    });

    // Losing window focus mid-bend must not leave the pitch wheel stuck off-center.
    window.addEventListener('blur', () => {
      this._pitchKeyState.tabDown = false;
      this._pitchKeyState.shiftDown = false;
      this._updatePitchFromKeys();
      this._modKeyState.up = false;
      this._modKeyState.down = false;
      this._stopModHold();
      this._activeComputerKeys.forEach((key) => {
        const note = KEY_TO_NOTE[key];
        if (note) this._handleNoteOff(note, 'keyboard');
      });
      this._activeComputerKeys.clear();
    });
  }

  _isTypingTarget(el) {
    return el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT');
  }

  /**
   * Tab bends up, Left Shift bends down, matching the exact spec. If both
   * are held simultaneously they cancel out (net zero), and releasing
   * either one lets the wheel spring back toward whatever the remaining
   * key implies (or fully to center if neither is held).
   */
  _updatePitchFromKeys() {
    const { tabDown, shiftDown } = this._pitchKeyState;
    let target = 0;
    if (tabDown) target += 1;
    if (shiftDown) target -= 1;

    if (target === 0) {
      // Neither held (or they cancel out): spring all the way back to center.
      this.pitchWheel.springReturnToCenter();
    } else {
      // At least one held: snap toward full deflection in that direction.
      // A quick animated ramp (not instant) reads as "the wheel being
      // pushed" rather than a teleport, while still feeling immediate.
      this._animatePitchWheelTo(target);
    }
  }

  _animatePitchWheelTo(target) {
    if (this._pitchAnimRAF) cancelAnimationFrame(this._pitchAnimRAF);
    const start = this.pitchWheel.value;
    const startTime = performance.now();
    const duration = 70;
    const step = (now) => {
      const t = Math.min(1, (now - startTime) / duration);
      const eased = 1 - Math.pow(1 - t, 2);
      this.pitchWheel.setExternalValue(start + (target - start) * eased);
      if (t < 1 && this._pitchKeyIntentStillMatches(target)) {
        this._pitchAnimRAF = requestAnimationFrame(step);
      } else if (!this._pitchKeyIntentStillMatches(target)) {
        // Key state changed mid-animation (e.g. user tapped both keys
        // quickly); re-evaluate from scratch rather than finishing a stale animation.
        this._updatePitchFromKeys();
      }
    };
    this._pitchAnimRAF = requestAnimationFrame(step);
  }

  _pitchKeyIntentStillMatches(target) {
    const { tabDown, shiftDown } = this._pitchKeyState;
    const current = (tabDown ? 1 : 0) - (shiftDown ? 1 : 0);
    return current === target;
  }

  _handleMidiPitchBend(normalized) {
    // MIDI pitch bend is not spring-loaded by this app's own logic - the
    // physical hardware wheel handles its own return - so we just mirror
    // the incoming value directly onto our UI wheel and engine.
    this.pitchWheel.setExternalValue(normalized);
  }

  /**
   * Mod wheel: arrow keys nudge it, and it holds position exactly where
   * left, mirroring the spec (defaults fully down, no spring-return).
   */
  _setModWheelValue(value) {
    const next = Math.max(0, Math.min(1, value));
    this.modWheel.setExternalValue(next);
    this.engine.setModWheel(next);
  }

  _syncModHold() {
    const active = this._modKeyState.up || this._modKeyState.down;
    if (!active) {
      this._stopModHold();
      return;
    }
    if (this._modHoldRAF) return;

    const step = () => {
      if (!this._modKeyState.up && !this._modKeyState.down) {
        this._stopModHold();
        return;
      }
      const delta = (this._modKeyState.up ? 1 : 0) - (this._modKeyState.down ? 1 : 0);
      if (delta !== 0) {
        this._setModWheelValue(this.modWheel.value + delta * 0.02);
      }
      this._modHoldRAF = requestAnimationFrame(step);
    };
    this._modHoldRAF = requestAnimationFrame(step);
  }

  _stopModHold() {
    if (this._modHoldRAF) cancelAnimationFrame(this._modHoldRAF);
    this._modHoldRAF = null;
  }

  _nudgeModWheel(delta) {
    this._setModWheelValue(this.modWheel.value + delta);
  }

  _handleModWheelInput(value, source) {
    this.modWheel.setExternalValue(value);
    this.engine.setModWheel(value);
  }
}

document.addEventListener('DOMContentLoaded', () => {
  const app = new App();
  // Exposed for browser-console debugging (e.g.
  // `__littlePhattyApp.engine.voice.filter.setResonance(0.9)`), and used by
  // this page's interaction tests to reach the live instance.
  if (typeof window !== 'undefined') window.__littlePhattyApp = app;
});
