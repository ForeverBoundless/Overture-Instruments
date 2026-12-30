/** roland-tr-808.js - rhythm composer page. Sound + sequencer: js/engine/TR808Engine.js */
import { TR808Engine, LANES, GM_NOTES, DEFAULT_PARAMS, TEMPO_MIN, TEMPO_MAX } from './engine/TR808Engine.js';
import { PresetStore, num } from './shared/presetStore.js';
import { MidiManager } from './engine/MidiManager.js';
import { el, knob, button, toggle, display, presetBar, footer, clamp } from './shared/panel.js';
import { TR808_PATTERNS } from './data/tr808Patterns.js';
import { consumeCommunityInstrumentPreset, createCommunityShareButton } from './shared/communityPreset.js';

function validatePattern(d) {
  if (!d || typeof d !== 'object') throw new Error('Not a TR-808 pattern.');
  const out = { tempo: num(d.tempo, TEMPO_MIN, TEMPO_MAX, 120), length: Number(d.length) === 32 ? 32 : 16, masterLevel: num(d.masterLevel, 0, 1, 0.8), lanes: {}, params: DEFAULT_PARAMS(), variants: { LT: 'LT', MT: 'MT', HT: 'HT', RS: 'RS', CP: 'CP' } };
  LANES.forEach((l) => { const src = Array.isArray(d.lanes?.[l.id]) ? d.lanes[l.id] : []; out.lanes[l.id] = Array.from({ length: 32 }, (_, i) => (src[i] === 2 ? 2 : src[i] ? 1 : 0)); });
  if (d.params && typeof d.params === 'object') LANES.forEach((l) => l.params.forEach((p) => { if (d.params[l.id] && d.params[l.id][p] !== undefined) out.params[l.id][p] = num(d.params[l.id][p], 0, 1, out.params[l.id][p]); }));
  if (d.variants && typeof d.variants === 'object') Object.keys(out.variants).forEach((k) => { const lane = LANES.find((l) => l.id === k); if (d.variants[k] === lane.alt) out.variants[k] = lane.alt; });
  return out;
}

class TR808App {
  constructor() {
    this.engine = new TR808Engine();
    this.store = new PresetStore({ key: 'overture.tr808.patterns', version: 1, validate: validatePattern });
    this.bar = 0; this.knobs = {}; this.cells = {}; this.rows = {}; this.columns = {}; this.variantButtons = {};
    this.selected = null;
    this._build();
    this.engine.onStep = (s) => this.showStep(s);
    this.midi = new MidiManager({
      onNoteOn: (n, v) => { const id = GM_NOTES[n]; if (id && this.engine.started) this.engine.trigger(id, undefined, v > 0.85); },
      onStart: () => { if (this.engine.started) { this.engine.stop(); this.engine.play(); this.refreshTransport(); } },
      onStop: () => { this.engine.stop(); this.refreshTransport(); },
      onContinue: () => { if (this.engine.started) { this.engine.continue(); this.refreshTransport(); } },
      onControlChange: (cc, v) => { if (cc === 7) this.knobs.master.setValue(v / 127); },
      onConnectionChange: (c, _n, names) => { this.midiEl.textContent = c ? `MIDI: ${names.join(', ')} (GM drum notes)` : 'MIDI: no device'; this.midiEl.classList.toggle('is-on', c); },
    });
    this.midi.init().then((ok) => { if (!ok) this.midiEl.textContent = this.midi.supported ? 'MIDI: permission not granted' : 'MIDI: not supported'; });
    this.presets.load('f:0');
    const community = consumeCommunityInstrumentPreset('tr-808', validatePattern);
    if (community) this.loadPattern(community.data, community.title);
    const powerEl = document.getElementById('tr808-power');
    const start = async () => { try { await this.engine.start(); } catch (e) { powerEl.querySelector('small').textContent = e.message; return; } powerEl.classList.add('is-off'); this.disp.flash('AUDIO READY'); };
    powerEl.addEventListener('click', start);
    powerEl.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') start(); });
    window.addEventListener('keydown', (e) => {
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target?.tagName) || e.repeat) return;
      if (e.key === ' ') { e.preventDefault(); this.toggleTransport(); }
      if (e.key === 'Escape') { this.engine.stop(); this.refreshTransport(); }
    });
  }

  get pattern() { return this._pattern; }

  /**
   * The page is the instrument followed by a tray. The faceplate follows the
   * hardware: sound columns and master volume on top, tempo and pattern
   * controls with the model badge in the middle, start/stop and the sixteen
   * step keys below. The keys edit whichever lane the dial selects; the tray
   * keeps the all-lane pattern chart and pattern memory.
   */
  _build() {
    const page = el('div', 'pn-page tr-page', document.getElementById('tr808-root'));
    const wrap = el('div', 'tr-wrap', page);
    const unit = el('div', 'tr-unit', wrap);
    const face = el('div', 'tr-face', unit);
    this._buildSounds(face);
    this._buildMiddle(face);
    this._buildKeys(face);
    this._buildTray(wrap);
    footer(wrap, 'SYNTHESIZED PERCUSSION • 16/32-STEP SEQUENCER • 40-300 BPM • GM DRUM NOTES VIA MIDI');
    this.selectLane('BD');
  }

  _buildSounds(face) {
    const top = el('div', 'tr-top', face);

    const rail = el('div', 'tr-rail tr-rail-select', top);
    el('div', 'tr-legend', rail, 'INSTRUMENT SELECT');
    this._buildSelector(rail);
    el('div', 'tr-caption', rail, 'Chooses the sound on the step keys');

    const bank = el('div', 'tr-bank', top);
    LANES.forEach((lane) => this._buildColumn(bank, lane));

    const master = el('div', 'tr-master', top);
    el('div', 'tr-legend', master, 'MASTER VOLUME');
    this.knobs.master = this._knob(master, 'tr-cap-cream tr-knob-master', 'TRANSPORT', { label: 'MASTER', min: 0, max: 1, value: 0.8, formatValue: (v) => `${Math.round(v * 100)}%`, onChange: (v) => this.engine.setMaster(v) });
    el('div', 'tr-scale', master).append(el('span', '', null, 'MIN'), el('span', '', null, 'MAX'));
  }

  _buildColumn(bank, lane) {
    const col = el('section', 'tr-col', bank);
    col.dataset.lane = lane.id;
    col.setAttribute('aria-label', lane.alt ? `${lane.name} / ${lane.altName}` : lane.name);
    const group = lane.id === 'AC' ? 'ACCENT' : lane.alt ? `${lane.name} / ${lane.altName}` : lane.name;
    const knobs = el('div', 'tr-col-knobs', col);
    lane.params.forEach((p) => {
      this.knobs[`${lane.id}.${p}`] = this._knob(knobs, p === 'LEVEL' ? 'tr-cap-orange' : 'tr-cap-cream', group, { label: p, min: 0, max: 1, value: 0.5, formatValue: (v) => `${Math.round(v * 100)}`, onChange: (v) => { this._pattern.params[lane.id][p] = v; this.engine.params[lane.id][p] = v; } });
    });
    const foot = el('div', 'tr-col-foot', col);
    if (lane.id !== 'AC') {
      const pad = el('button', 'tr-audition', foot, '▶');
      pad.type = 'button'; pad.title = 'Audition'; pad.setAttribute('aria-label', `Audition ${lane.name}`);
      pad.addEventListener('click', () => this.audition(lane));
    }
    if (lane.alt) this._buildVariantSwitch(foot, lane);
    const plate = el('button', 'tr-plate', col);
    plate.type = 'button'; plate.title = `Put ${lane.name} on the step keys`;
    el('b', '', plate, lane.id);
    el('span', '', plate, lane.name);
    if (lane.alt) el('span', 'tr-plate-alt', plate, lane.altName);
    plate.addEventListener('click', () => this.selectLane(lane.id));
    this.columns[lane.id] = { col, plate };
  }

  _buildVariantSwitch(parent, lane) {
    const sw = el('button', 'tr-switch', parent);
    sw.type = 'button'; sw.title = 'Instrument select switch';
    el('span', 'tr-switch-a', sw, lane.id);
    el('i', 'tr-switch-slot', sw);
    el('span', 'tr-switch-b', sw, lane.alt);
    sw.setPosition = (v) => {
      sw.dataset.pos = v === lane.alt ? 'alt' : 'main';
      sw.setAttribute('aria-label', `${lane.name} or ${lane.altName}: ${v === lane.alt ? lane.altName : lane.name} selected`);
    };
    sw.setPosition(lane.id);
    sw.addEventListener('click', () => {
      const next = this._pattern.variants[lane.id] === lane.id ? lane.alt : lane.id;
      this._pattern.variants[lane.id] = next; this.engine.setVariant(lane.id, next); sw.setPosition(next); this.updateStripName();
      this.disp.flash(`${lane.id} LANE → ${next === lane.id ? lane.name : lane.altName}`);
    });
    this.variantButtons[lane.id] = sw;
  }

  /** Shared Knob restyled as a panel knob: black skirt, coloured cap, printed ticks. */
  _knob(parent, className, midiGroup, opts) {
    const holder = el('div', `tr-knob ${className}`, parent);
    el('span', 'tr-knob-label', holder, opts.label === 'MASTER' ? 'LEVEL' : opts.label);
    const k = knob(holder, { ...opts, size: 46 });
    // Keeps MIDI assignment ids stable ("BASS DRUM::LEVEL", "TRANSPORT::TEMPO").
    k.el._oiMidi.group = midiGroup;
    const cap = k.el.querySelector('.oi-knob-cap');
    cap.setAttribute('r', '25');
    cap.parentNode.insertBefore(cap, k.el.querySelector('.oi-knob-pointer-group'));
    const pointer = k.el.querySelector('.oi-knob-pointer');
    pointer.setAttribute('y1', '46'); pointer.setAttribute('y2', '14');
    k.el.querySelector('.oi-knob-pointer-dot').setAttribute('r', '0');
    k.el.querySelector('.oi-knob-body').setAttribute('r', '37');
    const svg = k.el.querySelector('.oi-knob-svg');
    const ticks = document.createElementNS(svg.namespaceURI, 'g');
    ticks.setAttribute('class', 'tr-ticks');
    for (let i = 0; i <= 10; i += 1) {
      const a = ((-132 + i * 26.4) - 90) * (Math.PI / 180);
      const line = document.createElementNS(svg.namespaceURI, 'line');
      [['x1', 43], ['y1', 43], ['x2', 49], ['y2', 49]].forEach(([attr, r]) => line.setAttribute(attr, String(50 + r * (attr[0] === 'x' ? Math.cos(a) : Math.sin(a)))));
      ticks.appendChild(line);
    }
    svg.insertBefore(ticks, svg.firstChild);
    return k;
  }

  /** Twelve-position rotary matching the hardware's instrument select dial. */
  _buildSelector(parent) {
    const dial = el('div', 'tr-dial', parent);
    const angle = (i) => -150 + i * (300 / (LANES.length - 1));
    this.dialMarks = LANES.map((lane, i) => {
      const mark = el('button', 'tr-dial-mark', dial, lane.id);
      mark.type = 'button'; mark.tabIndex = -1; mark.title = lane.name;
      mark.style.setProperty('--a', `${angle(i)}deg`);
      mark.addEventListener('click', () => this.selectLane(lane.id));
      return mark;
    });
    const hub = el('div', 'tr-dial-knob', dial);
    el('i', '', hub);
    hub.tabIndex = 0;
    hub.setAttribute('role', 'slider');
    hub.setAttribute('aria-label', 'Instrument select');
    hub.setAttribute('aria-valuemin', '0');
    hub.setAttribute('aria-valuemax', String(LANES.length - 1));
    const current = () => LANES.findIndex((l) => l.id === this.selected);
    const move = (i) => this.selectLane(LANES[clamp(i, 0, LANES.length - 1)].id);
    hub.addEventListener('keydown', (e) => {
      const to = { ArrowUp: current() + 1, ArrowRight: current() + 1, ArrowDown: current() - 1, ArrowLeft: current() - 1, Home: 0, End: LANES.length - 1 }[e.key];
      if (to === undefined) return;
      e.preventDefault(); move(to);
    });
    hub.addEventListener('wheel', (e) => { e.preventDefault(); move(current() + (e.deltaY > 0 ? -1 : 1)); }, { passive: false });
    hub.addEventListener('pointerdown', (e) => {
      e.preventDefault(); hub.focus();
      const startY = e.clientY; const from = current(); let dragged = false;
      const drag = (ev) => { const d = Math.round((startY - ev.clientY) / 14); if (d) dragged = true; if (dragged) move(from + d); };
      const up = (ev) => {
        window.removeEventListener('pointermove', drag); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up);
        // A plain click steps to the next instrument and wraps at the end.
        if (!dragged && ev.type === 'pointerup') this.selectLane(LANES[(from + 1) % LANES.length].id);
      };
      window.addEventListener('pointermove', drag); window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up);
    });
    this.dial = hub;
    this.dialAngle = angle;
  }

  _buildMiddle(face) {
    const mid = el('div', 'tr-mid', face);

    const rail = el('div', 'tr-rail tr-rail-tempo', mid);
    el('div', 'tr-legend', rail, 'TEMPO');
    this.knobs.tempo = this._knob(rail, 'tr-cap-cream tr-knob-tempo', 'TRANSPORT', { label: 'TEMPO', min: TEMPO_MIN, max: TEMPO_MAX, value: 120, formatValue: (v) => `${Math.round(v)} BPM`, onChange: (v) => { this._pattern.tempo = Math.round(v); this.engine.setTempo(Math.round(v)); this.tempoReadout.textContent = String(Math.round(v)); this.disp.set(`TEMPO ${Math.round(v)}`, this.disp.sub || ''); } });
    const bpm = el('div', 'tr-bpm', rail);
    this.tempoReadout = el('b', '', bpm, '120');
    el('span', '', bpm, 'BPM');

    const panel = el('div', 'tr-mid-main', mid);
    const controls = el('div', 'tr-controls', panel);
    const group = (title, cls = '') => { const g = el('div', `tr-group ${cls}`.trim(), controls); el('div', 'tr-legend', g, title); return el('div', 'tr-group-body', g); };

    const variation = group('BASIC VARIATION');
    this.barButtons = [0, 1].map((b) => toggle(variation, `BAR ${b + 1}`, b === 0, () => { this.bar = b; this.barButtons.forEach((x, i) => x.setValue(i === b, true)); this.renderGrid(); }));
    this.barButtons[1].disabled = true;
    const length = group('PATTERN LENGTH');
    this.lengthToggle = toggle(length, '32 STEPS', false, (v) => { this._pattern.length = v ? 32 : 16; this.engine.length = this._pattern.length; this.barButtons[1].disabled = !v; if (!v && this.bar === 1) this.barButtons[0].click(); });
    const edit = group('PATTERN WRITE', 'tr-group-edit');
    button(edit, 'CLEAR BAR', () => { LANES.forEach((l) => { for (let i = 0; i < 16; i += 1) { this._pattern.lanes[l.id][this.bar * 16 + i] = 0; } }); this.syncEngine(); this.renderGrid(); });
    button(edit, 'COPY 1 → 2', () => { LANES.forEach((l) => { for (let i = 0; i < 16; i += 1) this._pattern.lanes[l.id][16 + i] = this._pattern.lanes[l.id][i]; }); this.syncEngine(); this.renderGrid(); this.disp.flash('BAR 1 COPIED TO BAR 2'); });
    button(edit, 'CLEAR ALL', () => { if (!confirm('Clear every step?')) return; LANES.forEach((l) => this._pattern.lanes[l.id].fill(0)); this.syncEngine(); this.renderGrid(); });

    const badge = el('div', 'tr-badge', panel);
    const title = el('div', 'tr-badge-title', badge);
    el('span', 'tr-badge-kind', title, 'Rhythm Composer');
    el('h1', 'tr-badge-model', title, 'TR-808');
    el('span', 'tr-badge-sub', title, 'Computer Controlled');
    const logo = el('img', 'tr-badge-logo', badge);
    logo.src = '/ui/Logos/Roland_logo.png'; logo.alt = 'Roland';
  }

  _buildKeys(face) {
    const bottom = el('div', 'tr-bottom', face);
    const rail = el('div', 'tr-rail tr-rail-start', bottom);
    el('div', 'tr-legend', rail, 'START / STOP');
    this.startBtn = button(rail, 'START', () => this.toggleTransport());
    this.startBtn.classList.add('tr-start');
    button(rail, 'CONTINUE', () => { if (!this.engine.started || this.engine.playing) return; this.engine.continue(); this.refreshTransport(); }).classList.add('tr-continue');

    const bed = el('div', 'tr-bed', bottom);
    const strip = el('div', 'tr-strip', bed);
    this.stripName = el('b', '', strip);
    el('span', '', strip, 'SHIFT-CLICK FOR AN ACCENTED STEP');
    const keys = el('div', 'tr-keys', bed);
    this.keys = [];
    for (let i = 0; i < 16; i += 1) {
      const slot = el('div', `tr-key-slot tr-group-${Math.floor(i / 4)}`, keys);
      el('i', 'tr-led', slot);
      const key = el('button', 'tr-key', slot); key.type = 'button';
      key.addEventListener('click', (e) => this.editStep(this.selected, i, e.shiftKey));
      el('span', 'tr-key-number', slot, String(i + 1));
      this.keys.push({ slot, key });
    }
  }

  _buildTray(wrap) {
    const tray = el('div', 'tr-tray', wrap);
    const bar = el('div', 'tr-tray-bar', tray);
    const status = el('div', 'tr-status', bar);
    this.disp = display(status);
    this.midiEl = el('div', 'pn-midi', status, 'MIDI: searching…');
    const memory = el('section', 'tr-memory', bar);
    el('h2', '', memory, 'PATTERN MEMORY');
    el('p', '', memory, 'Original Overture patterns');
    this.presets = presetBar(memory, {
      factory: TR808_PATTERNS, store: this.store, display: this.disp, filename: 'tr-808-pattern', panic: () => { this.engine.stop(); this.refreshTransport(); },
      apply: (data, name) => this.loadPattern(validatePattern(data), name),
      capture: () => JSON.parse(JSON.stringify(this._pattern)),
    });
    createCommunityShareButton(memory, {
      instrumentId: 'tr-808', className: 'pn-btn',
      getData: () => validatePattern({ ...this._pattern, masterLevel: this.engine.masterLevel }),
      getAudioOutput: () => this.engine.comp,
      getTitle: () => 'TR-808 pattern',
    });

    const chart = el('section', 'tr-chart', tray);
    el('h2', '', chart, 'PATTERN CHART');
    el('p', '', chart, 'All twelve lanes at once. Click to program, Shift-click to accent, click a lane name to hear it. Space starts and stops.');
    const grid = el('div', 'tr-grid', chart);
    this.playhead = [];
    const head = el('div', 'tr-grid-row tr-grid-head', grid);
    el('span', '', head, '');
    for (let i = 0; i < 16; i += 1) this.playhead.push(el('span', 'tr-step-head', head, String(i + 1)));
    LANES.forEach((lane) => {
      const r = el('div', 'tr-grid-row', grid);
      r.dataset.lane = lane.id;
      this.rows[lane.id] = r;
      const name = el('button', 'tr-lane-name', r, lane.id); name.type = 'button'; name.title = lane.name;
      name.addEventListener('click', () => { this.selectLane(lane.id); this.audition(lane); });
      this.cells[lane.id] = [];
      for (let i = 0; i < 16; i += 1) {
        const c = el('button', `tr-step tr-group-${Math.floor(i / 4)}`, r); c.type = 'button'; c.setAttribute('aria-label', `${lane.name} step ${i + 1}`);
        c.addEventListener('click', (e) => this.editStep(lane.id, i, e.shiftKey));
        this.cells[lane.id].push(c);
      }
    });
  }

  audition(lane) { if (lane.id !== 'AC' && this.engine.started) this.engine.trigger(this._pattern.variants[lane.id] || lane.id); }

  editStep(id, i, shift) {
    const idx = this.bar * 16 + i;
    const cur = this._pattern.lanes[id][idx];
    const next = shift ? (cur === 2 ? 0 : 2) : (cur ? 0 : 1);
    this._pattern.lanes[id][idx] = next; this.engine.pattern[id][idx] = next; this.renderCell(id, i);
  }

  selectLane(id) {
    if (id === this.selected) return;
    this.selected = id;
    const index = LANES.findIndex((l) => l.id === id);
    const lane = LANES[index];
    this.dial.style.setProperty('--a', `${this.dialAngle(index)}deg`);
    this.dial.setAttribute('aria-valuenow', String(index));
    this.dial.setAttribute('aria-valuetext', lane.name);
    this.dialMarks.forEach((m, i) => { m.classList.toggle('is-selected', i === index); m.setAttribute('aria-pressed', String(i === index)); });
    Object.entries(this.columns).forEach(([k, c]) => { c.col.classList.toggle('is-selected', k === id); c.plate.setAttribute('aria-pressed', String(k === id)); });
    this.updateStripName();
    if (this._pattern) for (let i = 0; i < 16; i += 1) this.renderKey(i);
    Object.entries(this.rows).forEach(([k, r]) => r.classList.toggle('is-selected', k === id));
  }

  updateStripName() {
    const lane = LANES.find((l) => l.id === this.selected);
    const variant = this._pattern?.variants[lane.id];
    this.stripName.textContent = `${variant && variant === lane.alt ? lane.altName : lane.name} · BAR ${this.bar + 1}`;
  }

  loadPattern(p, name) {
    this._pattern = p;
    this.engine.params = JSON.parse(JSON.stringify(p.params));
    this.engine.variants = { ...p.variants };
    this.engine.setTempo(p.tempo); this.engine.length = p.length;
    this.engine.setMaster(p.masterLevel);
    this.syncEngine();
    LANES.forEach((l) => l.params.forEach((k) => this.knobs[`${l.id}.${k}`].setValue(p.params[l.id][k], true)));
    Object.entries(this.variantButtons).forEach(([id, b]) => b.setPosition(p.variants[id]));
    this.knobs.tempo.setValue(p.tempo, true);
    this.tempoReadout.textContent = String(p.tempo);
    this.knobs.master.setValue(p.masterLevel, true);
    this.lengthToggle.setValue(p.length === 32, true); this.barButtons[1].disabled = p.length !== 32;
    if (p.length !== 32 && this.bar === 1) { this.bar = 0; this.barButtons.forEach((x, i) => x.setValue(i === 0, true)); }
    this.disp.sub = `PATTERN ${name}`;
    this.disp.set(`TEMPO ${p.tempo}`, `PATTERN ${name}  ${p.length} STEPS`);
    this.renderGrid();
  }

  syncEngine() { LANES.forEach((l) => { this.engine.pattern[l.id] = this._pattern.lanes[l.id].slice(); }); }
  renderCell(id, i) {
    const v = this._pattern.lanes[id][this.bar * 16 + i];
    this.paintStep(this.cells[id][i], v);
    if (id === this.selected) this.renderKey(i);
  }

  renderKey(i) {
    const { slot, key } = this.keys[i];
    const v = this._pattern.lanes[this.selected][this.bar * 16 + i];
    this.paintStep(key, v);
    slot.classList.toggle('is-on', v > 0);
    slot.classList.toggle('is-accent', v === 2);
    const lane = LANES.find((l) => l.id === this.selected);
    key.setAttribute('aria-label', `Step key ${i + 1}, ${lane.name}${v === 2 ? ', accented' : ''}`);
  }

  paintStep(node, v) { node.classList.toggle('is-on', v > 0); node.classList.toggle('is-accent', v === 2); node.setAttribute('aria-pressed', String(v > 0)); }

  renderGrid() { this.updateStripName(); LANES.forEach((l) => { for (let i = 0; i < 16; i += 1) this.renderCell(l.id, i); }); }

  showStep(s) {
    if (s >= 0 && this._pattern.length === 32 && Math.floor(s / 16) !== this.bar) { this.bar = Math.floor(s / 16); this.barButtons.forEach((x, i) => x.setValue(i === this.bar, true)); this.renderGrid(); }
    const local = s >= 0 && Math.floor(s / 16) === this.bar ? s % 16 : -1;
    this.playhead.forEach((h, i) => h.classList.toggle('is-playing', i === local));
    this.keys.forEach((k, i) => k.slot.classList.toggle('is-playing', i === local));
  }

  toggleTransport() { if (!this.engine.started) return; if (this.engine.playing) this.engine.stop(); else this.engine.play(); this.refreshTransport(); }
  refreshTransport() { this.startBtn.textContent = this.engine.playing ? 'STOP' : 'START'; this.startBtn.classList.toggle('lit', this.engine.playing); }
}
document.addEventListener('DOMContentLoaded', () => { window.__tr808App = new TR808App(); });
