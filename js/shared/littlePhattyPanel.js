/**
 * littlePhattyPanel.js - hardware-style parts for the Little Phatty faceplate:
 * the 2x16 backlit LCD, rubber LED buttons, printed LED selector lists, the
 * continuous VALUE knob and scale-to-fit. Sound and state live in
 * js/little-phatty.js.
 */

export function el(tag, className, parent, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  if (parent) parent.appendChild(node);
  return node;
}

/** Lamp colours mirror the panel: amber for "selected", red for "on/changed". */
export function setLamp(button, state) {
  button.classList.toggle('is-amber', state === 'amber');
  button.classList.toggle('is-red', state === 'red');
}

/** A printed legend above a square-shouldered rubber button with its own lamp. */
export function hardwareButton(parent, legend, { onClick, ariaLabel, toggle = false, extraClass = '' } = {}) {
  const wrap = el('div', `lph-key-unit ${extraClass}`.trim(), parent);
  el('span', 'lph-legend', wrap, legend);
  const button = el('button', 'lph-button', wrap);
  button.type = 'button';
  button.setAttribute('aria-label', ariaLabel || legend);
  if (toggle) button.setAttribute('aria-pressed', 'false');
  button.addEventListener('click', () => onClick?.(button));
  return button;
}

/**
 * A column of tiny LEDs with printed names, as under SOURCE and DESTINATION.
 * Each name can also be clicked directly.
 */
export function ledList(parent, items, onPick) {
  const list = el('div', 'lph-led-list', parent);
  const rows = items.map(([value, name]) => {
    const row = el('button', 'lph-led-row', list);
    row.type = 'button';
    row.dataset.value = value;
    el('i', 'lph-led', row);
    el('span', '', row, name);
    row.addEventListener('click', () => onPick(value));
    return row;
  });
  return {
    el: list,
    /** `selected` lights amber; values in `routed` show a red pip (non-zero amount). */
    show(selected, routed = []) {
      rows.forEach((row) => {
        const on = row.dataset.value === selected;
        row.classList.toggle('is-on', on);
        row.classList.toggle('is-routed', !on && routed.includes(row.dataset.value));
        row.setAttribute('aria-pressed', String(on));
      });
    },
  };
}

const LCD_COLUMNS = 16;

/** Two-line, sixteen-column backlit character display. */
export class Lcd {
  constructor(parent) {
    this.el = el('div', 'lph-lcd', parent);
    this.line1 = el('div', 'lph-lcd-line', this.el);
    this.line2 = el('div', 'lph-lcd-line', this.el);
    this._status = 'PRESET ACTIVE';
    this._timer = null;
  }

  showPreset(number, name) {
    this.line1.textContent = `${number} ${name}`.slice(0, LCD_COLUMNS);
    this.line1.title = `${number} ${name}`;
    this._restore();
  }

  setStatus(text) {
    this._status = text;
    if (!this._timer) this._restore();
  }

  /** Temporary "NAME     value" readout on the lower line. */
  showParameter(name, value, holdMs = 1600) {
    const text = String(value);
    const room = Math.max(0, LCD_COLUMNS - text.length - 1);
    this.line2.textContent = `${name.slice(0, room).padEnd(room, ' ')} ${text}`.slice(-LCD_COLUMNS);
    clearTimeout(this._timer);
    this._timer = setTimeout(() => this._restore(), holdMs);
  }

  _restore() {
    clearTimeout(this._timer);
    this._timer = null;
    this.line2.textContent = this._status;
  }
}

/** Endless rotary encoder: reports detents (+1 / -1) from drag, wheel and arrow keys. */
export function valueKnob(parent, label, onStep) {
  const wrap = el('div', 'lph-value', parent);
  el('span', 'lph-legend', wrap, label);
  const knob = el('div', 'lph-value-knob', wrap);
  knob.tabIndex = 0;
  knob.setAttribute('role', 'spinbutton');
  knob.setAttribute('aria-label', 'Value: browse presets');
  el('i', '', knob);
  let turn = 0;
  const step = (delta) => {
    turn += delta * 30;
    knob.style.setProperty('--turn', `${turn}deg`);
    onStep(delta);
  };
  knob.addEventListener('pointerdown', (event) => {
    event.preventDefault();
    let last = event.clientY;
    const move = (e) => {
      while (Math.abs(last - e.clientY) >= 14) {
        const direction = last > e.clientY ? 1 : -1;
        last -= direction * 14;
        step(direction);
      }
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  });
  knob.addEventListener('wheel', (e) => { e.preventDefault(); step(e.deltaY > 0 ? -1 : 1); }, { passive: false });
  knob.addEventListener('keydown', (e) => {
    const delta = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1 }[e.key];
    if (delta) { e.preventDefault(); step(delta); }
  });
  return knob;
}

/**
 * The faceplate is drawn at one fixed size so its proportions never change,
 * then scaled to the window. Below `min` the stage scrolls sideways instead of
 * shrinking the legends further.
 */
export function fitInstrument(stage, fit, chassis, { min = 0.62, max = 1.12 } = {}) {
  const apply = () => {
    const width = chassis.offsetWidth;
    const height = chassis.offsetHeight;
    if (!width || !stage.clientWidth) return;
    const byWidth = stage.clientWidth / width;
    const byHeight = ((window.innerHeight || height) - 96) / height;
    const scale = Math.max(min, Math.min(max, byWidth, Math.max(byHeight, 0.85)));
    chassis.style.transform = `scale(${scale})`;
    fit.style.width = `${Math.floor(width * scale)}px`;
    fit.style.height = `${Math.ceil(height * scale)}px`;
  };
  if (typeof ResizeObserver === 'function') new ResizeObserver(apply).observe(stage);
  window.addEventListener('resize', apply);
  apply();
}
