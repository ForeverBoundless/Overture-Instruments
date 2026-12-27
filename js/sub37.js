import { Knob } from '../ui/Knob.js';
import { Keyboard } from '../ui/Keyboard.js';
import { PitchWheel, ModWheel } from '../ui/Wheel.js';
import { Sub37Engine } from './engine/Sub37Engine.js';
import { MidiManager, midiNoteName } from './engine/MidiManager.js';
import { SUB37_PRESETS } from './data/sub37Presets.js';
import { PresetStore } from './shared/presetStore.js';
import { consumeCommunityInstrumentPreset, createCommunityShareButton, clearCommunitySource } from './shared/communityPreset.js';

const KEY_TO_NOTE = { a: 'C3', w: 'C#3', s: 'D3', e: 'D#3', d: 'E3', f: 'F3', t: 'F#3', g: 'G3', y: 'G#3', h: 'A3', u: 'A#3', j: 'B3', k: 'C4', o: 'C#4', l: 'D4', p: 'D#4', ';': 'E4', "'": 'F4' };
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

function validateCommunitySub37(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)
    || !['osc1Shape','osc2Shape','osc1Level','osc2Level','cutoff','resonance','filterEnv','ampEnv','mod1','mod2'].every((key) => key in data)
    || !data.filterEnv || !data.ampEnv || !data.mod1 || !data.mod2) {
    throw new Error('This is not a complete Sub 37 program.');
  }
  return JSON.parse(JSON.stringify(data));
}

const USER_PREFIX = 'u:';

class Sub37 {
  constructor() {
    this.userStore = new PresetStore({ key: 'overture.sub37.programs', validate: validateCommunitySub37 });
    this.userProgramId = null;
    this.engine = new Sub37Engine();
    this.knobs = {};
    this.buttons = {};
    this.currentPreset = 0;
    this.activeKeys = new Set();
    this._modKeyDirection = 0;
    this._modRampRAF = null;
    this.arp = { on: false, latch: false, sync: false, pattern: 'UP', range: 0, rate: 120, index: 0, notes: [] };
    this.sequence = Array.from({ length: 64 }, () => ({ note: null, tie: false, rest: true, mod: 0 }));
    this.seq = { playing: false, recording: false, page: 0, selected: 0, index: 0, timer: null };
    this.pendingMidiNotes = new Map();
    this.midiHeld = new Set();
    this._midiClockTicks = 0;
    this._midiClockLast = 0;
    this._midiStepMs = 0;
    this._cutoffMsb = null;
    this._build();
    this.communityPreset = consumeCommunityInstrumentPreset('sub-37', validateCommunitySub37);
    this._bindPower();
    this._bindComputerKeyboard();
    this._bindMidi();
  }

  // -------------------------------------------------------------------
  // MIDI (Sub 37 User's Manual, "MIDI Operations" and CC table)
  // -------------------------------------------------------------------

  _bindMidi() {
    this.midi = new MidiManager({
      onNoteOn: (note, velocity) => this._midiNoteOn(note, velocity),
      onNoteOff: (note) => this._midiNoteOff(note),
      onPitchBend: (_range, value) => this.pitchWheel.setExternalValue(value),
      onModWheel: (value) => this.modWheel.setExternalValue(value),
      onSustain: (down) => { if (this.engine.started) this.engine.setSustain(down); },
      onVolume: (value) => this.knobs.volume?.setValue(value),
      onProgramChange: (program, _channel, bank) => this._applyPreset((bank.lsb >= 1 ? 128 : 0) + program),
      onAllNotesOff: () => this._midiAllNotesOff(),
      onResetControllers: () => {
        this.pitchWheel.setExternalValue(0);
        this.modWheel.setExternalValue(0);
        if (this.engine.started) this.engine.setSustain(false);
      },
      onControlChange: (cc, value) => this._midiControl(cc, value),
      onClock: () => this._midiClock(),
      onStart: () => { this._midiClockTicks = 0; this.arp.index = 0; this.seq.index = 0; },
      onContinue: () => { this._midiClockTicks = 0; },
      onStop: () => { if (this.arp.sync && this.engine.started) this.engine.allNotesOff(); },
      onConnectionChange: (connected, name) => this._showMessage(connected ? `MIDI: ${name}`.slice(0, 22).toUpperCase() : 'MIDI DISCONNECTED'),
    });
    this.midi.init();
  }

  _midiNoteOn(note, velocity) {
    const name = midiNoteName(note);
    this.midiHeld.add(name);
    if (!this.engine.started) {
      this.pendingMidiNotes.set(name, velocity);
      this.keyboard.setKeyActive(name, true);
      return;
    }
    this._noteOn(name, velocity);
  }

  _midiNoteOff(note) {
    const name = midiNoteName(note);
    this.midiHeld.delete(name);
    if (this.pendingMidiNotes.delete(name)) this.keyboard.setKeyActive(name, false);
    this._noteOff(name);
  }

  _midiAllNotesOff() {
    this.pendingMidiNotes.clear();
    this.midiHeld.clear();
    this.arp.notes = [];
    this.keyboard.el.querySelectorAll('.oi-key.active').forEach((key) => key.classList.remove('active'));
    if (this.engine.started) this.engine.allNotesOff();
  }

  /** MIDI clock drives the arpeggiator/sequencer when ARP SYNC is lit (24 PPQN, eighth-note steps). */
  _midiClock() {
    const now = performance.now();
    if (this._midiClockLast) {
      const step = (now - this._midiClockLast) * 12;
      if (step > 0 && step < 4000) this._midiStepMs = this._midiStepMs ? this._midiStepMs * 0.8 + step * 0.2 : step;
    }
    this._midiClockLast = now;
    if (!this.arp.sync || !this.engine.started || (!this.arp.on && !this.seq.playing)) return;
    if (this._midiClockTicks % 12 === 0) this._clock();
    this._midiClockTicks += 1;
  }

  _stepMs() {
    return this.arp.sync && this._midiStepMs ? this._midiStepMs : 60000 / Math.max(2, this.arp.rate) / 2;
  }

  /** Sub 37 CC map (User's Manual pp. 53-55), applied to the controls this emulation exposes. */
  _midiControl(cc, value) {
    const n = value / 127;
    const set = (key, v) => this.knobs[key]?.setValue(v);
    const time = (x) => 10 * Math.pow(x, 3); // matches the 0..10 s envelope knobs' musical spread
    const bipolar = (span) => (value === 64 ? 0 : value < 64 ? -span * (64 - value) / 64 : span * (value - 64) / 63);
    const toggle = (button) => button?.setValue(value >= 64);
    const octave = (selector) => selector?.setValue(String([16, 8, 4, 2][Math.min(3, Math.floor(value / 32))]));
    switch (cc) {
      case 3: set('lfo0Rate', 0.05 * Math.pow(2000, n)); break;
      case 5: set('glide', n * 5); break;
      case 8: set('lfo1Rate', 0.05 * Math.pow(2000, n)); break;
      case 9: set('osc0Wave', n); break;
      case 12: set('osc1Tune', bipolar(7)); break;
      case 13: set('osc1Fine', bipolar(100)); break;
      case 14: set('osc1Wave', n); break;
      case 18: set('drive', n); break;
      case 19: this._cutoffMsb = value; set('cutoff', 20 * Math.pow(1000, n)); break;
      case 51: if (this._cutoffMsb !== null) set('cutoff', 20 * Math.pow(1000, ((this._cutoffMsb << 7) | value) / 16383)); break;
      case 21: set('resonance', n); break;
      case 22: set('keyTrack', n); break;
      case 23: set('filterattack', time(n)); break;
      case 24: set('filterdecay', time(n)); break;
      case 25: set('filtersustain', n); break;
      case 26: set('filterrelease', time(n)); break;
      case 27: set('filterEnv', bipolar(10000)); break;
      case 28: set('ampattack', time(n)); break;
      case 29: set('ampdecay', time(n)); break;
      case 30: set('ampsustain', n); break;
      case 31: set('amprelease', time(n)); break;
      case 65: toggle(this.buttons.glide); break;
      case 69: toggle(this.buttons.arpLatch); break;
      case 73: toggle(this.buttons.arpOn); break;
      case 74: octave(this.osc0Octave); break;
      case 75: octave(this.osc1Octave); break;
      case 77: toggle(this.buttons.sync); break;
      case 94: toggle(this.buttons.legato); break;
      case 103: set('filterdelay', time(n)); break;
      case 104: set('ampdelay', time(n)); break;
      case 105: set('filterhold', time(n)); break;
      case 106: set('amphold', time(n)); break;
      case 107: set('bendRange', Math.min(12, value)); break;
      case 109: this.slopeSelect?.setValue(String([6, 12, 18, 24][Math.min(3, Math.floor(value / 32))])); break;
      case 110: toggle(this.buttons.duo); break;
      case 114: set('osc0Level', n); break;
      case 115: set('sub', n); break;
      case 116: set('osc1Level', n); break;
      case 117: set('noise', n); break;
      case 118: set('feedback', n); break;
      default: break;
    }
  }

  _build() {
    const root = document.getElementById('sub37-root');
    const shell = document.createElement('main');
    shell.className = 'sub37-shell';
    shell.append(this._buildHeader(), this._buildPerformanceRow(), this._buildSoundRows(), this._buildSequencer(), this._buildKeybed(), this._buildFooter());
    root.appendChild(shell);
  }

  _buildHeader() {
    const header = document.createElement('header');
    header.className = 's37-header';
    header.innerHTML = `<img class="s37-moog" src="/ui/Logos/Moog_Music_logo.png" alt="Overture"><div class="s37-model"><b>SUB 37</b><span>BOB MOOG TRIBUTE EDITION</span></div>`;
    const display = document.createElement('div');
    display.className = 's37-display';
    this.displayTop = document.createElement('div');
    this.displayBottom = document.createElement('div');
    this.displayTop.textContent = '1.01 RHYTHMIC 5TH';
    this.displayBottom.textContent = 'PRESET ACTIVE';
    display.append(this.displayTop, this.displayBottom);
    header.appendChild(display);
    return header;
  }

  _section(title, subtitle = '') {
    const section = document.createElement('section');
    section.className = 's37-section';
    const heading = document.createElement('h2'); heading.textContent = title;
    if (subtitle) { const sub = document.createElement('span'); sub.textContent = subtitle; heading.appendChild(sub); }
    const body = document.createElement('div'); body.className = 's37-section-body';
    section.append(heading, body);
    return { section, body };
  }

  _button(label, onClick, lit = false, className = '') {
    const button = document.createElement('button'); button.type = 'button'; button.className = `s37-button ${className}`; button.textContent = label; button.classList.toggle('lit', lit);
    button.addEventListener('click', () => onClick?.(button)); return button;
  }

  _toggle(label, initial, onChange) {
    let value = initial;
    const button = this._button(label, () => { value = !value; button.classList.toggle('lit', value); onChange(value); }, value);
    button.getValue = () => value;
    button.setValue = (next, silent = false) => { value = !!next; button.classList.toggle('lit', value); if (!silent) onChange(value); };
    return button;
  }

  _selector(label, values, value, onChange) {
    const wrap = document.createElement('label'); wrap.className = 's37-select-wrap';
    const caption = document.createElement('span'); caption.textContent = label;
    const select = document.createElement('select');
    values.forEach((item) => { const option = document.createElement('option'); option.value = item.value ?? item; option.textContent = item.label ?? item; select.appendChild(option); });
    select.value = value; select.addEventListener('change', () => onChange(select.value));
    wrap.append(caption, select);
    wrap.setValue = (next, silent = false) => { select.value = next; if (!silent) onChange(select.value); };
    return wrap;
  }

  _knob(parent, key, label, min, max, value, onChange, bipolar = false, formatValue) {
    const knob = new Knob({ label, min, max, value, defaultValue: value, bipolar, size: 48, formatValue: formatValue ?? ((v) => `${Math.round(v * 100) / 100}`), onChange });
    knob.el.classList.add('s37-knob'); this.knobs[key] = knob; parent.appendChild(knob.el); return knob;
  }

  _buildPerformanceRow() {
    const row = document.createElement('div'); row.className = 's37-row s37-performance';
    const program = this._section('PROGRAMMING');
    const bank = this._selector('BANK / PRESET', SUB37_PRESETS.map((preset) => ({ value: preset.id, label: `${preset.bank}.${String(preset.slot)}  ${preset.name}` })), 0, (value) => (value.startsWith(USER_PREFIX) ? this._applyUserProgram(value.slice(USER_PREFIX.length)) : this._applyPreset(Number(value))));
    this.presetSelect = bank; program.body.appendChild(bank);
    const presetNode = bank.querySelector('select');
    presetNode.dataset.overturePresetSelector = 'true';
    presetNode.getCommunityPresetSelection = () => {
      const saved = this.userStore.get(this.userProgramId);
      if (saved) return { kind: 'user', id: saved.id, value: USER_PREFIX + saved.id, name: saved.name };
      const preset = SUB37_PRESETS.find((item) => String(item.id) === String(presetNode.value));
      return preset ? { kind: 'factory', value: String(preset.id), index: SUB37_PRESETS.indexOf(preset), name: preset.name } : null;
    };
    presetNode.restoreCommunityPresetSelection = (selection) => {
      if (selection.kind === 'user') {
        const saved = this.userStore.get(selection.id) || this.userStore.items.find((item) => item.name === selection.name);
        if (!saved) return false;
        this.userProgramId = saved.id;
        this.currentPreset = clamp(Number(saved.data.id) || 0, 0, SUB37_PRESETS.length - 1);
        presetNode.value = USER_PREFIX + saved.id;
        return true;
      }
      const preset = SUB37_PRESETS.find((item, index) =>
        String(item.id) === String(selection.value)
        || (selection.name && item.name === selection.name)
        || (Number.isInteger(selection.index) && index === selection.index && (!selection.name || item.name === selection.name)));
      if (!preset) return false;
      this.userProgramId = null;
      presetNode.value = String(preset.id);
      this.currentPreset = SUB37_PRESETS.indexOf(preset);
      return true;
    };
    const programButtons = document.createElement('div'); programButtons.className = 's37-button-grid';
    programButtons.append(this._button('PRESET', () => this._showMessage('PRESET MODE')), this._button('PANEL', () => this._showMessage('PANEL MODE')), this._button('SAVE', () => this._savePatch()), this._button('INIT', () => this._initPatch())); program.body.appendChild(programButtons);
    this.deleteButton = this._button('DELETE', () => this._deletePatch()); this.deleteButton.hidden = true; programButtons.appendChild(this.deleteButton);
    this._renderUserPrograms();
    createCommunityShareButton(program.body, {
      instrumentId: 'sub-37', className: 's37-button',
      getData: () => this._captureCommunityPatch(),
      getAudioOutput: () => this.engine.limiter,
       getAudioOutput: () => this.engine.limiter,
       getTitle: () => 'Sub 37 program',
    });

    const arp = this._section('ARPEGGIATOR'); const arpButtons = document.createElement('div'); arpButtons.className = 's37-button-grid';
    this.buttons.arpOn = this._toggle('ON', false, (on) => { this.arp.on = on; this._refreshClock(); });
    this.buttons.arpLatch = this._toggle('LATCH', false, (on) => { this.arp.latch = on; });
    this.buttons.arpSync = this._toggle('SYNC', false, (on) => { this.arp.sync = on; this._midiClockTicks = 0; this._showMessage(on ? 'ARP MIDI SYNC' : 'ARP INTERNAL'); this._refreshClock(); });
    arpButtons.append(this.buttons.arpOn, this.buttons.arpLatch, this.buttons.arpSync);
    this.arpPattern = this._selector('PATTERN', ['UP', 'DWN', 'ORDR', 'RND', 'SEQ'], 'UP', (pattern) => { this.arp.pattern = pattern; this._refreshClock(); });
    arp.body.append(arpButtons, this.arpPattern);
    const arpKnobs = document.createElement('div'); arpKnobs.className = 's37-knob-row';
    this._knob(arpKnobs, 'arpRate', 'RATE BPM', 2, 280, 120, (v) => { this.arp.rate = v; this._refreshClock(); });
    this._knob(arpKnobs, 'arpRange', 'RANGE', -2, 2, 0, (v) => { this.arp.range = Math.round(v); }, true, (v) => `${Math.round(v)} OCT`);
    arp.body.appendChild(arpKnobs);

    const glide = this._section('GLIDE'); const glideButtons = document.createElement('div'); glideButtons.className = 's37-button-grid';
    this.buttons.glide = this._toggle('ON', true, (on) => this.engine.setGlide(on)); this.buttons.legato = this._toggle('LEGATO', true, (on) => { this.engine.legato = on; });
    glideButtons.append(this.buttons.glide, this.buttons.legato); const glideKnobs = document.createElement('div'); glideKnobs.className = 's37-knob-row';
    this._knob(glideKnobs, 'glide', 'TIME', 0, 5, 0.12, (v) => this.engine.setGlide(undefined, v), false, (v) => `${v.toFixed(2)}s`);
    this._knob(glideKnobs, 'fine', 'FINE TUNE', -100, 100, 0, (v) => this.engine.setFineTune(v), true, (v) => `${v.toFixed(0)} ct`);
    glide.body.append(glideButtons, glideKnobs); row.append(program.section, arp.section, glide.section); return row;
  }

  _modSection(index) {
    const part = this._section(`MOD ${index + 1}`, 'ASSIGNABLE BUS'); const state = this.engine.modBusses[index];
    const sync = () => this.engine.setModulation(index, { source: this.modSelectors[index].source.querySelector('select').value, destination: this.modSelectors[index].destination.querySelector('select').value, amount: this.knobs[`mod${index}Amount`].value });
    const source = this._selector('SOURCE', ['LFO 1', 'LFO 2', 'FILTER EG', 'AMP EG', 'OSC 2'], state.source, sync);
    const destination = this._selector('DESTINATION', ['PITCH', 'FILTER', 'WAVE', 'OSC 2', 'AMP'], state.destination, sync);
    this.modSelectors ??= []; this.modSelectors[index] = { source, destination };
    const row = document.createElement('div'); row.className = 's37-knob-row'; this._knob(row, `mod${index}Amount`, 'AMOUNT', 0, 1, state.amount, sync, false, (v) => `${Math.round(v * 100)}%`);
    const lfoRate = document.createElement('div'); lfoRate.className = 's37-knob-row'; this._knob(lfoRate, `lfo${index}Rate`, `LFO ${index + 1} RATE`, 0.05, 100, index ? 0.35 : 4.5, (v) => this.engine.setLFO(index, { rate: v }), false, (v) => `${v.toFixed(2)} Hz`);
    const wave = this._selector('WAVE', [{ value: 'triangle', label: 'TRI' }, { value: 'square', label: 'SQR' }, { value: 'saw', label: 'SAW' }, { value: 'reverseSaw', label: 'RAMP' }, { value: 'sh', label: 'S&H' }], 'triangle', (value) => this.engine.setLFO(index, { waveform: value }));
    this.lfoWaveSelectors ??= []; this.lfoWaveSelectors[index] = wave;
    part.body.append(source, destination, row, wave, lfoRate); return part.section;
  }

  _buildSoundRows() {
    const all = document.createElement('div'); all.className = 's37-sound-area';
    const mods = document.createElement('div'); mods.className = 's37-row s37-mod-row'; mods.append(this._modSection(0), this._modSection(1));
    const oscillatorRow = document.createElement('div'); oscillatorRow.className = 's37-row s37-osc-row'; oscillatorRow.append(this._oscSection(0), this._oscSection(1), this._mixerSection(), this._filterSection());
    const envRow = document.createElement('div'); envRow.className = 's37-row s37-env-row'; envRow.append(this._envelopeSection('filter', 'FILTER ENVELOPE'), this._envelopeSection('amp', 'AMPLIFIER ENVELOPE'), this._outputSection());
    all.append(mods, oscillatorRow, envRow); return all;
  }

  _oscSection(index) {
    const section = this._section(`OSCILLATOR ${index + 1}`); const row = document.createElement('div'); row.className = 's37-knob-row';
    this._knob(row, `osc${index}Wave`, 'WAVE', 0, 1, 0.42, (v) => { this.engine.setOscillator(index, { shape: v }); this._showMessage(`OSC ${index + 1} ${this._waveType(v)}`); }, false, (v) => ['TRI', 'SAW', 'SQR', 'PULSE'][Math.min(3, Math.floor(v * 4))]);
    this._knob(row, `osc${index}Level`, 'LEVEL', 0, 1, index ? 0.68 : 0.82, (v) => this.engine.setOscillator(index, { level: v }), false, (v) => `${Math.round(v * 100)}%`);
    this._knob(row, `osc${index}Tune`, 'FREQUENCY', -7, 7, 0, (v) => this.engine.setOscillator(index, { semitones: Math.round(v) }), true, (v) => `${Math.round(v)} st`);
    this._knob(row, `osc${index}Fine`, 'FINE TUNE', -100, 100, 0, (v) => this.engine.setOscillator(index, { fineCents: v }), true, (v) => `${v > 0 ? '+' : ''}${v.toFixed(0)} ct`);
    const octave = this._selector('OCTAVE', ['16', '8', '4', '2'], '8', (value) => this.engine.setOscillator(index, { octave: Number(value) })); this[`osc${index}Octave`] = octave;
    const controls = document.createElement('div'); controls.className = 's37-osc-controls'; controls.appendChild(octave);
    if (index === 1) { this.buttons.sync = this._toggle('OSC 1-2 SYNC', false, (on) => this.engine.voice?.setOsc2SyncEnabled(on)); controls.appendChild(this.buttons.sync); }
    section.body.append(row, controls);
    return section.section;
  }

  _mixerSection() {
    const section = this._section('MIXER'); const row = document.createElement('div'); row.className = 's37-knob-row s37-knob-row--wide';
    this._knob(row, 'sub', 'SUB OSC', 0, 1, 0.22, (v) => this.engine.setMixer({ sub: v }), false, (v) => `${Math.round(v * 100)}%`);
    this._knob(row, 'noise', 'NOISE', 0, 1, 0.03, (v) => this.engine.setMixer({ noise: v }), false, (v) => `${Math.round(v * 100)}%`);
    this._knob(row, 'feedback', 'FDBK / EXT IN', 0, 1, 0, (v) => this.engine.setMixer({ feedback: v }), false, (v) => `${Math.round(v * 100)}%`); section.body.appendChild(row); return section.section;
  }

  _filterSection() {
    const section = this._section('FILTER', 'MOOG LADDER'); const row = document.createElement('div'); row.className = 's37-knob-row s37-knob-row--wide';
    this._knob(row, 'cutoff', 'CUTOFF', 20, 20000, 3200, (v) => this.engine.setFilter({ cutoff: v }), false, (v) => `${Math.round(v)} Hz`);
    this._knob(row, 'resonance', 'RESONANCE', 0, 1, 0.25, (v) => this.engine.setFilter({ resonance: v }), false, (v) => `${Math.round(v * 100)}%`);
    this._knob(row, 'drive', 'MULTIDRIVE', 0, 1, 0.12, (v) => this.engine.setFilter({ drive: v }), false, (v) => `${Math.round(v * 100)}%`);
    this._knob(row, 'filterEnv', 'FILTER EG', -10000, 10000, 3000, (v) => this.engine.setFilter({ envAmount: v }), true, (v) => `${Math.round(v)} Hz`);
    this._knob(row, 'keyTrack', 'KB CTRL', 0, 1, 0.5, (v) => this.engine.setFilter({ keyTrack: v }), false, (v) => `${Math.round(v * 100)}%`);
    this.slopeSelect = this._selector('SLOPE', ['6', '12', '18', '24'], '24', (value) => this.engine.setFilter({ slope: Number(value) }));
    section.body.append(row, this.slopeSelect); return section.section;
  }

  _envelopeSection(which, title) {
    const section = this._section(title, 'DAHDSR'); const row = document.createElement('div'); row.className = 's37-knob-row s37-env-knobs';
    const defaults = which === 'filter' ? [0, 0.004, 0, 0.32, 0.28, 0.34] : [0, 0.004, 0, 0.26, 0.72, 0.3];
    const keys = ['delay', 'attack', 'hold', 'decay', 'sustain', 'release']; const labels = ['DELAY', 'ATTACK', 'HOLD', 'DECAY', 'SUSTAIN', 'RELEASE'];
    keys.forEach((key, index) => this._knob(row, `${which}${key}`, labels[index], 0, key === 'sustain' ? 1 : 10, defaults[index], (v) => this.engine.setEnvelope(which, { [key]: v }), key === 'sustain', (v) => key === 'sustain' ? `${Math.round(v * 100)}%` : `${v.toFixed(2)}s`));
    const loop = this._toggle('LOOP', false, (on) => this.engine.setEnvelope(which, { loop: on })); this.buttons[`${which}Loop`] = loop; section.body.append(row, loop); return section.section;
  }

  _outputSection() {
    const section = this._section('OUTPUT'); const row = document.createElement('div'); row.className = 's37-knob-row';
    this._knob(row, 'volume', 'MASTER VOLUME', 0, 1, 0.24, (v) => this.engine.setMasterVolume(v), false, (v) => `${Math.round(v * 100)}%`);
    this._knob(row, 'bendRange', 'PITCH BEND', 0, 12, 2, (v) => this.engine.setPitchBendRange(Math.round(v)), false, (v) => `±${Math.round(v)} st`);
    this.buttons.duo = this._toggle('DUO MODE', false, (on) => this.engine.setDuoMode(on)); section.body.append(row, this.buttons.duo); return section.section;
  }

  _buildSequencer() {
    const section = document.createElement('section'); section.className = 's37-sequencer'; const head = document.createElement('div'); head.className = 's37-seq-head'; head.innerHTML = '<strong>64-STEP SEQUENCER</strong><span>REST / TIE / STEP MOD</span>';
    const controls = document.createElement('div'); controls.className = 's37-button-grid';
    this.buttons.seqPlay = this._toggle('PLAY', false, (on) => { this.seq.playing = on; this.arp.on = false; this.buttons.arpOn.setValue(false, true); this._refreshClock(); });
    this.buttons.seqRecord = this._toggle('REC', false, (on) => { this.seq.recording = on; this._showMessage(on ? 'STEP RECORD' : 'STEP RECORD OFF'); });
    controls.append(this.buttons.seqPlay, this.buttons.seqRecord, this._button('REST', () => this._setSeqFlag('rest')), this._button('TIE', () => this._setSeqFlag('tie')), this._button('CLEAR', () => this._clearSequence()));
    this.seqPage = this._selector('PAGE', ['1', '2', '3', '4'], '1', (page) => { this.seq.page = Number(page) - 1; this._renderSequence(); }); controls.appendChild(this.seqPage);
    this.stepGrid = document.createElement('div'); this.stepGrid.className = 's37-step-grid';
    Array.from({ length: 16 }, (_, localIndex) => { const button = this._button(String(localIndex + 1), () => { this.seq.selected = this.seq.page * 16 + localIndex; this._renderSequence(); }, false, 's37-step'); this.stepGrid.appendChild(button); });
    section.append(head, controls, this.stepGrid); this._renderSequence(); return section;
  }

  _buildKeybed() {
    const lower = document.createElement('section'); lower.className = 's37-keybed'; const wheels = document.createElement('div'); wheels.className = 's37-wheels';
    this.pitchWheel = new PitchWheel({
      onChange: (value) => {
        this.engine.setPitchBend(value);
        this.pitchWheel?.el.classList.toggle('has-value', Math.abs(value) > 0.025);
      },
    });
    this.modWheel = new ModWheel({
      onChange: (value) => {
        this.engine.setModWheel(value);
        this.modWheel?.el.classList.toggle('has-value', value > 0.025);
      },
    });
    wheels.append(this.pitchWheel.el, this.modWheel.el);
    const keyboardWrap = document.createElement('div'); keyboardWrap.className = 's37-keyboard-wrap'; this.keyboard = new Keyboard({ startOctave: 2, octaves: 3, onNoteOn: (note, velocity) => this._noteOn(note, velocity), onNoteOff: (note) => this._noteOff(note) }); keyboardWrap.appendChild(this.keyboard.el);
    const octave = document.createElement('div'); octave.className = 's37-octave'; this.octaveReadout = document.createElement('span'); octave.append(this._button('KB OCT -', () => this._setOctave(this.engine.octaveShift - 1)), this.octaveReadout, this._button('KB OCT +', () => this._setOctave(this.engine.octaveShift + 1))); this._renderOctave();
    lower.append(wheels, keyboardWrap, octave); return lower;
  }

  _buildFooter() { const footer = document.createElement('footer'); footer.className = 's37-footer'; footer.textContent = '37-KEY VELOCITY + AFTERTOUCH • TWO-NOTE PARAPHONIC ANALOG SYNTHESIZER • WEB MIDI READY'; return footer; }

  _bindPower() {
    const power = document.getElementById('sub37-power');
    power.addEventListener('click', async () => {
      await this.engine.start();
      if (this.communityPreset) {
        this._applyPatch(this.communityPreset.data);
        this.displayTop.textContent = `COMMUNITY · ${this.communityPreset.title}`.slice(0, 22);
        this.displayBottom.textContent = 'COMMUNITY PRESET';
        this.communityPreset = null;
      } else if (this.userProgramId) this._applyUserProgram(this.userProgramId);
      else this._applyPreset(this.currentPreset);
      power.classList.add('sub37-power-off');
      this._showMessage('AUDIO READY');
      // Sound any MIDI keys that are still held from before power-on.
      this.pendingMidiNotes.forEach((velocity, note) => this._noteOn(note, velocity));
      this.pendingMidiNotes.clear();
    }, { once: true });
  }

  _applyPreset(index) {
    clearCommunitySource();
    this.communityPreset = null;
    this.userProgramId = null;
    const preset = SUB37_PRESETS[clamp(index, 0, SUB37_PRESETS.length - 1)];
    this.currentPreset = preset.id;
    this.presetSelect?.setValue(String(preset.id), true);
    this.deleteButton.hidden = true;
    this._applyPatch(preset);
  }

  _applyUserProgram(id) {
    const saved = this.userStore.get(id);
    if (!saved) { this._applyPreset(this.currentPreset); return; }
    clearCommunitySource();
    this.communityPreset = null;
    this.userProgramId = saved.id;
    this.currentPreset = clamp(Number(saved.data.id) || 0, 0, SUB37_PRESETS.length - 1);
    this.presetSelect.setValue(USER_PREFIX + saved.id, true);
    this.deleteButton.hidden = false;
    this._applyPatch({ ...saved.data, name: saved.name, bank: undefined, slot: undefined, initialized: false });
  }

  _renderUserPrograms() {
    const select = this.presetSelect.querySelector('select');
    select.querySelector('optgroup')?.remove();
    if (this.userStore.items.length) {
      const group = document.createElement('optgroup');
      group.label = 'SAVED PROGRAMS';
      this.userStore.items.forEach((item) => {
        const option = document.createElement('option'); option.value = USER_PREFIX + item.id; option.textContent = item.name; group.appendChild(option);
      });
      select.prepend(group);
    }
    select.value = this.userProgramId ? USER_PREFIX + this.userProgramId : String(this.currentPreset);
  }

  _applyPatch(preset) {
    const set = (key, value) => this.knobs[key]?.setValue(value, true);
    set('osc0Wave', preset.osc1Shape); set('osc1Wave', preset.osc2Shape); set('osc0Level', preset.osc1Level); set('osc1Level', preset.osc2Level); set('osc0Tune', preset.osc1Semitones ?? 0); set('osc1Tune', preset.osc2Semitones); set('osc0Fine', preset.osc1FineCents ?? 0); set('osc1Fine', preset.osc2FineCents ?? 0); set('sub', preset.subLevel); set('noise', preset.noiseLevel); set('cutoff', preset.cutoff); set('resonance', preset.resonance); set('drive', preset.drive); set('keyTrack', preset.keyTrack); set('filterEnv', preset.filterEnvAmount); set('lfo0Rate', preset.lfo1Rate); set('lfo1Rate', preset.lfo2Rate); set('mod0Amount', preset.mod1.amount); set('mod1Amount', preset.mod2.amount);
    ['filter', 'amp'].forEach((which) => ['delay', 'attack', 'hold', 'decay', 'sustain', 'release'].forEach((key) => set(`${which}${key}`, preset[`${which}Env`][key])));
    this.modSelectors?.[0]?.source.setValue(preset.mod1.source, true); this.modSelectors?.[0]?.destination.setValue(preset.mod1.destination, true); this.modSelectors?.[1]?.source.setValue(preset.mod2.source, true); this.modSelectors?.[1]?.destination.setValue(preset.mod2.destination, true); this.buttons.duo.setValue(preset.duo, true); this.buttons.sync.setValue(preset.sync, true);
    this.engine.setOscillator(0, { shape: preset.osc1Shape, level: preset.osc1Level, semitones: preset.osc1Semitones ?? 0, fineCents: preset.osc1FineCents ?? 0 }); this.engine.setOscillator(1, { shape: preset.osc2Shape, level: preset.osc2Level, semitones: preset.osc2Semitones, fineCents: preset.osc2FineCents ?? 0 }); this.engine.setMixer({ sub: preset.subLevel, noise: preset.noiseLevel }); this.engine.setFilter({ cutoff: preset.cutoff, resonance: preset.resonance, drive: preset.drive, keyTrack: preset.keyTrack, envAmount: preset.filterEnvAmount }); this.engine.setEnvelope('filter', preset.filterEnv); this.engine.setEnvelope('amp', preset.ampEnv); this.engine.setLFO(0, { rate: preset.lfo1Rate, waveform: preset.lfo1Wave }); this.engine.setLFO(1, { rate: preset.lfo2Rate }); this.engine.setModulation(0, preset.mod1); this.engine.setModulation(1, preset.mod2); this.engine.setDuoMode(preset.duo); this.engine.voice?.setOsc2SyncEnabled(preset.sync);
    // Factory programs carry no values for these, so they return to panel defaults
    // instead of keeping whatever the previously loaded program left behind.
    const extra = { osc1Octave: 8, osc2Octave: 8, fineTune: 0, filterSlope: 24, feedback: 0, filterLoop: false, ampLoop: false,
      lfoWaves: [preset.lfo1Wave || 'triangle', 'triangle'], ...preset.communityState };
    if (extra.osc1Octave !== undefined) { this.osc0Octave?.setValue(String(extra.osc1Octave), true); this.engine.setOscillator(0, { octave: Number(extra.osc1Octave) }); }
    if (extra.osc2Octave !== undefined) { this.osc1Octave?.setValue(String(extra.osc2Octave), true); this.engine.setOscillator(1, { octave: Number(extra.osc2Octave) }); }
    if (extra.fineTune !== undefined) { this.knobs.fine?.setValue(extra.fineTune, true); this.engine.setFineTune(extra.fineTune); }
    if (extra.glideTime !== undefined) { this.knobs.glide?.setValue(extra.glideTime, true); this.engine.setGlide(undefined, extra.glideTime); }
    if (extra.glideEnabled !== undefined) this.buttons.glide?.setValue(extra.glideEnabled, true), this.engine.setGlide(extra.glideEnabled);
    if (extra.legato !== undefined) this.buttons.legato?.setValue(extra.legato, true), this.engine.legato = !!extra.legato;
    if (extra.bendRange !== undefined) { this.knobs.bendRange?.setValue(extra.bendRange, true); this.engine.setPitchBendRange(extra.bendRange); }
    if (extra.masterVolume !== undefined) { this.knobs.volume?.setValue(extra.masterVolume, true); this.engine.setMasterVolume(extra.masterVolume); }
    if (extra.filterSlope !== undefined) this.slopeSelect?.setValue(String(extra.filterSlope), true), this.engine.setFilter({ slope: Number(extra.filterSlope) });
    this.knobs.feedback?.setValue(extra.feedback, true);
    // Feedback is applied on top of the program's drive, so only when it is up.
    if (extra.feedback > 0) this.engine.setMixer({ feedback: extra.feedback });
    ['filter', 'amp'].forEach((which) => {
      const loop = !!extra[`${which}Loop`];
      this.buttons[`${which}Loop`]?.setValue(loop, true);
      this.engine.setEnvelope(which, { loop });
    });
    if (Array.isArray(extra.lfoWaves)) extra.lfoWaves.forEach((wave, i) => {
      this.lfoWaveSelectors?.[i]?.setValue(wave, true);
      this.engine.setLFO(i, { waveform: wave });
    });
    if (extra.arp) {
      this.arp = { ...this.arp, ...extra.arp, notes: [] };
      this.buttons.arpOn?.setValue(!!this.arp.on, true);
      this.buttons.arpLatch?.setValue(!!this.arp.latch, true);
      this.buttons.arpSync?.setValue(!!this.arp.sync, true);
      this.arpPattern?.setValue(this.arp.pattern, true);
      this.knobs.arpRate?.setValue(this.arp.rate, true);
      this.knobs.arpRange?.setValue(this.arp.range, true);
    }
    if (Array.isArray(extra.sequence) && extra.sequence.length === 64) {
      this.sequence = extra.sequence.map((step) => ({ note: step.note ?? null, tie: !!step.tie, rest: !!step.rest, mod: Number(step.mod) || 0 }));
      this.seq.playing = false; this.seq.recording = false;
      this.buttons.seqPlay?.setValue(false, true); this.buttons.seqRecord?.setValue(false, true);
      this._renderSequence();
    }
    this._refreshClock();
    this.displayTop.textContent = preset.bank !== undefined && preset.slot !== undefined
      ? `${preset.bank}.${String(preset.slot)} ${preset.name || 'COMMUNITY'}`.slice(0, 22)
      : String(preset.name || 'COMMUNITY PRESET').slice(0, 22);
    this.displayBottom.textContent = preset.initialized ? 'INIT PRESET' : 'PRESET ACTIVE';
  }

  _captureCommunityPatch() {
    const base = SUB37_PRESETS[this.currentPreset] || SUB37_PRESETS[0];
    const value = (key, fallback) => Number.isFinite(Number(this.knobs[key]?.value)) ? Number(this.knobs[key].value) : fallback;
    const selected = (control, fallback) => control?.querySelector('select')?.value ?? fallback;
    const patch = JSON.parse(JSON.stringify(base));
    patch.osc1Shape = value('osc0Wave', patch.osc1Shape);
    patch.osc2Shape = value('osc1Wave', patch.osc2Shape);
    patch.osc1Level = value('osc0Level', patch.osc1Level);
    patch.osc2Level = value('osc1Level', patch.osc2Level);
    patch.osc1Semitones = value('osc0Tune', patch.osc1Semitones ?? 0);
    patch.osc2Semitones = value('osc1Tune', patch.osc2Semitones ?? 0);
    patch.osc1FineCents = value('osc0Fine', patch.osc1FineCents ?? 0);
    patch.osc2FineCents = value('osc1Fine', patch.osc2FineCents ?? 0);
    patch.subLevel = value('sub', patch.subLevel);
    patch.noiseLevel = value('noise', patch.noiseLevel);
    patch.cutoff = value('cutoff', patch.cutoff);
    patch.resonance = value('resonance', patch.resonance);
    patch.drive = value('drive', patch.drive);
    patch.keyTrack = value('keyTrack', patch.keyTrack);
    patch.filterEnvAmount = value('filterEnv', patch.filterEnvAmount);
    patch.filterEnv = Object.fromEntries(['delay','attack','hold','decay','sustain','release'].map((key) => [key, value('filter'+key, patch.filterEnv[key])]));
    patch.ampEnv = Object.fromEntries(['delay','attack','hold','decay','sustain','release'].map((key) => [key, value('amp'+key, patch.ampEnv[key])]));
    patch.lfo1Rate = value('lfo0Rate', patch.lfo1Rate);
    patch.lfo2Rate = value('lfo1Rate', patch.lfo2Rate);
    patch.mod1 = { source: selected(this.modSelectors?.[0]?.source, patch.mod1.source), destination: selected(this.modSelectors?.[0]?.destination, patch.mod1.destination), amount: value('mod0Amount', patch.mod1.amount) };
    patch.mod2 = { source: selected(this.modSelectors?.[1]?.source, patch.mod2.source), destination: selected(this.modSelectors?.[1]?.destination, patch.mod2.destination), amount: value('mod1Amount', patch.mod2.amount) };
    patch.duo = !!this.buttons.duo?.getValue?.();
    patch.sync = !!this.buttons.sync?.getValue?.();
    patch.communityState = {
      osc1Octave: Number(selected(this.osc0Octave, 8)), osc2Octave: Number(selected(this.osc1Octave, 8)),
      fineTune: value('fine', 0), glideTime: value('glide', .12), glideEnabled: !!this.buttons.glide?.getValue?.(),
      legato: !!this.buttons.legato?.getValue?.(), bendRange: value('bendRange', 2), masterVolume: value('volume', .24),
      filterSlope: Number(selected(this.slopeSelect, 24)), lfoWaves: (this.lfoWaveSelectors || []).map((control) => selected(control, 'triangle')),
      feedback: value('feedback', 0), filterLoop: !!this.buttons.filterLoop?.getValue?.(), ampLoop: !!this.buttons.ampLoop?.getValue?.(),
      arp: { ...this.arp, notes: [] }, sequence: this.sequence.map((step) => ({ ...step })),
    };
    const saved = this.userStore.get(this.userProgramId);
    if (saved) patch.name = saved.name;
    return validateCommunitySub37(patch);
  }

  _initPatch() { this._applyPreset(255); this._showMessage('PANEL INITIALIZED'); }
  /** Stores the whole panel, arpeggiator and sequence as a named program in this browser. */
  _savePatch() {
    const loaded = this.userStore.get(this.userProgramId);
    const entered = window.prompt('Save program as:', loaded?.name ?? 'My program');
    if (entered === null) return;
    const name = entered.trim().slice(0, 40);
    if (!name) { this._showMessage('NOT SAVED - NO NAME'); return; }
    this.userStore.items = this.userStore._load(); // pick up saves made in other tabs
    const existing = this.userStore.items.find((item) => item.name === name);
    if (existing && existing.id !== loaded?.id && !window.confirm(`Replace the saved program "${name}"?`)) return;
    let item;
    try { item = this.userStore.save(name, this._captureCommunityPatch(), existing?.id ?? null); }
    catch (error) { window.alert(error.message); this._showMessage('SAVE FAILED'); return; }
    // PresetStore ignores storage errors, so read back what actually reached the browser.
    const stored = this.userStore._load().find((entry) => entry.id === item.id);
    if (!stored || JSON.stringify(stored.data) !== JSON.stringify(item.data)) {
      this.userStore.items = this.userStore._load();
      this._renderUserPrograms();
      window.alert('This browser would not store the program. Its storage may be full or blocked.');
      this._showMessage('SAVE FAILED');
      return;
    }
    clearCommunitySource();
    this.userProgramId = item.id;
    this._renderUserPrograms();
    this.deleteButton.hidden = false;
    this.displayTop.textContent = item.name.slice(0, 22);
    this._showMessage('PROGRAM SAVED');
  }

  _deletePatch() {
    const saved = this.userStore.get(this.userProgramId);
    if (!saved || !window.confirm(`Delete the saved program "${saved.name}"? This cannot be undone.`)) return;
    this.userStore.items = this.userStore._load();
    this.userStore.remove(saved.id);
    this.userProgramId = null;
    this.deleteButton.hidden = true;
    this._renderUserPrograms();
    // The panel is left as it is, so the sound can still be saved again.
    this.displayTop.textContent = 'UNSAVED PROGRAM';
    this._showMessage('PROGRAM DELETED');
  }
  _showMessage(message) { this.displayBottom.textContent = message; clearTimeout(this.messageTimer); this.messageTimer = setTimeout(() => { const preset = this.userProgramId ? null : SUB37_PRESETS[this.currentPreset]; this.displayBottom.textContent = preset?.initialized ? 'INIT PRESET' : 'PANEL ACTIVE'; }, 1200); }
  _waveType(value) { return ['TRIANGLE', 'SAW', 'SQUARE', 'PULSE'][Math.min(3, Math.floor(value * 4))]; }
  _setOctave(value) { this.engine.setOctaveShift(value); this._renderOctave(); }
  _renderOctave() { const value = this.engine.octaveShift; this.octaveReadout.textContent = `KB OCT ${value > 0 ? '+' : ''}${value}`; }

  _noteOn(note, velocity = 0.86) { if (!this.engine.started) return; this.keyboard.setKeyActive(note, true); if (this.seq.recording) { Object.assign(this.sequence[this.seq.selected], { note, rest: false, tie: false }); this.seq.selected = (this.seq.selected + 1) % 64; this._renderSequence(); return; } if (this.arp.on) { if (!this.arp.notes.includes(note)) this.arp.notes.push(note); this._refreshClock(); return; } this.engine.noteOn(note, velocity); }
  _noteOff(note) { if (!this.engine.started) return; this.keyboard.setKeyActive(note, false); if (this.arp.on) { this.arp.notes = this.arp.notes.filter((item) => item !== note); if (!this.arp.latch && !this.arp.notes.length) this.engine.allNotesOff(); return; } this.engine.noteOff(note); }

  _refreshClock() { clearInterval(this.seq.timer); this.seq.timer = null; if (!this.engine.started || (!this.arp.on && !this.seq.playing)) return; if (this.arp.sync) return; /* MIDI clock drives steps */ const ms = clamp(60000 / Math.max(2, this.arp.rate) / 2, 28, 2000); this.seq.timer = setInterval(() => this._clock(), ms); this._clock(); }
  _clock() { if (this.seq.playing || this.arp.pattern === 'SEQ') this._playSequenceStep(); else this._playArpStep(); }
  _playArpStep() { if (!this.arp.notes.length) return; const notes = [...this.arp.notes].sort(); let index = this.arp.index++; if (this.arp.pattern === 'DWN') index = notes.length - 1 - (index % notes.length); else if (this.arp.pattern === 'RND') index = Math.floor(Math.random() * notes.length); else index %= notes.length; const note = notes[index]; this.engine.noteOn(note, 0.88); clearTimeout(this.arp.releaseTimer); this.arp.releaseTimer = setTimeout(() => this.engine.noteOff(note), clamp(this._stepMs() * 0.76, 16, 600)); }
  _playSequenceStep() { const index = this.seq.index++ % 64; const step = this.sequence[index]; this._renderSequence(index); if (step.rest || !step.note) { if (!step.tie) this.engine.allNotesOff(); return; } this.engine.noteOn(step.note, 0.88); if (!step.tie) { clearTimeout(this.seq.releaseTimer); this.seq.releaseTimer = setTimeout(() => this.engine.noteOff(step.note), clamp(this._stepMs() * 0.84, 18, 600)); } }
  _setSeqFlag(flag) { const step = this.sequence[this.seq.selected]; step[flag] = !step[flag]; if (flag === 'rest' && !step.rest) step.note ??= 'C3'; this._renderSequence(); }
  _clearSequence() { this.sequence.forEach((step) => Object.assign(step, { note: null, rest: true, tie: false, mod: 0 })); this._renderSequence(); this._showMessage('SEQUENCE CLEARED'); }
  _renderSequence(playingIndex = -1) { if (!this.stepGrid) return; [...this.stepGrid.children].forEach((button, local) => { const index = this.seq.page * 16 + local; const step = this.sequence[index]; button.classList.toggle('lit', !step.rest); button.classList.toggle('selected', index === this.seq.selected); button.classList.toggle('playing', index === playingIndex); button.title = step.rest ? `Step ${index + 1}: rest` : `Step ${index + 1}: ${step.note}${step.tie ? ' (tie)' : ''}`; }); }

  _bindComputerKeyboard() {
    window.addEventListener('keydown', (event) => {
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(event.target?.tagName)) return;
      const key = event.key.toLowerCase();
      if (key === 'tab') { event.preventDefault(); this.pitchWheel.setExternalValue(1); return; }
      if (event.key === 'Shift' && event.location === KeyboardEvent.DOM_KEY_LOCATION_LEFT) { this.pitchWheel.setExternalValue(-1); return; }
      if (key === 'arrowup' || key === 'arrowdown') {
        event.preventDefault();
        this._startModWheelRamp(key === 'arrowup' ? 1 : -1);
        return;
      }
      if (event.repeat) return;
      if (key === '-' || key === '_') { this._setOctave(this.engine.octaveShift - 1); return; }
      if (key === '=' || key === '+') { this._setOctave(this.engine.octaveShift + 1); return; }
      const note = KEY_TO_NOTE[key];
      if (note && !this.activeKeys.has(key)) { this.activeKeys.add(key); this._noteOn(note); }
    });
    window.addEventListener('keyup', (event) => {
      const key = event.key.toLowerCase();
      if (key === 'arrowup' || key === 'arrowdown') {
        if ((key === 'arrowup' && this._modKeyDirection === 1) || (key === 'arrowdown' && this._modKeyDirection === -1)) {
          this._stopModWheelRamp();
        }
        return;
      }
      if (key === 'tab' || (event.key === 'Shift' && event.location === KeyboardEvent.DOM_KEY_LOCATION_LEFT)) { this.pitchWheel.springReturnToCenter(); return; }
      const note = KEY_TO_NOTE[key];
      if (note && this.activeKeys.has(key)) { this.activeKeys.delete(key); this._noteOff(note); }
    });
    window.addEventListener('blur', () => { this.activeKeys.clear(); this.engine.allNotesOff(); this.pitchWheel.springReturnToCenter(); this._stopModWheelRamp(); });
  }

  _startModWheelRamp(direction) {
    this._modKeyDirection = direction;
    if (this._modRampRAF) return;
    let previous = performance.now();
    const step = (now) => {
      if (!this._modKeyDirection) { this._modRampRAF = null; return; }
      const elapsed = Math.min(0.05, Math.max(0, (now - previous) / 1000));
      previous = now;
      this.modWheel.setExternalValue(clamp(this.modWheel.value + this._modKeyDirection * elapsed * 1.4, 0, 1));
      this._modRampRAF = requestAnimationFrame(step);
    };
    this._modRampRAF = requestAnimationFrame(step);
  }

  _stopModWheelRamp() {
    this._modKeyDirection = 0;
    if (this._modRampRAF) cancelAnimationFrame(this._modRampRAF);
    this._modRampRAF = null;
  }
}

document.addEventListener('DOMContentLoaded', () => { const app = new Sub37(); window.__sub37App = app; });
