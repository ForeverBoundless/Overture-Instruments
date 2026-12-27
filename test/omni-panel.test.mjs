import test from 'node:test';
import assert from 'node:assert/strict';
import { validatePatch } from '../js/omni/graph.js?v=20261223-panel-r1';
import { COMPONENT_TYPES, fieldsFor, freshProps, sanitizeProps, parameterFits } from '../js/omni/panel/schema.js?v=20261223-panel-r1';
import { resolveRange, toRatio, fromRatio, formatValue, parseRegistration, parseIntervals, renderTemplate, encoderNext } from '../js/omni/panel/values.js?v=20261223-panel-r1';

const part = (type, extra = {}) => ({ id: 'p-' + type, type, label: type, x: 10, y: 10, w: 120, h: 100, value: 0.5, ...extra });
const load = (components) => validatePatch({ name: 'panel', modules: [{ id: 'flt1', type: 'filter', x: 0, y: 0, params: {} }], connections: [], frontPanel: { components } }).frontPanel.components;

test('every component type keeps its own settings through save and load', () => {
  const parts = COMPONENT_TYPES.map((type) => part(type, freshProps(type)));
  const once = load(parts);
  assert.equal(once.length, COMPONENT_TYPES.length);
  once.forEach((component, index) => {
    fieldsFor(component.type).forEach(({ key }) => assert.deepEqual(component[key], parts[index][key], component.type + '.' + key));
  });
  assert.deepEqual(load(once), once);
});

test('settings a component type does not declare are not stored', () => {
  const [knob, pad] = load([part('knob', { padMode: 'latch', text: 'x', rows: 3 }), part('pad', { sweep: 180, contentMode: 'scope' })]);
  ['padMode', 'text', 'rows'].forEach((key) => assert.equal(key in knob, false, key));
  ['sweep', 'contentMode'].forEach((key) => assert.equal(key in pad, false, key));
});

test('invalid values fall back or clamp', () => {
  const [knob] = load([part('knob', { sweep: 9000, decimals: 'x', dragMode: 'sideways', rangeMin: 'abc' })]);
  assert.equal(knob.sweep, 330);
  assert.equal(knob.decimals, -1);
  assert.equal(knob.dragMode, 'vertical');
  assert.equal(knob.rangeMin, null);
  assert.equal(sanitizeProps('led', { colorOn: 'red' }).colorOn, '');
});

test('panels saved before component settings still behave the same', () => {
  const [button, drawbars, keyboard] = load([
    part('button', { action: 'toggle', bind: { moduleId: 'flt1', paramKey: 'resonance' } }),
    part('drawbars', { value: 0.25 }),
    part('keyboard', { startNote: 36, octaves: 3 }),
  ]);
  assert.equal(button.action, 'parameter');
  assert.deepEqual(drawbars.bars, Array(9).fill(0.25));
  assert.deepEqual([keyboard.startNote, keyboard.octaves], [36, 3]);
});

test('ranges, curves and readouts follow the component', () => {
  const range = resolveRange({ rangeMin: 100, rangeMax: 1000, curve: 'log' }, { min: 20, max: 20000 });
  assert.ok(Math.abs(toRatio(range, fromRatio(range, 0.5, { exact: true })) - 0.5) < 1e-9);
  assert.equal(fromRatio(range, 0), 100);
  assert.equal(fromRatio(range, 1), 1000);
  const plain = resolveRange({}, null);
  assert.match(formatValue(0.5, { valueFormat: 'percent', decimals: 0 }, { range: plain }), /50\s?%/);
  assert.equal(encoderNext({ min: 0, max: 10, step: 1, curve: 'linear' }, 10, 1, { wrap: false, increment: 1, acceleration: 0 }), 10);
});

test('text helpers', () => {
  assert.equal(parseRegistration('888000000').length, 9);
  assert.equal(parseRegistration('99'), null);
  assert.deepEqual(parseIntervals('0, 4, 7'), [0, 4, 7]);
  assert.equal(renderTemplate('A {x} B', (name) => (name === 'x' ? 'y' : null)), 'A y B');
});

test('only suitable parameters are offered', () => {
  assert.equal(parameterFits('knob', { min: 0, max: 1 }), true);
  assert.equal(parameterFits('knob', { min: 0, max: 2, options: ['a', 'b', 'c'] }), false);
});
