import { Keyboard } from '../ui/Keyboard.js';
import { NordC2DEngine } from './engine/NordC2DEngine.js?v=20261209-organ-engine-r1';
import { MidiManager } from './engine/MidiManager.js';
import { consumeCommunityInstrumentPreset, createCommunityShareButton, clearCommunitySource } from './shared/communityPreset.js';

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

function validateCommunityNord(data) {
  if (!data || typeof data !== 'object' || !Array.isArray(data.manuals) || data.manuals.length !== 2) {
    throw new Error('This is not a Nord C2D registration.');
  }
  const manual = (source) => {
    if (!source || !Array.isArray(source.drawbars) || source.drawbars.length !== 9 || !source.banks) {
      throw new Error('A Nord C2D manual must contain two nine-drawbar banks.');
    }
    const bank = (key) => {
      const values = source.banks[key];
      if (!Array.isArray(values) || values.length !== 9) throw new Error('A Nord C2D drawbar bank is incomplete.');
      return values.map((value) => clamp(Number(value) || 0, 0, 8));
    };
    return {
      ...source,
      drawbars: source.drawbars.map((value) => clamp(Number(value) || 0, 0, 8)),
      banks: { A: bank('A'), B: bank('B') },
      vibrato: ['OFF','V1','V2','V3','C1','C2','C3'].includes(source.vibrato) ? source.vibrato : 'C3',
      activeBank: source.activeBank === 'B' ? 'B' : 'A',
      percussion: !!source.percussion,
      percussionDb9Mute: !!source.percussionDb9Mute,
    };
  };
  const copy = JSON.parse(JSON.stringify(data));
  return {
    ...copy,
    model: ['B3','VX','Farf','Pipe'].includes(copy.model) ? copy.model : 'B3',
    manuals: copy.manuals.map(manual),
    pipe: {
      stops: Array.from({ length: 21 }, (_, i) => !!copy.pipe?.stops?.[i]),
      couplers: Array.from({ length: 7 }, (_, i) => !!copy.pipe?.couplers?.[i]),
      tremulant: !!copy.pipe?.tremulant,
    },
    pedal: {
      enabled: !!copy.pedal?.enabled,
      drawbars: Array.from({ length: 2 }, (_, i) => clamp(Number(copy.pedal?.drawbars?.[i]) || 0, 0, 8)),
      synthBass: !!copy.pedal?.synthBass,
      pluck: clamp(Number(copy.pedal?.pluck) || 0, 0, 8),
      release: clamp(Number(copy.pedal?.release) || 0, 0, 8),
    },
    octaveShift: Array.from({ length: 2 }, (_, i) => clamp(Number(copy.octaveShift?.[i]) || 0, -2, 2)),
  };
}
// Tonewheel, transistor and pipe organs are not touch sensitive: every key
// speaks at the same level whatever its MIDI velocity or input method.
const ORGAN_VELOCITY = 0.85;
const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const noteName = (midi) => `${NOTE_NAMES[midi % 12]}${Math.floor(midi / 12) - 1}`;
const makeChromaticMap = (keys, startMidi) => keys.map((key, index) => [key, noteName(startMidi + index)]);
const UPPER_MAP = makeChromaticMap('q2w3er5t6y7ui9o0p[=]'.split(''), 48);
const LOWER_MAP = makeChromaticMap('zsxdcvgbhnjm,l.;/'.split(''), 36);
const COMPUTER_KEY_MAP = new Map([
  ...UPPER_MAP.map(([key, note]) => [key, { note, manual: 1 }]),
  ...LOWER_MAP.map(([key, note]) => [key, { note, manual: 0 }]),
]);

class NordC2D {
  constructor() {
    this.engine = new NordC2DEngine();
    this.octaves = [0, 0];
    this.keyboards = [];
    this.computerNotes = new Map();
    this.pendingMidiNotes = new Map();
    this.sliderSetters = {};
    this._build();
    const community = consumeCommunityInstrumentPreset('nord-c2d', validateCommunityNord);
    if (community) this.applyCommunityPatch(community.data, community.title);
    this._bindComputerKeyboard();
    this._bindPower();
    this.midi = new MidiManager({
      onNoteOn: (note, velocity, channel) => this._midiNoteOn(note, velocity, channel),
      onNoteOff: (note, channel) => this._midiNoteOff(note, channel),
      onSustain: (down) => { if (this.engine.started) this.engine.setSustain(down); },
      onExpression: (value) => this.engine.setExpression(value),
      onVolume: (value) => this.sliderSetters.master?.(value),
      onModWheel: (value) => this._setRotorFromController(value >= 0.5),
      onAllNotesOff: () => this._midiAllNotesOff(),
      onResetControllers: () => { this.engine.setExpression(1); if (this.engine.started) this.engine.setSustain(false); },
      onProgramChange: (program) => this._selectMidiProgram(program),
    });
    this.midi.init();
  }

  /** Mod wheel / CC1 acts as the half-moon rotor switch: up = fast, down = slow. */
  _setRotorFromController(fast) {
    const button = document.querySelector('[data-action="rotary"]');
    const speed = document.querySelector('.nord-rotary-speed');
    button?.classList.add('active');
    if (speed) speed.value = fast ? 'Fast' : 'Slow';
    this.engine.rotary = fast; this.engine.rotaryEnabled = true;
    if (this.engine.started) this.engine.setRotary(fast);
  }

  _midiAllNotesOff() {
    this.pendingMidiNotes.clear();
    [...this.computerNotes.keys()].filter((key) => key.startsWith('midi:')).forEach((key) => {
      const held = this.computerNotes.get(key);
      const keyboard = held.manual === 'pedal' ? this.pedalKeyboard : this.keyboards[held.manual];
      keyboard?.setKeyActive(held.note, false);
      this.computerNotes.delete(key);
    });
    if (this.engine.started) this.engine.allNotesOff();
  }

  _build() {
    const root = document.getElementById('nord-c2d-root');
    const shell = document.createElement('main');
    shell.className = 'nord-shell';
    shell.dataset.model = this.engine.model;
    this.shell = shell;
    shell.innerHTML = `<header class="nord-header"><img src="/ui/Logos/Nord_logo.png" alt="Nord" class="nord-logo"><div class="nord-title"><strong><b>c2d</b></strong><span>DUAL MANUAL ORGAN</span></div></header><section class="nord-top-panel"><div class="nord-brand-display"><small>PROGRAM <b class="nord-program-number">001</b></small><strong class="nord-program-name">B3 DRAWBAR PANEL</strong><span>LIVE MEMORY</span></div><div class="nord-global-controls"><label>ORGAN MODEL<select class="nord-model"><option>B3</option><option>VX</option><option>Farf</option><option>Pipe</option></select></label><button data-action="rotary">ROTARY</button><button data-action="reverb">REVERB</button><button data-action="drive">DRIVE</button><button data-action="split">TO GREAT</button><button data-action="pedal">PEDAL</button><button data-action="store">STORE</button></div><div class="nord-global-knobs"><label class="nord-control-slider"><span>MASTER LEVEL</span><i class="nord-slider-face" data-control="master" role="slider" tabindex="0" aria-valuemin="0" aria-valuemax="1" aria-valuenow=".55" aria-label="Master level"><b></b></i><output>55</output></label><label class="nord-control-slider"><span>REVERB</span><i class="nord-slider-face" data-control="reverb" role="slider" tabindex="0" aria-valuemin="0" aria-valuemax="1" aria-valuenow=".18" aria-label="Reverb"><b></b></i><output>18</output></label><label class="nord-control-slider"><span>DRIVE</span><i class="nord-slider-face" data-control="drive" role="slider" tabindex="0" aria-valuemin="0" aria-valuemax="1" aria-valuenow="0" aria-label="Drive"><b></b></i><output>0</output></label></div></section><section class="nord-system-row"><label>CROSSTALK<select class="nord-crosstalk"><option>Clean</option><option>Vintage 1</option><option>Vintage 2</option><option selected>Vintage 3</option></select></label><label>KEY CLICK<select class="nord-click"><option>Low</option><option selected>Normal</option><option>High</option><option>Higher</option></select></label><label>ROTARY SPEED<select class="nord-rotary-speed"><option>Slow</option><option selected>Stop</option><option>Fast</option></select></label><label>PROGRAM <button data-program="previous">−</button><output class="nord-program-readout">001</output><button data-program="next">+</button></label></section><section class="nord-model-panel"></section><section class="nord-manuals"></section><footer class="nord-footer">NORD C2D • DUAL 37-KEY MANUALS • B3 / VX / FARF / PIPE • COMPUTER KEYBOARD READY</footer>`;
    root.appendChild(shell);
    shell.querySelectorAll('[data-action]').forEach((button) => button.addEventListener('click', () => {
      if (button.dataset.action === 'store') return; // momentary
      button.classList.toggle('active');
      if (button.dataset.action === 'pedal') {
        this.engine.pedal.enabled = button.classList.contains('active');
        shell.classList.toggle('pedal-enabled', this.engine.pedal.enabled);
      }
      if (button.dataset.action === 'rotary') { const on = button.classList.contains('active'); this.engine.setRotaryEnabled(on); const speed = shell.querySelector('.nord-rotary-speed'); if (on && speed.value === 'Stop') { speed.value = 'Slow'; this.engine.setRotary(false); } }
      if (button.dataset.action === 'reverb') this.engine.setReverb(button.classList.contains('active') ? 0.45 : 0.08);
    }));
    const controls = { master: 0.50, reverb: 0.18, drive: 0 };
    shell.querySelectorAll('[data-control]').forEach((control) => {
      const output = control.parentElement.querySelector('output');
      const setValue = (value) => {
        const next = clamp(value, 0, 1);
        controls[control.dataset.control] = next;
        control.setAttribute('aria-valuenow', next);
        control.style.setProperty('--slider-value', next);
        output.textContent = `${Math.round(next * 100)}`;
        if (control.dataset.control === 'master') { this.engine.masterLevel = next; if (this.engine.output) this.engine.output.gain.value = next; }
        if (control.dataset.control === 'reverb') this.engine.setReverb(next);
        if (control.dataset.control === 'drive') this.engine.setDrive(next);
      };
      setValue(controls[control.dataset.control]);
      this.sliderSetters[control.dataset.control] = setValue;
      control._oiMidi = { id: `nord::${control.dataset.control}`, label: control.dataset.control.toUpperCase(), group: 'OUTPUT', get: () => controls[control.dataset.control], set: (t) => setValue(t) };
      control.addEventListener('pointerdown', (event) => {
        control.setPointerCapture(event.pointerId);
        const bounds = control.getBoundingClientRect();
        setValue((event.clientX - bounds.left) / bounds.width);
      });
      control.addEventListener('pointermove', (event) => {
        if (event.buttons) {
          const bounds = control.getBoundingClientRect();
          setValue((event.clientX - bounds.left) / bounds.width);
        }
      });
      control.addEventListener('keydown', (event) => {
        if (event.key === 'ArrowLeft' || event.key === 'ArrowDown' || event.key === 'ArrowRight' || event.key === 'ArrowUp') {
          event.preventDefault();
          setValue(controls[control.dataset.control] + (event.key === 'ArrowRight' || event.key === 'ArrowUp' ? 0.01 : -0.01));
        }
      });
    });
    shell.querySelector('.nord-model').addEventListener('change', (event) => {
      this.engine.setModel(event.target.value);
      this._syncPipeControls();
      if (['VX', 'Farf'].includes(this.engine.model)) {
        const sharedMode = this.engine.manuals[0].vibrato;
        shell.querySelectorAll('.nord-manual [data-vibrato]').forEach((button) => {
          button.classList.toggle('active', button.dataset.vibrato === sharedMode);
        });
      }
    });
    shell.querySelector('.nord-crosstalk').addEventListener('change', (event) => this.engine.setCrosstalk(event.target.value));
    shell.querySelector('.nord-click').addEventListener('change', (event) => this.engine.setKeyClick(event.target.value));
    shell.querySelector('.nord-rotary-speed').addEventListener('change', (event) => { const v = event.target.value; const btn = shell.querySelector('[data-action="rotary"]'); if (v === 'Stop') { this.engine.setRotaryEnabled(false); btn.classList.remove('active'); } else { this.engine.setRotary(v === 'Fast'); btn.classList.add('active'); } });
    // The generic [data-action] listener above already toggled the button.
    shell.querySelector('[data-action="split"]').addEventListener('click', (event) => { this.engine.setGreatSplit(event.currentTarget.classList.contains('active')); });
    shell.querySelectorAll('[data-program]').forEach((button) => button.addEventListener('click', () => this._changeProgram(button.dataset.program)));
    shell.querySelector('[data-action="store"]').addEventListener('click', () => this._storeProgram());
    this._buildModelPanel(shell.querySelector('.nord-model-panel'));
    const manuals = shell.querySelector('.nord-manuals');
    manuals.appendChild(this._buildManual('UPPER MANUAL', 1));
    manuals.appendChild(this._buildManual('LOWER MANUAL', 0));
    this._buildPedalKeyboard(shell);
    createCommunityShareButton(shell.querySelector('.nord-system-row'), {
      instrumentId: 'nord-c2d', className: 'nord-community-share',
      getData: () => this.captureCommunityPatch(),
      getAudioOutput: () => this.engine.expression,
       getAudioOutput: () => this.engine.expression,
       getTitle: () => 'Nord C2D registration',
    });
  }

  _buildModelPanel(panel) {
    const divisions = [
      { label: 'GREAT · LOWER MANUAL', offset: 0, stops: ['Principal 8', 'Gamba 8', 'Gedackt 8', 'Octava 4', 'Rohrflöte 4', 'Qvinta 3', 'Octava 2', 'Mixtur III-IV', 'Trumpet 8'] },
      { label: 'SWELL · UPPER MANUAL', offset: 9, stops: ['Fugara 8', 'Rohrflöte 8', 'Principal 4', 'Spitzflöte 4', 'Nasat 3', 'Flöte 2', 'Vox Celeste', 'Scharf II-III', 'Oboe 8'] },
      { label: 'PEDAL', offset: 18, stops: ['Subbas 16', 'Fagot 16', 'Gedackt 8'] },
    ];
    const couplers = ['PED/GR LOW', 'SW 16/GR', 'SW/GR', 'SWELL 16', 'SWELL 4', 'SW/PED', 'GR/PED'];
    panel.innerHTML = `<div class="nord-pipe-controls">
      <span>PIPE ORGAN STOPS / COUPLERS</span>
      <div class="nord-stop-groups">${divisions.map((division) => `
        <div class="nord-stop-group">
          <strong>${division.label}</strong>
          <div class="nord-stop-grid">${division.stops.map((stop, index) => `<button type="button" data-stop="${division.offset + index}" aria-pressed="false">${stop}</button>`).join('')}</div>
        </div>`).join('')}
      </div>
      <div class="nord-couplers">${couplers.map((name, index) => `<button type="button" data-coupler="${index}" aria-pressed="false">${name}</button>`).join('')}</div>
    </div>`;
    panel.querySelectorAll('[data-stop]').forEach((button) => button.addEventListener('click', () => {
      const index = Number(button.dataset.stop);
      const enabled = !this.engine.pipe.stops[index];
      this.engine.setPipeStop(index, enabled);
      button.classList.toggle('active', enabled);
      button.setAttribute('aria-pressed', String(enabled));
    }));
    panel.querySelectorAll('[data-coupler]').forEach((button) => button.addEventListener('click', () => {
      const index = Number(button.dataset.coupler);
      const enabled = !this.engine.pipe.couplers[index];
      this.engine.setPipeCoupler(index, enabled);
      button.classList.toggle('active', enabled);
      button.setAttribute('aria-pressed', String(enabled));
    }));
    this._syncPipeControls();
  }

  _syncPipeControls() {
    if (!this.shell) return;
    this.shell.dataset.model = this.engine.model;
    this.shell.querySelectorAll('[data-stop]').forEach((button) => {
      const enabled = !!this.engine.pipe.stops[Number(button.dataset.stop)];
      button.classList.toggle('active', enabled);
      button.setAttribute('aria-pressed', String(enabled));
    });
    this.shell.querySelectorAll('[data-coupler]').forEach((button) => {
      const enabled = !!this.engine.pipe.couplers[Number(button.dataset.coupler)];
      button.classList.toggle('active', enabled);
      button.setAttribute('aria-pressed', String(enabled));
    });
  }

  _buildPedalKeyboard(shell) {
    const section = document.createElement('section');
    section.className = 'nord-pedal-wrap';
    section.innerHTML = `<div class="nord-pedal-head"><span>PEDAL DIVISION</span><small>Toggle PEDAL above to show or hide this keyboard</small></div><div class="nord-pedal-keys"></div>`;
    const notes = Array.from({ length: 13 }, (_, index) => noteName(36 + index));
    this.pedalKeyboard = new Keyboard({
      notes,
      onNoteOn: (note) => this.engine.noteOnPedal(note, ORGAN_VELOCITY),
      onNoteOff: (note) => this.engine.noteOffPedal(note),
    });
    this.pedalKeyboard.el.setAttribute('aria-label', 'Pedal division keyboard, C2 to C3');
    section.querySelector('.nord-pedal-keys').appendChild(this.pedalKeyboard.el);
    shell.appendChild(section);
  }

  _buildManual(label, index) {
    const section = document.createElement('section');
    section.className = `nord-manual nord-manual--${index ? 'upper' : 'lower'}`;
    section.innerHTML = `<div class="nord-manual-head"><div><span>MANUAL ${index ? 'I' : 'II'}</span><strong>${label}</strong></div><div class="nord-manual-switches"><button data-bank="A" class="active">DRAWBAR A</button><button data-bank="B">DRAWBAR B</button><button data-vibrato="V3">VIBRATO V3</button><button data-vibrato="C3" class="active">CHORUS C3</button><button data-vibrato="OFF">VIB OFF</button><button data-percussion="true">PERCUSSION</button></div><div class="nord-octave"><span class="nord-octave-label">OCTAVE</span><button type="button" aria-label="${label} octave down">−</button><output>OCT 0</output><button type="button" aria-label="${label} octave up">+</button></div></div><div class="nord-drawbar-panel"><div class="nord-manual-banks"></div></div><div class="nord-keyboard-wrap"></div>`;
    const drawbarLabels = ["16'", "5 1/3'", "8'", "4'", "2 2/3'", "2'", "1 3/5'", "1 1/3'", "1'"];

// Actual Nord C2D pipe-organ stop names for each manual.
// Upper manual = SWELL
// Lower manual = GREAT
const germanNames = index
  ? [
      "Fugara 8'",
      "Rohrflöte 8'",
      "Principal 4'",
      "Spitzflöte 4'",
      "Nasat 3'",
      "Flöte 2'",
      "Vox Celeste",
      "Scharf II-III",
      "Oboe 8'"
    ]
  : [
      "Principal 8'",
      "Gamba 8'",
      "Gedackt 8'",
      "Octava 4'",
      "Rohrflöte 4'",
      "Qvinta 3'",
      "Octava 2'",
      "Mixtur III-IV",
      "Trumpet 8'"
    ];

const banks = section.querySelector('.nord-manual-banks');

['A', 'B'].forEach((bank) => {
  const bankPanel = document.createElement('div');
  bankPanel.className = `nord-drawbar-bank nord-drawbar-bank--${bank.toLowerCase()}`;

  bankPanel.innerHTML = `
    <header>
      ${index ? 'SWELL' : 'GREAT'} ${bank}
      <small>${bank === 'A' ? '(PRESET)' : bank === 'B' ? '(PERC)' : ''}</small>
    </header>
    <div class="nord-drawbars"></div>
  `;

  const drawbars = bankPanel.querySelector('.nord-drawbars');

  drawbarLabels.forEach((labelText, drawbarIndex) => {
    const labelEl = document.createElement('label');
    const value = 0;

    const meanings = [
      'BASS16',
      'STR16',
      'FLUTE8',
      'OBOE8',
      'TRMP8',
      'STR8',
      'FLUTE4',
      'STR4',
      '2 2/3'
    ];

    const color = [0, 1].includes(drawbarIndex)
      ? 'brown'
      : [4, 6, 7].includes(drawbarIndex)
        ? 'black'
        : 'white';

    labelEl.innerHTML = `
      <span>${labelText}</span>
      <small>
        ${meanings[drawbarIndex]}<br>
        <span class="nord-drawbar-german">${germanNames[drawbarIndex]}</span>
      </small>
      <span
        class="nord-drawbar nord-drawbar--${color}"
        role="slider"
        tabindex="0"
        aria-valuemin="0"
        aria-valuemax="8"
        aria-valuenow="${value}"
        aria-label="${labelText} ${bank} drawbar"
      >
        <i></i>
        <b></b>
        <em>0 1 2 3 4 5 6 7 8</em>
      </span>
      <output>${8 - value}</output>
    `;

    const drawbar = labelEl.querySelector('.nord-drawbar');
    const output = labelEl.querySelector('output');

    const setValue = (next) => {
      const amount = clamp(Math.round(next), 0, 8);
      drawbar.setAttribute('aria-valuenow', amount);
      drawbar.style.setProperty('--drawbar', amount);
      output.textContent = 8 - amount;
      this.engine.setBankDrawbar(index, bank, drawbarIndex, amount);
    };

    const updateFromPointer = (event) => {
      const rect = drawbar.getBoundingClientRect();
      const topPadding = 5;
      const bottomPadding = 5;
      const travel = rect.height - 29 - topPadding - bottomPadding;

      const y = clamp(
        event.clientY - rect.top - topPadding - 14.5,
        0,
        travel
      );

      setValue(8 - (y / travel) * 8);
    };

    drawbar.style.setProperty('--drawbar', value);
    drawbar._oiMidi = { id: `nord::${index}:${bank}:${drawbarIndex}`, label: `${labelText} drawbar`, group: `${label} · BANK ${bank}`, get: () => Number(drawbar.getAttribute('aria-valuenow')) / 8, set: (t) => setValue(t * 8) };

    drawbar.addEventListener('pointerdown', (event) => {
      drawbar.setPointerCapture(event.pointerId);
      updateFromPointer(event);
    });

    drawbar.addEventListener('pointermove', (event) => {
      if (event.buttons) updateFromPointer(event);
    });

    drawbar.addEventListener('keydown', (event) => {
      if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
        event.preventDefault();
        setValue(
          Number(drawbar.getAttribute('aria-valuenow')) +
          (event.key === 'ArrowUp' ? 1 : -1)
        );
      }
    });

    drawbars.appendChild(labelEl);
  });

  banks.appendChild(bankPanel);
});
    section.querySelectorAll('[data-vibrato]').forEach((button) => button.addEventListener('click', () => {
      section.querySelectorAll('[data-vibrato]').forEach((item) => item.classList.remove('active'));
      button.classList.add('active');
      this.engine.setVibrato(index, button.dataset.vibrato);
      if (['VX', 'Farf'].includes(this.engine.model)) {
        this.shell.querySelectorAll('.nord-manual [data-vibrato]').forEach((item) => {
          item.classList.toggle('active', item.dataset.vibrato === button.dataset.vibrato);
        });
      }
    }));
    section.querySelectorAll('[data-bank]').forEach((button) => button.addEventListener('click', () => {
      section.querySelectorAll('[data-bank]').forEach((item) => item.classList.remove('active'));
      button.classList.add('active');
      this.engine.setDrawbarBank(index, button.dataset.bank);
      section.querySelector(`.nord-drawbar-bank--${button.dataset.bank.toLowerCase()}`).querySelectorAll('.nord-drawbar').forEach((drawbar, drawbarIndex) => {
        const value = this.engine.manuals[index].drawbars[drawbarIndex];
        drawbar.setAttribute('aria-valuenow', value);
        drawbar.style.setProperty('--drawbar', value);
        drawbar.nextElementSibling.textContent = 8 - value;
      });
    }));
    section.querySelector('[data-percussion]').addEventListener('click', (event) => {
      event.currentTarget.classList.toggle('active');
      this.engine.manuals[index].percussion = event.currentTarget.classList.contains('active');
    });
    const keyboard = new Keyboard({ startOctave: 2, octaves: 3, onNoteOn: (note, velocity) => this._noteOn(index, note, velocity), onNoteOff: (note) => this._noteOff(index, note) });
    section.querySelector('.nord-keyboard-wrap').appendChild(keyboard.el);
    const output = section.querySelector('output');
    const buttons = section.querySelectorAll('.nord-octave button');
    buttons[0].addEventListener('click', () => this._setOctave(index, this.octaves[index] - 1, output));
    buttons[1].addEventListener('click', () => this._setOctave(index, this.octaves[index] + 1, output));
    this.keyboards[index] = keyboard;
    return section;
  }

  _setOctave(index, value, output) {
    this.octaves[index] = clamp(value, -2, 2);
    this.engine.setOctave(index, this.octaves[index]);
    output.textContent = `OCT ${this.octaves[index] > 0 ? '+' : ''}${this.octaves[index]}`;
  }

  _changeProgram(direction) {
    clearCommunitySource();
    this.engine.program.index = clamp(this.engine.program.index + (direction === 'next' ? 1 : -1), 1, 126);
    const value = String(this.engine.program.index);
    document.querySelector('.nord-program-number').textContent = value;
    document.querySelector('.nord-program-readout').textContent = value;
    document.querySelector('.nord-program-name').textContent = this.engine.program.index <= 104 ? 'FACTORY ORGAN PROGRAM' : 'EMPTY PROGRAM';
  }

  _selectMidiProgram(program) {
    clearCommunitySource();
    this.engine.program.index = clamp(Number(program) + 1, 1, 126);
    const value = String(this.engine.program.index);
    document.querySelector('.nord-program-number').textContent = value;
    document.querySelector('.nord-program-readout').textContent = value;
    document.querySelector('.nord-program-name').textContent = this.engine.program.index <= 104 ? 'FACTORY ORGAN PROGRAM' : 'EMPTY PROGRAM';
  }

  // MIDI channel 1 = upper (Swell) manual, channel 2 = lower (Great) manual,
  // channel 3 = lower manual while the Great split ("TO GREAT") is engaged.
  _midiManual(channel) {
    if (channel === 1) return 1;
    if (channel === 2) return 0;
    if (channel === 3 && this.engine.greatSplit) return 0;
    if (channel === 3 && this.engine.pedal.enabled) return 'pedal';
    return null;
  }

  _midiNoteName(note) {
    const names = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
    return `${names[note % 12]}${Math.floor(note / 12) - 1}`;
  }

  _midiNoteOn(note, velocity, channel) {
    const manual = this._midiManual(channel);
    if (manual === null) return;
    const noteName = this._midiNoteName(note);
    const key = `midi:${channel}:${note}`;
    this.computerNotes.set(key, { manual, note: noteName });
    if (!this.engine.started) {
      this.pendingMidiNotes.set(key, { manual, note: noteName, velocity });
      const keyboard = manual === 'pedal' ? this.pedalKeyboard : this.keyboards[manual];
      keyboard?.setKeyActive(noteName, true);
      return;
    }
    if (manual === 'pedal') {
      this.engine.noteOnPedal(noteName, ORGAN_VELOCITY);
      this.pedalKeyboard?.setKeyActive(noteName, true);
    } else this._noteOn(manual, noteName, velocity);
  }

  _midiNoteOff(note, channel) {
    const held = this.computerNotes.get(`midi:${channel}:${note}`);
    if (!held) return;
    this.pendingMidiNotes.delete(`midi:${channel}:${note}`);
    const keyboard = held.manual === 'pedal' ? this.pedalKeyboard : this.keyboards[held.manual];
    if (!this.engine.started) {
      keyboard?.setKeyActive(held.note, false);
      this.computerNotes.delete(`midi:${channel}:${note}`);
      return;
    }
    if (held.manual === 'pedal') {
      this.engine.noteOffPedal(held.note);
      this.pedalKeyboard?.setKeyActive(held.note, false);
    } else this._noteOff(held.manual, held.note);
    this.computerNotes.delete(`midi:${channel}:${note}`);
  }

  captureCommunityPatch() {
    return validateCommunityNord({
      model: this.engine.model,
      manuals: this.engine.manuals.map((manual) => ({
        ...manual,
        drawbars: [...manual.drawbars],
        banks: { A: [...manual.banks.A], B: [...manual.banks.B] },
      })),
      pedal: { enabled: !!this.engine.pedal.enabled, drawbars: [...this.engine.pedal.drawbars], synthBass: this.engine.pedal.synthBass, pluck: this.engine.pedal.pluck, release: this.engine.pedal.release },
      greatSplit: this.engine.greatSplit,
      crosstalk: this.engine.crosstalk,
      keyClick: this.engine.keyClick,
      keyBounce: this.engine.keyBounce,
      pipe: { stops: [...this.engine.pipe.stops], couplers: [...this.engine.pipe.couplers], tremulant: this.engine.pipe.tremulant },
      rotary: this.engine.rotary,
      rotaryEnabled: !!this.engine.rotaryEnabled,
      reverb: this.engine.reverb,
      drive: this.engine.drive,
      masterLevel: this.engine.masterLevel,
      expressionLevel: this.engine.expressionLevel,
      octaveShift: [...this.engine.octaveShift],
      programIndex: this.engine.program.index,
    });
  }

  applyCommunityPatch(raw, title = 'Community registration') {
    const patch = validateCommunityNord(raw);
    const engine = this.engine;
    engine.setModel(patch.model);
    engine.setCrosstalk(patch.crosstalk || 'Vintage 3');
    engine.setKeyClick(patch.keyClick || 'Normal', patch.keyBounce !== false);
    engine.greatSplit = !!patch.greatSplit;
    engine.pedal = { ...engine.pedal, ...patch.pedal, drawbars: [...patch.pedal.drawbars], notes: new Map(), sustained: new Set() };
    engine.pipe = { stops: [...patch.pipe.stops], couplers: [...patch.pipe.couplers], tremulant: patch.pipe.tremulant };
    patch.manuals.forEach((source, index) => {
      const manual = engine.manuals[index];
      Object.assign(manual, source, {
        drawbars: [...source.drawbars],
        banks: { A: [...source.banks.A], B: [...source.banks.B] },
      });
      manual.activeBank = source.activeBank === 'B' ? 'B' : 'A';
      manual.percussion = !!source.percussion;
      engine.setDrawbarBank(index, manual.activeBank);
      engine.setVibrato(index, manual.vibrato);
      engine.octaveShift[index] = patch.octaveShift[index];
    });
    patch.pipe.stops.forEach((enabled, index) => engine.setPipeStop(index, enabled));
    patch.pipe.couplers.forEach((enabled, index) => engine.setPipeCoupler(index, enabled));
    engine.setGreatSplit(patch.greatSplit);
    engine.setExpression(patch.expressionLevel ?? 1);
    engine.setReverb(patch.reverb ?? .18);
    engine.setDrive(patch.drive ?? 0);
    engine.masterLevel = clamp(Number(patch.masterLevel) || 0, 0, 1);
    if (engine.output) engine.output.gain.value = engine.masterLevel;
    engine.rotary = !!patch.rotary;
    engine.setRotaryEnabled(!!patch.rotaryEnabled);
    if (patch.rotaryEnabled) engine.setRotary(!!patch.rotary);
    engine.program.index = clamp(Number(patch.programIndex) || 1, 1, 126);
    this.octaves = [...patch.octaveShift];
    this.sliderSetters.master?.(engine.masterLevel);
    this.sliderSetters.reverb?.(engine.reverb);
    this.sliderSetters.drive?.(engine.drive);
    const shell = this.shell;
    shell.querySelector('.nord-model').value = patch.model;
    shell.querySelector('.nord-crosstalk').value = engine.crosstalk;
    shell.querySelector('.nord-click').value = engine.keyClick;
    shell.querySelector('.nord-rotary-speed').value = engine.rotaryEnabled ? (engine.rotary ? 'Fast' : 'Slow') : 'Stop';
    shell.querySelector('[data-action="rotary"]').classList.toggle('active', engine.rotaryEnabled);
    shell.querySelector('[data-action="reverb"]').classList.toggle('active', engine.reverb > .2);
    shell.querySelector('[data-action="split"]').classList.toggle('active', engine.greatSplit);
    shell.querySelector('.nord-program-number').textContent = String(engine.program.index);
    shell.querySelector('.nord-program-readout').textContent = String(engine.program.index);
    shell.querySelector('.nord-program-name').textContent = String(title).slice(0, 40).toUpperCase();
    patch.manuals.forEach((manual, index) => {
      const section = shell.querySelector(`.nord-manual--${index ? 'upper' : 'lower'}`);
      section.querySelectorAll('[data-bank]').forEach((button) => button.classList.toggle('active', button.dataset.bank === manual.activeBank));
      section.querySelectorAll('[data-vibrato]').forEach((button) => button.classList.toggle('active', button.dataset.vibrato === manual.vibrato));
      section.querySelector('[data-percussion]')?.classList.toggle('active', !!manual.percussion);
      section.querySelectorAll('.nord-drawbar-bank').forEach((bankPanel) => {
        const bank = bankPanel.classList.contains('nord-drawbar-bank--b') ? 'B' : 'A';
        bankPanel.querySelectorAll('.nord-drawbar').forEach((drawbar, drawbarIndex) => {
          const value = manual.banks[bank][drawbarIndex];
          drawbar.setAttribute('aria-valuenow', value);
          drawbar.style.setProperty('--drawbar', value);
          const output = drawbar.parentElement.querySelector('output');
          if (output) output.textContent = 8 - value;
        });
      });
      const octaveOutput = section.querySelector('.nord-octave output');
      if (octaveOutput) octaveOutput.textContent = `OCT ${this.octaves[index] > 0 ? '+' : ''}${this.octaves[index]}`;
    });
    const pedalButton = shell.querySelector('[data-action="pedal"]');
    pedalButton?.classList.toggle('active', !!engine.pedal.enabled);
    shell.classList.toggle('pedal-enabled', !!engine.pedal.enabled);
    this._syncPipeControls();
  }

  _storeProgram() {
    if (this.engine.program.memoryProtect) {
      document.querySelector('.nord-program-name').textContent = 'MEMORY PROTECT ON';
      return;
    }
    localStorage.setItem(`nord-c2d-program-${this.engine.program.index}`, JSON.stringify({ model: this.engine.model, manuals: this.engine.manuals }));
    document.querySelector('.nord-program-name').textContent = 'PROGRAM STORED';
    this.engine.program.dirty = false;
  }

  _bindComputerKeyboard() {
    window.addEventListener('keydown', (event) => {
      if (event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(event.target?.tagName)) return;
      const key = event.key.toLowerCase();
      const entry = COMPUTER_KEY_MAP.get(key);
      if (!entry || this.computerNotes.has(key)) return;
      this.computerNotes.set(key, entry);
      this._noteOn(entry.manual, entry.note, 0.8);
      event.preventDefault();
    });
    window.addEventListener('keyup', (event) => {
      const held = this.computerNotes.get(event.key.toLowerCase());
      if (!held) return;
      this._noteOff(held.manual, held.note);
      this.computerNotes.delete(event.key.toLowerCase());
      event.preventDefault();
    });
  }

  async _bindPower() {
    const power = document.getElementById('nord-c2d-power');
    let powered = false;
    const start = async () => {
      if (powered) return;
      powered = true;
      await this.engine.start();
      this.pendingMidiNotes.forEach(({ manual, note, velocity }) => {
        if (manual === 'pedal') {
          this.engine.noteOnPedal(note, ORGAN_VELOCITY);
          this.pedalKeyboard?.setKeyActive(note, true);
        } else this._noteOn(manual, note, velocity);
      });
      this.pendingMidiNotes.clear();
      power.classList.add('is-off');
    };
    power.addEventListener('click', start);
    power.addEventListener('keydown', (event) => { if (event.key === 'Enter' || event.key === ' ') start(); });
  }

  _noteOn(index, note) {
    this.keyboards[index].setKeyActive(note, true);
    this.engine.noteOn(index, note, ORGAN_VELOCITY);
  }

  _noteOff(index, note) {
    this.keyboards[index].setKeyActive(note, false);
    this.engine.noteOff(index, note);
  }
}

new NordC2D();
