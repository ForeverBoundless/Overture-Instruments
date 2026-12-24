/**
 * omni/panel/values.js - pure value logic for front-panel components.
 * No DOM and no audio objects, so every rule here is unit tested directly.
 */
export const clampNumber = (value, min, max) => Math.min(max, Math.max(min, Number.isFinite(Number(value)) ? Number(value) : min));
const given = (value) => value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value));

const NOTE_NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
export const noteName = (midi) => {
  const note = Math.round(clampNumber(midi, 0, 127));
  return NOTE_NAMES[note % 12] + (Math.floor(note / 12) - 1);
};

/**
 * Effective operating range of a control. A component may narrow a bound
 * parameter's range but can never push the engine outside its limits.
 */
export function resolveRange(component = {}, parameter = null) {
  const limitMin = parameter ? Number(parameter.min) : -1e6;
  const limitMax = parameter ? Number(parameter.max) : 1e6;
  let min = given(component.rangeMin) ? clampNumber(component.rangeMin, limitMin, limitMax) : (parameter ? limitMin : 0);
  let max = given(component.rangeMax) ? clampNumber(component.rangeMax, limitMin, limitMax) : (parameter ? limitMax : 1);
  if (!(max > min)) {
    min = parameter ? limitMin : 0;
    max = parameter ? limitMax : 1;
  }
  const declaredStep = given(component.step) && Number(component.step) > 0 ? Number(component.step) : 0;
  const engineStep = Number(parameter?.step) > 0 ? Number(parameter.step) : 0;
  // An integer engine parameter stays integral whatever the panel asks for.
  const step = engineStep >= 1 ? Math.max(engineStep, declaredStep) : (declaredStep || engineStep);
  let curve = component.curve && component.curve !== 'auto' ? component.curve : (parameter?.log ? 'log' : 'linear');
  if (curve === 'log' && !(min > 0)) curve = 'linear';
  return { min, max, step, curve };
}

export function toRatio(range, value) {
  const number = clampNumber(value, range.min, range.max);
  if (range.max <= range.min) return 0;
  if (range.curve === 'log') return Math.log(number / range.min) / Math.log(range.max / range.min);
  const linear = (number - range.min) / (range.max - range.min);
  return range.curve === 'exp' ? Math.sqrt(linear) : linear;
}

export function quantize(range, value) {
  let number = clampNumber(value, range.min, range.max);
  if (range.step > 0) {
    number = range.min + Math.round((number - range.min) / range.step) * range.step;
    number = Number(number.toFixed(6));
  }
  return clampNumber(number, range.min, range.max);
}

export function fromRatio(range, ratio, { exact = false } = {}) {
  const t = clampNumber(ratio, 0, 1);
  let value;
  if (range.curve === 'log') value = range.min * Math.pow(range.max / range.min, t);
  else value = range.min + (range.curve === 'exp' ? t * t : t) * (range.max - range.min);
  return exact ? clampNumber(value, range.min, range.max) : quantize(range, value);
}

/** Snap a 0..1 position to evenly spaced detents and, optionally, a magnetic centre. */
export function applyDetents(ratio, component = {}) {
  let t = clampNumber(ratio, 0, 1);
  const count = Math.round(Number(component.detentCount) || 0);
  if (count >= 2) t = Math.round(t * (count - 1)) / (count - 1);
  if (component.centerDetent && Math.abs(t - 0.5) < 0.04) t = 0.5;
  return t;
}

/** New 0..1 position after a pointer drag from `start`. */
export function dragRatio(start, dx, dy, component = {}, fine = false) {
  const sensitivity = clampNumber(component.sensitivity ?? 1, 0.25, 4);
  const travel = (component.dragMode === 'horizontal' ? dx : -dy) * (component.invert ? -1 : 1);
  return clampNumber(start + (travel / 180) * sensitivity * (fine ? 0.2 : 1), 0, 1);
}

/** Relative encoder movement. `ticks` is the signed number of detents passed. */
export function encoderNext(range, value, ticks, component = {}) {
  const speed = Math.abs(ticks) > 1 ? 1 + (Math.abs(ticks) - 1) * clampNumber(component.acceleration ?? 1, 0, 4) * 0.5 : 1;
  const increment = given(component.increment) && Number(component.increment) > 0
    ? Number(component.increment)
    : (range.step >= 1 ? range.step : 0);
  let next;
  if (increment) next = Number(value) + ticks * speed * increment;
  else next = fromRatio(range, toRatio(range, value) + ticks * speed * 0.01, { exact: true });
  if (component.wrap) {
    const span = range.max - range.min + (range.step >= 1 ? range.step : 0);
    if (next > range.max) next = range.min + ((next - range.min) % span);
    else if (next < range.min) next = range.max - ((range.max - next) % span) + (range.step >= 1 ? range.step : 0);
  }
  return quantize(range, next);
}

export function unitOfParameter(parameter) {
  const match = /\(([^)=]+)\)\s*$/.exec(parameter?.label || '');
  if (!match) return '';
  const unit = match[1].trim();
  return ['Hz', 's', 'ms', 'cents', 'BPM', 'semitones', 'octaves', 'dB', 'MIDI', 'Q'].includes(unit) ? unit : '';
}

/**
 * Text for a readout. `options` (list of {value,label}) wins over numeric
 * formatting; an empty unit inherits the bound parameter's unit and "-" hides it.
 */
export function formatValue(value, component = {}, context = {}) {
  const { range = { min: 0, max: 1, step: 0 }, parameter = null, options = null } = context;
  const prefix = component.prefix || '';
  if (options?.length) {
    const match = options.reduce((best, item) => (Math.abs(item.value - value) < Math.abs(best.value - value) ? item : best), options[0]);
    return prefix + match.label;
  }
  if (!Number.isFinite(Number(value))) return prefix + '--';
  let number = Number(value);
  if (given(component.displayMin) && given(component.displayMax)) {
    number = Number(component.displayMin) + toRatio(range, number) * (Number(component.displayMax) - Number(component.displayMin));
  }
  const format = component.valueFormat || 'number';
  const fixed = Number(component.decimals) >= 0 && component.decimals !== null && component.decimals !== undefined ? Number(component.decimals) : null;
  if (format === 'note') return prefix + noteName(number);
  if (format === 'onoff') return prefix + (toRatio(range, value) > 0.5 ? 'ON' : 'OFF');
  if (format === 'percent') return prefix + (toRatio(range, value) * 100).toFixed(fixed ?? 0) + '%';
  if (format === 'db') return prefix + (number > 0 ? (20 * Math.log10(number)).toFixed(fixed ?? 1) : '-∞') + ' dB';
  let unit = component.unit === '-' ? '' : (component.unit || '');
  if (!component.unit) unit = unitOfParameter(parameter);
  if (!component.unit && unit === 'Hz' && Math.abs(number) >= 1000) { number /= 1000; unit = 'kHz'; }
  if (!component.unit && unit === 's' && Math.abs(number) < 1) { number *= 1000; unit = 'ms'; }
  let decimals = fixed;
  if (decimals === null) {
    const size = Math.abs(number);
    if (format === 'integer' || (range.step >= 1 && !given(component.displayMin)) || unit === 'ms') decimals = 0;
    else decimals = size >= 100 ? 0 : size >= 10 ? 1 : 2;
  }
  return prefix + number.toFixed(format === 'integer' ? 0 : decimals) + (unit ? (unit === '%' ? '%' : ' ' + unit) : '');
}

/** "value=Label" per line (or comma separated). A bare entry is its own index. */
export function parseOptionList(text) {
  return String(text || '').split(/[\n,]/).map((line) => line.trim()).filter(Boolean).slice(0, 32).map((line, index) => {
    const match = /^(-?\d+(?:\.\d+)?)\s*=\s*(.*)$/.exec(line);
    return match ? { value: Number(match[1]), label: match[2].trim() || match[1] } : { value: index, label: line };
  });
}

/** Extra indicator states: "threshold #rrggbb LABEL" per line, ascending. */
export function parseStates(text) {
  return String(text || '').split('\n').map((line) => /^\s*(-?\d+(?:\.\d+)?)\s+(#[0-9a-f]{6})\s*(.*)$/i.exec(line))
    .filter(Boolean).slice(0, 8)
    .map((match) => ({ at: Number(match[1]), color: match[2], label: match[3].trim() }))
    .sort((a, b) => a.at - b.at);
}

/** Whether an indicator is lit for a numeric reading. */
export function conditionMet(value, component = {}) {
  const low = Number(component.threshold ?? 0.5);
  const high = Number(component.thresholdHigh ?? 1);
  let met;
  if (component.condition === 'below') met = value < low;
  else if (component.condition === 'between') met = value >= Math.min(low, high) && value <= Math.max(low, high);
  else if (component.condition === 'equals') met = Math.abs(value - low) < 0.005;
  else met = value >= low;
  return component.invert ? !met : met;
}

/** Peak level of an audio block mapped onto a meter: 0..1. */
export function meterLevel(peak, component = {}) {
  const magnitude = Math.max(0, Number(peak) || 0);
  if (component.scale === 'linear') return Math.min(1, magnitude);
  const floor = clampNumber(component.floorDb ?? -48, -90, -6);
  if (magnitude <= 0) return 0;
  return clampNumber((20 * Math.log10(magnitude) - floor) / -floor, 0, 1);
}

/** Meter ballistics: separate rise and fall time constants. */
export function ballistics(previous, target, elapsedMs, attackMs, releaseMs) {
  const time = target > previous ? Number(attackMs) || 0 : Number(releaseMs) || 0;
  if (time <= 0) return target;
  return previous + (target - previous) * (1 - Math.exp(-Math.max(0, elapsedMs) / time));
}

/** Parses a drawbar registration such as "888000000" into nine 0..1 positions. */
export function parseRegistration(text) {
  const digits = String(text || '').replace(/[^0-8]/g, '');
  return digits.length === 9 ? [...digits].map((digit) => Number(digit) / 8) : null;
}

export function parseIntervals(text) {
  const list = String(text || '').split(/[,\s]+/).filter(Boolean).map(Number)
    .filter((value) => Number.isInteger(value) && value >= -48 && value <= 48);
  return [...new Set(list.length ? list : [0])].slice(0, 8);
}

/** Replaces {token} markers. Unknown tokens stay visible so typos are obvious. */
export function renderTemplate(text, resolve) {
  return String(text ?? '').replace(/\{([^{}\n]{1,60})\}/g, (match, token) => {
    const value = resolve(token.trim());
    return value === null || value === undefined ? match : String(value);
  });
}

/** Fits a line into a fixed character cell row, scrolling when asked. */
export function fitLine(line, columns, align = 'left', overflow = 'clip', offset = 0) {
  const chars = [...String(line)];
  if (chars.length > columns) {
    if (overflow !== 'scroll') return chars.slice(0, columns).join('');
    const loop = [...chars, ' ', ' ', ' '];
    const start = Math.floor(offset) % loop.length;
    return Array.from({ length: columns }, (_, index) => loop[(start + index) % loop.length]).join('');
  }
  const space = columns - chars.length;
  const left = align === 'right' ? space : align === 'center' ? Math.floor(space / 2) : 0;
  return ' '.repeat(left) + chars.join('') + ' '.repeat(space - left);
}
