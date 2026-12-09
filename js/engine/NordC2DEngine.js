import { midiToFreq, noteNameToMidi } from './Voice.js';

const B3_PARTIAL_RATIOS = [0.5, 1.5, 1, 2, 3, 4, 5, 6, 8];
const B3_DRAWBAR_LEVELS = [0.095, 0.078, 0.064, 0.052, 0.042, 0.033, 0.025, 0.017, 0];
const DEFAULT_DRAWBARS = Array(9).fill(0);
const VX_PARTIAL_RATIOS = [0.5, 1, 2, 3, 4, 6, 8];
const TONEWHEEL_MIN_MIDI = 24;
const TONEWHEEL_MAX_MIDI = 114;

const FARF_REGISTERS = [
  { ratio: 0.5, type: 'triangle', filter: 'lowpass', cutoff: 1350, q: 0.65, level: 0.105 }, // Bass 16
  { ratio: 0.5, type: 'sawtooth', filter: 'lowpass', cutoff: 1850, q: 0.65, level: 0.10 }, // Strings 16
  { ratio: 1, type: 'triangle', filter: 'lowpass', cutoff: 2450, q: 0.7, level: 0.095 }, // Flute 8
  { ratio: 1, type: 'square', filter: 'bandpass', cutoff: 1150, q: 0.8, level: 0.09 }, // Oboe 8
  { ratio: 1, type: 'sawtooth', filter: 'bandpass', cutoff: 2250, q: 0.9, level: 0.09 }, // Trumpet 8
  { ratio: 1, type: 'sawtooth', filter: 'lowpass', cutoff: 3300, q: 0.65, level: 0.085 }, // Strings 8
  { ratio: 2, type: 'triangle', filter: 'bandpass', cutoff: 2850, q: 0.9, level: 0.082 }, // Flute 4
  { ratio: 2, type: 'sawtooth', filter: 'highpass', cutoff: 900, q: 0.7, level: 0.078 }, // Strings 4
  { ratio: 3, type: 'sawtooth', filter: 'highpass', cutoff: 1500, q: 0.75, level: 0.075 }, // Bright 2 2/3 voice
];

// Nord C2D stop order: Great 1-9, Swell 1-9, Pedal 1-3.
// Flue ranks use a restrained overtone series; reed ranks use a richer one.
const PIPE_RANKS = [
  { name: 'Principal 8', ratio: 1, level: 0.060, harmonics: [[1, 1], [2, 0.075], [3, 0.018]] },
  { name: 'Gamba 8', ratio: 1, level: 0.055, harmonics: [[1, 1], [2, 0.16], [3, 0.04]] },
  { name: 'Gedackt 8', ratio: 1, level: 0.057, harmonics: [[1, 1], [2, 0.035]] },
  { name: 'Octava 4', ratio: 2, level: 0.052, harmonics: [[1, 1], [2, 0.045]] },
  { name: 'Rohrflöte 4', ratio: 2, level: 0.050, harmonics: [[1, 1], [2, 0.11], [3, 0.025]] },
  { name: 'Qvinta 3', ratio: 3, level: 0.047, harmonics: [[1, 1], [2, 0.025]] },
  { name: 'Octava 2', ratio: 4, level: 0.043, harmonics: [[1, 1]] },
  { name: 'Mixtur III-IV', ratios: [4, 5, 6, 8], level: 0.036, harmonics: [[1, 1]] },
  { name: 'Trumpet 8', ratio: 1, level: 0.043, reed: true, harmonics: [[1, 1], [2, 0.46], [3, 0.24], [4, 0.12], [5, 0.055]] },
  { name: 'Fugara 8', ratio: 1, level: 0.057, harmonics: [[1, 1], [2, 0.13], [3, 0.025]] },
  { name: 'Rohrflöte 8', ratio: 1, level: 0.054, harmonics: [[1, 1], [2, 0.10], [3, 0.025]] },
  { name: 'Principal 4', ratio: 2, level: 0.052, harmonics: [[1, 1], [2, 0.065]] },
  { name: 'Spitzflöte 4', ratio: 2, level: 0.050, harmonics: [[1, 1], [2, 0.14], [3, 0.04]] },
  { name: 'Nasat 3', ratio: 3, level: 0.047, harmonics: [[1, 1], [2, 0.035]] },
  { name: 'Flöte 2', ratio: 4, level: 0.043, harmonics: [[1, 1], [2, 0.025]] },
  { name: 'Vox Celeste', ratio: 1, level: 0.036, detunes: [-6, 6], harmonics: [[1, 1], [2, 0.045]] },
  { name: 'Scharf II-III', ratios: [4, 5, 6], level: 0.035, harmonics: [[1, 1]] },
  { name: 'Oboe 8', ratio: 1, level: 0.042, reed: true, harmonics: [[1, 1], [2, 0.35], [3, 0.19], [4, 0.08]] },
  { name: 'Subbass 16', ratio: 0.5, level: 0.060, harmonics: [[1, 1], [2, 0.025]] },
  { name: 'Fagot 16', ratio: 0.5, level: 0.044, reed: true, harmonics: [[1, 1], [2, 0.38], [3, 0.18], [4, 0.06]] },
  { name: 'Gedackt 8', ratio: 1, level: 0.052, harmonics: [[1, 1], [2, 0.025]] },
];

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

export class NordC2DEngine {
  constructor() {
    this.ctx = null;
    this.started = false;
    this.percussionDb9Mute = false;
    this.manuals = [this._manualState(), this._manualState()];
    this.voices = [new Map(), new Map()];
    this.sustainedVoices = [new Set(), new Set()];
    this.sustain = false;
    this.octaveShift = [0, 0];
    this.model = 'B3';
    this.pedal = {
      enabled: false, drawbars: [0, 0], notes: new Map(), sustained: new Set(),
      synthBass: false, pluck: 0, release: 0,
    };
    this.greatSplit = false;
    this.crosstalk = 'Vintage 3';
    this.keyClick = 'Normal';
    this.keyBounce = true;
    this.program = { index: 1, live: false, dirty: false, memoryProtect: true };
    this.pipe = { stops: Array(21).fill(false), couplers: Array(7).fill(false), tremulant: false };
    this.rotary = false;
    this.rotaryEnabled = false;
    this.reverb = 0.18;
    this.drive = 0;
    this.masterLevel = 0.55;
    this.expressionLevel = 1;
    this._voiceSerial = 0;
    this.tonewheelSources = new Map();
  }

  setExpression(value) {
    this.expressionLevel = clamp(Number(value), 0, 1);
    if (!this.expression) return;
    // The swell pedal keeps a small tonewheel floor and has an even squared
    // travel, matching the feel of an organ expression pedal.
    const gain = 0.06 + 0.94 * this.expressionLevel * this.expressionLevel;
    this.expression.gain.setTargetAtTime(gain, this.ctx.currentTime, 0.02);
  }

  _manualState() {
    return {
      drawbars: [...DEFAULT_DRAWBARS],
      vibrato: 'C3',
      vibratoEnabled: true,
      percussion: false,
      percussionHarmonic: 3,
      percussionLevel: 'Normal',
      percussionDecayMode: 'Slow',
      percussionDecay: 0.35,
      percussionDb9Mute: this.percussionDb9Mute,
      preset: 1,
      activeBank: 'A',
      banks: { A: [...DEFAULT_DRAWBARS], B: [...DEFAULT_DRAWBARS] },
    };
  }

  async start(context = null) {
    if (this.started) return;
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    this.ctx = context || new AudioContextClass();
    if (!context && this.ctx.state === 'suspended') await this.ctx.resume();

    this.output = this.ctx.createGain();
    this.output.gain.value = this.masterLevel;

    this.modelPresence = this.ctx.createBiquadFilter();
    this.modelPresence.type = 'peaking';
    this.modelPresence.frequency.value = 900;
    this.modelPresence.Q.value = 0.7;
    this.modelPresence.gain.value = 1;
    this.modelLowpass = this.ctx.createBiquadFilter();
    this.modelLowpass.type = 'lowpass';
    this.modelLowpass.frequency.value = 14000;
    this.modelLowpass.Q.value = 0.55;

    this.driveNode = this.ctx.createWaveShaper();
    this.driveNode.curve = this._driveCurve();
    this.output.connect(this.modelPresence);
    this.modelPresence.connect(this.modelLowpass);
    this.modelLowpass.connect(this.driveNode);

    this.delay = this.ctx.createDelay(1);
    this.delay.delayTime.value = 0.22;
    this.delayGain = this.ctx.createGain();
    this.reverbNode = this.ctx.createConvolver();
    this.reverbNode.buffer = this._impulse(1.4, 1.8);
    this.reverbGain = this.ctx.createGain();
    this.setReverb(this.reverb);

    this.limiter = this.ctx.createDynamicsCompressor();
    this.limiter.threshold.value = -6;
    this.limiter.ratio.value = 12;

    // Each manual has its own scanner and tremulant path. Nine phase-offset
    // scanner taps approximate the B3's rotating nine-stage vibrato network.
    this.manualBus = [0, 1].map(() => {
      const input = this.ctx.createGain();
      const loadGain = this.ctx.createGain();
      loadGain.gain.value = 1;
      const tremolo = this.ctx.createGain();
      tremolo.gain.value = 1;
      input.connect(loadGain);
      loadGain.connect(tremolo);

      const dry = this.ctx.createGain();
      const wet = this.ctx.createGain();
      const scannerTaps = [];
      const tapWeights = [0.075, 0.09, 0.105, 0.12, 0.14, 0.14, 0.12, 0.11, 0.10];
      for (let index = 0; index < 9; index += 1) {
        const delay = this.ctx.createDelay(0.02);
        delay.delayTime.value = 0.00072 + index * 0.000105;
        const lfo = this.ctx.createOscillator();
        lfo.type = 'sine';
        lfo.frequency.value = 6.1;
        const depth = this.ctx.createGain();
        depth.gain.value = 0;
        lfo.connect(depth);
        depth.connect(delay.delayTime);
        const tap = this.ctx.createGain();
        tap.gain.value = tapWeights[index];
        tremolo.connect(delay);
        delay.connect(tap);
        tap.connect(wet);
        lfo.start(0, index / 9 / 6.1);
        scannerTaps.push({ delay, lfo, depth, tap });
      }

      tremolo.connect(dry);
      dry.connect(this.output);
      wet.connect(this.output);
      dry.gain.value = 1;
      wet.gain.value = 0;

      const tremulantLfo = this.ctx.createOscillator();
      tremulantLfo.type = 'sine';
      tremulantLfo.frequency.value = 5.5;
      const tremulantDepth = this.ctx.createGain();
      tremulantDepth.gain.value = 0;
      tremulantLfo.connect(tremulantDepth);
      tremulantDepth.connect(tremolo.gain);
      tremulantLfo.start();

      return { input, loadGain, tremolo, tremulantLfo, tremulantDepth, dry, wet, scannerTaps };
    });

    this._buildLeslie();
    this.driveNode.connect(this.leslie.input);
    this.leslie.output.connect(this.limiter);
    this.output.connect(this.delay);
    this.delay.connect(this.delayGain);
    this.delayGain.connect(this.limiter);
    this.output.connect(this.reverbNode);
    this.reverbNode.connect(this.reverbGain);
    this.reverbGain.connect(this.limiter);

    this.expression = this.ctx.createGain();
    this.expression.gain.value = 1;
    this.limiter.connect(this.expression);
    this.expression.connect(this.ctx.destination);

    this.started = true;
    this._startTonewheelLeakage();
    this._configureModelTone();
    this.manuals.forEach((manual, index) => this.setVibrato(index, manual.vibrato));
    this.setExpression(this.expressionLevel);
    this.setRotaryEnabled(this.rotaryEnabled);
  }

  _buildLeslie() {
    const ctx = this.ctx;
    const L = { input: ctx.createGain(), output: ctx.createGain(), bypass: ctx.createGain(), wet: ctx.createGain() };
    L.input.connect(L.bypass);
    L.bypass.connect(L.output);
    const hornHP = ctx.createBiquadFilter();
    hornHP.type = 'highpass';
    hornHP.frequency.value = 800;
    const drumLP = ctx.createBiquadFilter();
    drumLP.type = 'lowpass';
    drumLP.frequency.value = 800;
    L.input.connect(hornHP);
    L.input.connect(drumLP);

    const makeRotor = (source, tremolo, panDepth, doppler, rate, acceleration) => {
      const lfo = ctx.createOscillator();
      lfo.type = 'sine';
      lfo.frequency.value = rate;
      const tremoloGain = ctx.createGain();
      tremoloGain.gain.value = tremolo;
      const amplitude = ctx.createGain();
      amplitude.gain.value = 1 - tremolo;
      lfo.connect(tremoloGain);
      tremoloGain.connect(amplitude.gain);

      const panGain = ctx.createGain();
      panGain.gain.value = panDepth;
      const pan = ctx.createStereoPanner();
      lfo.connect(panGain);
      panGain.connect(pan.pan);

      const delay = ctx.createDelay(0.02);
      delay.delayTime.value = 0.003;
      const dopplerGain = ctx.createGain();
      dopplerGain.gain.value = doppler;
      lfo.connect(dopplerGain);
      dopplerGain.connect(delay.delayTime);
      source.connect(delay);
      delay.connect(amplitude);
      amplitude.connect(pan);
      pan.connect(L.wet);
      lfo.start();
      return { lfo, acceleration };
    };

    L.horn = makeRotor(hornHP, 0.35, 0.85, 0.0006, 0.8, 0.6);
    L.drum = makeRotor(drumLP, 0.18, 0.5, 0.0002, 0.7, 1.6);
    L.wet.connect(L.output);
    L.wet.gain.value = 0;
    L.bypass.gain.value = 1;
    this.leslie = L;
  }

  _driveCurve() {
    const curve = new Float32Array(1024);
    const amount = this.model === 'Pipe' ? 0 : this.drive * 4.5;
    for (let index = 0; index < curve.length; index += 1) {
      const x = (index * 2) / (curve.length - 1) - 1;
      curve[index] = amount < 0.001 ? x : Math.tanh(x * (1 + amount)) / Math.tanh(1 + amount);
    }
    return curve;
  }

  _impulse(seconds, decay) {
    const buffer = this.ctx.createBuffer(2, this.ctx.sampleRate * seconds, this.ctx.sampleRate);
    for (let channel = 0; channel < buffer.numberOfChannels; channel += 1) {
      const data = buffer.getChannelData(channel);
      for (let index = 0; index < data.length; index += 1) {
        data[index] = (Math.random() * 2 - 1) * Math.pow(1 - index / data.length, decay);
      }
    }
    return buffer;
  }

  _seed(a, b = 0, c = 0) {
    const raw = Math.sin((a + 17) * 127.1 + (b + 31) * 311.7 + (c + 47) * 74.7) * 43758.5453;
    return raw - Math.floor(raw);
  }

  _startTonewheelLeakage() {
    this.leakageGain = this.ctx.createGain();
    this.leakageGain.gain.value = 0;
    this.leakageGain.connect(this.output);

    // The original generator has 91 active tonewheels. These continuously
    // running reference wheels provide stable phase and realistic shared
    // leakage colour; played notes use the same wheel-tuning model.
    this.tonewheelSources.clear();
    for (let midi = TONEWHEEL_MIN_MIDI; midi <= TONEWHEEL_MAX_MIDI; midi += 1) {
      const oscillator = this.ctx.createOscillator();
      const branch = this.ctx.createGain();
      oscillator.setPeriodicWave(this._phaseShiftedSine(this._seed(midi, 0, 91) * Math.PI * 2));
      oscillator.frequency.value = midiToFreq(midi);
      oscillator.detune.value = this._tonewheelDetune(midi, 0);
      branch.gain.value = 0.025;
      oscillator.connect(branch);
      branch.connect(this.leakageGain);
      oscillator.start();
      this.tonewheelSources.set(midi, oscillator);
    }

    this.mainsHum = [60, 120, 180].map((frequency, index) => {
      const oscillator = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      oscillator.type = 'sine';
      oscillator.frequency.value = frequency;
      gain.gain.value = [0.45, 0.18, 0.07][index];
      oscillator.connect(gain);
      gain.connect(this.leakageGain);
      oscillator.start();
      return oscillator;
    });
    this._updateLeakage();
  }

  _updateLeakage() {
    if (!this.leakageGain) return;
    const audible = this.model === 'B3' && this.manuals.some((manual) => manual.drawbars.some((value) => value < 8));
    const amount = audible
      ? ({ Clean: 0.00008, 'Vintage 1': 0.00035, 'Vintage 2': 0.00075, 'Vintage 3': 0.0015 }[this.crosstalk] ?? 0.00075)
      : 0;
    this.leakageGain.gain.setTargetAtTime(amount, this.ctx.currentTime, 0.02);
  }

  _configureModelTone() {
    if (!this.modelPresence || !this.modelLowpass) return;
    const settings = {
      B3: { frequency: 900, gain: 1.0, lowpass: 13800 },
      VX: { frequency: 1450, gain: 1.5, lowpass: 10400 },
      Farf: { frequency: 2200, gain: 2.1, lowpass: 8500 },
      Pipe: { frequency: 1100, gain: 0, lowpass: 14500 },
    }[this.model] || { frequency: 900, gain: 0, lowpass: 14000 };
    this.modelPresence.frequency.setTargetAtTime(settings.frequency, this.ctx.currentTime, 0.02);
    this.modelPresence.gain.setTargetAtTime(settings.gain, this.ctx.currentTime, 0.02);
    this.modelLowpass.frequency.setTargetAtTime(settings.lowpass, this.ctx.currentTime, 0.02);
    if (this.driveNode) this.driveNode.curve = this._driveCurve();
  }

  setModel(model) {
    this.model = ['B3', 'VX', 'Farf', 'Pipe'].includes(model) ? model : 'B3';
    this.program.dirty = true;
    if (this.model === 'Pipe') {
      this.setRotaryEnabled(false);
      if (this.driveNode) this.driveNode.curve = this._driveCurve();
    }
    this._configureModelTone();
    this._refreshAllVoices();
    this._updateLeakage();
    this.manuals.forEach((manual, index) => this.setVibrato(index, manual.vibrato));
    this._updateTonewheelLoad();
  }

  setCrosstalk(mode) {
    this.crosstalk = ['Clean', 'Vintage 1', 'Vintage 2', 'Vintage 3'].includes(mode) ? mode : 'Vintage 3';
    this._updateLeakage();
  }

  setKeyClick(level, bounce = this.keyBounce) {
    this.keyClick = ['Low', 'Normal', 'High', 'Higher'].includes(level) ? level : 'Normal';
    this.keyBounce = !!bounce;
  }

  setPedalDrawbar(index, value) {
    if (index < 0 || index > 1) return;
    const normalized = this.model === 'Pipe'
      ? (Number(value) > 0 ? 8 : 0)
      : clamp(Number(value), 0, 8);
    this.pedal.drawbars[index] = normalized;

    if (this.model === 'Pipe') {
      this.setPipeStop(index === 0 ? 18 : 20, normalized === 0);
      return;
    }
    this.pedal.notes.forEach((voice) => {
      const partial = voice.partials.find((item) => item.drawbarIndex === index);
      if (partial) partial.gain.gain.setTargetAtTime(this._drawbarGain(normalized), this.ctx.currentTime, 0.015);
    });
    this._updateTonewheelLoad();
  }

  setBassSettings({ synthBass = this.pedal.synthBass, pluck = this.pedal.pluck, release = this.pedal.release } = {}) {
    this.pedal.synthBass = !!synthBass;
    this.pedal.pluck = clamp(Number(pluck), 0, 8);
    this.pedal.release = clamp(Number(release), 0, 8);
    this.pedal.notes.forEach((voice) => this._refreshVoice(voice));
    this._updateTonewheelLoad();
  }

  setGreatSplit(enabled) {
    this.greatSplit = !!enabled;
  }

  setSustain(down) {
    if (this.model === 'Pipe') down = false;
    this.sustain = !!down;
    if (this.sustain) return;
    this.sustainedVoices.forEach((voices) => {
      [...voices].forEach((voice) => {
        voices.delete(voice);
        this._releaseVoice(voice, this.ctx.currentTime);
      });
    });
    [...this.pedal.sustained].forEach((voice) => {
      this.pedal.sustained.delete(voice);
      this._releaseVoice(voice, this.ctx.currentTime);
    });
    this._updateTonewheelLoad();
  }

  setPipeStop(index, enabled) {
    if (!Number.isInteger(index) || index < 0 || index >= this.pipe.stops.length) return;
    this.pipe.stops[index] = !!enabled;
    if (this.model === 'Pipe') this._refreshAllVoices();
  }

  // Coupler order follows the Nord C2D: PED/GR Low, SW 16/GR, SW/GR,
  // Swell 16, Swell 4, SW/PED and GR/PED.
  setPipeCoupler(index, enabled) {
    if (!Number.isInteger(index) || index < 0 || index >= this.pipe.couplers.length) return;
    this.pipe.couplers[index] = !!enabled;
    if (this.model === 'Pipe') this._refreshAllVoices();
  }

  _setPipeTremulant(manual, mode) {
    const bus = this.manualBus?.[manual];
    if (!bus) return;
    const active = mode !== 'OFF';
    const depth = active ? 0.035 + (Number(String(mode).slice(1)) || 2) * 0.022 : 0;
    const rate = String(mode).startsWith('C') ? 6.2 : 5.4;
    bus.tremulantLfo.frequency.setTargetAtTime(rate, this.ctx.currentTime, 0.02);
    bus.tremulantDepth.gain.setTargetAtTime(depth, this.ctx.currentTime, 0.02);
    bus.tremolo.gain.setTargetAtTime(1 - depth, this.ctx.currentTime, 0.02);
  }

  setTremulant(enabled) {
    this.pipe.tremulant = !!enabled;
    this.manuals.forEach((manual, index) => {
      const mode = enabled ? (manual.vibrato === 'OFF' ? 'V2' : manual.vibrato) : 'OFF';
      this._setPipeTremulant(index, mode);
    });
  }

  _allVoicesForManual(manual) {
    return [
      ...this.voices[manual].values(),
      ...this.sustainedVoices[manual],
    ];
  }

  _allVoices() {
    return [
      ...this.voices[0].values(),
      ...this.voices[1].values(),
      ...this.sustainedVoices[0],
      ...this.sustainedVoices[1],
      ...this.pedal.notes.values(),
      ...this.pedal.sustained,
    ];
  }

  _updateTonewheelLoad() {
    if (!this.manualBus) return;
    const active = [...this.voices[0].values(), ...this.voices[1].values(), ...this.sustainedVoices[0], ...this.sustainedVoices[1]];
    const pedalActive = [...this.pedal.notes.values(), ...this.pedal.sustained];
    const load = this.model === 'B3'
      ? active.reduce((sum, voice) => sum + this.manuals[voice.manual].drawbars.reduce((part, value) => part + this._drawbarGain(value), 0), 0)
        + pedalActive.length * this.pedal.drawbars.reduce((sum, value) => sum + this._drawbarGain(value) * 0.72, 0)
      : 0;
    const factor = 1 / (1 + Math.max(0, load - 0.8) * 0.012);
    this.manualBus.forEach((bus) => bus.loadGain.gain.setTargetAtTime(factor, this.ctx.currentTime, 0.025));
  }

  _refreshAllVoices() {
    if (!this.started) return;
    this._allVoices().forEach((voice) => this._refreshVoice(voice));
  }

  _stopPartials(voice) {
    const now = this.ctx.currentTime;
    voice.partials.forEach(({ oscillator, gain, sharedOscillator }) => {
      gain.gain.cancelScheduledValues(now);
      gain.gain.setTargetAtTime(0, now, 0.006);
      if (!sharedOscillator && oscillator) {
        try { oscillator.stop(now + 0.04); } catch {}
      }
    });
    voice.partials = [];
    (voice.modeNodes || []).forEach((node) => {
      try { node.disconnect(); } catch {}
    });
    voice.modeNodes = [];
  }

  _refreshVoice(voice) {
    if (!this.started) return;
    this._stopPartials(voice);
    if (voice.isPedal) this._createPedalPartials(voice, this.ctx.currentTime + 0.01);
    else this._createVoicePartials(voice, this.ctx.currentTime + 0.01);
  }

  _tonewheelDetune(midi, index) {
    return (this._seed(midi, index, 11) * 2 - 1) * 0.65;
  }

  _phaseShiftedSine(phase) {
    const real = new Float32Array(2);
    const imag = new Float32Array(2);
    real[1] = Math.sin(phase);
    imag[1] = Math.cos(phase);
    return this.ctx.createPeriodicWave(real, imag, { disableNormalization: true });
  }

  _tonewheelPhase(midi, index, frequency, when) {
    const phaseSeed = this._seed(midi, index, 73);
    return (((frequency * when) + phaseSeed) % 1 + 1) % 1 / frequency;
  }

  // Each drawbar contact selects one continuously running generator. The
  // octave folds are the same physical-wheel sharing heard in tonewheel organs.
  _tonewheelMidiForPartial(midi, ratio) {
    const semitones = Math.round(12 * Math.log2(ratio));
    let wheelMidi = midi + semitones;
    while (wheelMidi < TONEWHEEL_MIN_MIDI) wheelMidi += 12;
    while (wheelMidi > TONEWHEEL_MAX_MIDI) wheelMidi -= 12;
    return wheelMidi;
  }

  _scheduleContactBounce(param, level, midi, index, when, serial) {
    if (level <= 0) return;
    const count = 1 + Math.floor(this._seed(midi, index, serial) * 3);
    for (let bounce = 0; bounce < count; bounce += 1) {
      const offset = 0.004 + this._seed(midi, index, serial + bounce + 1) * 0.017;
      const duration = 0.0012 + this._seed(index, midi, serial + bounce + 8) * 0.0038;
      const depth = 0.16 + this._seed(midi + bounce, index, serial + 14) * 0.42;
      param.setValueAtTime(level * depth, when + offset);
      param.linearRampToValueAtTime(level, when + offset + duration);
    }
  }

  _createB3Partials(voice, when) {
    const manual = this.manuals[voice.manual];
    B3_PARTIAL_RATIOS.forEach((ratio, index) => {
      const wheelMidi = this._tonewheelMidiForPartial(voice.midi, ratio);
      const oscillator = this.tonewheelSources.get(wheelMidi);
      if (!oscillator) return;
      const gain = this.ctx.createGain();
      const db9Muted = voice.manual === 1 && manual.percussion && manual.percussionDb9Mute && index === 8;
      const level = db9Muted ? 0 : this._drawbarGain(manual.drawbars[index]);
      gain.gain.setValueAtTime(0.0001, when);
      gain.gain.setTargetAtTime(level, when + 0.002, 0.007);
      this._scheduleContactBounce(gain.gain, level, voice.midi, index, when, voice.serial);
      // Wheel oscillators run continuously; key contacts only open/close the
      // drawbar's gain path, preserving shared-generator phase between notes.
      oscillator.connect(gain);
      gain.connect(voice.gain);
      voice.partials.push({
        oscillator, gain, drawbarIndex: index, ratio, wheelMidi,
        detune: oscillator.detune.value, sharedOscillator: true,
      });
    });
  }

  _createVxPartials(voice, when) {
    const manual = this.manuals[voice.manual];
    const sum = this.ctx.createGain();
    const filter = this.ctx.createBiquadFilter();
    const filtered = this.ctx.createGain();
    const bright = this.ctx.createGain();
    filter.type = 'lowpass';
    filter.frequency.value = 1750;
    filter.Q.value = 0.65;
    filtered.gain.value = (8 - manual.drawbars[7]) / 8;
    bright.gain.value = (8 - manual.drawbars[8]) / 8;
    sum.connect(filter);
    filter.connect(filtered);
    filtered.connect(voice.gain);
    sum.connect(bright);
    bright.connect(voice.gain);
    voice.vxFilteredGain = filtered;
    voice.vxBrightGain = bright;
    voice.modeNodes.push(sum, filter, filtered, bright);

    const shapes = ['square', 'square', 'sawtooth', 'square', 'sawtooth', 'sawtooth', 'sawtooth'];
    VX_PARTIAL_RATIOS.forEach((ratio, index) => {
      const oscillator = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      oscillator.type = shapes[index];
      oscillator.frequency.value = midiToFreq(voice.midi) * ratio;
      const level = this._drawbarGain(manual.drawbars[index]);
      gain.gain.setValueAtTime(0, when);
      gain.gain.setTargetAtTime(level, when + 0.003, 0.009);
      oscillator.connect(gain);
      gain.connect(sum);
      oscillator.start(when, this._tonewheelPhase(voice.midi, index, oscillator.frequency.value, when));
      voice.partials.push({ oscillator, gain, drawbarIndex: index, ratio });
    });
  }

  _createFarfPartials(voice, when) {
    const manual = this.manuals[voice.manual];
    FARF_REGISTERS.forEach((register, index) => {
      if (manual.drawbars[index] >= 4) return;
      const oscillator = this.ctx.createOscillator();
      const filter = this.ctx.createBiquadFilter();
      const gain = this.ctx.createGain();
      oscillator.type = register.type;
      oscillator.frequency.value = midiToFreq(voice.midi) * register.ratio;
      filter.type = register.filter;
      filter.frequency.value = register.cutoff;
      filter.Q.value = register.q;
      gain.gain.setValueAtTime(0, when);
      gain.gain.setTargetAtTime(register.level, when + 0.003, 0.012);
      oscillator.connect(filter);
      filter.connect(gain);
      gain.connect(voice.gain);
      oscillator.start(when, this._tonewheelPhase(voice.midi, index, oscillator.frequency.value, when));
      voice.partials.push({ oscillator, gain, filter, drawbarIndex: index, ratio: register.ratio });
      voice.modeNodes.push(filter);
    });
  }

  _pipeRankIndices(manual) {
    return manual === 0
      ? [0, 1, 2, 3, 4, 5, 6, 7, 8]
      : [9, 10, 11, 12, 13, 14, 15, 16, 17];
  }

  _createPipeRank(voice, stopIndex, midi, when) {
    const rank = PIPE_RANKS[stopIndex];
    if (!rank) return;
    const detunes = rank.detunes || [0];
    (rank.ratios || [rank.ratio]).forEach((rankRatio) => {
      rank.harmonics.forEach(([harmonic, amplitude]) => {
        detunes.forEach((detune) => {
          const oscillator = this.ctx.createOscillator();
          const gain = this.ctx.createGain();
          oscillator.type = 'sine';
          oscillator.frequency.value = midiToFreq(midi) * rankRatio * harmonic;
          oscillator.detune.value = detune;
          gain.gain.setValueAtTime(0, when);
          gain.gain.setTargetAtTime(rank.level * amplitude / Math.sqrt(detunes.length), when + 0.012, rank.reed ? 0.018 : 0.035);
          oscillator.connect(gain);
          gain.connect(voice.gain);
          oscillator.start(when, this._tonewheelPhase(midi, stopIndex, oscillator.frequency.value, when));
          voice.partials.push({ oscillator, gain, stopIndex, ratio: rankRatio * harmonic, detune });
        });
      });
    });
  }

  _createPipePartials(voice, when) {
    if (voice.isPedal) {
      [18, 19, 20].forEach((stopIndex) => {
        if (this.pipe.stops[stopIndex]) this._createPipeRank(voice, stopIndex, voice.midi, when);
      });
      if (this.pipe.couplers[5]) {
        this._pipeRankIndices(1).forEach((stopIndex) => {
          if (this.pipe.stops[stopIndex]) this._createPipeRank(voice, stopIndex, voice.midi, when);
        });
      }
      if (this.pipe.couplers[6]) {
        this._pipeRankIndices(0).forEach((stopIndex) => {
          if (this.pipe.stops[stopIndex]) this._createPipeRank(voice, stopIndex, voice.midi, when);
        });
      }
      return;
    }

    const baseRanks = this._pipeRankIndices(voice.manual);
    baseRanks.forEach((stopIndex) => {
      if (this.pipe.stops[stopIndex]) this._createPipeRank(voice, stopIndex, voice.midi, when);
    });

    if (voice.manual === 0) {
      if (this.pipe.couplers[1]) {
        this._pipeRankIndices(1).forEach((stopIndex) => {
          if (this.pipe.stops[stopIndex]) this._createPipeRank(voice, stopIndex, voice.midi - 12, when);
        });
      }
      if (this.pipe.couplers[2]) {
        this._pipeRankIndices(1).forEach((stopIndex) => {
          if (this.pipe.stops[stopIndex]) this._createPipeRank(voice, stopIndex, voice.midi, when);
        });
      }
      const lowestGreat = Math.min(voice.midi, ...[...this.voices[0].values()].map((active) => active.midi));
      if (this.pipe.couplers[0] && voice.midi === lowestGreat && voice.midi <= 53) {
        [18, 19, 20].forEach((stopIndex) => {
          if (this.pipe.stops[stopIndex]) this._createPipeRank(voice, stopIndex, voice.midi, when);
        });
      }
    } else {
      if (this.pipe.couplers[3]) {
        baseRanks.forEach((stopIndex) => {
          if (this.pipe.stops[stopIndex]) this._createPipeRank(voice, stopIndex, voice.midi - 12, when);
        });
      }
      if (this.pipe.couplers[4]) {
        baseRanks.forEach((stopIndex) => {
          if (this.pipe.stops[stopIndex]) this._createPipeRank(voice, stopIndex, voice.midi + 12, when);
        });
      }
    }
  }

  _createPedalPartials(voice, when) {
    if (this.model === 'Pipe') {
      this._createPipePartials(voice, when);
      return;
    }

    if (this.model === 'B3' && !this.pedal.synthBass) {
      [0.5, 1].forEach((ratio, index) => {
        const wheelMidi = this._tonewheelMidiForPartial(voice.midi, ratio);
        const oscillator = this.tonewheelSources.get(wheelMidi);
        if (!oscillator) return;
        const gain = this.ctx.createGain();
        gain.gain.setValueAtTime(0, when);
        gain.gain.setTargetAtTime(this._drawbarGain(this.pedal.drawbars[index]) * 0.72, when + 0.003, 0.012);
        oscillator.connect(gain);
        gain.connect(voice.gain);
        voice.partials.push({
          oscillator, gain, drawbarIndex: index, ratio, wheelMidi,
          detune: oscillator.detune.value, sharedOscillator: true,
        });
      });
      return;
    }

    const oscillator = this.ctx.createOscillator();
    const filter = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();
    oscillator.type = this.model === 'Farf' ? 'square' : this.model === 'VX' ? 'sawtooth' : 'triangle';
    oscillator.frequency.value = midiToFreq(voice.midi) * 0.5;
    filter.type = 'lowpass';
    filter.frequency.value = this.model === 'Farf' ? 620 : 520;
    filter.Q.value = 0.7;
    gain.gain.setValueAtTime(0, when);
    gain.gain.setTargetAtTime(0.085, when + 0.002, 0.008);
    oscillator.connect(filter);
    filter.connect(gain);
    gain.connect(voice.gain);
    oscillator.start(when, this._tonewheelPhase(voice.midi, 20, oscillator.frequency.value, when));
    voice.partials.push({ oscillator, gain, ratio: 0.5 });
    voice.modeNodes.push(filter);

    if (this.pedal.pluck > 0) {
      this._click(voice, 0.008 + this.pedal.pluck * 0.0018, false, when, 0.035);
    }
  }

  _createVoicePartials(voice, when) {
    voice.modeNodes = [];
    if (this.model === 'B3') this._createB3Partials(voice, when);
    else if (this.model === 'VX') this._createVxPartials(voice, when);
    else if (this.model === 'Farf') this._createFarfPartials(voice, when);
    else this._createPipePartials(voice, when);
  }

  _drawbarGain(value) {
    const step = clamp(Math.round(Number(value)), 0, 8);
    return B3_DRAWBAR_LEVELS[step];
  }

  _refreshManualDrawbars(manual) {
    if (this.model === 'Pipe') {
      const offset = manual === 0 ? 0 : 9;
      this.manuals[manual].drawbars.forEach((value, index) => {
        this.pipe.stops[offset + index] = value < 4;
      });
      this._refreshAllVoices();
      return;
    }
    if (this.model === 'Farf') {
      this._allVoicesForManual(manual).forEach((voice) => this._refreshVoice(voice));
      return;
    }
    this._allVoicesForManual(manual).forEach((voice) => {
      if (this.model === 'VX') {
        voice.partials.forEach((partial) => {
          if (partial.drawbarIndex < 7) {
            partial.gain.gain.setTargetAtTime(this._drawbarGain(this.manuals[manual].drawbars[partial.drawbarIndex]), this.ctx.currentTime, 0.015);
          }
        });
        if (voice.vxFilteredGain) voice.vxFilteredGain.gain.setTargetAtTime((8 - this.manuals[manual].drawbars[7]) / 8, this.ctx.currentTime, 0.015);
        if (voice.vxBrightGain) voice.vxBrightGain.gain.setTargetAtTime((8 - this.manuals[manual].drawbars[8]) / 8, this.ctx.currentTime, 0.015);
      } else {
        voice.partials.forEach((partial) => {
          const index = partial.drawbarIndex;
          const mute = manual === 1 && index === 8 && this.manuals[manual].percussion && this.manuals[manual].percussionDb9Mute;
          partial.gain.gain.setTargetAtTime(mute ? 0 : this._drawbarGain(this.manuals[manual].drawbars[index]), this.ctx.currentTime, 0.015);
        });
      }
    });
    this._updateTonewheelLoad();
    this._updateLeakage();
  }

  setOctave(manual, value) {
    if (manual !== 0 && manual !== 1) return;
    this.octaveShift[manual] = clamp(value, -2, 2);
  }

  setDrawbar(manual, index, value) {
    if ((manual !== 0 && manual !== 1) || index < 0 || index > 8) return;
    const normalized = (this.model === 'Farf' || this.model === 'Pipe')
      ? (Number(value) > 0 ? 8 : 0)
      : clamp(Number(value), 0, 8);
    this.manuals[manual].drawbars[index] = normalized;
    this.manuals[manual].banks[this.manuals[manual].activeBank][index] = normalized;

    if (this.model === 'Pipe') this.pipe.stops[(manual === 0 ? 0 : 9) + index] = normalized === 0;

    if (this.model === 'Farf') {
      this._allVoicesForManual(manual).forEach((voice) => this._refreshVoice(voice));
    } else if (this.model === 'VX') {
      this._refreshManualDrawbars(manual);
    } else if (this.model === 'B3') {
      this._refreshManualDrawbars(manual);
    } else {
      this._refreshAllVoices();
    }
    this._updateTonewheelLoad();
    this._updateLeakage();
  }

  setBankDrawbar(manual, bank, index, value) {
    if ((manual !== 0 && manual !== 1) || index < 0 || index > 8) return;
    const nextBank = bank === 'B' ? 'B' : 'A';
    const normalized = (this.model === 'Farf' || this.model === 'Pipe')
      ? (Number(value) > 0 ? 8 : 0)
      : clamp(Number(value), 0, 8);
    this.manuals[manual].banks[nextBank][index] = normalized;
    if (this.manuals[manual].activeBank === nextBank) this.setDrawbar(manual, index, normalized);
  }

  setDrawbarBank(manual, bank) {
    if (manual !== 0 && manual !== 1) return;
    const nextBank = bank === 'B' ? 'B' : 'A';
    this.manuals[manual].activeBank = nextBank;
    this.manuals[manual].drawbars = [...this.manuals[manual].banks[nextBank]];
    this._refreshManualDrawbars(manual);
  }

  setVibrato(manual, value) {
    if (manual !== 0 && manual !== 1) return;
    const targets = ['VX', 'Farf'].includes(this.model) ? [0, 1] : [manual];
    targets.forEach((index) => {
      this.manuals[index].vibrato = value;
      const bus = this.manualBus?.[index];
      if (!bus) return;

      if (this.model === 'Pipe') {
        bus.wet.gain.setTargetAtTime(0, this.ctx.currentTime, 0.02);
        bus.dry.gain.setTargetAtTime(1, this.ctx.currentTime, 0.02);
        this._setPipeTremulant(index, value);
        return;
      }

      const off = value === 'OFF' || !this.manuals[index].vibratoEnabled;
      const level = clamp(Number(String(value).slice(1)) || 3, 1, 3);
      const chorus = String(value).startsWith('C');
      const depth = off ? 0 : 0.000035 + (level - 1) * 0.000022;
      bus.scannerTaps.forEach((tap) => tap.depth.gain.setTargetAtTime(depth, this.ctx.currentTime, 0.02));
      bus.wet.gain.setTargetAtTime(off ? 0 : chorus ? 0.5 : 1, this.ctx.currentTime, 0.02);
      bus.dry.gain.setTargetAtTime(off ? 1 : chorus ? 0.5 : 0, this.ctx.currentTime, 0.02);
      bus.tremulantDepth.gain.setTargetAtTime(0, this.ctx.currentTime, 0.02);
      bus.tremolo.gain.setTargetAtTime(1, this.ctx.currentTime, 0.02);
    });
    if (this.model === 'Pipe') {
      this.pipe.tremulant = this.manuals.some((state) => state.vibrato !== 'OFF' && state.vibratoEnabled);
    }
  }

  setRotary(fast) {
    if (this.model === 'Pipe') return;
    this.rotary = !!fast;
    if (!this.leslie) return;
    const now = this.ctx.currentTime;
    this.leslie.horn.lfo.frequency.setTargetAtTime(fast ? 6.8 : 0.8, now, this.leslie.horn.acceleration);
    this.leslie.drum.lfo.frequency.setTargetAtTime(fast ? 5.9 : 0.7, now, this.leslie.drum.acceleration);
    this.setRotaryEnabled(true);
  }

  setRotaryEnabled(on) {
    this.rotaryEnabled = this.model === 'Pipe' ? false : !!on;
    if (!this.leslie) return;
    const now = this.ctx.currentTime;
    this.leslie.wet.gain.setTargetAtTime(this.rotaryEnabled ? 1 : 0, now, 0.1);
    this.leslie.bypass.gain.setTargetAtTime(this.rotaryEnabled ? 0 : 1, now, 0.1);
  }

  setReverb(value) {
    this.reverb = clamp(Number(value), 0, 1);
    if (!this.delayGain || !this.reverbGain) return;
    const now = this.ctx.currentTime;
    this.delayGain.gain.setTargetAtTime(this.reverb * 0.25, now, 0.02);
    this.reverbGain.gain.setTargetAtTime(this.reverb * 0.45, now, 0.02);
  }

  setDrive(value) {
    this.drive = clamp(Number(value), 0, 1);
    if (this.driveNode) this.driveNode.curve = this._driveCurve();
  }

  _click(voice, amount, release = false, when = this.ctx.currentTime, explicitDuration = 0) {
    if (!this.ctx.createBufferSource) return;
    const duration = explicitDuration || (release ? 0.026 : 0.014);
    const length = Math.max(64, Math.floor(this.ctx.sampleRate * duration));
    const buffer = this.ctx.createBuffer(1, length, this.ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let index = 0; index < length; index += 1) {
      const envelope = Math.pow(1 - index / length, release ? 1.6 : 2.4);
      data[index] = (Math.random() * 2 - 1) * envelope;
    }
    const source = this.ctx.createBufferSource();
    const filter = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();
    source.buffer = buffer;
    filter.type = 'bandpass';
    filter.frequency.value = release ? 1550 : 2600;
    filter.Q.value = release ? 1.6 : 2.1;
    gain.gain.setValueAtTime(0.0001, when);
    gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, amount), when + 0.0015);
    gain.gain.exponentialRampToValueAtTime(0.0001, when + duration);
    source.connect(filter);
    filter.connect(gain);
    gain.connect(this.output);
    source.start(when);
    source.stop(when + duration + 0.002);
  }

  _percussion(manual, midi, velocity, when = this.ctx.currentTime) {
    const state = this.manuals[manual];
    if (manual !== 1 || !state.percussion || state.activeBank !== 'B' || this.voices[manual].size > 0) return;
    const ratio = state.percussionHarmonic === 2 ? 2 : 3;
    const oscillator = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    const savedDecay = Number(state.percussionDecay);
    const decayBase = Number.isFinite(savedDecay) && savedDecay >= 0.06
      ? clamp(savedDecay, 0.06, 0.9)
      : 0.36;
    const decay = state.percussionDecayMode === 'Fast' ? Math.max(0.08, decayBase * 0.48) : decayBase;
    const level = state.percussionLevel === 'Soft' ? 0.045 : 0.085;
    oscillator.type = 'sine';
    oscillator.frequency.value = midiToFreq(midi) * ratio;
    gain.gain.setValueAtTime(Math.max(0.001, velocity * level), when);
    gain.gain.exponentialRampToValueAtTime(0.0001, when + decay);
    oscillator.connect(gain);
    gain.connect(this.output);
    oscillator.start(when, this._tonewheelPhase(midi, ratio, oscillator.frequency.value, when));
    oscillator.stop(when + decay + 0.03);
  }

  _newVoice(manual, note, midi, velocity, when, isPedal = false) {
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, when);
    gain.gain.setTargetAtTime(Math.max(0.018, velocity * (isPedal ? 0.55 : 0.58)), when + 0.002, 0.008);
    gain.connect(isPedal && this.model === 'Pipe' ? this.output : this.manualBus[manual].input);
    return {
      partials: [],
      modeNodes: [],
      gain,
      note,
      midi,
      manual,
      isPedal,
      serial: ++this._voiceSerial,
      startedAt: when,
    };
  }

  _createVoicePartials(voice, when) {
    voice.modeNodes = [];
    if (this.model === 'B3') this._createB3Partials(voice, when);
    else if (this.model === 'VX') this._createVxPartials(voice, when);
    else if (this.model === 'Farf') this._createFarfPartials(voice, when);
    else this._createPipePartials(voice, when);
  }

  noteOn(manual, note, velocity = 0.9, when = this.ctx.currentTime) {
    if (!this.started || (manual !== 0 && manual !== 1)) return;
    this.noteOff(manual, note, when);
    const midi = noteNameToMidi(note) + this.octaveShift[manual] * 12;
    const voice = this._newVoice(manual, note, midi, velocity, when);
    this._createVoicePartials(voice, when);
    if (this.model === 'B3' && this.manuals[manual].drawbars.some((value) => value < 8)) {
      if (this.keyClick !== 'Low' || this._seed(midi, voice.serial) > 0.25) {
        const clickLevel = { Low: 0.008, Normal: 0.015, High: 0.026, Higher: 0.04 }[this.keyClick] ?? 0.015;
        this._click(voice, clickLevel, false, when);
      }
      this._percussion(manual, midi, velocity, when);
    }
    this.voices[manual].set(note, voice);
    if (this.model === 'Pipe' && manual === 0 && this.pipe.couplers[0]) {
      this._allVoicesForManual(0).forEach((active) => this._refreshVoice(active));
    }
    this._updateTonewheelLoad();
  }

  noteOff(manual, note, when = this.ctx.currentTime) {
    if (manual !== 0 && manual !== 1) return;
    const voice = this.voices[manual].get(note);
    if (!voice || !this.started) return;
    this.voices[manual].delete(note);
    if (this.model === 'Pipe' || !this.sustain) {
      if (this.model === 'B3' && this.keyBounce && when - voice.startedAt < 0.45) {
        this._click(voice, 0.012, true, when);
      }
      this._releaseVoice(voice, when);
    } else {
      this.sustainedVoices[manual].add(voice);
    }
    if (this.model === 'Pipe' && manual === 0 && this.pipe.couplers[0]) {
      this._allVoicesForManual(0).forEach((active) => this._refreshVoice(active));
    }
    this._updateTonewheelLoad();
  }

  noteOnPedal(note, velocity = 0.9, when = this.ctx.currentTime) {
    if (!this.started) return;
    const isMonophonic = this.model === 'VX' || this.model === 'Farf' || (this.model === 'B3' && this.pedal.synthBass);
    if (isMonophonic) {
      [...this.pedal.notes.keys()].forEach((heldNote) => this.noteOffPedal(heldNote, when));
    } else {
      this.noteOffPedal(note, when);
    }
    const midi = noteNameToMidi(note);
    const voice = this._newVoice(0, note, midi, velocity, when, true);
    this._createPedalPartials(voice, when);
    this.pedal.notes.set(note, voice);
    this._updateTonewheelLoad();
  }

  noteOffPedal(note, when = this.ctx.currentTime) {
    const voice = this.pedal.notes.get(note);
    if (!voice || !this.started) return;
    this.pedal.notes.delete(note);
    if (this.model !== 'Pipe' && this.sustain) this.pedal.sustained.add(voice);
    else this._releaseVoice(voice, when);
    this._updateTonewheelLoad();
  }

  _releaseVoice(voice, when = this.ctx.currentTime) {
    const release = voice.isPedal && this.model !== 'Pipe'
      ? 0.06 + (this.pedal.release / 8) * 0.54
      : this.model === 'Pipe' ? 0.12 : 0.09;
    voice.gain.gain.cancelScheduledValues(when);
    voice.gain.gain.setTargetAtTime(0.0001, when, Math.max(0.008, release / 4));
    voice.partials.forEach(({ oscillator, sharedOscillator }) => {
      if (!sharedOscillator && oscillator) {
        try { oscillator.stop(when + Math.max(0.12, release * 5)); } catch {}
      }
    });
  }

  allNotesOff() {
    this.sustain = false;
    this.voices.forEach((voices) => {
      [...voices.entries()].forEach(([note, voice]) => {
        voices.delete(note);
        this._releaseVoice(voice, this.ctx.currentTime);
      });
    });
    this.sustainedVoices.forEach((voices) => {
      [...voices].forEach((voice) => {
        voices.delete(voice);
        this._releaseVoice(voice, this.ctx.currentTime);
      });
    });
    [...this.pedal.notes.values()].forEach((voice) => {
      this.pedal.notes.delete(voice.note);
      this._releaseVoice(voice, this.ctx.currentTime);
    });
    [...this.pedal.sustained].forEach((voice) => {
      this.pedal.sustained.delete(voice);
      this._releaseVoice(voice, this.ctx.currentTime);
    });
    this._updateTonewheelLoad();
  }
}
