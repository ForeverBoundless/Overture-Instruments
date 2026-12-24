/** Keyboard, performance pad, text label, section divider and module bay. */
import { make, pressable } from './common.js?v=20261223-panel-r1';
import { noteName, parseIntervals, renderTemplate, clampNumber, toRatio, fromRatio } from '../values.js?v=20261223-panel-r1';
import { MODULES } from '../../modules.js?v=20261118-organ-drawbar-r1';

const WHITE = [0, 2, 4, 5, 7, 9, 11];
const BLACK = [[0.68, 1], [1.68, 3], [3.68, 6], [4.68, 8], [5.68, 10]];

// ------------------------------------------------------------------ keyboard
const keyboard = {
  mount(v) {
    const { component: c, node, rt } = v;
    const board = make('div', 'ofp-keyboard', node);
    const rearRail = make('div', 'ofp-keyboard__rear-rail', board);
    make('span', 'ofp-keyboard__brand', rearRail, 'OVERTURE');
    make('span', 'ofp-keyboard__model', rearRail, c.octaves + ' OCTAVE · PERFORMANCE KEYBED');
    const keys = make('div', 'ofp-keyboard__keys', make('div', 'ofp-keyboard__keywell', board));
    if (c.colorOn) keys.style.setProperty('--ofp-key-on', c.colorOn);
    const whiteWidth = 100 / (7 * c.octaves);
    const byNote = new Map();
    const owner = (note) => c.id + (c.hold ? '' : v.preview ? ':preview' : '') + ':' + note;
    const sounding = (note) => note + c.transpose;
    const play = (note, velocity) => rt.hold(owner(note), [sounding(note)], velocity, c.channel, c.target);
    const velocityAt = (key, event) => {
      if (c.velocityMode !== 'position' || !Number.isFinite(event.clientY)) return c.velocity;
      const box = key.getBoundingClientRect();
      return clampNumber(0.25 + 0.75 * (event.clientY - box.top) / Math.max(1, box.height), 0.25, 1);
    };
    const paint = () => byNote.forEach((key, note) => {
      const down = rt.isHeld(owner(note)) || (c.highlight && rt.activeNotes.has(sounding(note)));
      key.classList.toggle('is-active', down);
      key.setAttribute('aria-pressed', String(down));
    });
    // One pointer tracks one key, so several fingers can play a chord.
    const pointers = new Map();
    const press = (id, note, event) => {
      const key = byNote.get(note);
      if (c.hold) {
        if (rt.isHeld(owner(note))) rt.release(owner(note)); else play(note, velocityAt(key, event));
      } else play(note, velocityAt(key, event));
      pointers.set(id, note);
      paint();
    };
    const lift = (id) => {
      if (!pointers.has(id)) return;
      const note = pointers.get(id);
      pointers.delete(id);
      if (!c.hold && ![...pointers.values()].includes(note)) rt.release(owner(note));
      paint();
    };
    const addKey = (cls, note, left, width, label) => {
      const key = make('button', 'ofp-key ' + cls, keys);
      key.type = 'button';
      key.style.left = left + '%';
      key.style.width = width + '%';
      key.dataset.note = String(note);
      key.setAttribute('aria-label', noteName(sounding(note)));
      if (label) make('span', 'ofp-keyboard__octave-mark', key).textContent = label;
      byNote.set(note, key);
      key.addEventListener('pointerdown', (event) => {
        if (event.button !== 0) return;
        event.preventDefault();
        event.stopPropagation();
        try { keys.setPointerCapture(event.pointerId); } catch { /* optional */ }
        press(event.pointerId, note, event);
      });
      key.addEventListener('keydown', (event) => {
        if (event.key !== ' ' && event.key !== 'Enter') return;
        event.preventDefault(); event.stopPropagation();
        if (!event.repeat) press('key' + note, note, event);
      });
      key.addEventListener('keyup', (event) => { if (event.key === ' ' || event.key === 'Enter') { event.preventDefault(); lift('key' + note); } });
      key.addEventListener('blur', () => lift('key' + note));
      key.addEventListener('contextmenu', (event) => event.preventDefault());
    };
    for (let index = 0; index < 7 * c.octaves; index += 1) {
      const note = c.startNote + Math.floor(index / 7) * 12 + WHITE[index % 7];
      const label = c.noteLabels === 'all' || (c.noteLabels === 'c' && index % 7 === 0) ? noteName(sounding(note)) : '';
      addKey('ofp-key--white', note, index * whiteWidth, whiteWidth, label);
    }
    for (let octave = 0; octave < c.octaves; octave += 1) {
      BLACK.forEach(([offset, semitone]) => addKey('ofp-key--black', c.startNote + octave * 12 + semitone, (octave * 7 + offset) * whiteWidth, whiteWidth * 0.62, ''));
    }
    keys.style.touchAction = 'none';
    keys.addEventListener('pointermove', (event) => {
      if (!c.glissando || c.hold || !pointers.has(event.pointerId)) return;
      const under = document.elementFromPoint(event.clientX, event.clientY)?.closest?.('.ofp-key');
      if (!under || !keys.contains(under)) return;
      const note = Number(under.dataset.note);
      if (note === pointers.get(event.pointerId)) return;
      lift(event.pointerId);
      press(event.pointerId, note, event);
    });
    ['pointerup', 'pointercancel', 'lostpointercapture'].forEach((type) => keys.addEventListener(type, (event) => lift(event.pointerId)));
    make('div', 'ofp-keyboard__front-lip', board);
    v.onDestroy(() => [...pointers.keys()].forEach(lift));
    return paint;
  },
  svg(v) {
    const { component: c, draw } = v;
    const top = c.y + 27; const height = Math.max(12, c.h - 34);
    const white = (c.w - 14) / (7 * c.octaves);
    let out = draw.rect(c.x + 7, top - 4, c.w - 14, height + 8, '#090d11', '#080b0e', 3);
    for (let index = 0; index < 7 * c.octaves; index += 1) {
      out += draw.rect(c.x + 7 + index * white, top, white - 1, height, '#e9edf0', '#8996a2', 2);
      if (c.noteLabels === 'all' || (c.noteLabels === 'c' && index % 7 === 0)) out += draw.text(c.x + 7 + index * white + white / 2, top + height - 4, noteName(c.startNote + Math.floor(index / 7) * 12 + WHITE[index % 7] + c.transpose), '#3a4750', 7, 'middle');
    }
    for (let octave = 0; octave < c.octaves; octave += 1) BLACK.forEach(([offset]) => { out += draw.rect(c.x + 7 + (octave * 7 + offset) * white, top, white * 0.62, height * 0.61, '#131a21', '#05080b', 2); });
    return out;
  },
};

// ------------------------------------------------------------------ pad
const DIVISION_BEATS = { '1/4': 1, '1/8': 0.5, '1/16': 0.25, '1/32': 0.125 };

const pad = {
  mount(v) {
    const { component: c, node, rt } = v;
    const button = make('button', 'ofp-pad', node);
    button.type = 'button';
    if (c.colorOn) button.style.setProperty('--ofp-control-accent', c.colorOn);
    make('span', '', button, c.label || 'PAD');
    if (c.showNote) make('small', '', button, noteName(c.note));
    const latched = c.padMode === 'latch';
    const owner = c.id + (latched ? '' : v.preview ? ':preview' : '');
    const notes = () => (c.padMode === 'chord' ? parseIntervals(c.chord).map((interval) => c.note + interval) : [c.note]);
    let timers = [];
    const stop = () => { timers.forEach((timer) => window.clearTimeout(timer)); timers = []; rt.release(owner); };
    const strike = (velocity) => {
      if (c.chokeGroup) {
        const others = v.editor.state.components.filter((item) => item.id !== c.id && item.type === 'pad' && item.chokeGroup === c.chokeGroup).map((item) => item.id);
        rt.releaseWhere((key) => others.includes(key.split(':')[0]));
        v.editor.refreshValues();
      }
      rt.hold(owner, notes(), velocity, c.channel, c.target);
    };
    const down = (event) => {
      let velocity = c.velocity;
      if (c.velocityMode === 'position' && Number.isFinite(event.clientY) && event.type === 'pointerdown') {
        const box = button.getBoundingClientRect();
        velocity = clampNumber(1 - 0.8 * (event.clientY - box.top) / Math.max(1, box.height), 0.2, 1);
      }
      rt.touch(c);
      if (latched) {
        if (rt.isHeld(owner)) stop(); else strike(velocity);
        update();
        return;
      }
      strike(velocity);
      if (c.padMode === 'repeat') {
        const interval = 60000 / c.tempo * DIVISION_BEATS[c.division];
        const pulse = () => {
          timers = [
            window.setTimeout(() => rt.release(owner), interval * 0.5),
            window.setTimeout(() => { strike(velocity); pulse(); }, interval),
          ];
        };
        pulse();
      }
      update();
    };
    const up = () => { if (!latched) { stop(); update(); } };
    const cancel = pressable(button, down, up);
    v.onDestroy(() => { cancel(); if (!latched) stop(); });
    function update() {
      const held = rt.isHeld(owner);
      button.classList.toggle('is-held', held);
      if (latched) button.setAttribute('aria-pressed', String(held));
    }
    return update;
  },
  svg(v) {
    const { component: c, draw, rt } = v;
    const color = c.colorOn || draw.accent;
    const x = c.x + 12; const y = c.y + 27; const height = c.h - 38;
    return draw.rect(x, y, c.w - 24, height, rt.isHeld(c.id) ? color : '#36424c', color, 7, 'stroke-width="1.4"')
      + draw.text(c.x + c.w / 2, y + height / 2 + 3, c.label || 'PAD', draw.legend, 9, 'middle')
      + (c.showNote ? draw.text(c.x + c.w / 2, y + height - 6, noteName(c.note), draw.legend, 7, 'middle') : '');
  },
};

// ------------------------------------------------------------------ text
const TYPEFACES = { body: 'var(--font-body)', mono: 'var(--font-mono)', serif: 'Georgia, serif' };

const label = {
  mount(v) {
    const { component: c, node, rt } = v;
    const span = make('span', 'ofp-free-label' + (c.framed ? ' is-framed' : ''), node);
    Object.assign(span.style, { textAlign: c.align, fontFamily: TYPEFACES[c.typeface], fontWeight: c.weight, letterSpacing: c.letterSpacing + 'px', textTransform: c.uppercase ? 'uppercase' : 'none' });
    const update = () => {
      const shown = renderTemplate(c.text || c.label || 'TEXT', (token) => rt.token(c, token));
      if (span.textContent !== shown) span.textContent = shown;
    };
    return update;
  },
  svg(v) {
    const { component: c, draw, rt } = v;
    let lines = renderTemplate(c.text || c.label || 'TEXT', (token) => rt.token(c, token)).split('\n');
    if (c.uppercase) lines = lines.map((line) => line.toUpperCase());
    const size = draw.fontSize;
    const anchor = c.align === 'left' ? 'start' : c.align === 'right' ? 'end' : 'middle';
    const x = c.align === 'left' ? c.x + c.padding : c.align === 'right' ? c.x + c.w - c.padding : c.x + c.w / 2;
    const family = c.typeface === 'mono' ? 'monospace' : c.typeface === 'serif' ? 'Georgia,serif' : 'Arial,sans-serif';
    const top = c.y + c.h / 2 - (lines.length - 1) * size * 0.6 + size * 0.35;
    return (c.framed ? draw.rect(c.x + 2, c.y + 2, c.w - 4, c.h - 4, 'none', draw.accent, c.radius) : '')
      + lines.map((line, i) => draw.text(x, top + i * size * 1.2, line, draw.legend, size, anchor, 'font-weight="' + c.weight + '" letter-spacing="' + c.letterSpacing + '" style="font-family:' + family + '"')).join('');
  },
};

const section = {
  mount(v) {
    const { component: c, node, rt } = v;
    node.dataset.sectionStyle = c.sectionStyle;
    node.dataset.sectionAlign = c.align;
    node.dataset.sectionOrientation = c.orientation;
    node.style.setProperty('--ofp-line', c.lineWidth + 'px');
    make('span', 'ofp-section__line', node);
    const text = make('strong', 'ofp-section__text', node);
    return () => {
      text.textContent = renderTemplate(c.text || '', (token) => rt.token(c, token));
      text.hidden = !text.textContent;
    };
  },
  svg(v) {
    const { component: c, draw, rt } = v;
    const heading = renderTemplate(c.text || '', (token) => rt.token(c, token));
    const vertical = c.orientation === 'vertical';
    const stroke = 'stroke="' + draw.accent + '" stroke-width="' + c.lineWidth + '"';
    let out = '';
    if (c.sectionStyle === 'box') out += '<rect x="' + (c.x + 4) + '" y="' + (c.y + 9) + '" width="' + (c.w - 8) + '" height="' + Math.max(4, c.h - 13) + '" rx="' + c.radius + '" fill="none" ' + stroke + '/>';
    else (c.sectionStyle === 'double' ? [-3, 3] : [0]).forEach((offset) => {
      out += vertical
        ? '<path d="M ' + (c.x + c.w / 2 + offset) + ' ' + (c.y + 6) + ' V ' + (c.y + c.h - 6) + '" ' + stroke + '/>'
        : '<path d="M ' + (c.x + 6) + ' ' + (c.y + c.h / 2 + offset) + ' H ' + (c.x + c.w - 6) + '" ' + stroke + '/>';
    });
    if (!heading) return out;
    const size = draw.fontSize;
    const width = Math.min(c.w - 8, heading.length * size * 0.75 + 16);
    const x = c.align === 'left' ? c.x + 12 : c.align === 'right' ? c.x + c.w - 12 - width : c.x + (c.w - width) / 2;
    const y = c.sectionStyle === 'box' ? c.y + 9 : c.y + c.h / 2;
    return out + draw.rect(x, y - size, width, size * 2, draw.panel, 'none', 0) + draw.text(x + width / 2, y + size * 0.35, heading, draw.legend, size, 'middle', 'letter-spacing="1"');
  },
};

// ------------------------------------------------------------------ module bay
function bayParameters(c, module) {
  const definition = MODULES[module.type];
  const chosen = c.moduleParams.map((key) => definition.params.find((item) => item.key === key)).filter(Boolean);
  return chosen.length ? chosen : (definition.getVisibleParams?.(module.params) || definition.params).slice(0, 4);
}

function openInEngine(v, moduleId) {
  const { app } = v;
  app.setWorkspaceView('engine');
  app.selected = moduleId;
  app.selectedModules = new Set([moduleId]);
  app.render();
}

const moduleBay = {
  mount(v) {
    const { component: c, node, rt, editor } = v;
    const moduleId = c.bind?.moduleId;
    const module = rt.module(moduleId);
    const definition = module && MODULES[module.type];
    const view = module && c.view === 'sequencer' && module.type !== 'sequencer' ? 'parameters' : module ? c.view : 'identity';
    if (module && c.openOnDouble) node.addEventListener('dblclick', (event) => {
      if (event.target.closest('input,select,button,[data-ofp-control]')) return;
      openInEngine(v, moduleId);
    });
    if (view === 'identity') {
      const name = make('strong', 'ofp-module__name', node);
      const identity = make('span', 'ofp-module__id', node);
      const category = make('span', 'ofp-module__ports', node);
      return () => {
        const current = c.bind?.moduleId ? rt.module(c.bind.moduleId) : null;
        name.textContent = current ? MODULES[current.type]?.name || current.type : 'Unassigned module';
        identity.textContent = current ? current.id + '  /  LIVE MODULE' : 'SELECT A MODULE IN BINDING';
        category.textContent = current ? MODULES[current.type]?.category || 'MODULE' : 'MODULE BAY';
      };
    }
    const write = (key, value, commit) => editor.writeParameter(moduleId, key, value, commit);
    const params = () => rt.module(moduleId)?.params || {};
    const slider = (parent, parameter, cls) => {
      const input = make('input', cls, parent);
      input.type = 'range';
      const range = { min: parameter.min, max: parameter.max, step: parameter.step || 0, curve: parameter.log ? 'log' : 'linear' };
      input.min = '0'; input.max = '1'; input.step = range.step ? String(range.step / (range.max - range.min)) : '0.001';
      if (parameter.log) input.step = '0.001';
      input.setAttribute('aria-label', definition.name + ' ' + parameter.label);
      const value = () => fromRatio(range, Number(input.value));
      input.addEventListener('input', () => { write(parameter.key, value(), false); rt.touch(c); });
      input.addEventListener('change', () => write(parameter.key, value(), true));
      return () => { input.value = String(toRatio(range, params()[parameter.key])); };
    };
    if (view === 'parameters') {
      const strip = make('div', 'ofp-strip', node);
      const updates = bayParameters(c, module).map((parameter) => {
        const row = make('label', 'ofp-strip__row', strip);
        make('span', '', row, parameter.label.replace(/\s*\([^)]*\)\s*$/, ''));
        if (parameter.options) {
          const select = make('select', 'ofp-dropdown', row);
          parameter.options.forEach((option, index) => { make('option', '', select, String(option)).value = String(index); });
          select.addEventListener('change', () => write(parameter.key, Number(select.value), true));
          return () => { select.value = String(params()[parameter.key]); };
        }
        const sync = slider(row, parameter, 'ofp-strip__range');
        const output = make('output', '', row);
        const handle = rt.parameterControl({ type: 'module' }, module, parameter);
        return () => { sync(); output.textContent = rt.format({}, handle); };
      });
      return () => updates.forEach((update) => update());
    }
    // Sequencer: eight editable steps plus transport.
    const bar = make('div', 'ofp-seq__transport', node);
    const run = make('button', 'ofp-segment', bar);
    run.type = 'button';
    run.addEventListener('click', () => write('running', params().running === 1 ? 0 : 1, true));
    const tempo = make('input', 'ofp-seq__tempo', bar);
    tempo.type = 'number'; tempo.min = '40'; tempo.max = '240';
    tempo.setAttribute('aria-label', 'Sequencer tempo');
    tempo.addEventListener('change', () => write('tempo', clampNumber(Math.round(Number(tempo.value)), 40, 240), true));
    make('span', '', bar, 'BPM');
    const grid = make('div', 'ofp-seq__grid', node);
    const steps = definition.params.filter((parameter) => /^step[1-8]$/.test(parameter.key)).map((parameter) => {
      const column = make('div', 'ofp-seq__step', grid);
      const sync = slider(column, parameter, 'ofp-seq__range');
      const output = make('output', '', column);
      return { column, update: () => {
        sync();
        const value = params()[parameter.key];
        output.textContent = value < 0 ? 'rest' : noteName(params().root + value);
      } };
    });
    v.frame(() => {
      const instance = v.app.live?.instances.get(moduleId);
      let playing = -1;
      if (instance?.clk && v.app.ctx) {
        // The clock schedules slightly ahead, so look back to the sounding step.
        const duration = 60 / instance.params.tempo / 2;
        const ahead = Math.ceil(Math.max(0, instance.next - v.app.ctx.currentTime) / duration);
        playing = instance.i - ahead;
        if (playing >= 0) playing %= 8;
      }
      steps.forEach((step, index) => step.column.classList.toggle('is-playing', index === playing));
    });
    return () => {
      const current = params();
      run.textContent = current.running === 1 ? 'STOP' : 'RUN';
      run.classList.toggle('is-on', current.running === 1);
      if (document.activeElement !== tempo) tempo.value = String(current.tempo);
      steps.forEach((step) => step.update());
    };
  },
  svg(v) {
    const { component: c, draw, rt } = v;
    const module = c.bind?.moduleId ? rt.module(c.bind.moduleId) : null;
    const cx = c.x + c.w / 2;
    if (module && c.view === 'parameters') {
      return bayParameters(c, module).map((parameter, i) => {
        const handle = rt.parameterControl({ type: 'module' }, module, parameter);
        const y = c.y + 34 + i * 16;
        return draw.text(c.x + 10, y, handle.name, draw.legend, 8) + draw.text(c.x + c.w - 10, y, rt.format({}, handle), draw.accent, 8, 'end');
      }).join('');
    }
    if (module && c.view === 'sequencer' && module.type === 'sequencer') {
      const slot = (c.w - 20) / 8; const height = c.h - 52;
      return Array.from({ length: 8 }, (_, i) => {
        const value = module.params['step' + (i + 1)];
        const x = c.x + 10 + i * slot;
        return draw.rect(x + 2, c.y + 28, slot - 4, height, '#10171e', '#65727d', 2)
          + (value >= 0 ? draw.rect(x + 3, c.y + 28 + height * (1 - value / 24) - 2, slot - 6, 4, draw.accent, 'none', 1) : '')
          + draw.text(x + slot / 2, c.y + c.h - 9, value < 0 ? '–' : noteName(module.params.root + value), draw.legend, 7, 'middle');
      }).join('');
    }
    return draw.text(cx, c.y + 45, module ? MODULES[module.type]?.name || module.type : 'UNASSIGNED MODULE', draw.legend, draw.fontSize, 'middle', 'font-weight="bold"')
      + draw.text(cx, c.y + 62, module ? module.id : 'MODULE BAY', draw.accent, 8, 'middle');
  },
};

export const PERFORMANCE_VIEWS = { keyboard, pad, label, section, module: moduleBay };
