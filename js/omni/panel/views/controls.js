/** Knobs, dials, encoders, sliders, wheels, drawbars, switches, buttons and selectors. */
import { make, escapeXML, drag, pressable, adjustable, readout, modulationIndicator } from './common.js?v=20261223-panel-r1';
import { toRatio, fromRatio, encoderNext, parseRegistration, clampNumber, formatValue } from '../values.js?v=20261223-panel-r1';
import { MODULES } from '../../modules.js?v=20261118-organ-drawbar-r1';

const FOOTAGES = ['16′', '5⅓′', '8′', '4′', '2⅔′', '2′', '1⅗′', '1⅓′', '1′'];
const ORGAN_CAPS = ['#8a4b2d', '#8a4b2d', '#eee9dc', '#eee9dc', '#22262a', '#eee9dc', '#22262a', '#22262a', '#eee9dc'];
const sweepOf = (component) => clampNumber(component.sweep ?? 270, 90, 330);
const angleOf = (component, ratio) => -sweepOf(component) / 2 + ratio * sweepOf(component);
const polar = (cx, cy, r, degrees) => [cx + Math.sin(degrees * Math.PI / 180) * r, cy - Math.cos(degrees * Math.PI / 180) * r];
const arcPath = (cx, cy, r, from, to) => {
  const [x1, y1] = polar(cx, cy, r, from); const [x2, y2] = polar(cx, cy, r, to);
  return 'M ' + x1 + ' ' + y1 + ' A ' + r + ' ' + r + ' 0 ' + (to - from > 180 ? 1 : 0) + ' 1 ' + x2 + ' ' + y2;
};

/** Lit portion of a value ring as CSS angles measured from its start. */
function setArc(component, element, ratio) {
  const sweep = sweepOf(component);
  const at = ratio * sweep;
  const origin = component.polarity === 'bipolar' ? sweep / 2 : 0;
  element.style.setProperty('--ofp-arc-start', 'calc(360deg - ' + sweep / 2 + 'deg)');
  element.style.setProperty('--ofp-arc-a', Math.min(origin, at) + 'deg');
  element.style.setProperty('--ofp-arc-b', Math.max(origin, at) + 'deg');
  element.style.setProperty('--ofp-arc-sweep', sweep + 'deg');
}

const exportReadout = (v, control) => (v.component.showValue === 'never' || v.component.showValue === 'adjusting'
  ? ''
  : v.draw.text(v.component.x + v.component.w / 2, v.component.y + v.component.h - 8, v.rt.format(v.component, control), v.draw.accent, 9, 'middle', 'font-family="monospace"'));

// ------------------------------------------------------------------ rotary
function rotarySvg(v) {
  const { component, draw } = v;
  const control = v.control();
  const ratio = toRatio(control.range, control.get());
  const cx = component.x + component.w / 2;
  const cy = component.y + component.h * 0.53;
  const r = Math.min(component.w, component.h) * 0.27;
  const sweep = sweepOf(component);
  const angle = angleOf(component, ratio);
  let shape = '<circle cx="' + cx + '" cy="' + cy + '" r="' + r * 1.08 + '" fill="#101820" stroke="' + draw.border + '" stroke-width="1.5"/>';
  if (component.type === 'dial') {
    const major = Math.round(component.majorTicks); const minor = Math.round(component.minorTicks);
    const total = (major - 1) * (minor + 1);
    for (let tick = 0; tick <= total; tick += 1) {
      const a = -sweep / 2 + (tick / total) * sweep; const isMajor = tick % (minor + 1) === 0;
      const [x1, y1] = polar(cx, cy, r * 1.12, a); const [x2, y2] = polar(cx, cy, r * (isMajor ? 1.3 : 1.2), a);
      shape += '<path d="M ' + x1 + ' ' + y1 + ' L ' + x2 + ' ' + y2 + '" stroke="' + draw.legend + '" stroke-width="' + (isMajor ? 1.6 : 0.8) + '"/>';
      if (isMajor) { const [tx, ty] = polar(cx, cy, r * 1.48, a); shape += draw.text(tx, ty + 2, dialNumber(component, control, tick / (minor + 1)), draw.legend, 6, 'middle'); }
    }
  } else if (component.type === 'knob') {
    const marks = Math.round(component.scaleMarks);
    for (let tick = 0; tick < marks && marks > 1; tick += 1) {
      const a = -sweep / 2 + (tick / (marks - 1)) * sweep;
      const [x1, y1] = polar(cx, cy, r * 1.2, a); const [x2, y2] = polar(cx, cy, r * 1.34, a);
      shape += '<path d="M ' + x1 + ' ' + y1 + ' L ' + x2 + ' ' + y2 + '" stroke="' + draw.legend + '" stroke-opacity=".7" stroke-width="1"/>';
    }
  } else {
    for (let tooth = 0; tooth < 32; tooth += 1) {
      const [x1, y1] = polar(cx, cy, r * 0.82, tooth * 11.25); const [x2, y2] = polar(cx, cy, r, tooth * 11.25);
      shape += '<path d="M ' + x1 + ' ' + y1 + ' L ' + x2 + ' ' + y2 + '" stroke="' + draw.legend + '" stroke-opacity=".75" stroke-width="1.2"/>';
    }
  }
  const showArc = component.type === 'encoder' ? component.ledRing : component.type === 'dial' || component.arc;
  if (showArc) {
    const origin = component.polarity === 'bipolar' ? 0 : -sweep / 2;
    if (Math.abs(angle - origin) > 0.5) shape += '<path d="' + arcPath(cx, cy, r * 1.08, Math.min(origin, angle), Math.max(origin, angle)) + '" fill="none" stroke="' + draw.accent + '" stroke-width="2.5"/>';
  }
  shape += '<circle cx="' + cx + '" cy="' + cy + '" r="' + r * 0.74 + '" fill="' + draw.surface + '" stroke="#aeb9c2" stroke-opacity=".55"/>';
  if (component.indicator !== 'none') {
    const pointer = component.type === 'encoder' ? (control.get() - control.range.min) / Math.max(1e-9, control.range.max - control.range.min) * 360 : angle;
    const [x1, y1] = polar(cx, cy, component.indicator === 'dot' ? r * 0.5 : r * 0.2, pointer); const [x2, y2] = polar(cx, cy, r * 0.68, pointer);
    shape += component.indicator === 'dot'
      ? '<circle cx="' + x1 + '" cy="' + y1 + '" r="' + r * 0.1 + '" fill="' + draw.accent + '"/>'
      : '<path d="M ' + x1 + ' ' + y1 + ' L ' + x2 + ' ' + y2 + '" stroke="' + draw.accent + '" stroke-width="3" stroke-linecap="round"/>';
  }
  return shape + exportReadout(v, control);
}

function dialNumber(component, control, index) {
  const major = Math.round(component.majorTicks);
  const custom = String(component.scaleLabels || '').split(',').map((item) => item.trim()).filter(Boolean);
  if (custom.length) return custom[index] ?? '';
  const value = fromRatio(control.range, index / (major - 1), { exact: true });
  const shown = formatValue(value, { ...component, unit: '-', prefix: '' }, { range: control.range, parameter: null, options: control.options });
  // Scale numbers have no room for trailing zeros.
  return shown.replace(/\.0+$|(\.\d*?)0+$/, '$1');
}

const knob = {
  mount(v) {
    const { component, node } = v;
    const control = make('div', 'ofp-knob', node);
    const sweep = sweepOf(component);
    const scale = make('div', 'ofp-knob__scale', control);
    const marks = Math.round(component.scaleMarks);
    for (let tick = 0; tick < marks && marks > 1; tick += 1) {
      const mark = make('span', 'ofp-knob__tick', scale);
      mark.style.transform = 'rotate(' + (-sweep / 2 + (tick / (marks - 1)) * sweep) + 'deg) translateY(-47px)';
      mark.classList.toggle('is-major', tick % 2 === 0);
    }
    const ring = make('div', 'ofp-knob__ring', control);
    ring.hidden = !component.arc;
    make('div', 'ofp-knob__bezel', control);
    const cap = make('div', 'ofp-knob__cap', control);
    const pointer = make('span', 'ofp-knob__indicator', cap);
    pointer.dataset.style = component.indicator;
    const input = make('div', 'ofp-knob__input', control);
    const sync = adjustable(v, input);
    const show = readout(v);
    modulationIndicator(v);
    return () => {
      const ratio = sync();
      node.style.setProperty('--ofp-value', String(ratio));
      setArc(component, ring, ratio);
      pointer.style.transform = 'rotate(' + angleOf(component, ratio) + 'deg)';
      show();
    };
  },
  svg: rotarySvg,
};

const dial = {
  mount(v) {
    const { component, node } = v;
    const control = make('div', 'ofp-dial', node);
    const scale = make('div', 'ofp-dial__scale', control);
    const sweep = sweepOf(component);
    const major = Math.round(component.majorTicks);
    const minor = Math.round(component.minorTicks);
    const total = (major - 1) * (minor + 1);
    const numbers = [];
    for (let tick = 0; tick <= total; tick += 1) {
      const angle = -sweep / 2 + (tick / total) * sweep;
      const mark = make('span', 'ofp-dial__tick', scale);
      mark.style.transform = 'rotate(' + angle + 'deg) translateY(-42px)';
      const isMajor = tick % (minor + 1) === 0;
      mark.classList.toggle('is-major', isMajor);
      if (isMajor) {
        const number = make('span', 'ofp-dial__number', scale);
        number.style.transform = 'rotate(' + angle + 'deg) translateY(-31px) rotate(' + (-angle) + 'deg)';
        numbers.push(number);
      }
    }
    make('div', 'ofp-dial__face', control);
    const needle = make('span', 'ofp-dial__needle', control);
    make('span', 'ofp-dial__hub', control);
    const input = make('div', 'ofp-dial__input', control);
    const sync = adjustable(v, input);
    const show = readout(v);
    modulationIndicator(v);
    return () => {
      const ratio = sync();
      const current = v.control();
      numbers.forEach((number, index) => { number.textContent = dialNumber(component, current, index); });
      node.style.setProperty('--ofp-value', String(ratio));
      needle.style.transform = 'rotate(' + angleOf(component, ratio) + 'deg)';
      show();
    };
  },
  svg: rotarySvg,
};

const encoder = {
  mount(v) {
    const { component, node, rt } = v;
    const control = make('div', 'ofp-knob ofp-encoder', node);
    const ring = make('div', 'ofp-knob__ring', control);
    ring.hidden = !component.ledRing;
    make('div', 'ofp-knob__bezel', control);
    const cap = make('div', 'ofp-knob__cap', control);
    const pointer = make('span', 'ofp-knob__indicator', cap);
    for (let groove = 0; groove < 24; groove += 1) {
      make('span', 'ofp-encoder__tooth', control).style.transform = 'rotate(' + (groove * 15) + 'deg)';
    }
    const input = make('div', 'ofp-knob__input', control);
    input.tabIndex = 0;
    input.dataset.ofpControl = 'true';
    input.style.touchAction = 'none';
    input.setAttribute('role', 'spinbutton');
    input.setAttribute('aria-label', component.label);
    let turns = 0;
    const step = (ticks) => {
      const current = v.control();
      const signed = ticks * (component.invert ? -1 : 1);
      current.set(current.options
        ? current.options[component.wrap
          ? ((optionIndex(current) + signed) % current.options.length + current.options.length) % current.options.length
          : clampNumber(optionIndex(current) + signed, 0, current.options.length - 1)].value
        : encoderNext(current.range, current.get(), signed, component));
      turns += signed;
      rt.touch(component);
      update();
    };
    const push = () => {
      const current = v.control();
      if (component.pushAction === 'reset') current.set(rt.defaultValue(component, current));
      else if (component.pushAction === 'toggle') current.set(current.get() > (current.range.min + current.range.max) / 2 ? current.range.min : current.range.max);
      else return;
      rt.touch(component);
      current.commit();
    };
    drag(input, {
      start: (event) => ({ y: event.clientY, x: event.clientX, rest: 0, moved: false }),
      move: (event, state) => {
        const travel = ((state.y - event.clientY) + (event.clientX - state.x)) * (Number(component.sensitivity) || 1);
        state.y = event.clientY; state.x = event.clientX; state.rest += travel;
        const pixels = 8;
        const ticks = Math.trunc(state.rest / pixels);
        if (!ticks) return;
        state.rest -= ticks * pixels;
        state.moved = true;
        step(ticks);
      },
      end: (event, state) => { if (state.moved) v.control().commit(); else push(); },
    });
    input.addEventListener('wheel', (event) => {
      if (!component.wheel || event.ctrlKey || event.metaKey) return;
      event.preventDefault(); event.stopPropagation();
      step(event.deltaY < 0 ? 1 : -1);
      v.commitSoon();
    }, { passive: false });
    input.addEventListener('keydown', (event) => {
      const steps = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1, PageUp: 5, PageDown: -5 };
      if (event.key in steps) { step(steps[event.key]); v.commitSoon(); } else if (event.key === 'Enter' || event.key === ' ') push();
      else return;
      event.preventDefault(); event.stopPropagation();
    });
    const show = readout(v);
    modulationIndicator(v);
    function optionIndex(current) {
      const value = current.get();
      return current.options.reduce((best, item, index) => (Math.abs(item.value - value) < Math.abs(current.options[best].value - value) ? index : best), 0);
    }
    function update() {
      const current = v.control();
      const ratio = toRatio(current.range, current.get());
      input.setAttribute('aria-valuenow', String(current.get()));
      input.setAttribute('aria-valuetext', rt.format(component, current));
      setArc(component, ring, ratio);
      // An encoder has no end stops: the cap turns by detents, not by value.
      pointer.style.transform = 'rotate(' + (turns * 360 / component.stepsPerTurn) + 'deg)';
      show();
    }
    return update;
  },
  svg: rotarySvg,
};

// ------------------------------------------------------------------ linear
const slider = {
  mount(v) {
    const { component, node } = v;
    const vertical = component.orientation === 'vertical';
    const wrap = make('div', 'ofp-slider', node);
    const track = make('div', 'ofp-fader ofp-slider__input' + (vertical ? ' is-vertical' : ''), wrap);
    track.dataset.handle = component.handle;
    const marks = Math.round(component.scaleMarks);
    for (let tick = 0; tick < marks && marks > 1; tick += 1) {
      make('span', 'ofp-fader__mark', track).style.setProperty('--at', String(tick / (marks - 1)));
    }
    const rail = make('span', 'ofp-fader__rail', track);
    const fill = make('span', 'ofp-fader__fill', rail);
    const cap = make('span', 'ofp-fader__cap', track);
    const position = (event) => {
      const box = rail.getBoundingClientRect();
      let ratio = vertical ? (box.bottom - event.clientY) / box.height : (event.clientX - box.left) / box.width;
      ratio = clampNumber(ratio, 0, 1);
      return component.invert ? 1 - ratio : ratio;
    };
    const sync = adjustable(v, track, { position });
    track.setAttribute('aria-orientation', vertical ? 'vertical' : 'horizontal');
    const show = readout(v);
    modulationIndicator(v);
    return () => {
      const ratio = sync();
      const at = component.invert ? 1 - ratio : ratio;
      track.style.setProperty('--ofp-at', String(at));
      const origin = component.fillFrom === 'center' ? 0.5 : component.invert ? 1 : 0;
      fill.hidden = component.fillFrom === 'none';
      fill.style.setProperty('--ofp-from', String(Math.min(origin, at)));
      fill.style.setProperty('--ofp-span', String(Math.abs(at - origin)));
      cap.title = v.rt.format(component, v.control());
      show();
    };
  },
  svg(v) {
    const { component: c, draw } = v;
    const control = v.control();
    const ratio = toRatio(control.range, control.get());
    const at = c.invert ? 1 - ratio : ratio;
    const origin = c.fillFrom === 'center' ? 0.5 : c.invert ? 1 : 0;
    const low = Math.min(origin, at); const span = Math.abs(at - origin);
    const vertical = c.orientation === 'vertical';
    const length = Math.max(12, (vertical ? c.h - 56 : c.w - 36));
    const x = vertical ? c.x + c.w / 2 - 3 : c.x + 18;
    const y = vertical ? c.y + 28 : c.y + c.h / 2 - 3;
    let shape = draw.rect(x, y, vertical ? 6 : length, vertical ? length : 6, '#111820', '#73808b', 3);
    if (c.fillFrom !== 'none') shape += vertical ? draw.rect(x, y + length * (1 - low - span), 6, length * span, draw.accent, 'none', 2) : draw.rect(x + length * low, y, length * span, 6, draw.accent, 'none', 2);
    for (let tick = 0; tick < c.scaleMarks && c.scaleMarks > 1; tick += 1) {
      const t = tick / (c.scaleMarks - 1);
      shape += vertical ? draw.rect(x - 9, y + length * t, 5, 0.8, draw.legend, 'none', 0) : draw.rect(x + length * t, y - 9, 0.8, 5, draw.legend, 'none', 0);
    }
    const thick = c.handle === 'line' ? 4 : 10;
    if (c.handle === 'round') shape += '<circle cx="' + (vertical ? x + 3 : x + length * at) + '" cy="' + (vertical ? y + length * (1 - at) : y + 3) + '" r="8" fill="#cbd4da" stroke="#64727d"/>';
    else shape += vertical ? draw.rect(x - 7, y + length * (1 - at) - thick / 2, 20, thick, '#cbd4da', '#64727d', 3) : draw.rect(x + length * at - thick / 2, y - 7, thick, 20, '#cbd4da', '#64727d', 3);
    return shape + exportReadout(v, control);
  },
};

function mountWheel(v) {
  const { component, node } = v;
  const wheel = make('div', 'ofp-wheel', node);
  make('span', 'ofp-wheel__track', wheel);
  const input = make('div', 'ofp-wheel__input', wheel);
  make('span', 'ofp-wheel__cap', wheel);
  const position = (event) => {
    const box = wheel.getBoundingClientRect();
    const ratio = clampNumber((box.bottom - event.clientY) / box.height, 0, 1);
    return component.invert ? 1 - ratio : ratio;
  };
  // Wheels are dragged, not jumped: a physical wheel cannot teleport.
  const relative = { ...v, component: Object.assign(Object.create(component), { trackClick: 'relative', orientation: 'vertical' }) };
  const sync = adjustable(relative, input, { position, dblReset: component.type === 'modwheel' });
  const show = component.type === 'modwheel' ? readout(v) : () => {};
  return () => {
    const ratio = sync();
    node.style.setProperty('--ofp-wheel-position', (10 + (1 - (component.invert ? 1 - ratio : ratio)) * 80) + '%');
    show();
  };
}

function wheelSvg(v) {
  const { component: c, draw } = v;
  const control = v.control();
  const ratio = toRatio(control.range, control.get());
  const at = c.invert ? 1 - ratio : ratio;
  const cx = c.x + c.w / 2;
  return draw.rect(cx - 8, c.y + 28, 16, Math.max(15, c.h - 48), '#0b1118', '#6c7882', 5)
    + draw.rect(cx - 20, c.y + 30 + (c.h - 52) * (1 - at) - 6, 40, 12, '#cbd5dc', draw.accent, 3);
}

// ------------------------------------------------------------------ drawbars
const drawbars = {
  mount(v) {
    const { component, node, rt } = v;
    const bank = make('div', 'ofp-drawbars', node);
    const down = component.direction === 'down';
    const updates = FOOTAGES.map((footage, index) => {
      const column = make('div', 'ofp-drawbar', bank);
      if (component.showFootage) make('span', '', column, footage);
      const track = make('div', 'ofp-fader ofp-drawbar__input is-vertical', column);
      const rail = make('span', 'ofp-fader__rail', track);
      const cap = make('span', 'ofp-fader__cap', track);
      if (component.scheme === 'organ') cap.style.background = ORGAN_CAPS[index];
      const number = component.showNumbers ? make('span', 'ofp-drawbar__number', column) : null;
      const snap = (ratio) => (component.snap ? Math.round(ratio * 8) / 8 : ratio);
      const source = () => {
        const current = rt.control(component, index);
        return { ...current, set: (value) => current.set(fromRatio(current.range, snap(toRatio(current.range, value)), { exact: true })) };
      };
      const position = (event) => {
        const box = rail.getBoundingClientRect();
        const fromTop = clampNumber((event.clientY - box.top) / box.height, 0, 1);
        return snap(down ? fromTop : 1 - fromTop);
      };
      const detented = Object.assign(Object.create(component), { detentCount: component.snap ? 9 : 0, orientation: 'vertical', trackClick: 'jump', invert: down });
      const sync = adjustable({ ...v, component: detented }, track, { control: source, position, dblReset: false, label: component.label + ' ' + footage });
      return () => {
        const ratio = sync();
        track.style.setProperty('--ofp-at', String(down ? 1 - ratio : ratio));
        if (number) number.textContent = String(Math.round(ratio * 8));
      };
    });
    const load = (registration) => {
      const values = parseRegistration(registration);
      if (!values) return;
      values.forEach((ratio, index) => {
        const current = rt.control(component, index);
        current.set(fromRatio(current.range, ratio, { exact: true }));
      });
      // One history entry for the whole registration.
      v.editor.commit();
    };
    const buttons = String(component.registrations || '').split('\n').map((line) => /^(.*?)\s*([0-8](?:[\s-]*[0-8]){8})\s*$/.exec(line)).filter(Boolean).slice(0, 8);
    if (buttons.length) {
      const row = make('div', 'ofp-registrations', node);
      buttons.forEach((match) => {
        const button = make('button', 'ofp-segment', row, match[1] || match[2]);
        button.type = 'button';
        button.addEventListener('click', () => load(match[2]));
      });
    }
    return () => updates.forEach((update) => update());
  },
  svg(v) {
    const { component: c, draw, rt } = v;
    const barTop = c.y + 31; const barH = Math.max(18, c.h - 56); const gap = 3; const slot = (c.w - 24 - gap * 8) / 9;
    return FOOTAGES.map((footage, index) => {
      const current = rt.control(c, index);
      const ratio = toRatio(current.range, current.get());
      const bx = c.x + 12 + index * (slot + gap);
      const at = c.direction === 'down' ? ratio : 1 - ratio;
      return (c.showFootage ? draw.text(bx + slot / 2, barTop - 3, footage, draw.legend, 6, 'middle') : '')
        + draw.rect(bx + slot * 0.38, barTop, Math.max(3, slot * 0.24), barH, '#10171e', '#65727d', 2)
        + draw.rect(bx + 1, barTop + barH * at - 4, slot - 2, 8, c.scheme === 'organ' ? ORGAN_CAPS[index] : '#ccd6dc', draw.accent, 2)
        + (c.showNumbers ? draw.text(bx + slot / 2, barTop + barH + 12, String(Math.round(ratio * 8)), draw.legend, 7, 'middle') : '');
    }).join('');
  },
};

// ------------------------------------------------------------------ switching
export function switchPositions(component, control) {
  const count = component.positions === '3' ? 3 : 2;
  const { min, max } = control.range;
  return Array.from({ length: count }, (_, index) => {
    const custom = component['value' + index];
    let value = custom === null || custom === undefined ? min + (max - min) * index / (count - 1) : clampNumber(custom, min, max);
    if (control.parameter?.options || control.parameter?.step >= 1) value = Math.round(value);
    return { value, label: component['label' + index] || String(index + 1) };
  });
}

const nearest = (positions, value) => positions.reduce((best, item, index) => (Math.abs(item.value - value) < Math.abs(positions[best].value - value) ? index : best), 0);

const toggleSwitch = {
  mount(v) {
    const { component, node, rt } = v;
    const count = component.positions === '3' ? 3 : 2;
    const button = make('button', 'ofp-switch', node);
    button.type = 'button';
    button.dataset.style = component.switchStyle;
    button.dataset.orientation = component.orientation;
    button.dataset.positions = String(count);
    const track = make('span', 'ofp-switch__track', button);
    const label = make('span', 'ofp-switch__label', button);
    if (component.colorOn) button.style.setProperty('--ofp-control-accent', component.colorOn);
    const move = (index) => {
      const control = v.control();
      control.set(switchPositions(component, control)[index].value);
      rt.touch(component);
    };
    if (component.springReturn) {
      pressable(button, () => move(1), () => { move(0); v.control().commit(); });
    } else {
      button.addEventListener('click', (event) => {
        const control = v.control();
        const current = nearest(switchPositions(component, control), control.get());
        let next = (current + 1) % count;
        // With three positions, clicking a side of the track picks that side.
        if (count === 3 && event.clientX) {
          const box = track.getBoundingClientRect();
          const ratio = component.orientation === 'vertical' ? (box.bottom - event.clientY) / box.height : (event.clientX - box.left) / box.width;
          next = clampNumber(Math.floor(ratio * 3), 0, 2);
        }
        move(next);
        v.control().commit();
      });
    }
    return () => {
      const control = v.control();
      const positions = switchPositions(component, control);
      const index = nearest(positions, control.get());
      button.style.setProperty('--ofp-position', String(index / (count - 1)));
      button.classList.toggle('is-on', index > 0);
      button.setAttribute('aria-label', component.label + ': ' + positions[index].label);
      if (count === 2) button.setAttribute('aria-pressed', String(index === 1));
      label.textContent = positions[index].label;
    };
  },
  svg(v) {
    const { component: c, draw } = v;
    const control = v.control();
    const positions = switchPositions(c, control);
    const index = nearest(positions, control.get());
    const ratio = index / (positions.length - 1);
    const cx = c.x + c.w / 2; const cy = c.y + c.h / 2;
    const lit = c.colorOn || draw.accent;
    const vertical = c.orientation === 'vertical';
    const radius = c.switchStyle === 'rocker' ? 4 : 12;
    return draw.rect(vertical ? cx - 12 : cx - 28, vertical ? cy - 24 : cy - 12, vertical ? 24 : 56, vertical ? 48 : 24, index ? '#234b4c' : '#111820', lit, radius)
      + '<circle cx="' + (vertical ? cx : cx - 16 + ratio * 32) + '" cy="' + (vertical ? cy + 12 - ratio * 24 : cy) + '" r="9" fill="#d5dde2" stroke="#778894"/>'
      + draw.text(cx, c.y + c.h - 8, positions[index].label, draw.legend, 8, 'middle');
  },
};

export function buttonValues(component, control) {
  const pick = (value, fallback) => (value === null || value === undefined ? fallback : clampNumber(value, control.range.min, control.range.max));
  return { on: pick(component.onValue, control.range.max), off: pick(component.offValue, control.range.min) };
}
const close = (a, b) => Math.abs(a - b) < 1e-4;

function buttonLit(v) {
  const { component } = v;
  if (component.action === 'note') return v.rt.isHeld(component.id + (v.preview ? ':preview' : ''));
  if (component.action === 'none') return component.value > 0.5;
  if (component.action !== 'parameter') return false;
  const control = v.control();
  if (!control.bound) return false;
  const { on, off } = buttonValues(component, control);
  if (component.mode === 'set') return close(control.get(), on);
  if (component.mode === 'cycle') return control.get() > control.range.min;
  return Math.abs(control.get() - on) <= Math.abs(control.get() - off);
}

const hardwareButton = {
  mount(v) {
    const { component, node, rt, app } = v;
    const button = make('button', 'ofp-hardware-button', node);
    button.type = 'button';
    const lamp = component.lamp ? make('span', 'ofp-button__lamp', button) : null;
    const caption = make('span', '', button);
    if (component.colorOn) button.style.setProperty('--ofp-control-accent', component.colorOn);
    let timer = 0;
    const owner = component.id + (v.preview ? ':preview' : '');
    const lampOnly = (value) => { component.value = value; v.editor.valueChanged(); };
    const write = (value) => { const control = v.control(); if (control.bound) control.set(value); };
    const down = () => {
      rt.touch(component);
      if (component.action === 'panic') { app.allOff(); return; }
      if (component.action === 'note') { rt.hold(owner, [component.note], component.velocity, component.channel, component.target); update(); return; }
      if (component.action === 'reset') {
        const module = rt.module(component.bind?.moduleId);
        if (!module) return;
        MODULES[module.type].params.forEach((parameter) => v.editor.writeParameter(module.id, parameter.key, parameter.default, false));
        v.editor.commit();
        return;
      }
      if (component.action === 'none') {
        if (component.mode === 'momentary' || component.mode === 'trigger') lampOnly(1);
        else lampOnly(component.value > 0.5 ? 0 : 1);
        return;
      }
      const control = v.control();
      if (!control.bound) return;
      const { on, off } = buttonValues(component, control);
      if (component.mode === 'toggle') control.set(buttonLit(v) ? off : on);
      else if (component.mode === 'cycle') {
        const step = component.cycleStep || control.range.step || (control.range.max - control.range.min) / 4;
        control.set(control.get() >= control.range.max - 1e-9 ? control.range.min : control.get() + step);
      } else control.set(on);
    };
    const up = () => {
      if (component.action === 'note') { rt.release(owner); update(); return; }
      if (component.action === 'none') {
        if (component.mode === 'momentary') lampOnly(0);
        if (component.mode === 'trigger') { window.clearTimeout(timer); timer = window.setTimeout(() => lampOnly(0), component.pulseMs); }
        if (component.mode !== 'momentary') v.editor.commit();
        return;
      }
      if (component.action !== 'parameter') return;
      const control = v.control();
      if (!control.bound) return;
      const { off } = buttonValues(component, control);
      if (component.mode === 'momentary') { control.set(off); control.commit(); return; }
      if (component.mode === 'trigger') {
        window.clearTimeout(timer);
        timer = window.setTimeout(() => { write(off); v.control().commit(); timer = 0; }, component.pulseMs);
        return;
      }
      control.commit();
    };
    const cancel = pressable(button, down, up);
    v.onDestroy(() => {
      cancel();
      // A pulse must still end if the panel re-renders while it is high.
      if (timer) {
        window.clearTimeout(timer);
        if (component.action === 'parameter') write(buttonValues(component, v.control()).off);
        else component.value = 0;
      }
    });
    function update() {
      const lit = buttonLit(v);
      const labels = lit ? component.labelOn : component.labelOff;
      caption.textContent = labels || component.label || 'BUTTON';
      button.classList.toggle('is-lit', lit);
      button.classList.toggle('is-bound', component.action === 'parameter' && v.control().bound);
      lamp?.classList.toggle('is-on', lit);
      if (component.mode !== 'momentary' && component.mode !== 'trigger') button.setAttribute('aria-pressed', String(lit));
    }
    return update;
  },
  svg(v) {
    const { component: c, draw } = v;
    const lit = buttonLit(v);
    const color = c.colorOn || draw.accent;
    return draw.rect(c.x + 14, c.y + 25, c.w - 28, Math.max(18, c.h - 33), lit ? '#4e6170' : '#3d4a55', color, 5, 'stroke-width="1.4"')
      + (c.lamp ? '<circle cx="' + (c.x + 24) + '" cy="' + (c.y + 25 + Math.max(18, c.h - 33) / 2) + '" r="3" fill="' + (lit ? color : '#141b21') + '"/>' : '')
      + draw.text(c.x + c.w / 2, c.y + 28 + Math.max(18, c.h - 33) / 2, (lit ? c.labelOn : c.labelOff) || c.label || 'BUTTON', draw.legend, 9, 'middle');
  },
};

const selector = {
  mount(v) {
    const { component, node, rt } = v;
    const initial = v.control();
    const options = initial.options || [];
    const select = (value) => {
      const control = v.control();
      control.set(value);
      rt.touch(component);
      control.commit();
      update();
    };
    const index = () => { const value = v.control().get(); return options.length ? nearest(options, value) : -1; };
    let update = () => {};
    if (!options.length) {
      const empty = make('select', 'ofp-dropdown', node);
      make('option', '', empty, component.bind ? 'No choices' : 'Not connected').disabled = true;
      return update;
    }
    if (component.selectorStyle === 'segmented') {
      const row = make('div', 'ofp-segments', node);
      const buttons = options.map((option) => {
        const button = make('button', 'ofp-segment', row, option.label);
        button.type = 'button';
        button.addEventListener('click', () => select(option.value));
        return button;
      });
      update = () => { const at = index(); buttons.forEach((button, i) => { button.classList.toggle('is-on', i === at); button.setAttribute('aria-pressed', String(i === at)); }); };
    } else if (component.selectorStyle === 'stepper') {
      const row = make('div', 'ofp-stepper', node);
      const step = (direction) => {
        let next = index() + direction;
        next = component.wrap ? (next + options.length) % options.length : clampNumber(next, 0, options.length - 1);
        select(options[next].value);
      };
      const previous = make('button', 'ofp-segment', row, '‹');
      const shown = make('output', 'ofp-stepper__value', row);
      const next = make('button', 'ofp-segment', row, '›');
      previous.type = 'button'; next.type = 'button';
      previous.setAttribute('aria-label', 'Previous ' + component.label);
      next.setAttribute('aria-label', 'Next ' + component.label);
      previous.addEventListener('click', () => step(-1));
      next.addEventListener('click', () => step(1));
      update = () => { shown.textContent = options[index()]?.label || '--'; };
    } else {
      const menu = make('select', 'ofp-dropdown', node);
      menu.setAttribute('aria-label', component.label);
      options.forEach((option, i) => { make('option', '', menu, option.label).value = String(i); });
      menu.addEventListener('change', () => select(options[menu.selectedIndex].value));
      update = () => { menu.selectedIndex = index(); };
    }
    return update;
  },
  svg(v) {
    const { component: c, draw } = v;
    const control = v.control();
    const options = control.options || [];
    const at = options.length ? nearest(options, control.get()) : -1;
    const x = c.x + 12; const y = c.y + 26; const width = c.w - 24; const height = Math.max(16, c.h - 34);
    if (c.selectorStyle === 'segmented' && options.length) {
      const slot = width / options.length;
      return options.map((option, i) => draw.rect(x + i * slot, y, slot - 2, height, i === at ? draw.accent : '#17222c', draw.border, 3)
        + draw.text(x + i * slot + slot / 2, y + height / 2 + 3, option.label, i === at ? '#101820' : draw.legend, 8, 'middle')).join('');
    }
    return draw.rect(x, y, width, height, '#17222c', draw.border, 4)
      + draw.text(x + 8, y + height / 2 + 3, options[at]?.label || '--', draw.legend, 9)
      + (c.selectorStyle === 'stepper' ? draw.text(x + width - 8, y + height / 2 + 3, '‹ ›', draw.accent, 11, 'end')
        : '<path d="M ' + (x + width - 18) + ' ' + (y + height / 2 - 2) + ' l 5 5 l 5 -5" fill="none" stroke="' + draw.accent + '" stroke-width="1.5"/>');
  },
};

export const CONTROL_VIEWS = {
  knob, dial, encoder, slider,
  pitchwheel: { mount: mountWheel, svg: wheelSvg },
  modwheel: { mount: mountWheel, svg: wheelSvg },
  drawbars, switch: toggleSwitch, button: hardwareButton, dropdown: selector,
};
export { escapeXML };
