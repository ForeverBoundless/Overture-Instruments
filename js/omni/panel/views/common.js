/** Shared DOM and interaction helpers for front-panel component views. */
import { toRatio, fromRatio, applyDetents, dragRatio, clampNumber } from '../values.js?v=20261223-panel-r1';

export const make = (tag, cls, parent, text) => {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  if (parent) parent.appendChild(node);
  return node;
};

export const escapeXML = (value) => String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');

/** Pointer drag with capture. `start` may return false to ignore the press. */
export function drag(element, { start, move, end }) {
  element.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    const state = start(event);
    if (state === false) return;
    event.preventDefault();
    event.stopPropagation();
    element.focus?.({ preventScroll: true });
    try { element.setPointerCapture(event.pointerId); } catch { /* optional */ }
    const onMove = (next) => move?.(next, state);
    const finish = (last) => {
      element.removeEventListener('pointermove', onMove);
      element.removeEventListener('pointerup', finish);
      element.removeEventListener('pointercancel', finish);
      end?.(last, state);
    };
    element.addEventListener('pointermove', onMove);
    element.addEventListener('pointerup', finish);
    element.addEventListener('pointercancel', finish);
  });
}

/** Press-and-release by pointer or Space/Enter, for buttons, pads and keys. */
export function pressable(element, down, up) {
  let active = false;
  const press = (event) => {
    if (active) return;
    active = true;
    element.classList.add('is-active');
    down(event);
  };
  const release = (cancelled) => {
    if (!active) return;
    active = false;
    element.classList.remove('is-active');
    up(cancelled);
  };
  element.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    event.preventDefault();
    try { element.setPointerCapture(event.pointerId); } catch { /* optional */ }
    press(event);
  });
  element.addEventListener('pointerup', () => release(false));
  element.addEventListener('pointercancel', () => release(true));
  element.addEventListener('lostpointercapture', () => release(true));
  element.addEventListener('blur', () => release(true));
  element.addEventListener('contextmenu', (event) => event.preventDefault());
  element.addEventListener('keydown', (event) => {
    if (event.key !== ' ' && event.key !== 'Enter') return;
    event.preventDefault();
    event.stopPropagation();
    if (!event.repeat) press(event);
  });
  element.addEventListener('keyup', (event) => {
    if (event.key === ' ' || event.key === 'Enter') { event.preventDefault(); release(false); }
  });
  return () => release(true);
}

/**
 * Makes `element` behave as a continuous control of `v.component`: drag, wheel,
 * arrow keys, double-click reset, detents and ARIA slider semantics.
 * `position(event)` (optional) maps a pointer position directly to 0..1.
 */
export function adjustable(v, element, { control = () => v.control(), position = null, dblReset = true, label } = {}) {
  const { component, rt } = v;
  element.tabIndex = v.preview ? 0 : element.tabIndex >= 0 ? element.tabIndex : 0;
  element.setAttribute('role', 'slider');
  element.setAttribute('aria-label', label || component.label || component.type);
  element.dataset.ofpControl = 'true';
  element.style.touchAction = 'none';

  const apply = (ratio) => {
    const current = control();
    current.set(fromRatio(current.range, applyDetents(ratio, component)));
    rt.touch(component);
  };
  const ratio = () => { const current = control(); return toRatio(current.range, current.get()); };
  const settle = (flag) => {
    v.node.classList.toggle('is-adjusting', flag);
    if (flag) return;
    if (component.springReturn) {
      const current = control();
      if (component.type === 'pitchwheel' && v.app.pitchWheel) {
        v.app.pitchWheel.returnTimeMs = component.returnMs;
        v.app.pitchWheel.springReturnToCenter();
      } else current.set(component.type === 'modwheel' ? fromRatio(current.range, 0) : rt.defaultValue(component, current));
    }
    control().commit();
  };

  drag(element, {
    start: (event) => {
      settle(true);
      const state = { ratio: ratio(), x: event.clientX, y: event.clientY, angle: null };
      if (position && component.trackClick !== 'relative') { apply(position(event)); state.direct = true; }
      return state;
    },
    move: (event, state) => {
      if (state.direct) { apply(position(event)); return; }
      if (component.dragMode === 'circular' && !position) {
        const box = element.getBoundingClientRect();
        const angle = Math.atan2(event.clientX - (box.left + box.width / 2), (box.top + box.height / 2) - event.clientY) * 180 / Math.PI;
        const sweep = Number(component.sweep) || 270;
        apply(clampNumber(angle * (component.invert ? -1 : 1), -sweep / 2, sweep / 2) / sweep + 0.5);
        return;
      }
      const vertical = position && component.orientation === 'vertical';
      const tuning = position ? { ...component, dragMode: vertical ? 'vertical' : 'horizontal' } : component;
      // Accumulate movement so Shift can be pressed or released mid-drag.
      state.ratio = dragRatio(state.ratio, event.clientX - state.x, event.clientY - state.y, tuning, event.shiftKey);
      state.x = event.clientX;
      state.y = event.clientY;
      apply(state.ratio);
    },
    end: () => settle(false),
  });

  const nudge = (direction, fine) => {
    const current = control();
    const span = current.range.max - current.range.min;
    const detents = Math.round(Number(component.detentCount) || 0);
    let next;
    if (detents >= 2) next = fromRatio(current.range, ratio() + direction / (detents - 1));
    else if (current.range.step >= span / 200 && current.range.curve === 'linear') next = current.get() + direction * current.range.step;
    else next = fromRatio(current.range, ratio() + direction * (fine ? 0.002 : 0.02), { exact: fine });
    current.set(next);
    rt.touch(component);
    v.commitSoon();
  };

  element.addEventListener('wheel', (event) => {
    if (component.wheel === false || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    event.stopPropagation();
    nudge((event.deltaY < 0 ? 1 : -1) * (component.invert ? -1 : 1), event.shiftKey);
  }, { passive: false });

  element.addEventListener('keydown', (event) => {
    const steps = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1, PageUp: 5, PageDown: -5 };
    if (event.key in steps) nudge(steps[event.key], event.shiftKey);
    else if (event.key === 'Home' || event.key === 'End') {
      const current = control();
      current.set(event.key === 'Home' ? current.range.min : current.range.max);
      v.commitSoon();
    } else return;
    event.preventDefault();
    event.stopPropagation();
  });

  if (dblReset && component.resetOnDouble !== false) {
    element.addEventListener('dblclick', (event) => {
      event.preventDefault();
      const current = control();
      current.set(rt.defaultValue(component, current));
      current.commit();
    });
  }

  return () => {
    const current = control();
    const value = current.get();
    element.setAttribute('aria-valuemin', String(current.range.min));
    element.setAttribute('aria-valuemax', String(current.range.max));
    element.setAttribute('aria-valuenow', String(Number(value.toFixed(4))));
    element.setAttribute('aria-valuetext', rt.format(component, current, value));
    return toRatio(current.range, value);
  };
}

/** The numeric readout under a control; returns its updater. */
export function readout(v, control = () => v.control()) {
  const { component, rt, node } = v;
  if (component.showValue === 'never') return () => {};
  const output = make('output', 'ofp-component__value', node);
  output.dataset.ofpRole = 'value';
  if (component.showValue === 'adjusting') output.classList.add('is-transient');
  return () => { output.textContent = rt.format(component, control()); };
}

/** Lights a small bar from a live signal (modulation indication). */
export function modulationIndicator(v) {
  if (!v.component.modSignal) return;
  const bar = make('span', 'ofp-mod', v.node);
  bar.title = 'Modulation level';
  const fill = make('span', 'ofp-mod__fill', bar);
  v.frame(() => { fill.style.width = (Math.min(1, v.rt.peak(v.component.modSignal)) * 100).toFixed(1) + '%'; });
}
