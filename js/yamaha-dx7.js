/**
 * yamaha-dx7.js - Overture's DX7 page: a working reproduction of the front panel.
 * Sound: js/engine/DX7Processor.js. Artwork and layout: js/dx7/faceplate.js.
 *
 * The panel behaves like the hardware: MEMORY SELECT plays voices, EDIT turns
 * the 32 switches into voice parameters (violet legends), FUNCTION turns them
 * into performance settings (brown legends), and one DATA ENTRY slider with
 * -1/+1 changes whatever is selected.
 */
import { WorkletEngine } from './shared/workletEngine.js';
import { PresetStore, num } from './shared/presetStore.js';
import { el, performance, power, presetBar, button, clamp } from './shared/panel.js';
import { registerMidiTarget, registerMidiTargetProvider } from './shared/midiMap.js';
import { ALGORITHMS } from './data/dx7Algorithms.js';
import { DX7_PRESETS, DX7_INIT } from './data/dx7Presets.js';
import { consumeCommunityInstrumentPreset, createCommunityShareButton } from './shared/communityPreset.js';
import { VIEW, NAMED, NUMBERED, place, faceplateSVG, algorithmShape, algColumns, CHART, fitLegends } from './dx7/faceplate.js';

const LFO_WAVES = ['tri', 'saw', 'sawup', 'sqr', 'sine', 'sh'];
const WAVE_NAMES = ['TRIANGLE', 'SAW DOWN', 'SAW UP', 'SQUARE', 'SINE', 'S/HOLD'];
const CURVES = ['-LIN', '-EXP', '+EXP', '+LIN'];
const NOTES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const SOURCES = [['wheel', 'WHEEL'], ['foot', 'FOOT'], ['breath', 'BREATH'], ['at', 'AFTER']];
const DESTS = ['Pitch', 'Amp', 'Eg'];
// Short controller names so "… EG BIAS=OFF" still fits the 16-character display.
const SHORT = { wheel: 'WHL', foot: 'FOOT', breath: 'BRTH', at: 'AFTR' };
const BANKS = { internal: 'INT', cartridge: 'CRT' };
const MEMORY_KEY = 'overture.dx7.memory';
const FUNCTION_KEY = 'overture.dx7.function';
const copy = (v) => JSON.parse(JSON.stringify(v));
/** Yamaha note naming: middle C (MIDI 60) is C3. */
const noteName = (midi) => `${NOTES[midi % 12]}${Math.floor(midi / 12) - 2}`;
const int = (v, lo, hi, fallback) => Math.round(num(v, lo, hi, fallback));
const curve = (c) => (CURVES.includes(c) ? c : '-LIN');
const four = (list, fallback) => [0, 1, 2, 3].map((i) => num(list?.[i], 0, 99, fallback(i)));

export function validateDX7(d) {
  if (!d || typeof d !== 'object' || !Array.isArray(d.ops) || d.ops.length !== 6) throw new Error('Not a DX7 voice.');
  const out = {
    algorithm: num(d.algorithm, 1, 32, 1), feedback: num(d.feedback, 0, 7, 0), transpose: num(d.transpose, -24, 24, 0), bendRange: num(d.bendRange, 0, 12, 2), bendStep: int(d.bendStep, 0, 12, 0), volume: num(d.volume, 0, 1, 0.7),
    oscSync: !!d.oscSync,
    wheelPitch: num(d.wheelPitch, 0, 1, 1),
    lfo: { speed: num(d.lfo?.speed, 0, 99, 35), delay: num(d.lfo?.delay, 0, 99, 0), pmd: num(d.lfo?.pmd, 0, 99, 0), amd: num(d.lfo?.amd, 0, 99, 0), wave: LFO_WAVES.includes(d.lfo?.wave) ? d.lfo.wave : 'tri', sync: !!d.lfo?.sync, pms: num(d.lfo?.pms, 0, 7, 3) },
    pitchEg: { rates: four(d.pitchEg?.rates, () => 99), levels: four(d.pitchEg?.levels, () => 50) },
    ctrl: { range: {}, assign: {} },
    ops: d.ops.map((o) => ({
      enabled: o?.enabled !== false, mode: o?.mode === 'fixed' ? 'fixed' : 'ratio', coarse: Math.round(num(o?.coarse, 0, 31, 1)), fine: num(o?.fine, 0, 99, 0), detune: num(o?.detune, -7, 7, 0),
      level: num(o?.level, 0, 99, 0), rates: [0, 1, 2, 3].map((i) => num(o?.rates?.[i], 0, 99, 50)), levels: [0, 1, 2, 3].map((i) => num(o?.levels?.[i], 0, 99, i === 3 ? 0 : 99)),
      velSens: num(o?.velSens, 0, 7, 0), rateScale: num(o?.rateScale, 0, 7, 0), ams: num(o?.ams, 0, 3, 0),
      kbdScale: { breakPoint: int(o?.kbdScale?.breakPoint, 0, 99, 39), leftDepth: int(o?.kbdScale?.leftDepth, 0, 99, 0), rightDepth: int(o?.kbdScale?.rightDepth, 0, 99, 0), leftCurve: curve(o?.kbdScale?.leftCurve), rightCurve: curve(o?.kbdScale?.rightCurve) },
    })),
  };
  SOURCES.forEach(([src]) => {
    DESTS.forEach((dest) => {
      const key = `${src}${dest}`;
      if (key !== 'wheelPitch') out[key] = num(d[key], 0, 1, 0);
      if (typeof d.ctrl?.assign?.[key] === 'boolean') out.ctrl.assign[key] = d.ctrl.assign[key];
    });
    if (d.ctrl?.range?.[src] !== undefined) out.ctrl.range[src] = int(d.ctrl.range[src], 0, 99, 0);
  });
  return out;
}

const ctrlRange = (p, src) => p.ctrl.range[src] ?? Math.round(Math.max(...DESTS.map((d) => p[`${src}${d}`])) * 99);
const ctrlAssigned = (p, key) => p.ctrl.assign[key] ?? p[key] > 0;

const readJSON = (key) => { try { return JSON.parse(localStorage.getItem(key) || 'null'); } catch { return null; } };
const writeJSON = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch { return false; } };

/** 32 internal voices start as the Overture voices; the RAM cartridge starts blank. */
function loadMemory() {
  const saved = readJSON(MEMORY_KEY);
  const blank = () => ({ name: 'INIT VOICE', data: validateDX7(DX7_INIT) });
  const bank = (list, factory) => Array.from({ length: 32 }, (_, i) => {
    try { if (list?.[i]) return { name: String(list[i].name).slice(0, 16), data: validateDX7(list[i].data) }; } catch { /* damaged slot */ }
    return factory?.[i] ? { name: factory[i].name, data: validateDX7(factory[i].data) } : blank();
  });
  return { internal: bank(saved?.internal, DX7_PRESETS), cartridge: bank(saved?.cartridge) };
}

function loadFunction() {
  const s = readJSON(FUNCTION_KEY) || {};
  return { tune: int(s.tune, -75, 75, 0), mono: !!s.mono, portaMode: s.portaMode === 'fingered' ? 'fingered' : 'full', glissando: !!s.glissando, portaTime: int(s.portaTime, 0, 99, 0), channel: int(s.channel, 0, 16, 0) };
}

/** A vertical fader that is draggable, keyboard operable and MIDI assignable. */
function fader(node, { label, get, set, step, id }) {
  node.tabIndex = 0;
  node.setAttribute('aria-label', label);
  node.setAttribute('aria-orientation', 'vertical');
  node.setAttribute('aria-valuemin', '0');
  node.setAttribute('aria-valuemax', '100');
  const cap = el('i', 'dx7-cap', node);
  const render = () => {
    const v = clamp(get(), 0, 1);
    cap.style.top = `${(1 - v) * 76}%`;
    node.setAttribute('aria-valuenow', String(Math.round(v * 100)));
  };
  const drag = (e) => { const r = node.getBoundingClientRect(); set(clamp(1 - (e.clientY - r.top - r.height * 0.12) / (r.height * 0.76), 0, 1)); };
  node.addEventListener('pointerdown', (e) => { e.preventDefault(); node.focus({ preventScroll: true }); node.setPointerCapture?.(e.pointerId); drag(e); });
  node.addEventListener('pointermove', (e) => { if (node.hasPointerCapture?.(e.pointerId)) drag(e); });
  node.addEventListener('keydown', (e) => {
    const dir = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1 }[e.key];
    if (dir) { e.preventDefault(); step(dir); }
  });
  node.addEventListener('wheel', (e) => { e.preventDefault(); step(e.deltaY < 0 ? 1 : -1); }, { passive: false });
  registerMidiTarget(node, { label, get, set, id, group: 'Panel' });
  return { render };
}

/* Seven-segment digits for the voice number window. */
const SEGMENTS = ['M3 2H11', 'M11.6 3L10.8 10', 'M10.6 12L9.8 19', 'M1.8 20H9', 'M1.6 12L.8 19', 'M2.6 3L1.8 10', 'M2.2 11H10'];
const DIGITS = ['012345', '12', '01643', '01236', '5612', '05623', '054326', '012', '0123456', '012356'];
function ledSVG(value, dot) {
  const chars = value === null ? ['', ''] : [value >= 10 ? String(Math.floor(value / 10)) : '', String(value % 10)];
  const digits = chars.map((c, i) => `<g transform="translate(${4 + i * 17} 2)">${SEGMENTS.map((d, s) => `<path d="${d}" class="${c !== '' && DIGITS[c].includes(String(s)) ? 'on' : ''}"/>`).join('')}</g>`).join('');
  return `<svg viewBox="0 0 40 26">${digits}<circle cx="34.5" cy="22" r="1.7" class="${dot ? 'on' : ''}"/></svg>`;
}

class DX7App {
  constructor() {
    this.engine = new WorkletEngine(new URL('./engine/DX7Processor.js', import.meta.url).href, 'dx7-processor');
    this.store = new PresetStore({ key: 'overture.dx7.voices', version: 1, validate: validateDX7 });
    this.memory = loadMemory();
    this.func = loadFunction();
    this.protect = { internal: true, cartridge: true };
    this.patch = validateDX7(DX7_PRESETS[0].data);
    this.original = copy(this.patch);
    this.name = DX7_PRESETS[0].name;
    this.source = null;
    this.bank = 'internal';
    this.mode = 'play';
    this.param = null;
    this.selectedOp = 0;
    this.cursor = 0;
    this.keys = {};
    this.params = this._params();
    this._build();

    const perf = performance(this.keyHost, {
      octaves: 5, startOctave: 2, started: () => this.engine.started, midiStatusEl: this.midiEl,
      handlers: {
        noteOn: (n, v, source, channel) => {
          if (source === 'midi' && this.func.channel && channel !== this.func.channel) return;
          if (this.mode === 'edit' && this.param === 'transpose' && !this.compare) this.setParam('transpose', n - 60);
          this.engine.noteOn(n, v);
        },
        noteOff: (n) => this.engine.noteOff(n),
        bend: (v) => this.engine.setPitchBend(v), mod: (v) => this.engine.setModWheel(v), sustain: (d) => this.engine.setSustain(d),
        aftertouch: (v) => this.engine.setAftertouch(v), allOff: () => this.engine.allNotesOff(),
        program: (p) => this.selectSlot(this.bank, p % 32),
        cc: (cc, v) => {
          if (cc === 7) this.setVolume(v / 127);
          if (cc === 2) this.engine.post({ t: 'breath', value: v / 127 });
          if (cc === 4) this.engine.post({ t: 'foot', value: v / 127 });
        },
      },
    });
    this.perf = perf;
    perf.pitchWheel.el.setAttribute('aria-label', 'Pitch bend wheel');
    perf.modWheel.el.setAttribute('aria-label', 'Modulation wheel');

    power('dx7-power', () => this.engine.start(), () => { this.send(); this.sendFunction(); this.engine.setVolume(this.patch.volume); this.perf.flushPending(); this.flash('AUDIO READY'); });

    this.presets.load('f:0');
    this.selectSlot('internal', 0);
    registerMidiTargetProvider(() => this._midiParameters());
    const community = consumeCommunityInstrumentPreset('dx7', validateDX7);
    if (community) this.loadVoice(community.data, community.title, null, 'COMMUNITY VOICE');
  }

  /* ---------------------------------------------------------- parameters */

  get op() { return this.patch.ops[this.selectedOp]; }

  _params() {
    const P = {};
    const add = (id, label, min, max, get, set, show = String) => { P[id] = { label, min, max, get, set, show }; };
    const onOff = (v) => (v ? 'ON' : 'OFF');
    const signed = (v) => (v > 0 ? `+${v}` : String(v));
    const p = () => this.patch;
    const o = () => this.op;
    add('algorithm', 'ALGORITHM', 1, 32, () => p().algorithm, (v) => { p().algorithm = v; });
    add('feedback', 'FEEDBACK', 0, 7, () => p().feedback, (v) => { p().feedback = v; });
    add('wave', 'WAVE', 0, 5, () => LFO_WAVES.indexOf(p().lfo.wave), (v) => { p().lfo.wave = LFO_WAVES[v]; }, (v) => WAVE_NAMES[v]);
    [['speed', 'LFO SPEED', 99], ['delay', 'LFO DELAY', 99], ['pmd', 'LFO PM DEPTH', 99], ['amd', 'LFO AM DEPTH', 99], ['pms', 'P MOD SENS.', 7]].forEach(([k, label, max]) => add(k, label, 0, max, () => p().lfo[k], (v) => { p().lfo[k] = v; }));
    add('lfoSync', 'LFO KEY SYNC', 0, 1, () => Number(p().lfo.sync), (v) => { p().lfo.sync = !!v; }, onOff);
    add('ams', 'A MOD SENS.', 0, 3, () => o().ams, (v) => { o().ams = v; });
    add('oscMode', 'OSC MODE', 0, 1, () => Number(o().mode === 'fixed'), (v) => { o().mode = v ? 'fixed' : 'ratio'; }, (v) => (v ? 'FIXED' : 'RATIO'));
    add('oscSync', 'OSC KEY SYNC', 0, 1, () => Number(p().oscSync), (v) => { p().oscSync = !!v; }, onOff);
    add('coarse', 'F COARSE', 0, 31, () => o().coarse, (v) => { o().coarse = v; }, () => this.frequencyText(o()));
    add('fine', 'F FINE', 0, 99, () => o().fine, (v) => { o().fine = v; }, () => this.frequencyText(o()));
    add('detune', 'OSC DETUNE', -7, 7, () => o().detune, (v) => { o().detune = v; }, signed);
    for (let i = 0; i < 4; i += 1) {
      add(`egR${i}`, `EG RATE ${i + 1}`, 0, 99, () => o().rates[i], (v) => { o().rates[i] = v; });
      add(`egL${i}`, `EG LEVEL ${i + 1}`, 0, 99, () => o().levels[i], (v) => { o().levels[i] = v; });
      add(`pegR${i}`, `PEG RATE ${i + 1}`, 0, 99, () => p().pitchEg.rates[i], (v) => { p().pitchEg.rates[i] = v; });
      add(`pegL${i}`, `PEG LEVEL ${i + 1}`, 0, 99, () => p().pitchEg.levels[i], (v) => { p().pitchEg.levels[i] = v; });
    }
    add('breakPoint', 'BREAK POINT', 0, 99, () => o().kbdScale.breakPoint, (v) => { o().kbdScale.breakPoint = v; }, (v) => noteName(21 + v));
    [['left', 'L'], ['right', 'R']].forEach(([side, s]) => {
      add(`${side}Curve`, `${s} KEY CURVE`, 0, 3, () => CURVES.indexOf(o().kbdScale[`${side}Curve`]), (v) => { o().kbdScale[`${side}Curve`] = CURVES[v]; }, (v) => CURVES[v]);
      add(`${side}Depth`, `${s} KEY DEPTH`, 0, 99, () => o().kbdScale[`${side}Depth`], (v) => { o().kbdScale[`${side}Depth`] = v; });
    });
    add('rateScale', 'RATE SCALING', 0, 7, () => o().rateScale, (v) => { o().rateScale = v; });
    add('level', 'OUTPUT LEVEL', 0, 99, () => o().level, (v) => { o().level = v; });
    add('velSens', 'VELOCITY SENS', 0, 7, () => o().velSens, (v) => { o().velSens = v; });
    add('transpose', 'TRANSPOSE', -24, 24, () => p().transpose, (v) => { p().transpose = v; }, (v) => noteName(60 + v));

    // Function parameters.
    const f = () => this.func;
    add('tune', 'MASTER TUNE', -75, 75, () => f().tune, (v) => { f().tune = v; }, signed);
    add('mono', '', 0, 1, () => Number(f().mono), (v) => { f().mono = !!v; }, (v) => (v ? 'MONO MODE' : 'POLY MODE'));
    add('bendRange', 'P BEND RANGE', 0, 12, () => p().bendRange, (v) => { p().bendRange = v; });
    add('bendStep', 'P BEND STEP', 0, 12, () => p().bendStep, (v) => { p().bendStep = v; });
    add('portaMode', '', 0, 1, () => Number(f().portaMode === 'full'), (v) => { f().portaMode = v ? 'full' : 'fingered'; }, (v) => (v ? 'FULL TIME PORTA' : 'FINGERED PORTA'));
    add('glissando', 'GLISSANDO', 0, 1, () => Number(f().glissando), (v) => { f().glissando = !!v; }, onOff);
    add('portaTime', 'PORTA TIME', 0, 99, () => f().portaTime, (v) => { f().portaTime = v; });
    add('channel', 'MIDI RCV CH', 0, 16, () => f().channel, (v) => { f().channel = v; }, (v) => (v ? String(v) : 'OMNI'));
    add('battery', 'BATTERY VOLT', 0, 0, () => 0, () => {}, () => '3.0V');
    SOURCES.forEach(([src, label]) => {
      add(`${src}Range`, `${label} RANGE`, 0, 99, () => ctrlRange(p(), src), (v) => {
        const patch = p();
        DESTS.forEach((d) => { patch.ctrl.assign[`${src}${d}`] = ctrlAssigned(patch, `${src}${d}`); });
        patch.ctrl.range[src] = v;
        DESTS.forEach((d) => { if (patch.ctrl.assign[`${src}${d}`]) patch[`${src}${d}`] = v / 99; });
      });
      [['Pitch', 'PITCH'], ['Amp', 'AMP'], ['Eg', 'EG BIAS']].forEach(([dest, destLabel]) => {
        const key = `${src}${dest}`;
        add(key, `${dest === 'Eg' ? SHORT[src] : label} ${destLabel}`, 0, 1, () => Number(ctrlAssigned(p(), key)), (v) => {
          const patch = p();
          const range = ctrlRange(patch, src);
          patch.ctrl.range[src] = range;
          patch.ctrl.assign[key] = !!v;
          patch[key] = v ? range / 99 : 0;
        }, onOff);
      });
    });
    return P;
  }

  frequencyText(o) {
    if (o.mode === 'fixed') return `${(Math.pow(10, o.coarse % 4) * (1 + o.fine / 100)).toFixed(o.coarse % 4 ? 0 : 2)}Hz`;
    return ((o.coarse === 0 ? 0.5 : o.coarse) * (1 + o.fine / 100)).toFixed(2);
  }

  setParam(id, value) {
    const spec = this.params[id];
    if (!spec) return;
    spec.set(clamp(Math.round(value), spec.min, spec.max));
    if (['tune', 'mono', 'portaMode', 'glissando', 'portaTime', 'channel'].includes(id)) {
      writeJSON(FUNCTION_KEY, this.func);
      this.sendFunction();
    } else if (id !== 'battery') {
      this.dirty = true;
      this.send();
    }
    this.render();
  }

  /** The knobs of the previous page stay MIDI assignable under their old ids. */
  _midiParameters() {
    const groups = {
      top: 'ALGORITHMTOPOLOGY & FEEDBACK', lfo: 'LFO & CONTROLLERS', op: 'OPERATORSELECT AN OPERATOR, THEN EDIT IT'.slice(0, 40),
    };
    const list = [
      ['top', 'FEEDBACK', 'feedback'], ['top', 'TRANSPOSE', 'transpose'],
      ['lfo', 'SPEED', 'speed'], ['lfo', 'DELAY', 'delay'], ['lfo', 'PITCH MOD', 'pmd'], ['lfo', 'AMP MOD', 'amd'], ['lfo', 'PM SENS', 'pms'],
      ['lfo', 'WHEEL→PITCH', 'wheelRange'], ['lfo', 'WHEEL→AMP', 'wheelAmp'], ['lfo', 'A.TOUCH→PITCH', 'atPitch'],
      ['op', 'COARSE', 'coarse'], ['op', 'FINE', 'fine'], ['op', 'DETUNE', 'detune'], ['op', 'OUTPUT LEVEL', 'level'], ['op', 'VELOCITY', 'velSens'], ['op', 'RATE SCALING', 'rateScale'], ['op', 'AMP MOD SENS', 'ams'],
      ...[0, 1, 2, 3].flatMap((i) => [['op', `RATE ${i + 1}`, `egR${i}`], ['op', `LEVEL ${i + 1}`, `egL${i}`]]),
    ];
    return list.map(([g, label, key]) => {
      const spec = this.params[key];
      // Controller depths were continuous 0..1 knobs, so they keep that resolution.
      const depth = key === 'wheelAmp' || key === 'atPitch';
      return {
        id: `${groups[g]}::${label}`, label, group: 'Voice parameters',
        get: () => (depth ? this.patch[key] : (spec.get() - spec.min) / (spec.max - spec.min)),
        set: (v) => {
          if (this.compare) return;
          if (!depth) { this.setParam(key, spec.min + v * (spec.max - spec.min)); return; }
          this.patch[key] = v; this.patch.ctrl.assign[key] = v > 0; this.dirty = true; this.send(); this.render();
        },
      };
    });
  }

  /* -------------------------------------------------------------- engine */

  send() { this.engine.post({ t: 'patch', patch: copy(this.compare ? this.original : this.patch) }); }
  sendFunction() { this.engine.post({ t: 'func', func: { tune: this.func.tune, mono: this.func.mono, portaMode: this.func.portaMode, glissando: this.func.glissando, portaTime: this.func.portaTime } }); }
  setVolume(v) { this.patch.volume = clamp(v, 0, 1); this.engine.setVolume(this.patch.volume); this.volumeFader.render(); }

  /* -------------------------------------------------------------- memory */

  /** Put a voice in the edit buffer. The previous unsaved edit stays recallable. */
  loadVoice(data, name, source, heading) {
    const next = validateDX7(data);
    if (this.dirty) this.recall = { patch: this.patch, name: this.name, source: this.source };
    this.patch = next;
    this.original = copy(next);
    this.name = name;
    this.source = source;
    this.dirty = false;
    this.compare = false;
    this.mode = 'play';
    this.param = null;
    this.prompt = null;
    this.storeArmed = false;
    this.chars = false;
    this.heading = heading;
    this.message = null;
    this.send();
    this.engine.setVolume(next.volume);
    this.render();
  }

  selectSlot(bank, slot) {
    const voice = this.memory[bank][slot];
    const volume = this.patch.volume; // the volume fader is physical: voices do not move it
    this.bank = bank;
    this.loadVoice({ ...voice.data, volume }, voice.name, { bank, slot }, bank === 'internal' ? 'INTERNAL VOICE' : 'CARTRIDGE VOICE');
  }

  storeVoice(bank, slot) {
    this.storeArmed = false;
    if (this.protect[bank]) { this.say('MEMORY PROTECTED', `${BANKS[bank]} PROTECT = ON`); return; }
    this.memory[bank][slot] = { name: this.name.slice(0, 16), data: copy(this.patch) };
    const saved = writeJSON(MEMORY_KEY, this.memory);
    this.original = copy(this.patch);
    this.source = { bank, slot };
    this.bank = bank;
    this.dirty = false;
    this.say(`STORED TO ${BANKS[bank]} ${slot + 1}`, saved ? this.name : 'NOT KEPT: NO ROOM');
  }

  transfer(from, to, heading) {
    if (this.protect[to]) { this.say('MEMORY PROTECTED', `${BANKS[to]} PROTECT = ON`); return; }
    this.memory[to] = copy(this.memory[from]);
    const saved = writeJSON(MEMORY_KEY, this.memory);
    this.say(heading, saved ? 'COMPLETED' : 'NOT KEPT: NO ROOM');
  }

  /* ------------------------------------------------------------- display */

  say(top, bottom = '') { this.message = [top, bottom]; this.render(); }
  flash(text) {
    this.note = text;
    clearTimeout(this.noteTimer);
    this.noteTimer = setTimeout(() => { this.note = null; this.renderDisplay(); }, 1400);
    this.renderDisplay();
  }

  lines() {
    if (this.prompt) return [this.prompt.title, this.prompt.sure ? 'ARE YOU SURE ?' : 'YES OR NO ?'];
    if (this.message) return this.message;
    if (this.storeArmed) return this.mode === 'edit' ? ['EG COPY: OP 1-6', 'OR MEMORY SELECT'] : [`STORE TO ${BANKS[this.bank]}`, 'PRESS 1-32'];
    if (this.compare) return ['COMPARE', 'ORIGINAL VOICE'];
    const spec = this.params[this.param];
    if (this.mode === 'edit') {
      const ops = this.patch.ops.map((o) => (o.enabled ? '1' : '0')).join('');
      const head = `ALG${String(this.patch.algorithm).padStart(2)} OP${this.selectedOp + 1} ${ops}`;
      if (this.param === 'name') return [this.chars ? 'NAME  CHARACTER' : 'VOICE NAME', this.name.slice(0, 16)];
      if (!spec) return [head, this.name.slice(0, 16)];
      return [head, `${spec.label}=${spec.show(spec.get())}`];
    }
    if (this.mode === 'function') {
      if (!spec) return ['FUNCTION CONTROL', 'PRESS A BUTTON'];
      return ['FUNCTION CONTROL', spec.label ? `${spec.label}=${spec.show(spec.get())}` : spec.show(spec.get())];
    }
    const slot = this.source ? String(this.source.slot + 1).padStart(2) : '  ';
    return [this.heading || 'LIBRARY VOICE', `${slot} ${this.name}`];
  }

  renderDisplay() {
    let [top, bottom] = this.lines();
    if (this.note) bottom = this.note;
    const rows = [top, bottom].map((t) => String(t).slice(0, 16).padEnd(16));
    const cursorAt = this.param === 'name' && this.mode === 'edit' && !this.note ? this.cursor : -1;
    this.lcds.forEach((lcd) => {
      lcd.cells.forEach((cell, i) => {
        const ch = rows[i < 16 ? 0 : 1][i % 16];
        cell.textContent = ch === ' ' ? '\u00a0' : ch;
        cell.classList.toggle('is-cursor', i === 16 + cursorAt);
      });
      lcd.node.setAttribute('aria-label', `Display: ${rows[0].trim()}. ${rows[1].trim()}`);
    });
    this.led.innerHTML = ledSVG(this.source ? this.source.slot + 1 : null, this.dirty);
    this.led.classList.toggle('is-blinking', !!this.compare);
    this.led.setAttribute('aria-label', this.source ? `Voice number ${this.source.slot + 1}${this.dirty ? ', edited' : ''}` : 'No voice number');
  }

  /* ------------------------------------------------------------ switches */

  press(id) {
    this.message = null;
    this.note = null;
    if (this.prompt) { this._answer(id); return; }
    if (this.chars && this.mode === 'edit' && this.param === 'name') { this._type(id); return; }
    if (typeof id === 'number') { this._number(id); return; }
    if (id === 'no' || id === 'yes') this._nudge(id === 'yes' ? 1 : -1);
    else if (id === 'store') { this.storeArmed = !this.storeArmed && this.mode !== 'function'; this.compare = false; this.send(); }
    else if (id === 'memInt' || id === 'memCart') this._memory(id === 'memInt' ? 'internal' : 'cartridge');
    else if (id === 'protInt' || id === 'protCart') {
      this.storeArmed = false;
      this.mode = 'protect';
      this.param = id === 'protInt' ? 'internal' : 'cartridge';
      this.say('MEMORY PROTECT', `${BANKS[this.param]} = ${this.protect[this.param] ? 'ON' : 'OFF'}`);
      return;
    } else if (id === 'opSelect') {
      if (this.mode === 'edit') this.selectedOp = (this.selectedOp + 1) % 6;
      else this._enterEdit();
    } else if (id === 'edit') this._edit();
    else if (id === 'func') { this._leaveCompare(); this.mode = 'function'; this.param = null; this.storeArmed = false; }
    this.render();
  }

  _leaveCompare() { if (this.compare) { this.compare = false; this.send(); } }

  _enterEdit() { this.mode = 'edit'; this.param = null; this.storeArmed = false; this.chars = false; }

  _edit() {
    if (this.mode !== 'edit') { this._enterEdit(); return; }
    if (this.param === 'name') { this.chars = true; return; }
    if (this.compare) this._leaveCompare();
    else if (this.dirty) { this.compare = true; this.send(); }
  }

  _memory(bank) {
    this.bank = bank;
    if (this.storeArmed) { this.mode = 'play'; this.heading = bank === 'internal' ? 'INTERNAL VOICE' : 'CARTRIDGE VOICE'; return; }
    this._leaveCompare();
    this.mode = 'play';
    this.param = null;
    this.heading = bank === 'internal' ? 'INTERNAL VOICE' : 'CARTRIDGE VOICE';
    // Show the voice number only when the edit buffer came from this bank.
    if (this.source && this.source.bank !== bank) { this.source = null; this.heading = `${BANKS[bank]}: PRESS 1-32`; }
  }

  _number(n) {
    if (this.storeArmed) {
      if (this.mode === 'edit' && n <= 6) { this._copyEnvelope(n - 1); return; }
      if (this.mode === 'play') { this.storeVoice(this.bank, n - 1); return; }
      this.say('PRESS MEMORY', 'SELECT FIRST');
      return;
    }
    if (this.mode === 'play' || this.mode === 'protect') { this.selectSlot(this.bank, n - 1); return; }
    if (this.compare) { this.flash('COMPARE'); return; }
    if (this.mode === 'edit') this._editButton(n);
    else this._functionButton(n);
    this.render();
  }

  _copyEnvelope(target) {
    this.storeArmed = false;
    if (target === this.selectedOp) { this.say('EG COPY', 'SAME OPERATOR'); return; }
    this.patch.ops[target].rates = [...this.op.rates];
    this.patch.ops[target].levels = [...this.op.levels];
    this.dirty = true;
    this.send();
    this.say('EG COPY', `OP${this.selectedOp + 1} TO OP${target + 1}`);
  }

  /** Repeated presses of one switch step through the parameters that share it. */
  _cycle(...ids) { this.param = ids[(ids.indexOf(this.param) + 1) % ids.length]; }

  _editButton(n) {
    if (n <= 6) {
      this.patch.ops[n - 1].enabled = !this.patch.ops[n - 1].enabled;
      this.dirty = true;
      this.send();
      return;
    }
    const table = {
      7: ['algorithm'], 8: ['feedback'], 9: ['wave'], 10: ['speed'], 11: ['delay'], 12: ['pmd'], 13: ['amd'], 14: ['lfoSync'], 15: ['pms'], 16: ['ams'],
      17: ['oscMode', 'oscSync'], 18: ['coarse'], 19: ['fine'], 20: ['detune'], 21: ['egR0', 'egR1', 'egR2', 'egR3'], 22: ['egL0', 'egL1', 'egL2', 'egL3'],
      23: ['breakPoint'], 24: ['leftCurve', 'rightCurve'], 25: ['leftDepth', 'rightDepth'], 26: ['rateScale'], 27: ['level'], 28: ['velSens'],
      29: ['pegR0', 'pegR1', 'pegR2', 'pegR3'], 30: ['pegL0', 'pegL1', 'pegL2', 'pegL3'], 31: ['transpose'], 32: ['name'],
    };
    this._cycle(...table[n]);
    if (this.param === 'name') this.cursor = 0;
  }

  _functionButton(n) {
    const table = { 1: 'tune', 2: 'mono', 3: 'bendRange', 4: 'bendStep', 5: 'portaMode', 6: 'glissando', 7: 'portaTime', 8: 'channel', 14: 'battery' };
    SOURCES.forEach(([src], i) => ['Range', 'Pitch', 'Amp', 'Eg'].forEach((d, k) => { table[17 + i * 4 + k] = `${src}${d}`; }));
    if (table[n]) { this.param = table[n]; return; }
    this.param = null;
    const prompts = {
      9: ['EDIT RECALL ?', () => this._recall()],
      10: ['VOICE INIT ?', () => this._init()],
      15: ['SAVE ALL ?', () => this.transfer('internal', 'cartridge', 'CARTRIDGE SAVE')],
      16: ['LOAD ALL ?', () => this.transfer('cartridge', 'internal', 'CARTRIDGE LOAD')],
    };
    if (prompts[n]) this.prompt = { title: prompts[n][0], run: prompts[n][1], sure: false };
  }

  _answer(id) {
    if (id !== 'yes') { this.prompt = null; this.render(); return; }
    if (!this.prompt.sure) { this.prompt.sure = true; this.render(); return; }
    const { run } = this.prompt;
    this.prompt = null;
    run();
    this.render();
  }

  _recall() {
    if (!this.recall) { this.say('EDIT RECALL', 'NOTHING STORED'); return; }
    const { patch, name, source } = this.recall;
    this.recall = null;
    this.dirty = false;
    this.loadVoice(patch, name, source);
    this._enterEdit();
    this.dirty = true;
  }

  _init() {
    this.loadVoice({ ...DX7_INIT, volume: this.patch.volume }, 'INIT VOICE', this.source);
    this._enterEdit();
    this.dirty = true;
  }

  _nudge(dir) {
    if (this.mode === 'protect') {
      this.protect[this.param] = dir > 0;
      this.message = ['MEMORY PROTECT', `${BANKS[this.param]} = ${dir > 0 ? 'ON' : 'OFF'}`];
      return;
    }
    if (this.compare) return;
    if (this.param === 'name') { this.cursor = clamp(this.cursor + dir, 0, 9); return; }
    const spec = this.params[this.param];
    if (!spec) return;
    // On/off style switches set directly; numbers step by one.
    this.setParam(this.param, spec.max - spec.min === 1 ? (dir > 0 ? spec.max : spec.min) : spec.get() + dir);
  }

  setChar(ch) {
    const name = this.name.slice(0, 10).padEnd(10).split('');
    name[this.cursor] = ch;
    this.name = name.join('').trimEnd();
    this.dirty = true;
  }

  _type(id) {
    if (id === 'edit') this.chars = false;
    else if (id === 'no' || id === 'yes') this.cursor = clamp(this.cursor + (id === 'yes' ? 1 : -1), 0, 9);
    else {
      const ch = typeof id === 'number' ? NUMBERED[id - 1].char : { store: 'W', protInt: 'X', protCart: 'Y', opSelect: 'Z', memInt: '-', memCart: '.', func: ' ' }[id];
      this.setChar(ch);
      this.cursor = Math.min(9, this.cursor + 1);
    }
    this.render();
  }

  /* --------------------------------------------------------- data slider */

  dataValue() {
    if (this.mode === 'edit' && this.param === 'name') return Math.max(0, ' 0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ-.'.indexOf(this.name[this.cursor] || ' ')) / 38;
    const spec = this.params[this.param];
    if (!spec || spec.max === spec.min) return this.dataPosition ?? 0.5;
    return (spec.get() - spec.min) / (spec.max - spec.min);
  }

  setData(v) {
    this.dataPosition = v;
    this.message = null;
    if (this.mode === 'protect') { this._nudge(v > 0.5 ? 1 : -1); this.render(); return; }
    if (this.compare || this.prompt) { this.dataFader.render(); return; }
    if (this.mode === 'edit' && this.param === 'name') { this.setChar(' 0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ-.'[Math.round(v * 38)]); this.render(); return; }
    const spec = this.params[this.param];
    if (!spec || this.mode === 'play') { this.dataFader.render(); return; }
    this.setParam(this.param, spec.min + v * (spec.max - spec.min));
  }

  /* --------------------------------------------------------------- build */

  _build() {
    const page = el('div', 'dx7-page', document.getElementById('dx7-root'));
    const viewport = el('div', 'dx7-viewport', page);
    viewport.tabIndex = -1;
    const chassis = el('div', 'dx7-chassis', viewport);
    chassis.setAttribute('role', 'group');
    chassis.setAttribute('aria-label', 'Yamaha DX7 front panel');
    this.chassis = chassis;
    place(el('div', 'dx7-ledge', chassis), 40, 279, 1478, 18);
    el('div', 'dx7-divider', chassis).style.top = `${((128 - VIEW.y) / VIEW.h) * 100}%`;
    chassis.insertAdjacentHTML('beforeend', faceplateSVG());
    fitLegends(chassis);
    document.fonts?.ready.then(() => fitLegends(chassis));

    const key = (spec, id, label, legend, tone, char) => {
      const b = place(el('button', `dx7-key is-${tone}`, chassis), spec.x, spec.y, spec.w, spec.h);
      b.type = 'button';
      b.dataset.key = String(id);
      b.setAttribute('aria-label', label);
      b.title = label;
      if (legend) el('span', 'dx7-key-legend', b, legend);
      if (char) el('small', '', b, char);
      b.addEventListener('click', () => this.press(id));
      this.keys[id] = b;
      return b;
    };
    NAMED.forEach((s) => key(s, s.id, s.label, s.legend, s.tone, s.char));
    const editNames = ['operator 1 on/off', 'operator 2 on/off', 'operator 3 on/off', 'operator 4 on/off', 'operator 5 on/off', 'operator 6 on/off', 'algorithm', 'feedback', 'LFO wave', 'LFO speed', 'LFO delay', 'LFO pitch mod depth', 'LFO amp mod depth', 'LFO key sync', 'pitch mod sensitivity', 'amplitude mod sensitivity', 'oscillator mode / sync', 'frequency coarse', 'frequency fine', 'detune', 'EG rate', 'EG level', 'break point', 'scaling curve', 'scaling depth', 'keyboard rate scaling', 'output level', 'key velocity sensitivity', 'pitch EG rate', 'pitch EG level', 'key transpose', 'voice name'];
    NUMBERED.forEach((s) => key(s, s.n, `${s.n}: ${editNames[s.n - 1]}`, String(s.n), 'teal', s.char));

    // Voice number window and LCD.
    place(el('div', 'dx7-window', chassis), 541, 182, 181, 42);
    this.led = place(el('div', 'dx7-led', chassis), 546, 189, 44, 29);
    this.led.setAttribute('role', 'img');
    this.lcds = [];
    const lcd = (parent, className) => {
      const node = el('div', `dx7-lcd ${className}`, parent);
      node.setAttribute('role', 'img');
      const cells = Array.from({ length: 32 }, () => el('span', '', node));
      this.lcds.push({ node, cells });
      return node;
    };
    place(lcd(chassis, 'is-panel'), 599, 187, 115, 33);

    // Faders.
    const volume = place(el('div', 'dx7-fader', chassis), 136, 155, 30, 63);
    const data = place(el('div', 'dx7-fader', chassis), 213.5, 155, 30, 63);
    this.volumeFader = fader(volume, { label: 'Volume', id: 'ALGORITHMTOPOLOGY & FEEDBACK::VOLUME', get: () => this.patch.volume, set: (v) => this.setVolume(v), step: (d) => this.setVolume(this.patch.volume + d * 0.02) });
    this.dataFader = fader(data, { label: 'Data entry', id: 'Panel::DATA ENTRY', get: () => this.dataValue(), set: (v) => this.setData(v), step: (d) => { this.message = null; this._nudge(d); this.render(); } });

    // The RAM cartridge slot: opens the voice librarian below.
    const slot = place(el('button', 'dx7-slot', chassis), 1348, 157, 85, 22);
    slot.type = 'button';
    slot.title = 'Cartridge slot: go to the voice librarian';
    slot.setAttribute('aria-label', slot.title);
    slot.addEventListener('click', () => { this.tray.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); this.tray.querySelector('.pn-select select')?.focus({ preventScroll: true }); });

    // Each algorithm on the printed chart is also a shortcut while editing.
    this._chartHotspots(chassis);
    this.keyHost = place(el('div', 'dx7-keys', chassis), 6, 270, 1546, 235);

    this._buildTray(page, viewport, lcd);
  }

  _chartHotspots(chassis) {
    CHART.forEach(({ n, x, y, w, h }) => {
      const b = place(el('button', 'dx7-chart-hit', chassis), x, y, w, h);
      b.type = 'button';
      b.tabIndex = -1;
      b.title = `Use algorithm ${n}`;
      b.setAttribute('aria-label', b.title);
      b.addEventListener('click', () => {
        if (this.compare || this.prompt) return;
        this.message = null;
        if (this.mode !== 'edit') this._enterEdit();
        this.param = 'algorithm';
        this.setParam('algorithm', n);
      });
    });
  }

  _buildTray(page, viewport, lcd) {
    const tray = el('section', 'dx7-tray', page);
    tray.setAttribute('aria-label', 'Voice librarian and operator view');
    this.tray = tray;
    const bar = el('div', 'dx7-toolbar', tray);
    lcd(bar, 'is-large');
    const librarian = el('div', 'dx7-librarian', bar);
    this.presets = presetBar(librarian, {
      factory: DX7_PRESETS, store: this.store, filename: 'dx7-voice', panic: () => this.perf.allOff(),
      display: { set: () => {}, flash: (m) => this.flash(m) },
      apply: (data, name) => this.loadVoice(data, name, null, 'LIBRARY VOICE'),
      capture: () => copy(this.patch),
    });
    createCommunityShareButton(librarian, {
      instrumentId: 'dx7', className: 'pn-button',
      getData: () => copy(this.patch),
      getAudioOutput: () => this.engine.output,
      getTitle: () => this.name || 'DX7 voice',
    });
    const side = el('div', 'dx7-view', bar);
    const zooms = el('div', 'dx7-zoom', side);
    zooms.setAttribute('role', 'group');
    zooms.setAttribute('aria-label', 'Panel size');
    [['FIT', 1], ['150%', 1.5], ['200%', 2]].forEach(([label, z]) => {
      const b = button(zooms, label, () => {
        viewport.style.setProperty('--dx7-zoom', String(z));
        [...zooms.children].forEach((c) => { c.classList.toggle('lit', c === b); c.setAttribute('aria-pressed', String(c === b)); });
      }, z === 1);
      b.setAttribute('aria-pressed', String(z === 1));
    });
    this.midiEl = el('div', 'pn-midi', side, 'MIDI: searching…');

    const inspect = el('div', 'dx7-inspect', tray);
    const alg = el('div', 'dx7-card', inspect);
    this.algTitle = el('h2', '', alg);
    this.algSvg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    this.algSvg.classList.add('dx7-alg');
    alg.appendChild(this.algSvg);
    const ops = el('div', 'dx7-card dx7-ops', inspect);
    el('h2', '', ops, 'OPERATORS');
    const table = el('table', '', ops);
    table.innerHTML = '<thead><tr><th>OP</th><th>ON</th><th>FREQ</th><th>DET</th><th>LEVEL</th><th>EG RATES</th><th>EG LEVELS</th></tr></thead>';
    const body = el('tbody', '', table);
    this.opRows = Array.from({ length: 6 }, (_, i) => {
      const row = el('tr', '', body);
      const cells = Array.from({ length: 7 }, () => el('td', '', row));
      const pick = button(cells[0], String(i + 1), () => this._pickOp(i));
      pick.setAttribute('aria-label', `Edit operator ${i + 1}`);
      const on = button(cells[1], 'ON', () => {
        if (this.compare || this.prompt) return;
        this.patch.ops[i].enabled = !this.patch.ops[i].enabled;
        this.dirty = true; this.message = null; this.send(); this.render();
      });
      on.setAttribute('aria-label', `Operator ${i + 1} on or off`);
      return { row, cells, pick, on };
    });
    const eg = el('div', 'dx7-card', inspect);
    this.egTitle = el('h2', '', eg);
    this.egSvg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    this.egSvg.classList.add('dx7-eg');
    this.egSvg.setAttribute('viewBox', '0 0 240 100');
    eg.appendChild(this.egSvg);
    el('p', 'dx7-hint', tray, 'MEMORY SELECT plays voices. EDIT/COMPARE and FUNCTION change what the 32 switches do; DATA ENTRY sets the value. Keys A–\' play, -/= octave, TAB/SHIFT bend, ↑/↓ mod wheel, ESC panic.');
  }

  _pickOp(i) {
    this.selectedOp = i;
    this.message = null;
    if (this.mode !== 'edit' && !this.prompt) this._enterEdit();
    this.render();
  }

  /* -------------------------------------------------------------- render */

  render() {
    this.renderDisplay();
    this.volumeFader?.render();
    this.dataFader?.render();
    const pressed = { memInt: this.mode === 'play' && this.bank === 'internal', memCart: this.mode === 'play' && this.bank === 'cartridge', edit: this.mode === 'edit', func: this.mode === 'function', store: !!this.storeArmed };
    Object.entries(pressed).forEach(([id, on]) => { this.keys[id].setAttribute('aria-pressed', String(on)); });
    this._renderAlgorithm();
    this._renderOps();
    this._renderEnvelope();
  }

  _renderAlgorithm() {
    const index = this.patch.algorithm - 1;
    const alg = ALGORITHMS[index];
    const cw = 34; const rh = 30; const size = 22;
    const cols = algColumns(index);
    const width = Math.max(200, cols * cw + 30);
    const shape = algorithmShape(index, { ox: (width - ((cols - 1) * cw + size)) / 2, oy: 122, cw, rh, size });
    this.algTitle.textContent = `ALGORITHM ${index + 1} · FEEDBACK ${this.patch.feedback}`;
    this.algSvg.setAttribute('viewBox', `0 0 ${width} 140`);
    this.algSvg.innerHTML = `<path class="wire" d="${shape.wires}"/><path class="loop" d="${shape.feedback}"/>${shape.pos.map((p, i) => {
      const cls = ['op', alg.carriers.includes(i + 1) ? 'is-carrier' : '', i === this.selectedOp ? 'is-selected' : '', this.patch.ops[i].enabled ? '' : 'is-off'].join(' ');
      return `<g class="${cls}" data-op="${i}"><rect x="${p.x}" y="${p.y}" width="${size}" height="${size}" rx="2"/><text x="${p.x + size / 2}" y="${p.y + size / 2 + 4}">${i + 1}</text></g>`;
    }).join('')}`;
    this.algSvg.querySelectorAll('g').forEach((g) => g.addEventListener('click', () => this._pickOp(Number(g.dataset.op))));
  }

  _renderOps() {
    this.patch.ops.forEach((o, i) => {
      const { row, cells, pick, on } = this.opRows[i];
      row.classList.toggle('is-selected', i === this.selectedOp);
      pick.classList.toggle('lit', i === this.selectedOp);
      on.classList.toggle('lit', o.enabled);
      on.setAttribute('aria-pressed', String(o.enabled));
      on.textContent = o.enabled ? 'ON' : 'OFF';
      cells[2].textContent = o.mode === 'fixed' ? this.frequencyText(o) : `×${this.frequencyText(o)}`;
      cells[3].textContent = o.detune > 0 ? `+${o.detune}` : String(o.detune);
      cells[4].textContent = String(Math.round(o.level));
      cells[5].textContent = o.rates.map(Math.round).join(' ');
      cells[6].textContent = o.levels.map(Math.round).join(' ');
    });
  }

  /** The selected operator's envelope, or the pitch envelope while it is being edited. */
  _renderEnvelope() {
    const pitch = this.mode === 'edit' && this.param?.startsWith('peg');
    const source = pitch ? this.patch.pitchEg : this.op;
    const { rates, levels } = source;
    this.egTitle.textContent = pitch ? 'PITCH ENVELOPE' : `OPERATOR ${this.selectedOp + 1} ENVELOPE`;
    const time = (r) => 0.001 * Math.pow(10, (99 - r) / 24);
    // Square-root time keeps very short segments visible beside very long ones.
    const spans = [rates[0], rates[1], rates[2], null, rates[3]].map((r) => (r === null ? 1 : 0.25 + Math.sqrt(time(r))));
    const scale = 228 / spans.reduce((a, b) => a + b, 0);
    let x = 6;
    const y = (level) => 84 - (level / 99) * 76;
    const points = [[x, y(levels[3])]];
    [levels[0], levels[1], levels[2], levels[2], levels[3]].forEach((level, i) => { x += spans[i] * scale; points.push([x, y(level)]); });
    const up = points[4][0];
    this.egSvg.innerHTML = `<path class="grid" d="M6 ${y(99)}H234M6 ${y(50)}H234M6 ${y(0)}H234"/><path class="keyup" d="M${up} 4V86"/><path class="curve" d="M${points.map(([px, py]) => `${px.toFixed(1)} ${py.toFixed(1)}`).join('L')}"/>
      <text x="6" y="97">KEY ON</text><text x="${Math.min(196, up)}" y="97">KEY OFF</text>`;
  }
}

document.addEventListener('DOMContentLoaded', () => { window.__dx7App = new DX7App(); });
