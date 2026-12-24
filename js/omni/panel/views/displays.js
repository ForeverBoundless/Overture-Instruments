/** Level meters, indicator lamps, LCD and OLED displays. */
import { make } from './common.js?v=20261223-panel-r1';
import { toRatio, meterLevel, ballistics, conditionMet, parseStates, renderTemplate, fitLine, clampNumber } from '../values.js?v=20261223-panel-r1';

// ------------------------------------------------------------------ meter
function meterTarget(v) {
  const { component: c, rt, app } = v;
  if (c.sourceType === 'parameter') {
    if (!c.bind) return 0;
    const control = v.control();
    return control.bound ? toRatio(control.range, control.get()) : 0;
  }
  if (c.sourceType === 'velocity') return rt.activeNotes.size ? meterLevel(rt.lastVelocity, c) : 0;
  if (!app.ctx) return 0;
  return meterLevel(rt.peak(c.sourceType === 'signal' ? c.signal : 'master'), c);
}

function meterText(v, level) {
  const { component: c, rt, app } = v;
  if (c.sourceType === 'parameter') {
    const control = c.bind ? v.control() : null;
    return control?.bound ? rt.format(c, control) : '--';
  }
  if (c.sourceType !== 'velocity' && !app.ctx) return 'OFF';
  if (c.scale === 'db' && c.valueFormat !== 'percent') return level <= 0 ? '-∞ dB' : (c.floorDb * (1 - level)).toFixed(Math.max(0, c.decimals)) + ' dB';
  return Math.round(level * 100) + '%';
}

const zoneColor = (c, at) => (at >= c.dangerAt / 100 ? c.colorHigh || '#f87171' : at >= c.warnAt / 100 ? c.colorMid || '#ffb75e' : c.colorLow || '#82e6a8');
/** The vertical option also applies to segmented meters; the needle ignores it. */
const meterVertical = (c) => c.orientation === 'vertical' && c.meterStyle !== 'needle';

function needleMarkup(c, level, peak, accent, legend, width = 100) {
  const point = (t, r) => { const a = (-60 + t * 120) * Math.PI / 180; return [50 + Math.sin(a) * r, 58 - Math.cos(a) * r]; };
  const arc = (from, to, stroke) => {
    if (to <= from) return '';
    const [x1, y1] = point(from, 44); const [x2, y2] = point(to, 44);
    return '<path d="M' + x1 + ' ' + y1 + ' A44 44 0 0 1 ' + x2 + ' ' + y2 + '" fill="none" stroke="' + stroke + '" stroke-width="4"/>';
  };
  const warn = Math.min(c.warnAt, c.dangerAt) / 100; const danger = c.dangerAt / 100;
  let out = arc(0, warn, c.colorLow || '#82e6a8') + arc(warn, danger, c.colorMid || '#ffb75e') + arc(danger, 1, c.colorHigh || '#f87171');
  if (c.showScale) for (let i = 0; i <= 10; i += 1) { const [x1, y1] = point(i / 10, 37); const [x2, y2] = point(i / 10, 40); out += '<path d="M' + x1 + ' ' + y1 + 'L' + x2 + ' ' + y2 + '" stroke="' + legend + '" stroke-width=".8"/>'; }
  if (c.peakHold) { const [px, py] = point(peak, 44); out += '<circle cx="' + px + '" cy="' + py + '" r="2" fill="' + legend + '"/>'; }
  const [nx, ny] = point(level, 40);
  return out + '<path d="M50 58L' + nx + ' ' + ny + '" stroke="' + accent + '" stroke-width="2" stroke-linecap="round"/><circle cx="50" cy="58" r="4" fill="' + accent + '"/>';
}

const meter = {
  mount(v) {
    const { component: c, node } = v;
    const vertical = meterVertical(c);
    const box = make('div', 'ofp-meter' + (vertical ? ' is-vertical' : '') + ' is-' + c.meterStyle, node);
    let fill = null; let marker = null; let segments = []; let svg = null;
    if (c.meterStyle === 'needle') {
      svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('viewBox', '0 0 100 64');
      box.appendChild(svg);
    } else if (c.meterStyle === 'segmented') {
      segments = Array.from({ length: c.segments }, (_, index) => {
        const segment = make('span', 'ofp-meter__segment', box);
        segment.style.setProperty('--zone', zoneColor(c, (index + 0.5) / c.segments));
        return segment;
      });
    } else {
      fill = make('span', 'ofp-meter__fill', box);
      const stop = (value) => value + '%';
      box.style.setProperty('--ofp-zones', 'linear-gradient(' + (vertical ? '0deg' : '90deg') + ',' + (c.colorLow || '#82e6a8') + ' 0 ' + stop(c.warnAt) + ',' + (c.colorMid || '#ffb75e') + ' ' + stop(c.warnAt) + ' ' + stop(c.dangerAt) + ',' + (c.colorHigh || '#f87171') + ' ' + stop(c.dangerAt) + ')');
      if (c.peakHold) marker = make('span', 'ofp-meter__peak', box);
    }
    if (c.showScale && c.meterStyle !== 'needle') make('div', 'ofp-meter__scale' + (vertical ? ' is-vertical' : ''), node);
    const output = c.showValue !== 'never' ? make('output', 'ofp-component__value', node) : null;
    if (output) output.dataset.ofpRole = 'value';
    let level = 0; let peak = 0; let peakAt = 0; let last = 0; let painted = '';
    const paint = () => {
      // Skip DOM work while nothing visibly changes.
      const signature = level.toFixed(3) + '|' + peak.toFixed(3);
      const label = meterText(v, level);
      if (output && output.textContent !== label) output.textContent = label;
      if (signature === painted) return;
      painted = signature;
      box.dataset.level = level.toFixed(3);
      if (svg) svg.innerHTML = needleMarkup(c, level, peak, 'var(--ofp-control-accent)', 'var(--ofp-control-text)');
      segments.forEach((segment, index) => {
        segment.classList.toggle('is-on', level > index / segments.length + 1e-6);
        segment.classList.toggle('is-peak', c.peakHold && peak > 0 && Math.ceil(peak * segments.length) - 1 === index);
      });
      if (fill) fill.style.setProperty('--ofp-level', String(level));
      if (marker) marker.style.setProperty('--ofp-level', String(peak));
    };
    v.meterState = () => ({ level, peak });
    const advance = (time) => {
      const target = meterTarget(v);
      const elapsed = last ? Math.min(200, time - last) : 16;
      last = time;
      level = ballistics(level, target, elapsed, c.attackMs, c.releaseMs);
      if (level < 0.001) level = 0;
      if (level >= peak || time - peakAt > c.holdMs) { if (level >= peak) peakAt = time; peak = level; }
      paint();
    };
    // A parameter readout follows its value immediately; signals need frames.
    if (c.sourceType !== 'parameter') v.frame(advance);
    return () => {
      if (c.sourceType === 'parameter') { level = meterTarget(v); peak = Math.max(c.peakHold ? peak : 0, level); }
      paint();
    };
  },
  svg(v) {
    const { component: c, draw } = v;
    const state = v.live?.meterState?.() || { level: meterTarget(v), peak: meterTarget(v) };
    const { level, peak } = state;
    const label = c.showValue === 'never' ? '' : draw.text(c.x + c.w / 2, c.y + c.h - 8, meterText(v, level), draw.accent, 9, 'middle', 'font-family="monospace"');
    if (c.meterStyle === 'needle') {
      const height = Math.max(20, c.h - 40);
      return '<svg x="' + (c.x + 8) + '" y="' + (c.y + 22) + '" width="' + (c.w - 16) + '" height="' + height + '" viewBox="0 0 100 64">' + needleMarkup(c, level, peak, draw.accent, draw.legend) + '</svg>' + label;
    }
    const vertical = meterVertical(c);
    const x = vertical ? c.x + c.w / 2 - 8 : c.x + 12;
    const y = vertical ? c.y + 26 : c.y + c.h / 2 - 6;
    const width = vertical ? 16 : c.w - 24;
    const height = vertical ? Math.max(20, c.h - 46) : 12;
    let out = draw.rect(x, y, width, height, '#101820', '#667580', 3);
    const count = c.meterStyle === 'segmented' ? c.segments : 40;
    for (let index = 0; index < count; index += 1) {
      if (level <= index / count + 1e-6) continue;
      const size = (vertical ? height : width) / count;
      const gap = c.meterStyle === 'segmented' ? 1 : 0;
      const color = zoneColor(c, (index + 0.5) / count);
      out += vertical ? draw.rect(x + 2, y + height - (index + 1) * size + gap, width - 4, size - gap, color, 'none', 0) : draw.rect(x + index * size, y + 2, size - gap, height - 4, color, 'none', 0);
    }
    return out + label;
  },
};

// ------------------------------------------------------------------ indicator
function ledReading(v) {
  const { component: c, rt, app } = v;
  if (c.sourceType === 'on') return { lit: true, value: 1 };
  if (c.sourceType === 'off') return { lit: false, value: 0 };
  if (c.sourceType === 'power') return { lit: c.invert ? !app.ctx : Boolean(app.ctx), value: app.ctx ? 1 : 0 };
  if (c.sourceType === 'notes') return { lit: c.invert ? !rt.activeNotes.size : rt.activeNotes.size > 0, value: rt.activeNotes.size };
  let value = null;
  if (c.sourceType === 'signal') value = app.ctx && c.signal ? rt.peak(c.signal) : null;
  else if (c.sourceType === 'parameter') {
    const control = c.bind ? v.control() : null;
    value = control?.bound ? control.get() : null;
  } else if (c.sourceType === 'control') {
    const other = v.editor.state.components.find((item) => item.id === c.controlId);
    if (other) value = other.type === 'pad' ? Number(rt.isHeld(other.id)) : rt.control(other).get();
  }
  if (value === null) return { lit: false, value: 0 };
  return { lit: conditionMet(value, c), value };
}

function ledAppearance(c, reading) {
  const state = parseStates(c.states).filter((item) => reading.value >= item.at).pop();
  const lit = reading.lit || Boolean(state);
  return { lit, color: state?.color || c.colorOn || '', label: state?.label || (lit ? c.labelOn : c.labelOff) || c.label || 'STATUS' };
}

const led = {
  mount(v) {
    const { component: c, node } = v;
    const lamp = make('span', 'ofp-led', node);
    lamp.dataset.shape = c.shape;
    lamp.style.setProperty('--ofp-led-size', c.ledSize + 'px');
    lamp.style.setProperty('--ofp-off', String(c.offLevel));
    lamp.style.setProperty('--ofp-bright', String(c.brightness));
    lamp.style.setProperty('--ofp-blink', (1 / c.blinkHz) + 's');
    const label = make('span', 'ofp-led__label', node);
    let until = 0;
    const paint = (time) => {
      const reading = ledReading(v);
      if (reading.lit) until = time + c.holdMs;
      const held = !reading.lit && time < until;
      const look = ledAppearance(c, held ? { ...reading, lit: true } : reading);
      lamp.classList.toggle('is-on', look.lit);
      lamp.classList.toggle('is-blink', look.lit && c.blink === 'blink');
      lamp.classList.toggle('is-pulse', look.lit && c.blink === 'pulse');
      lamp.style.setProperty('--ofp-lamp', look.color || 'var(--ofp-control-accent)');
      lamp.setAttribute('role', 'img');
      lamp.setAttribute('aria-label', look.label + (look.lit ? ' on' : ' off'));
      if (label.textContent !== look.label) label.textContent = look.label;
    };
    // Frames catch short notes and signal peaks and time out the hold.
    if (['signal', 'notes', 'control', 'parameter'].includes(c.sourceType)) v.frame(paint);
    return () => paint(performance.now());
  },
  svg(v) {
    const { component: c, draw } = v;
    const look = ledAppearance(c, ledReading(v));
    const color = look.color || draw.accent;
    const size = c.ledSize;
    const cx = c.x + c.w / 2 - 18; const cy = c.y + c.h * 0.62;
    const fill = look.lit ? color : '#202b35';
    const shape = c.shape === 'round'
      ? '<circle cx="' + cx + '" cy="' + cy + '" r="' + size / 2 + '" fill="' + fill + '" stroke="' + color + '"/>'
      : draw.rect(cx - (c.shape === 'bar' ? size : size / 2), cy - (c.shape === 'bar' ? size / 4 : size / 2), c.shape === 'bar' ? size * 2 : size, c.shape === 'bar' ? size / 2 : size, fill, color, 2);
    return shape + draw.text(cx + size + 6, cy + 3, look.label, draw.legend, 8);
  },
};

// ------------------------------------------------------------------ text displays
/** Source described by a display's own binding or its signal selector. */
function boundControl(v) {
  if (!v.component.bind) return null;
  const control = v.control();
  return control.bound ? control : null;
}

export function displayModel(v, scroll = 0) {
  const { component: c, rt, app, editor } = v;
  const rows = c.rows; const cols = c.cols;
  const finish = (lines, extra = {}) => ({
    rows, cols, off: false, ...extra,
    lines: Array.from({ length: rows }, (_, i) => {
      const line = c.uppercase ? String(lines[i] ?? '').toUpperCase() : String(lines[i] ?? '');
      return fitLine(line, cols, c.align, c.overflow, scroll);
    }),
  });
  if (c.dimWhenOff && !app.ctx) return finish(String(c.inactiveText || '').split('\n'), { off: true });
  const pair = (name, value) => {
    const room = cols - [...value].length - 1;
    return room < 1 ? value : fitLine(name, room) + ' ' + value;
  };
  const bar = (ratio) => '█'.repeat(Math.round(ratio * cols)) + '·'.repeat(cols - Math.round(ratio * cols));

  const touched = rt.lastTouched;
  if (c.followTouched && touched && performance.now() - touched.at < c.followMs) {
    const other = editor.state.components.find((item) => item.id === touched.id);
    if (other && other.id !== c.id && !['screen', 'oled', 'pad', 'keyboard', 'button', 'module', 'label', 'section', 'led', 'meter'].includes(other.type)) {
      const control = rt.control(other);
      return finish([other.label, rt.format(other, control), bar(toRatio(control.range, control.get()))], { touched: true });
    }
  }
  if (c.contentMode === 'readout') {
    const control = boundControl(v);
    if (!control) return finish([c.title || c.label, c.placeholder]);
    return finish([c.title || control.name, rt.format(c, control), control.options ? control.moduleName : bar(toRatio(control.range, control.get()))]);
  }
  if (c.contentMode === 'list') {
    const lines = c.items.map((item) => {
      const [moduleId, key] = item.split('.');
      const found = rt.parameter(moduleId, key);
      if (!found) return pair(key || item, '--');
      const control = rt.parameterControl({ ...c, rangeMin: null, rangeMax: null }, found.module, found.parameter);
      return pair(control.name, rt.format(c, control));
    });
    return finish(lines.length ? lines : [c.placeholder]);
  }
  if (c.contentMode === 'meter') {
    const control = boundControl(v);
    let ratio = 0; let value = '';
    if (control) { ratio = toRatio(control.range, control.get()); value = rt.format(c, control); }
    else if (app.ctx) { ratio = meterLevel(rt.peak(c.signal || 'master')); value = Math.round(ratio * 100) + '%'; }
    return finish([pair(c.title || control?.name || 'LEVEL', value), bar(ratio)]);
  }
  if (c.contentMode === 'status') {
    return finish([app.patch.name || 'Untitled', pair('AUDIO', app.ctx ? 'ON' : 'OFF'), pair('NOTE', rt.token(c, 'note')), pair('VOICE', (app.voiceMode || 'poly').toUpperCase())]);
  }
  if (c.contentMode === 'scope' || c.contentMode === 'spectrum') return finish([c.title], { graph: c.contentMode });
  const rendered = renderTemplate(c.text, (token) => rt.token(c, token));
  return finish(rendered.split('\n'));
}

const DEFAULT_SCREEN = { screen: ['#071a22', '#9fe8f5'], oled: ['#02060a', '#7de4ff'] };
function screenColors(c) {
  const [back, ink] = DEFAULT_SCREEN[c.type];
  const background = c.screenColor || back; const foreground = c.inkColor || ink;
  return c.invertScreen ? [foreground, background] : [background, foreground];
}
function screenMetrics(c) {
  const width = c.w - 2 * c.padding - 14;
  const height = c.h - 2 * c.padding - (c.showTitle ? 14 + c.gap : 0) - 8;
  const size = clampNumber(Math.min(width / (c.cols * 0.61), height / (c.rows * 1.2)), 5, 48);
  return { width, height: Math.max(12, height), size };
}

function graphPoints(v, mode, width, height) {
  const tap = v.app.ctx ? v.rt.tap(v.component.signal || 'master') : null;
  const count = 96;
  if (mode === 'spectrum') {
    if (!tap) return [];
    tap.analyser.getByteFrequencyData(tap.spectrum);
    const top = Math.floor(tap.spectrum.length * 0.6);
    // Logarithmic bin spacing keeps the low octaves readable.
    return Array.from({ length: count }, (_, i) => [i / (count - 1) * width, height - tap.spectrum[Math.floor(Math.pow(top, i / (count - 1)))] / 255 * height]);
  }
  if (!tap) return [[0, height / 2], [width, height / 2]];
  tap.analyser.getFloatTimeDomainData(tap.wave);
  let start = 0;
  // Trigger on a rising zero crossing so periodic waves stand still.
  for (let i = 1; i < tap.wave.length / 2; i += 1) if (tap.wave[i - 1] < 0 && tap.wave[i] >= 0) { start = i; break; }
  return Array.from({ length: count }, (_, i) => [i / (count - 1) * width, height / 2 - clampNumber(tap.wave[start + i * 5] || 0, -1, 1) * height / 2]);
}

const display = {
  mount(v) {
    const { component: c, node } = v;
    const [background, ink] = screenColors(c);
    const panel = make('div', 'ofp-display ofp-display--' + c.type, node);
    panel.style.setProperty('--ofp-screen', background);
    panel.style.setProperty('--ofp-ink', ink);
    panel.style.filter = 'brightness(' + c.brightness + ')';
    const metrics = screenMetrics(c);
    panel.style.fontSize = metrics.size + 'px';
    const body = make('div', 'ofp-display__body', panel);
    body.style.opacity = String(c.contrast);
    const lines = Array.from({ length: c.rows }, () => make('span', 'ofp-display__line', body));
    const graph = c.contentMode === 'scope' || c.contentMode === 'spectrum';
    let canvas = null;
    if (graph) {
      canvas = make('canvas', 'ofp-display__graph', body);
      canvas.width = Math.max(32, Math.round(metrics.width * 2));
      canvas.height = Math.max(20, Math.round((metrics.height - (c.title ? metrics.size * 1.2 : 0)) * 2));
      lines.forEach((line, i) => { line.hidden = i > 0 || !c.title; });
    }
    let last = -Infinity; const born = performance.now();
    const paint = (time) => {
      const model = displayModel(v, (time - born) / 1000 * c.scrollSpeed);
      panel.classList.toggle('is-off', model.off);
      model.lines.forEach((line, i) => { if (lines[i].textContent !== line) lines[i].textContent = line; });
      panel.setAttribute('aria-label', model.lines.map((line) => line.trim()).filter(Boolean).join(', '));
      if (!canvas) return;
      const showGraph = !model.off && !model.touched;
      canvas.hidden = !showGraph;
      lines.forEach((line, i) => { line.hidden = showGraph ? i > 0 || !c.title : false; });
      if (!showGraph) return;
      const context = canvas.getContext('2d');
      context.clearRect(0, 0, canvas.width, canvas.height);
      context.strokeStyle = ink;
      context.lineWidth = 2;
      context.beginPath();
      graphPoints(v, c.contentMode, canvas.width, canvas.height - 4).forEach(([x, y], i) => (i ? context.lineTo(x, y + 2) : context.moveTo(x, y + 2)));
      context.stroke();
    };
    v.frame((time) => {
      if (time - last < 1000 / c.refreshHz) return;
      last = time;
      paint(time);
    });
    return () => paint(performance.now());
  },
  svg(v) {
    const { component: c, draw } = v;
    const [background, ink] = screenColors(c);
    const metrics = screenMetrics(c);
    const model = displayModel(v);
    const x = c.x + c.padding; const y = c.y + c.padding + (c.showTitle && c.titlePosition === 'top' ? 14 + c.gap : 0);
    const width = c.w - 2 * c.padding; const height = metrics.height + 8;
    let out = draw.rect(x, y, width, height, background, draw.accent, 3);
    const top = y + (height - model.rows * metrics.size * 1.2) / 2;
    const opacity = 'font-family="monospace" xml:space="preserve" opacity="' + (model.off ? c.contrast * 0.3 : c.contrast) + '"';
    model.lines.forEach((line, i) => {
      if (model.graph && i > 0) return;
      out += draw.text(x + 7, top + metrics.size * (i * 1.2 + 0.95), line, ink, metrics.size, 'start', opacity);
    });
    if (model.graph && !model.off) {
      const gy = y + 4 + (c.title ? metrics.size * 1.2 : 0); const gh = height - 8 - (c.title ? metrics.size * 1.2 : 0);
      out += '<polyline fill="none" stroke="' + ink + '" stroke-width="1.2" points="' + graphPoints(v, model.graph, width - 14, gh).map(([px, py]) => (x + 7 + px).toFixed(1) + ',' + (gy + py).toFixed(1)).join(' ') + '"/>';
    }
    return out;
  },
};

export const DISPLAY_VIEWS = { meter, led, screen: display, oled: display };
