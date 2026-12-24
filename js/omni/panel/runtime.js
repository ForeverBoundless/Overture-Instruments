/**
 * omni/panel/runtime.js - connects front-panel components to the instrument.
 *
 * Reads and writes go through the app's existing parameter, macro, wheel and
 * note APIs. Signal readings use passive AnalyserNode taps on the live graph;
 * nothing here adds to the audible signal path.
 */
import { MODULES, modulePorts } from '../modules.js?v=20261118-organ-drawbar-r1';
import { resolveRange, toRatio, fromRatio, quantize, parseOptionList, formatValue, noteName } from './values.js?v=20261223-panel-r1';

export class PanelRuntime {
  constructor(editor) {
    this.editor = editor;
    this.app = editor.app;
    this.held = new Map();
    this.taps = new Map();
    this.frames = new Set();
    this.activeNotes = new Map();
    this.lastNote = null;
    this.lastVelocity = 0;
    this.lastTouched = null;
    this.raf = 0;
    this.unsubscribe = this.app.onPerformance?.((event) => this.onPerformance(event));
  }

  // ------------------------------------------------------------ lookups
  module(moduleId) { return this.app.patch.modules.find((item) => item.id === moduleId) || null; }

  moduleName(moduleId) {
    const module = this.module(moduleId);
    return module ? MODULES[module.type]?.name || module.type : 'Missing module';
  }

  parameter(moduleId, key) {
    const module = this.module(moduleId);
    const parameter = module && MODULES[module.type]?.params.find((item) => item.key === key);
    return parameter ? { module, parameter } : null;
  }

  options(parameter, component) {
    const custom = parseOptionList(component?.optionList);
    if (parameter?.options) {
      return parameter.options.map((label, index) => ({ value: index, label: custom.find((item) => item.value === index)?.label || String(label) }));
    }
    return custom.length ? custom : null;
  }

  /**
   * One uniform handle on whatever a component controls: a module parameter, a
   * macro, a performance wheel, or (unbound) the component's own stored value.
   */
  control(component, drawbar = null) {
    const bind = component.bind || null;
    if (component.type === 'pitchwheel') return this.pitchControl(component);
    if (bind?.macroId) return this.macroControl(component, bind.macroId);
    const key = drawbar === null ? bind?.paramKey : 'drawbar' + (drawbar + 1);
    if (bind?.moduleId && key) {
      const found = this.parameter(bind.moduleId, key);
      if (found) return this.parameterControl(component, found.module, found.parameter);
    }
    if (component.type === 'modwheel' && !bind) return this.modControl(component);
    const options = ['dropdown', 'switch', 'encoder'].includes(component.type) && component.optionList ? this.options(null, component) : null;
    const range = options
      ? { min: Math.min(...options.map((item) => item.value)), max: Math.max(...options.map((item) => item.value)), step: 0, curve: 'linear' }
      : resolveRange(component, null);
    if (range.max <= range.min) range.max = range.min + 1;
    const stored = () => (drawbar === null ? Number(component.value) || 0 : Number(component.bars?.[drawbar]) || 0);
    return {
      bound: false, missing: Boolean(bind), name: component.label, moduleName: '', parameter: null, options, range,
      get: () => fromRatio(range, stored(), { exact: true }),
      set: (value) => {
        const ratio = toRatio(range, value);
        if (drawbar === null) component.value = ratio;
        else component.bars[drawbar] = ratio;
        this.editor.valueChanged();
      },
      commit: () => this.editor.commit(),
    };
  }

  parameterControl(component, module, parameter) {
    const range = resolveRange(component, parameter);
    return {
      bound: true, missing: false, parameter, range,
      options: this.options(parameter, component),
      name: parameter.label.replace(/\s*\([^)]*\)\s*$/, ''),
      moduleName: MODULES[module.type].name,
      get: () => Number(this.module(module.id)?.params[parameter.key] ?? parameter.default),
      set: (value) => {
        const next = parameter.options ? Math.round(value) : quantize(range, value);
        this.editor.writeParameter(module.id, parameter.key, Math.min(parameter.max, Math.max(parameter.min, next)), false);
      },
      commit: () => this.editor.writeParameter(module.id, parameter.key, this.module(module.id)?.params[parameter.key], true),
    };
  }

  macroControl(component, macroId) {
    const find = () => this.app.patch.macros?.find((item) => item.id === macroId);
    const range = resolveRange(component, { min: 0, max: 1 });
    return {
      bound: Boolean(find()), missing: !find(), parameter: null, options: null, range,
      name: find()?.name || 'Missing macro', moduleName: 'Macro',
      get: () => Number(find()?.value || 0),
      set: (value) => {
        const macro = find();
        if (!macro) return;
        macro.value = quantize(range, value);
        this.app.applyMacro(macro);
        this.editor.valueChanged();
      },
      commit: () => this.app.pushHistory(),
    };
  }

  pitchControl(component) {
    const scale = (Number(component.bendRange) || 2) / 2;
    const range = { min: -1, max: 1, step: 0, curve: 'linear' };
    return {
      bound: false, missing: false, parameter: null, options: null, range, name: 'Pitch bend', moduleName: '',
      get: () => Math.max(-1, Math.min(1, (Number(this.app.pitchBend) || 0) / scale)),
      set: (value) => {
        const bend = value * scale;
        if (this.app.pitchWheel) this.app.pitchWheel.setExternalValue(bend);
        else { this.app.pitchBend = bend; this.app.live?.setPitchBend(bend * 2); }
        this.editor.valueChanged();
      },
      commit: () => {},
    };
  }

  modControl(component) {
    const range = { min: 0, max: 1, step: 0, curve: 'linear' };
    return {
      bound: false, missing: false, parameter: null, options: null, range, name: 'Mod wheel', moduleName: '',
      get: () => Number(this.app.modWheelValue) || 0,
      set: (value) => {
        if (this.app.modWheel) this.app.modWheel.setExternalValue(value);
        else { this.app.modWheelValue = value; this.app.live?.setModWheel(value); }
        this.editor.valueChanged();
      },
      commit: () => {},
    };
  }

  /** Value a control returns to on reset, in the control's own units. */
  defaultValue(component, control) {
    const { defaultValue } = component;
    if (defaultValue !== null && defaultValue !== undefined && defaultValue !== '') return Number(defaultValue);
    if (control.parameter) return control.parameter.default;
    return component.polarity === 'bipolar' || component.type === 'pitchwheel' ? (control.range.min + control.range.max) / 2 : control.range.min;
  }

  format(component, control, value = control.get()) {
    return formatValue(value, component, { range: control.range, parameter: control.parameter, options: control.options });
  }

  touch(component) {
    this.lastTouched = { id: component.id, at: performance.now() };
  }

  // ------------------------------------------------------------ notes
  noteTargets() {
    const targets = [['', 'All keyboards']];
    this.app.patch.modules.forEach((module) => {
      const definition = MODULES[module.type];
      if (module.type === 'keyboard') { targets.push([module.id, definition.name + ' · ' + module.id]); return; }
      modulePorts(module, 'inputs').filter((port) => port.type === 'note')
        .forEach((port) => targets.push([module.id + ':' + port.id, definition.name + ' · ' + port.label + ' · ' + module.id]));
    });
    return targets;
  }

  send(on, note, velocity, channel, target) {
    if (!target) {
      if (on) this.app.noteOn(note, velocity, channel);
      else this.app.noteOff(note, channel);
      return;
    }
    const [moduleId, port] = target.split(':');
    const instance = this.app.live?.instances.get(moduleId);
    if (instance) {
      if (!port) {
        if (on) instance.noteOn?.(note, velocity, channel);
        else instance.noteOff?.(note, channel);
      } else {
        const event = { note, velocity: on ? velocity : 0, channel, on, poly: true, time: this.app.ctx?.currentTime };
        instance.inputs?.[port]?.handle(event);
        if (instance.recordNotes) this.app._recordGraphNote?.(event);
      }
    }
    this.onPerformance({ on, note, velocity, channel });
  }

  /** Sounds `notes` under `owner` until release(owner). */
  hold(owner, notes, velocity, channel = 1, target = '') {
    this.release(owner);
    const list = notes.filter((note) => note >= 0 && note <= 127);
    this.held.set(owner, { notes: list, channel, target });
    list.forEach((note) => this.send(true, note, velocity, channel, target));
  }

  release(owner) {
    const entry = this.held.get(owner);
    if (!entry) return;
    this.held.delete(owner);
    entry.notes.forEach((note) => {
      const shared = [...this.held.values()].some((other) => other.target === entry.target && other.channel === entry.channel && other.notes.includes(note));
      if (!shared) this.send(false, note, 0, entry.channel, entry.target);
    });
  }

  isHeld(owner) { return this.held.has(owner); }

  releaseWhere(predicate) { [...this.held.keys()].filter(predicate).forEach((owner) => this.release(owner)); }

  releaseAll() { this.releaseWhere(() => true); }

  onPerformance(event) {
    if (event.type === 'alloff') {
      this.held.clear();
      this.activeNotes.clear();
    } else if (event.on) {
      this.activeNotes.set(event.note, (this.activeNotes.get(event.note) || 0) + 1);
      this.lastNote = event.note;
      this.lastVelocity = event.velocity ?? 0.8;
    } else {
      const count = (this.activeNotes.get(event.note) || 0) - 1;
      if (count > 0) this.activeNotes.set(event.note, count);
      else this.activeNotes.delete(event.note);
    }
    this.editor.performanceChanged();
  }

  // ------------------------------------------------------------ signals
  signalSources() {
    const list = [['master', 'Master output']];
    this.app.patch.modules.forEach((module) => {
      modulePorts(module, 'outputs').filter((port) => port.type !== 'note')
        .forEach((port) => list.push([module.id + ':' + port.id, MODULES[module.type].name + ' · ' + port.label + ' · ' + module.id]));
    });
    return list;
  }

  /** Analyser for a "moduleId:port" reference or "master"; null when unavailable. */
  tap(reference) {
    const context = this.app.ctx;
    const key = reference || 'master';
    let node = null;
    if (context) {
      if (key === 'master') node = this.app.master;
      else {
        const [moduleId, port] = key.split(':');
        node = this.app.live?.instances.get(moduleId)?.outputs?.[port] || null;
      }
    }
    let entry = this.taps.get(key);
    if (entry && entry.node !== node) {
      try { entry.node.disconnect(entry.analyser); } catch { /* the graph already dropped it */ }
      this.taps.delete(key);
      entry = null;
    }
    if (!node) return null;
    if (!entry) {
      const analyser = context.createAnalyser();
      analyser.fftSize = 1024;
      analyser.smoothingTimeConstant = 0.6;
      node.connect(analyser);
      entry = { node, analyser, wave: new Float32Array(analyser.fftSize), spectrum: new Uint8Array(analyser.frequencyBinCount) };
      this.taps.set(key, entry);
    }
    return entry;
  }

  peak(reference) {
    const tap = this.tap(reference);
    if (!tap) return 0;
    tap.analyser.getFloatTimeDomainData(tap.wave);
    let peak = 0;
    for (let index = 0; index < tap.wave.length; index += 1) peak = Math.max(peak, Math.abs(tap.wave[index]));
    return peak;
  }

  // ------------------------------------------------------------ text
  token(component, name) {
    if (name === 'patch') return this.app.patch.name || 'Untitled';
    if (name === 'note') return this.lastNote === null ? '--' : noteName(this.lastNote);
    if (name === 'velocity') return Math.round(this.lastVelocity * 100) + '%';
    if (name === 'power') return this.app.ctx ? 'ON' : 'OFF';
    if (name === 'value' || name === 'name') {
      if (!component.bind) return name === 'name' ? component.label : '--';
      const control = this.control(component);
      return name === 'name' ? control.name : (control.bound ? this.format(component, control) : '--');
    }
    if (name.startsWith('c:')) {
      const wanted = name.slice(2).trim().toLowerCase();
      const other = this.editor.state.components.find((item) => item.id !== component.id && String(item.label).toLowerCase() === wanted);
      if (!other || ['screen', 'oled', 'label', 'section'].includes(other.type)) return null;
      const control = this.control(other);
      return this.format(other, control);
    }
    const [moduleId, key] = name.split('.');
    const found = this.parameter(moduleId, key);
    if (!found) return null;
    return this.format(component, this.parameterControl({ ...component, rangeMin: null, rangeMax: null }, found.module, found.parameter));
  }

  // ------------------------------------------------------------ animation
  addFrame(callback) {
    this.frames.add(callback);
    this.startFrames();
    return () => this.frames.delete(callback);
  }

  startFrames() {
    if (this.raf || !this.frames.size || typeof requestAnimationFrame !== 'function') return;
    const tick = (time) => {
      this.raf = 0;
      if (!this.frames.size) return;
      // Idle cheaply while the front panel is not on screen.
      if (this.app.workspaceView === 'front' || this.editor.previewFaceplate) this.frames.forEach((callback) => callback(time));
      this.raf = requestAnimationFrame(tick);
    };
    this.raf = requestAnimationFrame(tick);
  }
}
