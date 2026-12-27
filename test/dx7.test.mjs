import test from 'node:test';
import assert from 'node:assert/strict';
import { ALGORITHMS } from '../js/data/dx7Algorithms.js';
import { DX7_PRESETS } from '../js/data/dx7Presets.js';

let Processor;
globalThis.sampleRate = 48000;
globalThis.currentFrame = 0;
globalThis.AudioWorkletProcessor = class { constructor() { this.port = { postMessage() {} }; } };
globalThis.registerProcessor = (_name, cls) => { Processor = cls; };
globalThis.document = { addEventListener() {} };
await import('../js/engine/DX7Processor.js');
const { validateDX7 } = await import('../js/yamaha-dx7.js');

const render = (patch, func) => {
  let seed = 1;
  const random = Math.random;
  Math.random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  try {
    globalThis.currentFrame = 0;
    const processor = new Processor();
    const send = (data) => processor.port.onmessage({ data });
    send({ t: 'patch', patch: structuredClone(patch) });
    if (func) send({ t: 'func', func });
    send({ t: 'noteOn', note: 72, vel: 0.8 });
    const out = [];
    for (let block = 0; block < 60; block += 1) {
      if (block === 30) send({ t: 'noteOn', note: 48, vel: 0.8 });
      const left = new Float32Array(128);
      processor.process([], [[left, new Float32Array(128)]]);
      globalThis.currentFrame += 128;
      out.push(...left);
    }
    return out;
  } finally { Math.random = random; }
};

test('DX7 algorithm 23 feeds operators 4 and 5 from operator 6', () => {
  assert.equal(ALGORITHMS.length, 32);
  assert.deepEqual(ALGORITHMS[22], { carriers: [1, 2, 4, 5], mods: { 2: [3], 4: [6], 5: [6] }, fb: 6 });
});

test('DX7 voices gain neutral defaults, so older saved voices sound unchanged', () => {
  for (const preset of DX7_PRESETS) {
    const voice = validateDX7(preset.data);
    assert.deepEqual(voice.pitchEg.levels, [50, 50, 50, 50]);
    assert.equal(voice.ops[0].kbdScale.leftDepth, 0);
    assert.deepEqual(validateDX7(voice), voice);
    assert.deepEqual(render(voice), render(preset.data), preset.name);
  }
});

test('DX7 pitch envelope, level scaling and mono portamento change the sound safely', () => {
  const base = validateDX7(DX7_PRESETS[0].data);
  const plain = render(base);
  const pitched = structuredClone(base);
  pitched.pitchEg = { rates: [60, 60, 60, 60], levels: [80, 30, 50, 50] };
  const scaled = structuredClone(base);
  scaled.ops.forEach((op) => { op.kbdScale.rightDepth = 99; });
  for (const out of [render(pitched), render(scaled), render(base, { mono: true, portaTime: 70, portaMode: 'full' })]) {
    assert.ok(out.every(Number.isFinite));
    assert.notDeepEqual(out, plain);
  }
});
