import { WorkletEngine } from './shared/workletEngine.js';
import { PresetStore, num } from './shared/presetStore.js';
import { el, section, knob, select, display, performance, power, presetBar, footer } from './shared/panel.js';
import { OBERHEIM_EIGHT_VOICE_PRESETS } from './data/oberheimEightVoicePresets.js';
import { consumeCommunityInstrumentPreset, createCommunityShareButton } from './shared/communityPreset.js';

const DEF = { cutoff: .53, resonance: .06, filterEnv: .2, filterMode: 'low', osc1: .8, osc2: .68, tune: 0, pulse: .5, wave1: 'saw', wave2: 'saw', attack: .16, decay: .42, sustain: .72, release: .52, master: .64, lfoRate: .13, lfoAmount: 0, lfoTarget: 'pitch', bendRange: 2 };
const validate = (data) => {
  if (!data || typeof data !== 'object') throw new Error('Not an Eight Voice program.');
  const out = { ...DEF };
  Object.keys(DEF).forEach((key) => { if (!(key in data)) return; out[key] = ['filterMode', 'wave1', 'wave2', 'lfoTarget'].includes(key) ? (key === 'filterMode' ? ['low', 'band', 'high', 'notch'].includes(data[key]) : key === 'lfoTarget' ? ['pitch', 'filter'].includes(data[key]) : ['saw', 'pulse'].includes(data[key])) ? data[key] : DEF[key] : key === 'bendRange' ? num(data[key], 1, 12, 2) : num(data[key], 0, 1, DEF[key]); });
  out.voices = Array.from({ length: 8 }, (_, i) => { const v = Array.isArray(data.voices) ? data.voices[i] || {} : {}; return { level: num(v.level, 0, 1, .85), pan: num(v.pan, -1, 1, (i - 3.5) / 5), tune: num(v.tune, -.2, .2, 0), detune: num(v.detune, -.2, .2, 0), cutoff: num(v.cutoff, 0, 1, out.cutoff), resonance: num(v.resonance, 0, .85, out.resonance), osc1: num(v.osc1, 0, 1, out.osc1), osc2: num(v.osc2, 0, 1, out.osc2), filterEnv: num(v.filterEnv, 0, 1, out.filterEnv), filterMode: ['low', 'band', 'high', 'notch'].includes(v.filterMode) ? v.filterMode : out.filterMode, wave1: ['saw', 'pulse'].includes(v.wave1) ? v.wave1 : out.wave1, wave2: ['saw', 'pulse'].includes(v.wave2) ? v.wave2 : out.wave2 }; });
  return out;
};

class EightVoiceApp {
  constructor() {
    this.engine = new WorkletEngine(new URL('./engine/OberheimEightVoiceProcessor.js?v=20261104-eightvoice-stable', import.meta.url).href, 'oberheim-eight-voice-processor');
    this.patch = validate(OBERHEIM_EIGHT_VOICE_PRESETS[0].data); this.ui = {}; this.voiceUi = [];
    this.store = new PresetStore({ key: 'overture.oberheim-eight-voice.programs', version: 1, validate });
    this.build();
    this.perf = performance(this.keyboardBay, { octaves: 4, startOctave: 2, started: () => this.engine.started, midiStatusEl: this.midi, handlers: {
      noteOn: (n, v) => this.engine.noteOn(n, v), noteOff: (n) => this.engine.noteOff(n), bend: (v) => this.engine.setPitchBend(v), mod: (v) => this.engine.setModWheel(v),
      sustain: (d) => this.engine.setSustain(d), allOff: () => this.engine.allNotesOff(), program: (p) => this.presets.load(`f:${p % OBERHEIM_EIGHT_VOICE_PRESETS.length}`),
      cc: (cc, value) => { if (cc === 7) this.ui.master.setValue(value / 127); if (cc === 74) this.ui.cutoff.setValue(value / 127); if (cc === 71) this.ui.resonance.setValue(value / 127); },
    } });
    power('oberheim-power', () => this.engine.start(), () => { this.perf.flushPending(); this.display.set('EIGHT VOICE READY', '8 SEM VOICES ONLINE'); });
    this.presets.load('f:0');
    const community = consumeCommunityInstrumentPreset('oberheim-eight-voice', validate);
    if (community) { this.patch = community.data; this.refresh(); this.lightProgram(null); this.display.set('COMMUNITY PROGRAM', community.title); }
  }
  set(key, value) {
    this.patch[key] = value;
    this.engine.post({ t: 'param', key, value });
    const linked = ['cutoff', 'resonance', 'filterEnv', 'filterMode', 'osc1', 'osc2', 'wave1', 'wave2'];
    if (linked.includes(key)) {
      this.patch.voices?.forEach((voice, index) => {
        voice[key] = value;
        this.engine.post({ t: 'param', key: `voice${index}_${key}`, value });
        this.voiceUi[index]?.[key]?.setValue?.(value, true);
      });
    }
  }
  build() {
    const root = document.getElementById('oberheim-eight-voice-root');
    const page = el('div', 'pn-page eight-page', root); this.shell = el('main', 'pn-shell eight-shell', page);
    const cabinet = el('div', 'eight-cabinet', this.shell);
    // Top deck, as on the hardware: the two output mixers at the left, then two rows of four SEMs.
    const deck = el('div', 'eight-deck', cabinet);
    const mixers = [0, 1].map((bank) => this.buildMixer(deck, bank));
    for (let i = 0; i < 8; i += 1) this.buildVoice(deck, i, mixers[Math.floor(i / 4)]);
    this.buildProgrammer(cabinet);
    const lower = el('div', 'eight-lower', cabinet);
    this.keyboardBay = lower;
    footer(cabinet, 'EIGHT VOICE · 8 INDEPENDENT SEMs · 49 KEYS · STATE VARIABLE FILTER · ESC PANIC');
    this.fit(root);
  }
  // The panel is drawn at its true proportions and scaled as one piece so the whole
  // instrument, keyboard included, fits inside the window.
  fit(root) {
    const resize = () => {
      this.shell.style.zoom = '1';
      const box = this.shell.getBoundingClientRect();
      const top = box.top + window.scrollY;
      const zoom = Math.min(1, (root.clientWidth - 40) / 1520, (window.innerHeight - top - 20) / box.height);
      this.shell.style.zoom = String(Math.max(.35, zoom));
    };
    window.addEventListener('resize', resize);
    // Also refit once the keyboard, fonts and shared top bar have taken their space.
    window.addEventListener('load', resize);
    new ResizeObserver(() => requestAnimationFrame(resize)).observe(document.body);
    requestAnimationFrame(resize);
  }
  /** Rotary or lever switch drawn over a real <select>, which stays the source of truth. */
  switchControl(parent, label, options, value, onChange, caption) {
    const box = el('div', `eight-switch ${options.length > 2 ? 'eight-rotary' : 'eight-lever'}`, parent);
    let draw = () => {};
    const control = select(box, label, options, value, (v) => { draw(); onChange(v); });
    control.select.tabIndex = -1;
    control.select.setAttribute('aria-hidden', 'true');
    const face = el('div', 'eight-switch-face', box);
    const lever = el('button', 'eight-switch-handle', face);
    lever.type = 'button';
    el('i', '', lever);
    const marks = options.map((option, i) => {
      const mark = el('button', `eight-mark eight-mark-${i}`, face, option.short);
      mark.type = 'button'; mark.tabIndex = -1; mark.title = option.label;
      mark.addEventListener('click', () => control.setValue(option.value));
      return mark;
    });
    el('span', 'eight-caption', box, caption);
    const index = () => Math.max(0, options.findIndex((o) => o.value === control.select.value));
    const step = (by) => control.setValue(options[(index() + by + options.length) % options.length].value);
    lever.addEventListener('click', (e) => step(e.shiftKey ? -1 : 1));
    lever.addEventListener('contextmenu', (e) => { e.preventDefault(); step(-1); });
    lever.addEventListener('keydown', (e) => {
      const by = ['ArrowRight', 'ArrowDown'].includes(e.key) ? 1 : ['ArrowLeft', 'ArrowUp'].includes(e.key) ? -1 : 0;
      if (by) { e.preventDefault(); e.stopPropagation(); step(by); }
    });
    draw = () => {
      const i = index();
      box.dataset.position = String(i);
      marks.forEach((mark, n) => { mark.classList.toggle('is-on', n === i); mark.setAttribute('aria-pressed', String(n === i)); });
      lever.setAttribute('aria-label', `${label}: ${options[i].label}`);
      lever.title = `${label}: ${options[i].label}`;
    };
    const base = control.setValue;
    control.setValue = (v, silent) => { base(v, silent); draw(); };
    draw();
    return control;
  }
  /** Knob with a short printed legend; the full name remains its accessible and MIDI-map label. */
  legendKnob(parent, legend, opts) {
    const k = knob(parent, opts);
    k.el.querySelector('.oi-knob-label').textContent = legend;
    return k;
  }
  voiceControl(parent, index, key, label, legend, min, max, fallback, formatValue, size) {
    const initial = this.patch.voices?.[index] || {};
    this.voiceUi[index] ||= {};
    this.voiceUi[index][key] = this.legendKnob(parent, legend, {
      label, min, max, size, value: initial[key] ?? fallback, formatValue, bipolar: min < 0,
      onChange: (v) => this.engine.post({ t: 'param', key: `voice${index}_${key}`, value: v }),
    });
  }
  buildMixer(parent, bank) {
    const mixer = el('div', `eight-mixer eight-mixer-${bank}`, parent);
    el('div', 'eight-mixer-title', mixer, `OUTPUT MIXER ${bank ? 'B' : 'A'}`);
    const heads = el('div', 'eight-channel eight-channel-head', mixer);
    ['SEM', 'VOLUME', 'PAN'].forEach((text) => el('span', '', heads, text));
    return mixer;
  }
  buildVoice(parent, index, mixer) {
    const { sec, body } = section(parent, `VOICE ${index + 1}`, 'INDEPENDENT SEM');
    sec.classList.add('eight-sem');
    sec.style.gridColumn = String((index % 4) + 2);
    sec.style.gridRow = String(Math.floor(index / 4) + 1);
    const group = `VOICE ${index + 1}INDEPENDENT SEM`;
    sec.dataset.midiGroup = group;

    const channel = el('div', 'eight-channel', mixer);
    channel.dataset.midiGroup = group;
    el('b', '', channel, String(index + 1));
    this.voiceControl(channel, index, 'level', 'LEVEL', '', 0, 1, .85, (v) => `${Math.round(v * 100)}%`, 40);
    this.voiceControl(channel, index, 'pan', 'STEREO PAN', '', -1, 1, (index - 3.5) / 5, (v) => `${v < 0 ? 'L' : 'R'}${Math.round(Math.abs(v) * 100)}`, 40);

    const percent = (v) => `${Math.round(v * 100)}%`;
    const block = (name, title) => { const b = el('div', `eight-block eight-${name}`, body); el('h3', '', b, title); return el('div', 'eight-block-body', b); };
    const choice = (target, key, label, options, fallback, caption) => {
      this.voiceUi[index][key] = this.switchControl(target, label, options, this.patch.voices?.[index]?.[key] ?? fallback, (value) => this.engine.post({ t: 'param', key: `voice${index}_${key}`, value }), caption);
    };
    const waves = [{ value: 'saw', label: 'SAWTOOTH', short: 'SAW' }, { value: 'pulse', label: 'PULSE', short: 'PULSE' }];

    const vco1 = block('vco1', 'VCO-1');
    this.voiceControl(vco1, index, 'osc1', 'VCO 1 LEVEL', 'LEVEL', 0, 1, this.patch.osc1, percent, 46);
    choice(vco1, 'wave1', 'VCO 1 SHAPE', waves, this.patch.wave1, 'WAVE');
    const vco2 = block('vco2', 'VCO-2');
    this.voiceControl(vco2, index, 'osc2', 'VCO 2 LEVEL', 'LEVEL', 0, 1, this.patch.osc2, percent, 46);
    choice(vco2, 'wave2', 'VCO 2 SHAPE', waves, this.patch.wave2, 'WAVE');
    const vcf = block('vcf', 'VCF');
    this.voiceControl(vcf, index, 'cutoff', 'VCF CUTOFF', 'FREQUENCY', 0, 1, this.patch.cutoff, percent, 58);
    this.voiceControl(vcf, index, 'resonance', 'VCF RES', 'RESONANCE', 0, .85, this.patch.resonance, percent, 46);
    choice(vcf, 'filterMode', 'FILTER RESPONSE', [{ value: 'low', label: 'LOW PASS', short: 'LP' }, { value: 'notch', label: 'NOTCH', short: 'N' }, { value: 'high', label: 'HIGH PASS', short: 'HP' }, { value: 'band', label: 'BAND PASS', short: 'BP' }], this.patch.filterMode, 'MODE');

    const plate = el('div', 'eight-plate', body);
    this.voiceControl(plate, index, 'tune', 'FINE TUNE', 'FINE TUNE', -.2, .2, 0, (v) => `${v >= 0 ? '+' : ''}${Math.round(v * 100)} ct`, 40);
    const name = el('div', 'eight-nameplate', plate);
    name.innerHTML = '<img src="/ui/Logos/Oberheim_logo.png" alt="Oberheim"><span>SYNTHESIZER EXPANDER MODULE</span>';
  }
  buildProgrammer(parent) {
    const panel = el('div', 'eight-programmer', parent);
    const top = el('div', 'eight-programmer-top', panel);
    const brand = el('div', 'eight-brand', top);
    brand.innerHTML = '<img src="/ui/Logos/Oberheim_logo.png" alt="Oberheim"><b>EIGHT VOICE</b><span>POLYPHONIC SYNTHESIZER PROGRAMMER</span>';
    const readout = el('div', 'eight-readout', top);
    this.display = display(readout); this.midi = el('div', 'pn-midi', readout, 'MIDI: searching…');

    const memory = el('div', 'eight-memory', top);
    const keys = el('div', 'eight-program-keys', memory);
    this.programKeys = OBERHEIM_EIGHT_VOICE_PRESETS.map((preset, i) => {
      const key = el('button', 'eight-program-key', keys);
      key.type = 'button'; key.title = preset.name; key.setAttribute('aria-label', `Program ${i + 1}: ${preset.name}`);
      el('i', '', key); el('b', '', key, String(i + 1));
      key.addEventListener('click', () => this.presets.load(`f:${i}`));
      return key;
    });
    this.presets = presetBar(memory, { factory: OBERHEIM_EIGHT_VOICE_PRESETS, store: this.store, display: this.display, filename: 'oberheim-eight-voice-program', panic: () => this.perf.allOff(), apply: (data, name) => { this.patch = validate(data); this.refresh(); this.lightProgram(name); this.display.set(`PROGRAM  ${name}`, 'EIGHT VOICE PROGRAMMER'); }, capture: () => ({ ...this.patch, voices: this.voiceUi.map((v) => Object.fromEntries(Object.entries(v).map(([key, control]) => [key, control.select ? control.select.value : control.value]))) }) });
    createCommunityShareButton(memory.querySelector('.pn-buttons'), {
      instrumentId: 'oberheim-eight-voice', className: 'pn-button',
      getData: () => validate({ ...this.patch, voices: this.voiceUi.map((controls) => Object.fromEntries(Object.entries(controls).map(([key, control]) => [key, control.select ? control.select.value : control.value]))) }),
      getAudioOutput: () => this.engine.output,
       getTitle: () => 'Oberheim Eight Voice program',
    });

    const controls = el('div', 'eight-master', panel);
    const block = (name, title, midiGroup) => {
      const b = el('div', `eight-group eight-group-${name}`, controls); b.dataset.midiGroup = midiGroup;
      el('h3', '', b, title); return el('div', 'eight-group-body', b);
    };
    const global = (target, key, label, legend, formatValue, extra = {}) => {
      this.ui[key] = this.legendKnob(target, legend, { label, min: 0, max: 1, size: 46, value: DEF[key], formatValue, onChange: (v) => this.set(key, v), ...extra });
    };
    const percent = (v) => `${Math.round(v * 100)}%`;
    const flip = (target, key, label, options, caption) => { this.ui[key] = this.switchControl(target, label, options, DEF[key], (v) => this.set(key, v), caption); };
    const waves = [{ value: 'saw', label: 'SAWTOOTH', short: 'SAW' }, { value: 'pulse', label: 'PULSE', short: 'PULSE' }];
    const oscGroup = 'OSCILLATOR MIXEACH SEM · TWO VCOs';
    const filterGroup = 'STATE VARIABLE VCF12 dB / OCTAVE · SEM RESPONSE'.slice(0, 40);
    const envGroup = 'ENVELOPE / LFOADS · INDEPENDENT PER VOICE'.slice(0, 40);

    const osc = block('osc', 'ALL SEMs · OSCILLATORS', oscGroup);
    global(osc, 'osc1', 'VCO 1', 'VCO-1', percent);
    flip(osc, 'wave1', 'VCO 1 WAVEFORM', waves, 'WAVE');
    global(osc, 'osc2', 'VCO 2', 'VCO-2', percent);
    flip(osc, 'wave2', 'VCO 2 WAVEFORM', waves, 'WAVE');
    global(osc, 'tune', 'VCO 2 INTERVAL', 'INTERVAL', (v) => `${(v * 12).toFixed(1)} st`);
    global(osc, 'pulse', 'PULSE WIDTH', 'PULSE WIDTH', percent);

    const filter = block('filter', 'ALL SEMs · FILTERS', filterGroup);
    global(filter, 'cutoff', 'CUTOFF', 'FREQUENCY');
    global(filter, 'resonance', 'RESONANCE', 'RESONANCE');
    global(filter, 'filterEnv', 'ENV AMOUNT', 'ENV AMOUNT');
    flip(filter, 'filterMode', 'RESPONSE', [{ value: 'low', label: 'LOW PASS', short: 'LP' }, { value: 'notch', label: 'NOTCH', short: 'N' }, { value: 'high', label: 'HIGH PASS', short: 'HP' }, { value: 'band', label: 'BAND PASS', short: 'BP' }], 'MODE');

    const env = block('env', 'ENVELOPE', envGroup);
    global(env, 'attack', 'ATTACK', 'ATTACK', (v) => `${(v * v * 1.8).toFixed(2)} s`);
    global(env, 'decay', 'DECAY', 'DECAY');
    global(env, 'sustain', 'SUSTAIN', 'SUSTAIN');
    global(env, 'release', 'RELEASE', 'RELEASE', (v) => `${(v * v * 4).toFixed(2)} s`);

    const lfo = block('lfo', 'MODULATION', envGroup);
    global(lfo, 'lfoRate', 'LFO RATE', 'LFO RATE');
    global(lfo, 'lfoAmount', 'LFO MOD', 'LFO DEPTH');
    flip(lfo, 'lfoTarget', 'LFO ROUTING', [{ value: 'pitch', label: 'VIBRATO / PITCH', short: 'PITCH' }, { value: 'filter', label: 'FILTER MOD', short: 'FILTER' }], 'LFO TO');

    const out = block('out', 'MASTER', envGroup);
    global(out, 'bendRange', 'BEND RANGE', 'BEND RANGE', (v) => `${Math.round(v)} st`, { min: 1, max: 12, onChange: (v) => this.set('bendRange', Math.round(v)) });
    global(out, 'master', 'MASTER', 'VOLUME', undefined, { onChange: (v) => { this.set('master', v); this.engine.setVolume(v); } });
  }
  lightProgram(name) {
    this.programKeys.forEach((key, i) => {
      const on = OBERHEIM_EIGHT_VOICE_PRESETS[i].name === name;
      key.classList.toggle('is-on', on); key.setAttribute('aria-pressed', String(on));
    });
  }
  refresh() {
    Object.entries(this.patch).forEach(([key, value]) => { if (this.ui[key]?.setValue) this.ui[key].setValue(value, true); });
    this.voiceUi.forEach((voice, index) => Object.entries(voice).forEach(([key, control]) => {
      const fallback = key === 'pan' ? (index - 3.5) / 5 : key === 'level' ? .85 : key === 'tune' ? 0 : this.patch[key] ?? 0;
      control.setValue(this.patch.voices?.[index]?.[key] ?? fallback, true);
    }));
    this.engine.post({ t: 'patch', patch: this.patch });
  }
}
new EightVoiceApp();
