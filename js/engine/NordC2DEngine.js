import { midiToFreq, noteNameToMidi } from './Voice.js';

const PARTIAL_RATIOS = [0.5, 1.5, 1, 2, 3, 4, 5, 6, 8];
const B3_DRAWBAR_LEVELS = [0.095, 0.078, 0.064, 0.052, 0.042, 0.033, 0.025, 0.017, 0];
const DEFAULT_DRAWBARS = Array(9).fill(0);
const MODEL_RATIOS = {
  B3: PARTIAL_RATIOS,
  VX: [0.5, 1, 2, 3, 4, 6, 8, 10, 12],
  Farf: [0.5, 1, 2, 2, 3, 4, 5, 8, 12],
  Pipe: PARTIAL_RATIOS,
};
const PIPE_RANKS = [
  { ratio: 0.5, level: 0.075, harmonics: [[1, 1], [2, 0.12]] },
  { ratio: 0.5, level: 0.075, harmonics: [[1, 1]] },
  { ratio: 1, level: 0.07, harmonics: [[1, 1], [2, 0.08]] },
  { ratio: 1, level: 0.07, harmonics: [[1, 1], [2, 0.035]] },
  { ratio: 2, level: 0.065, harmonics: [[1, 1], [2, 0.08]] },
  { ratio: 3, level: 0.06, harmonics: [[1, 1]] },
  { ratio: 4, level: 0.055, harmonics: [[1, 1]] },
  { ratios: [4, 5, 6, 8], level: 0.045, harmonics: [[1, 1]] },
  { ratio: 1, level: 0.055, harmonics: [[1, 1], [2, 0.5], [3, 0.25], [4, 0.12]] },
  { ratio: 2, level: 0.05, harmonics: [[1, 1], [2, 0.38], [3, 0.16]] },
  { ratio: 2, level: 0.055, harmonics: [[1, 1], [2, 0.11]] },
  { ratio: 3, level: 0.05, harmonics: [[1, 1]] },
  { ratio: 5, level: 0.045, harmonics: [[1, 1]] },
  { ratio: 8, level: 0.04, harmonics: [[1, 1]] },
  { ratio: 0.5, level: 0.065, harmonics: [[1, 1], [2, 0.025]] },
  { ratio: 1, level: 0.065, harmonics: [[1, 1], [2, 0.025]] },
  { ratio: 2, level: 0.06, harmonics: [[1, 1], [2, 0.025]] },
  { ratios: [3, 5], level: 0.045, harmonics: [[1, 1]] },
  { ratio: 1, level: 0.052, harmonics: [[1, 1], [2, 0.58], [3, 0.3], [4, 0.16], [5, 0.08]] },
  { ratio: 1, level: 0.05, harmonics: [[1, 1], [2, 0.22], [3, 0.1]] },
  { ratio: 0.5, level: 0.075, harmonics: [[1, 1], [2, 0.08]] },
];
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

export class NordC2DEngine {
  constructor() {
    this.ctx = null;
    this.started = false;
    this.manuals = [this._manualState(), this._manualState()];
    this.voices = [new Map(), new Map()];
    this.sustainedVoices = [new Set(), new Set()];
    this.sustain = false;
    this.octaveShift = [0, 0];
    this.model = 'B3';
    this.pedal = { enabled: false, drawbars: [0, 0], notes: new Map(), sustained: new Set(), synthBass: false, pluck: 0, release: 0 };
    this.greatSplit = false;
    this.crosstalk = 'Vintage 3';
    this.keyClick = 'Normal';
    this.keyBounce = true;
    this.program = { index: 1, live: false, dirty: false, memoryProtect: true };
    this.pipe = { stops: Array(21).fill(false), couplers: Array(7).fill(false), tremulant: false, release: false };
    this.rotary = false;
    this.reverb = 0.18;
    this.drive = 0;
    this.masterLevel = 0.55;
    this.expressionLevel = 1;
  }

  setExpression(value) {
    this.expressionLevel = clamp(Number(value), 0, 1);
    if (!this.expression) return;
    const gain = 0.06 + 0.94 * this.expressionLevel * this.expressionLevel;
    this.expression.gain.setTargetAtTime(gain, this.ctx.currentTime, 0.02);
  }

  _manualState() {
    return {
      drawbars: [...DEFAULT_DRAWBARS], vibrato: 'C3', vibratoEnabled: true,
      percussion: false, percussionHarmonic: 3, percussionLevel: 'Normal',
      percussionDecayMode: 'Slow', percussionDecay: 0.35, preset: 1,
      activeBank: 'A', banks: { A: [...DEFAULT_DRAWBARS], B: [...DEFAULT_DRAWBARS] },
    };
  }

  async start(context = null) {
    if (this.started) return;
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    this.ctx = context || new AudioContextClass();
    if (!context && this.ctx.state === 'suspended') await this.ctx.resume();

    this.output = this.ctx.createGain();
    this.output.gain.value = this.masterLevel;
    this.driveNode = this.ctx.createWaveShaper();
    this.driveNode.curve = this._driveCurve();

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

    this.manualBus = [0, 1].map(() => {
      const input = this.ctx.createGain();
      const tremolo = this.ctx.createGain();
      tremolo.gain.value = 1;
      input.connect(tremolo);
      const dry = this.ctx.createGain();
      const wet = this.ctx.createGain();
      const scannerLfo = this.ctx.createOscillator();
      scannerLfo.type = 'sine';
      scannerLfo.frequency.value = 6.1;
      const scannerTaps = [0.0031, 0.0038, 0.0045].map((baseDelay) => {
        const delay = this.ctx.createDelay(0.05);
        delay.delayTime.value = baseDelay;
        const depth = this.ctx.createGain();
        depth.gain.value = 0.00045;
        scannerLfo.connect(depth);
        depth.connect(delay.delayTime);
        const tap = this.ctx.createGain();
        tap.gain.value = 1 / 3;
        tremolo.connect(delay);
        delay.connect(tap);
        tap.connect(wet);
        return { delay, depth, tap };
      });
      scannerLfo.start();
      tremolo.connect(dry);
      dry.connect(this.output);
      wet.connect(this.output);
      dry.gain.value = 1;
      wet.gain.value = 0;

      const tremoloLfo = this.ctx.createOscillator();
      tremoloLfo.type = 'sine';
      tremoloLfo.frequency.value = 5.5;
      const tremoloDepth = this.ctx.createGain();
      tremoloDepth.gain.value = 0;
      tremoloLfo.connect(tremoloDepth);
      tremoloDepth.connect(tremolo.gain);
      tremoloLfo.start();
      return { input, tremolo, tremoloDepth, dry, wet, scannerLfo, scannerTaps };
    });

    this.output.connect(this.driveNode);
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
    this.manuals.forEach((manual, index) => this.setVibrato(index, manual.vibrato));
    this.setExpression(this.expressionLevel);
    if (this.rotaryEnabled) this.setRotary(this.rotary);
    else this.setRotaryEnabled(false);
    this.setTremulant(this.pipe.tremulant);
    this._startTonewheelLeakage();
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

    const makeRotor = (src, trem, panDepth, doppler, rate) => {
      const lfo = ctx.createOscillator();
      lfo.type = 'sine';
      lfo.frequency.value = rate;
      const tremGain = ctx.createGain();
      tremGain.gain.value = trem;
      const amp = ctx.createGain();
      amp.gain.value = 1 - trem;
      lfo.connect(tremGain);
      tremGain.connect(amp.gain);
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
      src.connect(delay);
      delay.connect(amp);
      amp.connect(pan);
      pan.connect(L.wet);
      lfo.start();
      return lfo;
    };
    L.horn = makeRotor(hornHP, 0.35, 0.85, 0.0006, 0.8);
    L.drum = makeRotor(drumLP, 0.18, 0.5, 0.0002, 0.7);
    L.wet.connect(L.output);
    L.wet.gain.value = 0;
    L.bypass.gain.value = 1;
    this.leslie = L;
  }

  _driveCurve() {
    const curve = new Float32Array(256);
    const amount = 1.2 + this.drive * 8;
    for (let i = 0; i < curve.length; i += 1) {
      const x = (i * 2) / (curve.length - 1) - 1;
      curve[i] = Math.tanh(x * amount) / Math.tanh(amount);
    }
    return curve;
  }

  _impulse(seconds, decay) {
    const buffer = this.ctx.createBuffer(2, this.ctx.sampleRate * seconds, this.ctx.sampleRate);
    for (let channel = 0; channel < buffer.numberOfChannels; channel += 1) {
      const data = buffer.getChannelData(channel);
      for (let i = 0; i < data.length; i += 1) data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / data.length, decay);
    }
    return buffer;
  }

  _startTonewheelLeakage() {
    this.leakageGain = this.ctx.createGain();
    this.leakageGain.gain.value = 0;
    this.leakageGain.connect(this.output);
    this.leakage = [60, 120, 180].map((frequency, index) => {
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
      ? ({ Clean: 0.00008, 'Vintage 1': 0.00025, 'Vintage 2': 0.00055, 'Vintage 3': 0.0011 }[this.crosstalk] ?? 0.00055)
      : 0;
    this.leakageGain.gain.setTargetAtTime(amount, this.ctx.currentTime, 0.01);
  }

  setModel(model) {
    this.model = ['B3', 'VX', 'Farf', 'Pipe'].includes(model) ? model : 'B3';
    this.program.dirty = true;
    this._refreshAllVoices();
    this._updateLeakage();
    this.setTremulant(this.pipe.tremulant);
  }

  setCrosstalk(mode) { this.crosstalk = mode; this._updateLeakage(); }
  setKeyClick(level, bounce = this.keyBounce) { this.keyClick = level; this.keyBounce = bounce; }

  setPedalDrawbar(index, value) {
    if (index < 0 || index > 1) return;
    this.pedal.drawbars[index] = clamp(Number(value), 0, 8);
    this.pedal.notes.forEach((voice) => {
      const partial = voice.partials.find((item) => item.drawbarIndex === index);
      if (partial) partial.gain.gain.setTargetAtTime(this._drawbarGain(this.pedal.drawbars[index]), this.ctx.currentTime, 0.015);
    });
  }

  setBassSettings({ synthBass = this.pedal.synthBass, pluck = this.pedal.pluck, release = this.pedal.release } = {}) {
    this.pedal.synthBass = !!synthBass;
    this.pedal.pluck = clamp(Number(pluck), 0, 8);
    this.pedal.release = clamp(Number(release), 0, 8);
    this.pedal.notes.forEach((voice) => this._refreshVoice(voice));
  }

  setGreatSplit(enabled) { this.greatSplit = !!enabled; }

  setSustain(down) {
    this.sustain = !!down;
    if (this.sustain) return;
    this.sustainedVoices.forEach((voices) => {
      [...voices].forEach((voice) => { voices.delete(voice); this._releaseVoice(voice, this.ctx.currentTime); });
    });
    [...this.pedal.sustained].forEach((voice) => {
      this.pedal.sustained.delete(voice);
      this._releaseVoice(voice, this.ctx.currentTime);
    });
  }

  setPipeStop(index, enabled) {
    if (!Number.isInteger(index) || index < 0 || index >= this.pipe.stops.length) return;
    this.pipe.stops[index] = !!enabled;
    if (this.model === 'Pipe') this._refreshAllVoices();
  }

  setPipeCoupler(index, enabled) {
    if (!Number.isInteger(index) || index < 0 || index >= this.pipe.couplers.length) return;
    if (index === 5) { this.setTremulant(enabled); return; }
    this.pipe.couplers[index] = !!enabled;
    if (index === 6) this.pipe.release = !!enabled;
    if (this.model === 'Pipe') this._refreshAllVoices();
  }

  setTremulant(enabled) {
    this.pipe.tremulant = !!enabled;
    const amount = this.model === 'Pipe' && this.pipe.tremulant ? 0.12 : 0;
    this.manualBus?.forEach((bus) => {
      const now = this.ctx.currentTime;
      bus.tremolo.gain.setTargetAtTime(1 - amount, now, 0.03);
      bus.tremoloDepth.gain.setTargetAtTime(amount, now, 0.03);
    });
  }

  _forEachManualVoice(callback) {
    this.voices.forEach((map, manual) => map.forEach((voice) => callback(voice, manual)));
    this.sustainedVoices.forEach((voices, manual) => voices.forEach((voice) => callback(voice, manual)));
  }

  _refreshAllVoices() {
    if (!this.started) return;
    this._forEachManualVoice((voice) => this._refreshVoice(voice));
    this.pedal.notes.forEach((voice) => this._refreshVoice(voice));
    this.pedal.sustained.forEach((voice) => this._refreshVoice(voice));
  }

  _refreshVoice(voice) {
    if (!this.started) return;
    const now = this.ctx.currentTime;
    voice.partials.forEach(({ oscillator, gain }) => {
      gain.gain.cancelScheduledValues(now);
      gain.gain.setTargetAtTime(0, now, 0.008);
      try { oscillator.stop(now + 0.05); } catch {}
    });
    voice.partials = [];
    if (voice.isPedal) this._createPedalPartials(voice, now + 0.01);
    else if (this.model === 'Pipe') this._createPipePartials(voice, now + 0.01);
    else this._createTonewheelPartials(voice, now + 0.01);
  }

  _tonewheelDetune(midi, index) {
    const seed = ((midi + 128) * 31 + (index + 1) * 17) % 997;
    return ((seed / 996) * 2 - 1) * 0.32;
  }

  _createTonewheelPartials(voice, when = this.ctx.currentTime) {
    const ratios = MODEL_RATIOS[this.model] ?? PARTIAL_RATIOS;
    PARTIAL_RATIOS.forEach((_, index) => {
      const oscillator = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      oscillator.type = this.model === 'VX' ? 'sawtooth' : this.model === 'Farf' ? 'square' : 'sine';
      oscillator.frequency.value = midiToFreq(voice.midi) * this._foldback(ratios[index], voice.midi);
      if (this.model === 'B3') oscillator.detune.value = this._tonewheelDetune(voice.midi, index);
      const level = this._drawbarGain(this.manuals[voice.manual].drawbars[index]);
      gain.gain.setValueAtTime(0, when);
      gain.gain.setTargetAtTime(level, when + 0.004, 0.01);
      oscillator.connect(gain);
      gain.connect(voice.gain);
      oscillator.start(when);
      voice.partials.push({ oscillator, gain, drawbarIndex: index });
    });
  }

  _pipeRankIndices(manual) {
    const indices = manual === 0 ? [0, 1, 2, 3, 4, 5, 6, 7, 8] : [9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19];
    if (manual === 0 && this.pipe.couplers[0]) indices.push(9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19);
    if ((manual === 0 && this.pipe.couplers[1]) || (manual === 1 && this.pipe.couplers[2])) indices.push(20);
    return [...new Set(indices)];
  }

  _createPipeRank(voice, stopIndex, midi, when) {
    const rank = PIPE_RANKS[stopIndex];
    if (!rank) return;
    (rank.ratios || [rank.ratio]).forEach((rankRatio) => {
      rank.harmonics.forEach(([harmonicRatio, harmonicLevel]) => {
        const frequency = midiToFreq(midi) * rankRatio * harmonicRatio;
        if (frequency >= this.ctx.sampleRate * 0.45) return;
        const oscillator = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        oscillator.type = 'sine';
        oscillator.frequency.value = frequency;
        gain.gain.setValueAtTime(0, when);
        gain.gain.setTargetAtTime(rank.level * harmonicLevel, when + 0.004, 0.01);
        oscillator.connect(gain);
        gain.connect(voice.gain);
        oscillator.start(when);
        voice.partials.push({ oscillator, gain, stopIndex });
      });
    });
  }

  _createPipePartials(voice, when = this.ctx.currentTime) {
    const pitches = [voice.midi];
    if (this.pipe.couplers[3]) pitches.push(voice.midi + 12);
    if (this.pipe.couplers[4]) pitches.push(voice.midi - 12);
    this._pipeRankIndices(voice.manual).forEach((stopIndex) => {
      if (!this.pipe.stops[stopIndex] || stopIndex === 20) return;
      pitches.forEach((midi) => this._createPipeRank(voice, stopIndex, midi, when));
    });
  }

  _createPedalPartials(voice, when = this.ctx.currentTime) {
    if (this.model === 'Pipe') {
      if (this.pipe.stops[20]) this._createPipeRank(voice, 20, voice.midi, when);
      return;
    }
    if (this.model === 'B3' && !this.pedal.synthBass) {
      [0.5, 1].forEach((ratio, index) => {
        const oscillator = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        oscillator.type = 'sine';
        oscillator.frequency.value = midiToFreq(voice.midi) * ratio;
        gain.gain.setValueAtTime(0, when);
        gain.gain.setTargetAtTime(this._drawbarGain(this.pedal.drawbars[index]) * 0.72, when + 0.004, 0.01);
        oscillator.connect(gain);
        gain.connect(voice.gain);
        oscillator.start(when);
        voice.partials.push({ oscillator, gain, drawbarIndex: index });
      });
      return;
    }

    const oscillator = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    oscillator.type = this.model === 'Farf' ? 'square' : 'sawtooth';
    oscillator.frequency.value = midiToFreq(voice.midi) * 0.5;
    gain.gain.setValueAtTime(0, when);
    gain.gain.setTargetAtTime(0.075, when + 0.004, 0.01);
    oscillator.connect(gain);
    gain.connect(voice.gain);
    oscillator.start(when);
    voice.partials.push({ oscillator, gain });

    if (this.pedal.pluck > 0) {
      const overtone = this.ctx.createOscillator();
      const overtoneGain = this.ctx.createGain();
      overtone.type = 'sine';
      overtone.frequency.value = midiToFreq(voice.midi) * 2;
      overtoneGain.gain.setValueAtTime(0.0001, when);
      overtoneGain.gain.setTargetAtTime((this.pedal.pluck / 8) * 0.035, when + 0.002, 0.004);
      overtoneGain.gain.setTargetAtTime(0.0001, when + 0.045, 0.02);
      overtone.connect(overtoneGain);
      overtoneGain.connect(voice.gain);
      overtone.start(when);
      overtone.stop(when + 0.2);
      voice.partials.push({ oscillator: overtone, gain: overtoneGain });
    }
  }

  _foldback(ratio, midi) {
    let frequency = midiToFreq(midi) * ratio;
    while (frequency > 12000) frequency /= 2;
    return frequency / midiToFreq(midi);
  }

  _click(voice, amount, release = false, when = this.ctx.currentTime) {
    const click = this.ctx.createOscillator();
    const filter = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();
    click.type = 'square';
    filter.type = 'bandpass';
    filter.frequency.value = release ? 1550 : 2400;
    filter.Q.value = 2.2;
    click.frequency.value = release ? 1700 : 2300;
    gain.gain.setValueAtTime(amount, when);
    gain.gain.exponentialRampToValueAtTime(0.0001, when + (release ? 0.022 : 0.012));
    click.connect(filter);
    filter.connect(gain);
    gain.connect(this.output);
    click.start(when);
    click.stop(when + 0.03);
  }

  setOctave(manual, value) {
    if (manual !== 0 && manual !== 1) return;
    this.octaveShift[manual] = clamp(value, -2, 2);
  }

  setDrawbar(manual, index, value) {
    if ((manual !== 0 && manual !== 1) || index < 0 || index > 8) return;
    const normalized = (this.model === 'Farf' || this.model === 'Pipe') ? (Number(value) > 0 ? 8 : 0) : clamp(Number(value), 0, 8);
    this.manuals[manual].drawbars[index] = normalized;
    this.manuals[manual].banks[this.manuals[manual].activeBank][index] = normalized;
    this.voices[manual].forEach((voice) => {
      const partial = voice.partials.find((item) => item.drawbarIndex === index);
      if (partial) partial.gain.gain.setTargetAtTime(this._drawbarGain(normalized), this.ctx.currentTime, 0.015);
    });
    this._updateLeakage();
  }

  setBankDrawbar(manual, bank, index, value) {
    if ((manual !== 0 && manual !== 1) || index < 0 || index > 8) return;
    const nextBank = bank === 'B' ? 'B' : 'A';
    const normalized = (this.model === 'Farf' || this.model === 'Pipe') ? (Number(value) > 0 ? 8 : 0) : clamp(Number(value), 0, 8);
    this.manuals[manual].banks[nextBank][index] = normalized;
    if (this.manuals[manual].activeBank === nextBank) this.setDrawbar(manual, index, normalized);
  }

  setDrawbarBank(manual, bank) {
    if (manual !== 0 && manual !== 1) return;
    const nextBank = bank === 'B' ? 'B' : 'A';
    this.manuals[manual].activeBank = nextBank;
    this.manuals[manual].drawbars = [...this.manuals[manual].banks[nextBank]];
    if (this.model !== 'Pipe') {
      this.manuals[manual].drawbars.forEach((value, index) => {
        this.voices[manual].forEach((voice) => {
          const partial = voice.partials.find((item) => item.drawbarIndex === index);
          if (partial) partial.gain.gain.setTargetAtTime(this._drawbarGain(value), this.ctx.currentTime, 0.015);
        });
      });
    }
    this._updateLeakage();
  }

  setVibrato(manual, value) {
    if (manual !== 0 && manual !== 1) return;
    const state = this.manuals[manual];
    state.vibrato = value;
    const bus = this.manualBus?.[manual];
    if (!bus) return;
    const off = value === 'OFF' || !state.vibratoEnabled;
    const level = Number(String(value).slice(1)) || 3;
    const chorus = String(value).startsWith('C');
    const depth = off ? 0 : 0.00028 + (level - 1) * 0.00012;
    bus.scannerTaps.forEach((tap) => tap.depth.gain.setTargetAtTime(depth, this.ctx.currentTime, 0.02));
    bus.wet.gain.setTargetAtTime(off ? 0 : chorus ? 0.5 : 1, this.ctx.currentTime, 0.02);
    bus.dry.gain.setTargetAtTime(off ? 1 : chorus ? 0.5 : 0, this.ctx.currentTime, 0.02);
  }

  setRotary(fast) {
    this.rotary = !!fast;
    if (!this.leslie) return;
    const now = this.ctx.currentTime;
    this.leslie.horn.frequency.setTargetAtTime(fast ? 6.8 : 0.8, now, fast ? 0.6 : 1.2);
    this.leslie.drum.frequency.setTargetAtTime(fast ? 5.9 : 0.7, now, fast ? 1.6 : 2.4);
    this.setRotaryEnabled(true);
  }

  setRotaryEnabled(on) {
    this.rotaryEnabled = !!on;
    if (!this.leslie) return;
    const now = this.ctx.currentTime;
    this.leslie.wet.gain.setTargetAtTime(on ? 1 : 0, now, 0.1);
    this.leslie.bypass.gain.setTargetAtTime(on ? 0 : 1, now, 0.1);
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

  _drawbarGain(value) {
    const step = clamp(Math.round(Number(value)), 0, 8);
    return this.model === 'B3' ? B3_DRAWBAR_LEVELS[step] : ((8 - step) / 8) * 0.095;
  }

  _percussion(manual, midi, velocity, when = this.ctx.currentTime) {
    const state = this.manuals[manual];
    if (manual !== 1 || !state.percussion || state.activeBank !== 'B' || this.voices[manual].size > 0) return;
    const partialIndex = state.percussionHarmonic === 2 ? 3 : 4;
    const ratio = PARTIAL_RATIOS[partialIndex];
    const oscillator = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    const decayBase = clamp(Number(state.percussionDecay) || 0.35, 0.06, 1.2);
    const decay = state.percussionDecayMode === 'Fast' ? Math.min(0.5, decayBase * 0.38) : decayBase;
    const level = state.percussionLevel === 'Soft' ? 0.045 : 0.085;
    oscillator.type = 'sine';
    oscillator.frequency.value = midiToFreq(midi) * ratio;
    gain.gain.setValueAtTime(Math.max(0.001, velocity * level), when);
    gain.gain.exponentialRampToValueAtTime(0.0001, when + decay);
    oscillator.connect(gain);
    gain.connect(this.output);
    oscillator.start(when);
    oscillator.stop(when + decay + 0.03);
  }

  _newVoice(manual, note, midi, velocity, when) {
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, when);
    gain.gain.setTargetAtTime(Math.max(0.018, velocity * 0.58), when + 0.002, 0.008);
    gain.connect(this.manualBus[manual].input);
    return { partials: [], gain, note, midi, manual, isPedal: false };
  }

  noteOn(manual, note, velocity = 0.9, when = this.ctx.currentTime) {
    if (!this.started || (manual !== 0 && manual !== 1)) return;
    this.noteOff(manual, note, when);
    const midi = noteNameToMidi(note) + this.octaveShift[manual] * 12;
    const voice = this._newVoice(manual, note, midi, velocity, when);
    if (this.model === 'Pipe') this._createPipePartials(voice, when);
    else this._createTonewheelPartials(voice, when);
    if (this.model === 'B3' && this.manuals[manual].drawbars.some((value) => value < 8)) {
      this._click(voice, { Low: 0.015, Normal: 0.03, High: 0.05, Higher: 0.08 }[this.keyClick] ?? 0.03, false, when);
      this._percussion(manual, midi, velocity, when);
    }
    this.voices[manual].set(note, voice);
  }

  noteOff(manual, note, when = this.ctx.currentTime) {
    if (manual !== 0 && manual !== 1) return;
    const voice = this.voices[manual].get(note);
    if (!voice || !this.started) return;
    this.voices[manual].delete(note);
    if (this.sustain) {
      this.sustainedVoices[manual].add(voice);
      return;
    }
    if (this.model === 'B3' && this.keyBounce) this._click(voice, 0.018, true, when);
    this._releaseVoice(voice, when);
  }

  noteOnPedal(note, velocity = 0.9, when = this.ctx.currentTime) {
    if (!this.started) return;
    this.noteOffPedal(note, when);
    const midi = noteNameToMidi(note);
    const gain = this.ctx.createGain();
    const attack = 0.001 + (8 - this.pedal.pluck) * 0.0008;
    gain.gain.setValueAtTime(0.0001, when);
    gain.gain.setTargetAtTime(Math.max(0.02, velocity * 0.55), when + attack, 0.008);
    gain.connect(this.manualBus[0].input);
    const voice = { partials: [], gain, note, midi, manual: 0, isPedal: true };
    this._createPedalPartials(voice, when);
    this.pedal.notes.set(note, voice);
  }

  noteOffPedal(note, when = this.ctx.currentTime) {
    const voice = this.pedal.notes.get(note);
    if (!voice || !this.started) return;
    this.pedal.notes.delete(note);
    if (this.sustain) {
      this.pedal.sustained.add(voice);
      return;
    }
    this._releaseVoice(voice, when);
  }

  _releaseVoice(voice, when = this.ctx.currentTime) {
    const release = voice.isPedal
      ? 0.06 + (this.pedal.release / 8) * 0.54
      : this.model === 'Pipe'
        ? (this.pipe.release ? 0.75 : 0.18)
        : 0.09;
    voice.gain.gain.cancelScheduledValues(when);
    voice.gain.gain.setTargetAtTime(0.0001, when, Math.max(0.008, release / 4));
    voice.partials.forEach(({ oscillator }) => {
      try { oscillator.stop(when + Math.max(0.12, release * 5)); } catch {}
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
  }
}
