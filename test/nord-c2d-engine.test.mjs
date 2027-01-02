import test from 'node:test';
import assert from 'node:assert/strict';
import { NordC2DEngine } from '../js/engine/NordC2DEngine.js';

class FakeParam {
  constructor(value = 0) { this.value = value; this.events = []; }
  setValueAtTime(value, time) { this.value = value; this.events.push(['set', value, time]); }
  setTargetAtTime(value, time, constant) { this.value = value; this.events.push(['target', value, time, constant]); }
  exponentialRampToValueAtTime(value, time) { this.value = value; this.events.push(['exponential', value, time]); }
  linearRampToValueAtTime(value, time) { this.value = value; this.events.push(['linear', value, time]); }
  cancelScheduledValues(time) { this.events.push(['cancel', time]); }
}

class FakeNode {
  constructor(kind = 'node') {
    this.kind = kind;
    this.connections = [];
    this.gain = new FakeParam(1);
    this.frequency = new FakeParam(440);
    this.detune = new FakeParam(0);
    this.delayTime = new FakeParam(0);
    this.threshold = new FakeParam(0);
    this.ratio = new FakeParam(1);
    this.Q = new FakeParam(1);
    this.pan = new FakeParam(0);
    this.started = [];
    this.stopped = [];
    this.type = 'sine';
    this.buffer = null;
  }
  connect(node) { this.connections.push(node); return node; }
  disconnect() { this.connections = []; }
  setPeriodicWave(wave) { this.periodicWave = wave; this.type = 'custom'; }
  start(time = 0, offset = 0) { this.started.push({ time, offset }); }
  stop(time = 0) { this.stopped.push(time); }
}

class FakeContext {
  constructor() {
    this.currentTime = 0;
    this.sampleRate = 44100;
    this.state = 'running';
    this.destination = new FakeNode('destination');
    this.nodes = [];
    this.oscillators = [];
    this.bufferSources = [];
  }
  _node(kind) {
    const node = new FakeNode(kind);
    this.nodes.push(node);
    if (kind === 'oscillator') this.oscillators.push(node);
    if (kind === 'buffer-source') this.bufferSources.push(node);
    return node;
  }
  createGain() { return this._node('gain'); }
  createOscillator() { return this._node('oscillator'); }
  createDelay() { return this._node('delay'); }
  createWaveShaper() { return this._node('waveshaper'); }
  createConvolver() { return this._node('convolver'); }
  createDynamicsCompressor() { return this._node('compressor'); }
  createBiquadFilter() { return this._node('biquad'); }
  createStereoPanner() { return this._node('stereo-panner'); }
  createBufferSource() { return this._node('buffer-source'); }
  createPeriodicWave(real, imag, options) { return { real, imag, options }; }
  createBuffer(channels, length) {
    const data = Array.from({ length: channels }, () => new Float32Array(length));
    return { numberOfChannels: channels, getChannelData: (channel) => data[channel] };
  }
}

async function createEngine() {
  const previousWindow = globalThis.window;
  globalThis.window = { AudioContext: class {} };
  const context = new FakeContext();
  const engine = new NordC2DEngine();
  await engine.start(context);
  return {
    context,
    engine,
    restore() {
      if (previousWindow === undefined) delete globalThis.window;
      else globalThis.window = previousWindow;
    },
  };
}

test('Expression pedal keeps its organ floor and uses a squared response', async () => {
  const fixture = await createEngine();
  try {
    const { engine } = fixture;
    engine.setExpression(0.5);
    assert.ok(Math.abs(engine.expression.gain.value - 0.295) < 1e-9);
    engine.setExpression(0);
    assert.equal(engine.expression.gain.value, 0.06);
  } finally {
    fixture.restore();
  }
});

test('B3 runs a 91-wheel reference bank and gives harmonics stable phase, tuning and independent contact bounce', async () => {
  const fixture = await createEngine();
  try {
    const { engine } = fixture;
    assert.equal(engine.tonewheelSources.size, 91);
    engine.noteOn(0, 'C4');
    const voice = engine.voices[0].get('C4');
    assert.equal(voice.partials.length, 9);
    const detunes = voice.partials.map((partial) => partial.detune);
    assert.ok(detunes.some((value) => value !== 0));
    assert.ok(detunes.every((value) => Math.abs(value) <= 2));
    assert.ok(voice.partials.every((partial) => partial.oscillator.started[0].offset >= 0));
    assert.ok(voice.partials.every((partial) => partial.sharedOscillator === true));
    assert.ok(voice.partials[0].gain.gain.events.filter((event) => event[0] === 'set').length > 1,
      'each active harmonic receives its own contact-bounce envelope');
    assert.ok(voice.partials.every((partial) => partial.oscillator.type === 'custom' && partial.oscillator.periodicWave));
    assert.ok(voice.partials.every((partial) => partial.oscillator.periodicWave.options.disableNormalization === true));
    engine.noteOn(1, 'C4');
    const secondManual = engine.voices[1].get('C4');
    assert.equal(voice.partials[2].oscillator, secondManual.partials[2].oscillator,
      'both manuals share the same continuously running tonewheel source for a given generator');
  } finally {
    fixture.restore();
  }
});

test('B3 tonewheel leakage follows vintage settings and is disabled for other organ models', async () => {
  const fixture = await createEngine();
  try {
    const { engine } = fixture;
    engine.setCrosstalk('Clean');
    const clean = engine.leakageGain.gain.value;
    engine.setCrosstalk('Vintage 3');
    const vintage = engine.leakageGain.gain.value;
    assert.ok(vintage > clean);
    engine.setModel('VX');
    assert.equal(engine.leakageGain.gain.value, 0);
  } finally {
    fixture.restore();
  }
});

test('B3 percussion selects the second or third harmonic and supports drawbar-nine cancellation', async () => {
  const fixture = await createEngine();
  try {
    const { context, engine } = fixture;
    const state = engine.manuals[1];
    state.percussion = true;
    state.activeBank = 'B';
    state.percussionHarmonic = 2;
    engine._percussion(1, 60);
    assert.equal(engine.percussionVoice.source, engine.tonewheelSources.get(72), 'second harmonic taps the 4\' wheel');

    state.percussionHarmonic = 3;
    engine._percussion(1, 62);
    assert.equal(engine.percussionVoice.source, engine.tonewheelSources.get(81), 'third harmonic taps the 2 2/3\' wheel');

    state.percussionDb9Mute = true;
    engine.noteOn(1, 'C4');
    const voice = engine.voices[1].get('C4');
    assert.equal(voice.partials[8].gain.gain.value, 0);
  } finally {
    fixture.restore();
  }
});

test('Sustain retains repeated voices independently and releases all of them on pedal-up', async () => {
  const fixture = await createEngine();
  try {
    const { engine } = fixture;
    engine.setSustain(true);
    engine.noteOn(1, 'C4');
    const first = engine.voices[1].get('C4');
    engine.noteOff(1, 'C4');
    engine.noteOn(1, 'C4');
    const second = engine.voices[1].get('C4');
    engine.noteOff(1, 'C4');
    assert.equal(engine.sustainedVoices[1].size, 2);
    assert.notEqual(first, second);
    engine.setSustain(false);
    assert.equal(engine.sustainedVoices[1].size, 0);
    assert.ok(first.gain.gain.events.some((event) => event[0] === 'target' && event[1] === 0.0001));
    assert.ok(second.gain.gain.events.some((event) => event[0] === 'target' && event[1] === 0.0001));
    assert.ok(first.partials.every((partial) => partial.sharedOscillator && partial.oscillator.stopped.length === 0));
    assert.ok(second.partials.every((partial) => partial.sharedOscillator && partial.oscillator.stopped.length === 0));
  } finally {
    fixture.restore();
  }
});

test('Reverb controls both ambience paths, including true bypass at zero', async () => {
  const fixture = await createEngine();
  try {
    const { engine } = fixture;
    engine.setReverb(0);
    assert.equal(engine.delayGain.gain.value, 0);
    assert.equal(engine.reverbGain.gain.value, 0);
    engine.setReverb(0.8);
    assert.ok(Math.abs(engine.delayGain.gain.value - 0.2) < 1e-9);
    assert.ok(Math.abs(engine.reverbGain.gain.value - 0.36) < 1e-9);
  } finally {
    fixture.restore();
  }
});

test('B3 vibrato/chorus uses a nine-stage scanner with distinct dry/wet states', async () => {
  const fixture = await createEngine();
  try {
    const { engine } = fixture;
    assert.equal(engine.manualBus[0].scannerTaps.length, 9);
    assert.equal(engine.manualBus[1].scannerTaps.length, 9);
    engine.setVibrato(0, 'V1');
    assert.equal(engine.manualBus[0].wet.gain.value, 1);
    assert.equal(engine.manualBus[0].dry.gain.value, 0);
    engine.setVibrato(0, 'C3');
    assert.equal(engine.manualBus[0].wet.gain.value, 0.5);
    assert.equal(engine.manualBus[0].dry.gain.value, 0.5);
    engine.setVibrato(0, 'OFF');
    assert.equal(engine.manualBus[0].wet.gain.value, 0);
    assert.equal(engine.manualBus[0].dry.gain.value, 1);
  } finally {
    fixture.restore();
  }
});

test('VX uses seven harmonic drawbars and separate filtered and unfiltered output drawbars', async () => {
  const fixture = await createEngine();
  try {
    const { engine } = fixture;
    engine.setModel('VX');
    engine.noteOn(0, 'C4');
    const voice = engine.voices[0].get('C4');
    assert.equal(voice.partials.length, 7);
    assert.equal(voice.vxFilteredGain.gain.value, 1);
    assert.equal(voice.vxBrightGain.gain.value, 1);
    engine.setDrawbar(0, 7, 8);
    assert.equal(voice.vxFilteredGain.gain.value, 0);
    engine.setDrawbar(0, 8, 8);
    assert.equal(voice.vxBrightGain.gain.value, 0);
  } finally {
    fixture.restore();
  }
});

test('Farfisa uses switched registers with distinct oscillator and filter character', async () => {
  const fixture = await createEngine();
  try {
    const { engine } = fixture;
    engine.setModel('Farf');
    engine.noteOn(0, 'C4');
    const voice = engine.voices[0].get('C4');
    assert.equal(voice.partials.length, 9);
    assert.ok(new Set(voice.partials.map((partial) => partial.oscillator.periodicWave)).size > 1);
    assert.ok(voice.partials.every((partial) => partial.filter));
    engine.setDrawbar(0, 4, 8);
    assert.equal(voice.partials.length, 8);
  } finally {
    fixture.restore();
  }
});

test('Pipe stop order and SW/GR coupler apply the correct Great and Swell ranks', async () => {
  const fixture = await createEngine();
  try {
    const { engine } = fixture;
    engine.setModel('Pipe');
    engine.setPipeStop(0, true); // Great Principal 8
    engine.setPipeStop(9, true); // Swell Fugara 8
    engine.noteOn(0, 'C3');
    const voice = engine.voices[0].get('C3');
    const greatCount = voice.partials.length;
    assert.ok(greatCount > 0);
    engine.setPipeCoupler(2, true); // SW/GR at unison
    assert.ok(voice.partials.length > greatCount);
    engine.setPipeStop(0, false);
    assert.ok(voice.partials.length > 0);
    engine.setPipeStop(9, false);
    assert.equal(voice.partials.length, 0);
  } finally {
    fixture.restore();
  }
});

test('Pipe pedal generates only the selected pedal stops', async () => {
  const fixture = await createEngine();
  try {
    const { engine } = fixture;
    engine.setModel('Pipe');
    engine.setPipeStop(18, true); // Subbass 16
    engine.noteOnPedal('C2');
    const voice = engine.pedal.notes.get('C2');
    assert.ok(voice.partials.length > 0);
    const subbassCount = voice.partials.length;
    engine.setPipeStop(19, true); // Fagot 16
    assert.ok(voice.partials.length > subbassCount);
  } finally {
    fixture.restore();
  }
});

test('Pipe tremulant modes can differ independently between Great and Swell', async () => {
  const fixture = await createEngine();
  try {
    const { engine } = fixture;
    engine.setModel('Pipe');
    engine.setVibrato(0, 'V3');
    engine.setVibrato(1, 'OFF');
    assert.ok(engine.manualBus[0].tremulantDepth.gain.value > 0);
    assert.equal(engine.manualBus[1].tremulantDepth.gain.value, 0);
    engine.setRotaryEnabled(true);
    assert.equal(engine.rotaryEnabled, false);
    engine.setDrive(0.8);
    assert.ok(engine.driveNode.curve.every((value, index) => Math.abs(value - ((index * 2) / 1023 - 1)) < 1e-6));
  } finally {
    fixture.restore();
  }
});

test('VX, Farfisa and Pipe pedal paths use monophonic bass where appropriate', async () => {
  const fixture = await createEngine();
  try {
    const { engine } = fixture;
    engine.setModel('VX');
    engine.setBassSettings({ synthBass: true, pluck: 6, release: 5 });
    engine.noteOnPedal('C2');
    const first = engine.pedal.notes.get('C2');
    engine.noteOnPedal('D2');
    assert.equal(engine.pedal.notes.size, 1);
    assert.equal(engine.pedal.notes.has('D2'), true);
    assert.ok(first.partials.every((partial) => partial.oscillator.stopped.length > 0));
    assert.ok(fixture.context.bufferSources.length > 0, 'pluck setting adds a short noise transient');

    engine.allNotesOff();
    engine.setModel('Pipe');
    engine.setPipeStop(18, true);
    engine.noteOnPedal('C2');
    engine.noteOnPedal('D2');
    assert.equal(engine.pedal.notes.size, 2, 'the sampled pipe pedal division is polyphonic');
  } finally {
    fixture.restore();
  }
});


test('VX and Farf vibrato controls are common to both manuals', async () => {
  const fixture = await createEngine();
  try {
    const { engine } = fixture;
    engine.setModel('VX');
    engine.setVibrato(0, 'V3');
    assert.deepEqual(engine.manuals.map((manual) => manual.vibrato), ['V3', 'V3']);
    assert.equal(engine.manualBus[0].wet.gain.value, 1);
    assert.equal(engine.manualBus[1].wet.gain.value, 1);

    engine.setModel('Farf');
    engine.setVibrato(1, 'OFF');
    assert.deepEqual(engine.manuals.map((manual) => manual.vibrato), ['OFF', 'OFF']);
    assert.equal(engine.manualBus[0].wet.gain.value, 0);
    assert.equal(engine.manualBus[1].wet.gain.value, 0);
  } finally {
    fixture.restore();
  }
});

test('Farfisa registers follow the C2 panel pitch groups', async () => {
  const fixture = await createEngine();
  try {
    const { engine } = fixture;
    engine.setModel('Farf');
    engine.noteOn(0, 'C3');
    const voice = engine.voices[0].get('C3');
    assert.deepEqual(voice.partials.map((partial) => partial.ratio), [0.5, 0.5, 1, 1, 1, 1, 2, 2, 3]);
  } finally {
    fixture.restore();
  }
});

test('Pipe PED/GR LOW couples only the lowest Great key through F3', async () => {
  const fixture = await createEngine();
  try {
    const { engine } = fixture;
    engine.setModel('Pipe');
    engine.setPipeStop(18, true);
    engine.setPipeCoupler(0, true);
    engine.noteOn(0, 'C3');
    const c3 = engine.voices[0].get('C3');
    assert.ok(c3.partials.some((partial) => partial.stopIndex === 18));

    engine.noteOn(0, 'F3');
    const f3 = engine.voices[0].get('F3');
    assert.equal(f3.partials.some((partial) => partial.stopIndex === 18), false);

    engine.noteOff(0, 'C3');
    assert.ok(f3.partials.some((partial) => partial.stopIndex === 18),
      'when C3 is released, F3 becomes the lowest held Great key and receives the pedal bass stop');
  } finally {
    fixture.restore();
  }
});

test('Pipe pedal stops bypass manual tremulant modulation', async () => {
  const fixture = await createEngine();
  try {
    const { engine } = fixture;
    engine.setModel('Pipe');
    engine.setVibrato(0, 'V3');
    engine.setPipeStop(18, true);
    engine.noteOnPedal('C2');
    const pedalVoice = engine.pedal.notes.get('C2');
    assert.ok(engine.manualBus[0].tremulantDepth.gain.value > 0);
    assert.ok(pedalVoice.gain.connections.includes(engine.output));
    assert.equal(pedalVoice.gain.connections.includes(engine.manualBus[0].input), false);
  } finally {
    fixture.restore();
  }
});


test('Every Pipe stop independently creates audible partials on its intended division', async () => {
  const fixture = await createEngine();
  try {
    const { engine } = fixture;
    engine.setModel('Pipe');

    for (let stopIndex = 0; stopIndex < 21; stopIndex += 1) {
      engine.allNotesOff();
      engine.pipe.stops.fill(false);
      engine.setPipeStop(stopIndex, true);

      let voice;
      if (stopIndex < 9) {
        engine.noteOn(0, 'C3'); // Great
        voice = engine.voices[0].get('C3');
      } else if (stopIndex < 18) {
        engine.noteOn(1, 'C3'); // Swell
        voice = engine.voices[1].get('C3');
      } else {
        engine.noteOnPedal('C2'); // Pedal
        voice = engine.pedal.notes.get('C2');
      }

      assert.ok(voice, `stop ${stopIndex} creates a voice`);
      assert.ok(voice.partials.length > 0, `stop ${stopIndex} creates partials`);
      assert.ok(voice.partials.every((partial) => partial.stopIndex === stopIndex),
        `stop ${stopIndex} only contributes its own rank`);
      assert.ok(voice.partials.every((partial) => partial.gain.gain.value > 0),
        `stop ${stopIndex} partials are not silent`);
    }
  } finally {
    fixture.restore();
  }
});

test('Changing Pipe drawbar banks does not overwrite the independent stop switches', async () => {
  const fixture = await createEngine();
  try {
    const { engine } = fixture;
    engine.setModel('Pipe');
    engine.setPipeStop(0, true);
    engine.setPipeStop(10, true);
    engine.setDrawbarBank(0, 'B');
    engine.setDrawbarBank(1, 'B');
    assert.equal(engine.pipe.stops[0], true);
    assert.equal(engine.pipe.stops[10], true);
  } finally {
    fixture.restore();
  }
});

test('Pipe SW/PED and GR/PED couplers route their divisions into the pedal manual', async () => {
  const fixture = await createEngine();
  try {
    const { engine } = fixture;
    engine.setModel('Pipe');
    engine.setPipeStop(9, true); // Swell Fugara 8
    engine.setPipeCoupler(5, true); // SW/PED
    engine.noteOnPedal('C2');
    let voice = engine.pedal.notes.get('C2');
    assert.ok(voice.partials.some((partial) => partial.stopIndex === 9));

    engine.allNotesOff();
    engine.pipe.stops.fill(false);
    engine.setPipeStop(0, true); // Great Principal 8
    engine.setPipeCoupler(5, false);
    engine.setPipeCoupler(6, true); // GR/PED
    engine.noteOnPedal('C2');
    voice = engine.pedal.notes.get('C2');
    assert.ok(voice.partials.some((partial) => partial.stopIndex === 0));
  } finally {
    fixture.restore();
  }
});

test('B3 tonewheels follow the 60 Hz generator gear train', async () => {
  const fixture = await createEngine();
  try {
    const { engine } = fixture;
    assert.ok(Math.abs(engine._tonewheelFrequency(69) - 440) < 1e-9, 'A440 is exact');
    assert.ok(Math.abs(engine._tonewheelFrequency(24) - 20 * 85 / 104 * 2) < 1e-9);
    assert.ok(Math.abs(engine._tonewheelFrequency(108) - 20 * 84 / 77 * 192) < 1e-9, '192-tooth top wheels');
    for (let midi = 24; midi <= 114; midi += 1) assert.ok(Math.abs(engine._tonewheelDetune(midi)) < 2);
  } finally {
    fixture.restore();
  }
});

test('B3 drawbars step by 3 dB and the manuals fold back above wheel 12', async () => {
  const fixture = await createEngine();
  try {
    const { engine } = fixture;
    for (let value = 0; value < 7; value += 1) {
      const step = 20 * Math.log10(engine._hammondGain(value) / engine._hammondGain(value + 1));
      assert.ok(Math.abs(step - 3) < 1e-9);
    }
    assert.equal(engine._hammondGain(8), 0);
    engine.noteOn(0, 'C2');
    assert.equal(engine.voices[0].get('C2').partials[0].wheelMidi, 36);
  } finally {
    fixture.restore();
  }
});

test('B3 ignores velocity and percussion is single triggered', async () => {
  const fixture = await createEngine();
  try {
    const { engine } = fixture;
    engine.noteOn(0, 'C4', 0.1);
    engine.noteOn(0, 'E4', 1);
    assert.equal(engine.voices[0].get('C4').gain.gain.value, engine.voices[0].get('E4').gain.gain.value);

    Object.assign(engine.manuals[1], { percussion: true, activeBank: 'B' });
    engine.noteOn(1, 'C4');
    const first = engine.percussionVoice;
    engine.noteOn(1, 'E4');
    assert.equal(engine.percussionVoice, first, 'legato notes do not retrigger');
    engine.noteOff(1, 'C4');
    engine.noteOff(1, 'E4');
    assert.equal(engine.percussionVoice, null);
  } finally {
    fixture.restore();
  }
});

test('B3 released contacts are unplugged from the free-running tonewheels', async () => {
  const fixture = await createEngine();
  try {
    const { context, engine } = fixture;
    const timers = [];
    context.createConstantSource = () => {
      const timer = { start() {}, stop() {} };
      timers.push(timer);
      return timer;
    };
    engine.noteOn(0, 'C4');
    const [partial] = engine.voices[0].get('C4').partials;
    const unplugged = [];
    partial.oscillator.disconnect = (node) => unplugged.push(node);
    engine.noteOff(0, 'C4');
    timers.forEach((timer) => timer.onended?.());
    assert.ok(unplugged.includes(partial.gain));
  } finally {
    fixture.restore();
  }
});

test('B3 uses the sweeping scanner while combo models keep their own vibrato', async () => {
  const fixture = await createEngine();
  try {
    const { engine } = fixture;
    const taps = engine.manualBus[0].scannerTaps;
    assert.ok(Math.abs(taps.reduce((sum, tap) => sum + tap.pickupMean, 0) - 1) < 1e-6);
    assert.ok(taps.every((tap) => tap.pickupDepth.gain.value === 1 && tap.depth.gain.value === 0));
    engine.setModel('VX');
    assert.ok(taps.every((tap) => tap.pickupDepth.gain.value === 0 && tap.depth.gain.value > 0));
    assert.ok(taps.every((tap) => tap.tap.gain.value === tap.comboWeight));
  } finally {
    fixture.restore();
  }
});

test('B3 notes queued ahead of time stay closed until they start', async () => {
  const fixture = await createEngine();
  try {
    const { engine } = fixture;
    engine.noteOn(0, 'C4', 0.9, 2);
    const voice = engine.voices[0].get('C4');
    const firstEvent = (param) => param.events[0];
    assert.deepEqual(firstEvent(voice.partials[0].gain.gain).slice(0, 3), ['set', 0, 2]);
    assert.equal(firstEvent(voice.gain.gain)[2], 2);
  } finally {
    fixture.restore();
  }
});

test('Combo organs share divider sources between keys and unplug them on release', async () => {
  const fixture = await createEngine();
  try {
    const { engine } = fixture;
    engine.setModel('VX');
    engine.noteOn(0, 'C4');
    engine.noteOn(1, 'C5');
    // C4's 4' footage and C5's 8' footage are the same divided pitch.
    assert.equal(engine.voices[0].get('C4').partials[2].oscillator, engine.voices[1].get('C5').partials[1].oscillator);
    const voice = engine.voices[0].get('C4');
    engine.noteOff(0, 'C4');
    assert.ok([...voice.partials, ...voice.twins].every((link) => link.oscillator.stopped.length === 0));
  } finally {
    fixture.restore();
  }
});

test('Mono pedal bass falls back to a pedal that is still held', async () => {
  const fixture = await createEngine();
  try {
    const { engine } = fixture;
    engine.setModel('VX');
    engine.noteOnPedal('C2');
    engine.noteOnPedal('G2');
    engine.noteOffPedal('G2');
    assert.deepEqual([...engine.pedal.notes.keys()], ['C2']);
    engine.noteOffPedal('C2');
    assert.equal(engine.pedal.notes.size, 0);
    engine.noteOnPedal('C2');
    engine.allNotesOff();
    assert.equal(engine.pedal.held.length, 0);
  } finally {
    fixture.restore();
  }
});

test('Pedals bypass the manual vibrato on every model', async () => {
  const fixture = await createEngine();
  try {
    const { engine } = fixture;
    for (const model of ['B3', 'VX', 'Farf', 'Pipe']) {
      engine.setModel(model);
      engine.noteOnPedal('C2');
      assert.deepEqual(engine.pedal.notes.get('C2').gain.connections, [engine.output], model);
      engine.allNotesOff();
    }
  } finally {
    fixture.restore();
  }
});

test('PED/GR LOW leaves the other held Great keys sounding untouched', async () => {
  const fixture = await createEngine();
  try {
    const { engine } = fixture;
    engine.setModel('Pipe');
    engine.setPipeStop(0, true);
    engine.setPipeStop(18, true);
    engine.setPipeCoupler(0, true);
    engine.noteOn(0, 'C3');
    engine.noteOn(0, 'E4');
    const upper = engine.voices[0].get('E4').partials;
    engine.noteOn(0, 'G4');
    assert.equal(engine.voices[0].get('E4').partials, upper);
  } finally {
    fixture.restore();
  }
});

test('The drive stage keeps headroom, so full registrations are not hard clipped', async () => {
  const fixture = await createEngine();
  try {
    const { engine } = fixture;
    engine.setModel('VX');
    assert.ok(engine.preDrive.gain.value * engine.postDrive.gain.value === 1 && engine.preDrive.gain.value < 0.5);
  } finally {
    fixture.restore();
  }
});

test('Moving a pipe drawbar under held keys only touches the rank that changed', async () => {
  const fixture = await createEngine();
  try {
    const { context, engine } = fixture;
    engine.setModel('Pipe');
    engine.setDrawbar(0, 0, 0);
    engine.noteOn(0, 'C3');
    const voice = engine.voices[0].get('C3');
    const principal = [...voice.partials];
    assert.ok(principal.length > 0);

    const oscillators = context.oscillators.length;
    const noise = context.bufferSources.length;
    for (let i = 0; i < 50; i += 1) engine.setDrawbar(0, 0, 0);
    assert.equal(context.oscillators.length, oscillators, 'an unchanged registration rebuilds nothing');

    engine.setDrawbar(0, 3, 0);
    assert.equal(context.oscillators.length, oscillators + 1);
    assert.equal(context.bufferSources.length, noise, 'drawing a stop adds no attack noise');
    assert.ok(principal.every((partial) => voice.partials.includes(partial) && partial.oscillator.stopped.length === 0));

    const octave = voice.partials.find((partial) => partial.stopIndex === 3);
    engine.setDrawbar(0, 3, 8);
    assert.ok(octave.gain.gain.events.some((event) => event[0] === 'target' && event[1] === 0));
    assert.deepEqual(voice.partials, principal);
  } finally {
    fixture.restore();
  }
});

test('Keys and couplers that open the same pipe share one source', async () => {
  const fixture = await createEngine();
  try {
    const { context, engine } = fixture;
    engine.setModel('Pipe');
    engine.setPipeStop(9, true);
    engine.noteOn(1, 'C4');
    engine.noteOff(1, 'C4');
    const before = context.oscillators.length;
    engine.noteOn(1, 'C4');
    assert.equal(context.oscillators.length, before);
  } finally {
    fixture.restore();
  }
});
