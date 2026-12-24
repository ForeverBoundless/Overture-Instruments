/**
 * omni/panel/inspector.js - builds the component inspector from the schema:
 * type-specific settings, engine binding, and reuse (copy, reset, presets).
 */
import { COMPONENT_DEFS, fieldsFor, sanitizeField, sanitizeProps, freshProps, parameterFits, supportsMacro } from './schema.js?v=20261223-panel-r1';
import { make } from './views/common.js?v=20261223-panel-r1';
import { MODULES } from '../modules.js?v=20261118-organ-drawbar-r1';

const PRESET_KEY = 'overture.omni.panel-presets.v1';
const APPEARANCE_KEYS = ['accent', 'surface', 'textColor', 'borderColor', 'finish', 'margin', 'padding', 'gap', 'radius', 'fontSize', 'borderWidth', 'shadow'];
// Wiring belongs to one particular instrument, so it never travels with settings.
const WIRING_KEYS = ['signal', 'modSignal', 'target', 'controlId', 'items', 'moduleParams'];

const readPresets = () => {
  try { return JSON.parse(localStorage.getItem(PRESET_KEY) || '{}') || {}; } catch { return {}; }
};
const writePresets = (value) => {
  try { localStorage.setItem(PRESET_KEY, JSON.stringify(value)); return true; } catch { return false; }
};

/** The reusable part of a component: behaviour, appearance and size. */
export function captureSettings(component) {
  const settings = { type: component.type, appearance: {}, props: {}, size: [component.w, component.h] };
  APPEARANCE_KEYS.forEach((key) => { if (component[key] !== undefined) settings.appearance[key] = component[key]; });
  fieldsFor(component.type).forEach(({ key }) => {
    if (!WIRING_KEYS.includes(key)) settings.props[key] = structuredClone(component[key]);
  });
  return settings;
}

/** Same type: behaviour and appearance. Different type: appearance only. */
export function applySettings(component, settings) {
  APPEARANCE_KEYS.forEach((key) => { if (settings.appearance?.[key] !== undefined) component[key] = settings.appearance[key]; });
  if (settings.type !== component.type) return false;
  const clean = sanitizeProps(component.type, { ...component, ...settings.props });
  Object.keys(settings.props || {}).forEach((key) => { if (key in clean) component[key] = clean[key]; });
  return true;
}

export function resetSettings(component) {
  const keep = {};
  WIRING_KEYS.forEach((key) => { if (component[key] !== undefined) keep[key] = component[key]; });
  Object.assign(component, freshProps(component.type), keep);
  if (component.type === 'keyboard') component.startNote = 48;
}

function section(editor, parent, title, open) {
  editor.openGroups ||= new Map();
  const details = make('details', 'ofp-advanced', parent);
  const key = title;
  details.open = editor.openGroups.has(key) ? editor.openGroups.get(key) : open;
  make('summary', 'ofp-advanced__summary', details, title);
  details.addEventListener('toggle', () => editor.openGroups.set(key, details.open));
  return make('div', 'ofp-advanced__body', details);
}

/** Applies a changed property and re-renders so dependent fields follow. */
function update(editor, component, definition, raw) {
  component[definition.key] = sanitizeField(definition, raw);
  if (definition.key === 'startNote' || definition.key === 'octaves') component.startNote = sanitizeProps('keyboard', component).startNote;
  // The live bay views need more room than the module name does.
  if (component.type === 'module' && definition.key === 'view' && component.view !== 'identity') {
    const size = component.view === 'sequencer' ? [320, 180] : [220, 140];
    [component.w, component.h] = editor.fitSize(component, [Math.max(component.w, size[0]), Math.max(component.h, size[1])]);
  }
  if (component.type === 'switch' && definition.key === 'orientation' && component.orientation === 'vertical') {
    [component.w, component.h] = editor.fitSize(component, [component.w, Math.max(component.h, 108)]);
  }
  // A newly chosen source should not inherit a latched note.
  editor.runtime.releaseWhere((owner) => owner.split(':')[0] === component.id);
  editor.render();
  editor.commit();
}

function control(editor, component, definition, parent) {
  const { key, kind, label } = definition;
  const value = component[key];
  const change = (next) => update(editor, component, definition, next);
  let input;
  if (kind === 'bool') {
    const row = make('label', 'ofp-check', parent);
    input = make('input', '', row);
    input.type = 'checkbox';
    input.checked = Boolean(value);
    make('span', '', row, label);
    input.addEventListener('change', () => change(input.checked));
  } else if (kind === 'number' || kind === 'text') {
    input = make('input', 'ofp-input');
    input.type = kind === 'number' ? 'number' : 'text';
    input.value = value ?? '';
    if (kind === 'number') {
      input.step = definition.integer ? '1' : 'any';
      if (definition.min > -1e6) input.min = String(definition.min);
      if (definition.max < 1e6) input.max = String(definition.max);
      if (definition.nullable) input.placeholder = 'Auto';
    } else input.maxLength = definition.max;
    input.addEventListener('change', () => change(input.value === '' && definition.nullable ? null : input.value));
    editor.field(label, input, parent);
  } else if (kind === 'textarea') {
    input = make('textarea', 'ofp-textarea');
    input.rows = 3;
    input.maxLength = definition.max;
    input.value = value || '';
    input.addEventListener('change', () => change(input.value));
    editor.field(label, input, parent);
  } else if (kind === 'color') {
    const row = make('div', 'ofp-color-row');
    input = make('input', 'ofp-color', row);
    input.type = 'color';
    input.value = value || component.accent || editor.state.accent;
    input.setAttribute('aria-label', label);
    input.addEventListener('change', () => change(input.value));
    const clear = make('button', 'ofp-segment', row, value ? 'Use default' : 'Default');
    clear.type = 'button';
    clear.disabled = !value;
    clear.addEventListener('click', () => change(''));
    editor.field(label, row, parent);
  } else if (kind === 'paramList' || kind === 'moduleParams') {
    listControl(editor, component, definition, parent);
  } else {
    let options = definition.options;
    if (kind === 'signal') options = [['', definition.key === 'modSignal' ? 'None' : 'Master output (default)'], ...editor.runtime.signalSources().slice(definition.key === 'modSignal' ? 0 : 1)];
    if (kind === 'noteTarget') options = editor.runtime.noteTargets();
    if (kind === 'controlRef') options = [['', 'Choose a control…'], ...editor.state.components.filter((item) => item.id !== component.id && !['screen', 'oled', 'label', 'section', 'module', 'keyboard', 'led'].includes(item.type)).map((item) => [item.id, (item.label || item.type) + ' · ' + item.type])];
    if (value && !options.some(([option]) => option === value)) options = [...options, [value, 'Missing: ' + value]];
    input = editor.selectField(label, value, options, change, parent);
  }
  if (definition.help) make('p', 'ofp-field-help', parent, definition.help);
  input?.setAttribute?.('data-field', key);
}

function listControl(editor, component, definition, parent) {
  const current = component[definition.key] || [];
  const wrap = make('div', 'ofp-field', parent);
  make('span', '', wrap, definition.label);
  const set = (next) => update(editor, component, definition, next);
  if (definition.kind === 'moduleParams') {
    const module = editor.runtime.module(component.bind?.moduleId);
    if (!module) { make('p', 'ofp-field-help', wrap, 'Connect a module first.'); return; }
    MODULES[module.type].params.forEach((parameter) => {
      const row = make('label', 'ofp-check', wrap);
      const box = make('input', '', row);
      box.type = 'checkbox';
      box.checked = current.includes(parameter.key);
      box.disabled = !box.checked && current.length >= definition.max;
      make('span', '', row, parameter.label);
      box.addEventListener('change', () => set(box.checked ? [...current, parameter.key] : current.filter((item) => item !== parameter.key)));
    });
    return;
  }
  current.forEach((item) => {
    const [moduleId, key] = item.split('.');
    const found = editor.runtime.parameter(moduleId, key);
    const row = make('div', 'ofp-chip', wrap);
    make('span', '', row, found ? editor.runtime.moduleName(moduleId) + ' · ' + found.parameter.label : 'Missing: ' + item);
    const remove = make('button', 'ofp-segment', row, '×');
    remove.type = 'button';
    remove.setAttribute('aria-label', 'Remove ' + item);
    remove.addEventListener('click', () => set(current.filter((entry) => entry !== item)));
  });
  if (current.length >= definition.max) return;
  const select = make('select', 'ofp-select', wrap);
  make('option', '', select, 'Add a parameter…').value = '';
  editor.app.patch.modules.forEach((module) => {
    MODULES[module.type].params.forEach((parameter) => {
      const reference = module.id + '.' + parameter.key;
      if (current.includes(reference)) return;
      make('option', '', select, MODULES[module.type].name + ' · ' + parameter.label + ' · ' + module.id).value = reference;
    });
  });
  select.addEventListener('change', () => { if (select.value) set([...current, select.value]); });
}

/** Renders every declared field of one tab, grouped into collapsible sections. */
export function renderFields(editor, component, tab, parent) {
  const groups = new Map();
  fieldsFor(component.type)
    .filter((definition) => definition.tab === tab && (!definition.showIf || definition.showIf(component)))
    .forEach((definition) => {
      if (!groups.has(definition.group)) groups.set(definition.group, []);
      groups.get(definition.group).push(definition);
    });
  let first = true;
  groups.forEach((definitions, name) => {
    const body = tab === 'layout' ? parent : section(editor, parent, name, first);
    definitions.forEach((definition) => control(editor, component, definition, body));
    first = false;
  });
  return groups.size;
}

/** Module / parameter / macro selection for whatever this component can bind. */
export function renderBinding(editor, component, parent) {
  const kind = COMPONENT_DEFS[component.type].bind;
  const patch = editor.app.patch;
  const modules = patch.modules.filter((module) => MODULES[module.type]);
  const moduleLabel = (module) => MODULES[module.type].name + ' · ' + module.id;
  const commit = () => { editor.render(); editor.commit(); };
  const note = (value) => make('p', 'ofp-field-note', parent, value);

  if (kind === 'module' || kind === 'drawbars' || (component.type === 'button' && component.action === 'reset')) {
    const eligible = kind === 'drawbars' ? modules.filter((module) => MODULES[module.type].params.some((item) => item.key === 'drawbar1')) : modules;
    editor.selectField(kind === 'module' ? 'Connected module' : 'OMNI module', component.bind?.moduleId || '', [['', 'Choose an OMNI module…'], ...eligible.map((module) => [module.id, moduleLabel(module)])], (value) => {
      component.bind = value ? { moduleId: value } : null;
      component.moduleParams &&= [];
      commit();
    }, parent);
    if (kind === 'drawbars') note(eligible.length ? 'All nine drawbars bind to drawbar1-drawbar9 on this organ module. Unbound, they keep their own positions.' : 'Add an organ module (Nord Tonewheel Organ) in Engine View to drive it from these drawbars.');
    if (kind === 'module') note('A module bay shows a live module on the faceplate. Audio routing remains in Engine View.');
    renderBindingStatus(editor, component, parent);
    return;
  }

  const usesBinding = kind !== 'none'
    && !(component.type === 'button' && ['panic', 'note'].includes(component.action));
  if (!usesBinding) {
    note(kind === 'none' ? 'This component plays or labels the instrument; it has no parameter to bind.' : 'This button action does not use a parameter. Change the action in Behaviour to bind one.');
    return;
  }

  note('Connect this component to a live OMNI module parameter. Choose an OMNI module, then choose one of its parameters.').classList.add('ofp-binding-intro');
  const parametersFor = (moduleId) => {
    const module = modules.find((item) => item.id === moduleId);
    if (!module) return [];
    return MODULES[module.type].params.filter((parameter) => parameterFits(component.type, parameter)
      // A selector can also offer named values of a numeric parameter.
      || (component.type === 'dropdown' && !parameter.options));
  };
  const eligible = modules.filter((module) => parametersFor(module.id).length);
  const macros = supportsMacro(component.type) ? patch.macros || [] : [];
  const selected = component.bind?.macroId ? 'macro:' + component.bind.macroId : component.bind?.moduleId || '';

  const connect = (bind) => {
    component.bind = bind;
    // A new target invalidates range overrides chosen for the previous one.
    ['rangeMin', 'rangeMax', 'step', 'defaultValue', 'onValue', 'offValue', 'value0', 'value1', 'value2'].forEach((key) => { if (key in component) component[key] = null; });
    if (bind) {
      if (component.type === 'button') component.action = 'parameter';
      if (component.type === 'meter' || component.type === 'led') component.sourceType = 'parameter';
      if ((component.type === 'screen' || component.type === 'oled') && component.contentMode === 'text' && !String(component.text).includes('{value}')) component.contentMode = 'readout';
      const parameter = bind.paramKey && editor.runtime.parameter(bind.moduleId, bind.paramKey)?.parameter;
      if (parameter && component.type === 'switch') component.positions = parameter.options?.length >= 3 ? '3' : '2';
      if (parameter && component.type === 'led') component.threshold = (parameter.min + parameter.max) / 2;
    } else if (component.type === 'button' && component.action === 'parameter') component.action = 'none';
    commit();
  };

  editor.selectField('OMNI module', selected, [
    ['', 'Choose a module…'],
    ...eligible.map((module) => [module.id, moduleLabel(module)]),
    ...macros.map((macro) => ['macro:' + macro.id, 'Macro · ' + macro.name]),
  ], (value) => {
    if (!value) connect(null);
    else if (value.startsWith('macro:')) connect({ macroId: value.slice(6) });
    else connect({ moduleId: value, paramKey: parametersFor(value)[0].key });
  }, parent);

  if (component.bind?.moduleId && !component.bind.macroId) {
    const parameters = parametersFor(component.bind.moduleId);
    if (parameters.length) {
      editor.selectField('Module parameter', component.bind.paramKey || '', parameters.map((item) => [item.key, item.label]), (value) => connect({ moduleId: component.bind.moduleId, paramKey: value }), parent);
      const parameter = parameters.find((item) => item.key === component.bind.paramKey);
      if (parameter && !parameter.options) {
        const readout = make('div', 'ofp-binding-range', parent);
        make('span', '', readout, 'ENGINE RANGE');
        make('strong', '', readout, parameter.min + ' - ' + parameter.max);
        make('span', '', readout, 'Step ' + (parameter.step ?? 'free') + (parameter.log ? ' · logarithmic' : ''));
      }
    }
  }
  if (!eligible.length && !macros.length) note('Add an OMNI module with a suitable parameter in Engine View first.');
  renderBindingStatus(editor, component, parent);
}

function renderBindingStatus(editor, component, parent) {
  const bind = component.bind;
  let status = ['button', 'screen', 'oled', 'led', 'meter', 'modwheel'].includes(component.type) ? 'No parameter connected.' : 'NOT CONNECTED · the control keeps its own value and does not change the sound.';
  let live = false;
  if (bind?.macroId) {
    const macro = editor.app.patch.macros?.find((item) => item.id === bind.macroId);
    live = Boolean(macro);
    status = macro ? 'LIVE · Macro / ' + macro.name + (macro.bindings.length ? '' : ' (no targets yet)') : 'The bound macro is missing.';
  } else if (bind?.moduleId) {
    const module = editor.runtime.module(bind.moduleId);
    const found = bind.paramKey ? editor.runtime.parameter(bind.moduleId, bind.paramKey) : null;
    live = Boolean(module && (!bind.paramKey || found));
    status = live ? 'LIVE · ' + editor.runtime.moduleName(bind.moduleId) + (found ? ' / ' + found.parameter.label : '') : 'Module or parameter is missing.';
  }
  make('p', 'ofp-binding-status' + (live ? ' is-connected' : ''), parent, status);
}

/** Copy, paste, reset and named presets. */
export function renderReuse(editor, component, parent) {
  const body = section(editor, parent, 'Reuse and reset', false);
  const actions = make('div', 'ofp-inspector-actions', body);
  const button = (label, fn, disabled = false, into = actions) => {
    const node = make('button', 'ofp-inspector-action', into, label);
    node.type = 'button';
    node.disabled = disabled;
    node.addEventListener('click', fn);
    return node;
  };
  const commit = () => { editor.render(); editor.commit(); };
  button('Copy settings', () => editor.copySettings());
  button('Paste settings', () => editor.pasteSettings(), !editor.settingsClipboard);
  button('Reset settings', () => {
    editor.runtime.releaseWhere((owner) => owner.split(':')[0] === component.id);
    resetSettings(component);
    commit();
  });
  const hasValue = ['knob', 'dial', 'encoder', 'slider', 'switch', 'dropdown', 'drawbars', 'modwheel'].includes(component.type);
  button('Set to default', () => editor.setToDefault(component), !hasValue);

  const presets = readPresets();
  const list = Array.isArray(presets[component.type]) ? presets[component.type] : [];
  const name = make('input', 'ofp-input');
  name.type = 'text';
  name.maxLength = 32;
  name.placeholder = 'Preset name';
  editor.field('Save these settings as a preset', name, body);
  button('Save preset', () => {
    const title = name.value.trim();
    if (!title) { editor.app.msg('Give the preset a name first.', true); return; }
    const next = [...list.filter((item) => item.name !== title), { name: title, settings: captureSettings(component) }].slice(-24);
    if (!writePresets({ ...presets, [component.type]: next })) { editor.app.msg('This browser would not store the preset.', true); return; }
    editor.app.msg('Preset "' + title + '" saved in this browser.');
    editor.renderInspector();
  }, false, body);
  if (!list.length) return;
  const select = editor.selectField('Saved presets for this component', '', [['', 'Apply a preset…'], ...list.map((item) => [item.name, item.name])], (value) => {
    const preset = list.find((item) => item.name === value);
    if (!preset) return;
    applySettings(component, preset.settings);
    [component.w, component.h] = editor.fitSize(component, preset.settings.size);
    commit();
  }, body);
  const remove = button('Delete a preset', () => {
    const title = prompt('Delete which preset?', list[list.length - 1].name);
    if (!title) return;
    writePresets({ ...presets, [component.type]: list.filter((item) => item.name !== title) });
    editor.renderInspector();
  }, false, body);
  remove.classList.add('ofp-inspector-action--danger');
  select.setAttribute('data-field', 'preset');
}
