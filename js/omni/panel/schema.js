/**
 * omni/panel/schema.js - the front-panel component registry.
 *
 * Each component type declares how it may be bound and which properties it
 * supports. The inspector builds its forms from these declarations and
 * validatePatch() sanitises saved data with them, so a property that is not
 * declared here is neither shown nor stored. Adding a component type means
 * adding an entry here and a view in ./views.js.
 *
 * `default` is what a saved component without the property means (the behaviour
 * before the property existed). `fresh` overrides it for newly inserted parts.
 */
import { clampNumber } from './values.js?v=20261223-panel-r1';

const field = (kind, key, label, fallback, extra = {}) => ({ kind, key, label, default: fallback, group: 'General', tab: 'behavior', ...extra });
const num = (key, label, fallback, min, max, extra) => field('number', key, label, fallback, { min, max, ...extra });
/** A number that may be left blank to mean "follow the bound parameter". */
const auto = (key, label, extra) => field('number', key, label, null, { min: -1e6, max: 1e6, nullable: true, ...extra });
const bool = (key, label, fallback, extra) => field('bool', key, label, fallback, extra);
const sel = (key, label, fallback, options, extra) => field('select', key, label, fallback, { options: options.map((option) => (Array.isArray(option) ? option : [option, option.charAt(0).toUpperCase() + option.slice(1)])), ...extra });
const text = (key, label, fallback, extra) => field('text', key, label, fallback, { max: 40, ...extra });
const area = (key, label, fallback, extra) => field('textarea', key, label, fallback, { max: 480, ...extra });
const color = (key, label, extra) => field('color', key, label, '', { tab: 'appearance', ...extra });
const signal = (key, label, extra) => field('signal', key, label, '', { tab: 'data', ...extra });
const group = (name, fields, tab) => fields.map((item) => ({ ...item, group: name, ...(tab && item.tab !== 'data' ? { tab } : {}) }));

const RANGE = group('Range', [
  auto('rangeMin', 'Minimum', { help: 'Blank follows the parameter (0 when unbound).' }),
  auto('rangeMax', 'Maximum', { help: 'Blank follows the parameter (1 when unbound).' }),
  auto('step', 'Step size', { min: 0, help: 'Blank follows the parameter.' }),
  auto('defaultValue', 'Default value', { help: 'Used by double-click and “Set to default”.' }),
  sel('curve', 'Response curve', 'auto', [['auto', 'Follow parameter'], ['linear', 'Linear'], ['log', 'Logarithmic (positive ranges)'], ['exp', 'Exponential (fine at the bottom)']]),
]);

const FORMAT = group('Value readout', [
  sel('valueFormat', 'Format', 'number', [['number', 'Number'], ['integer', 'Whole number'], ['percent', 'Percent of range'], ['db', 'Decibels'], ['note', 'Note name'], ['onoff', 'On / off']]),
  num('decimals', 'Decimal places (-1 = automatic)', -1, -1, 4, { integer: true }),
  text('prefix', 'Prefix', '', { max: 8 }),
  text('unit', 'Unit', '', { max: 8, help: 'Blank uses the parameter’s unit. “-” hides it.' }),
  auto('displayMin', 'Shown as: minimum', { help: 'Optional. Relabel the range, e.g. 0 to 10.' }),
  auto('displayMax', 'Shown as: maximum'),
]);

const showValue = sel('showValue', 'Value readout', 'always', [['always', 'Always'], ['adjusting', 'While adjusting'], ['never', 'Hidden']], { group: 'Value readout' });

const ADJUST = group('Interaction', [
  sel('dragMode', 'Drag direction', 'vertical', [['vertical', 'Up / down'], ['horizontal', 'Left / right'], ['circular', 'Around the knob']]),
  num('sensitivity', 'Sensitivity', 1, 0.25, 4, { help: 'Hold Shift while dragging for fine adjustment.' }),
  bool('invert', 'Reverse direction', false),
  bool('wheel', 'Mouse wheel adjusts', true),
  bool('resetOnDouble', 'Double-click restores default', true),
  num('detentCount', 'Detent positions (0 = smooth)', 0, 0, 64, { integer: true }),
  bool('centerDetent', 'Centre detent', false),
]);

const MODULATION = signal('modSignal', 'Modulation indicator', { group: 'Indication', help: 'Shows the live level of a module output, for example an LFO. Needs audio power.' });
const POLARITY = sel('polarity', 'Indicator polarity', 'unipolar', [['unipolar', 'Unipolar (from minimum)'], ['bipolar', 'Bipolar (from centre)']], { group: 'Indication' });
const orientation = (fallback, extra) => sel('orientation', 'Orientation', fallback, ['horizontal', 'vertical'], extra);
const noteTarget = field('noteTarget', 'target', 'Send notes to', '', { tab: 'data', group: 'Notes', help: '“All keyboards” plays every Keyboard & MIDI module.' });
const channel = num('channel', 'MIDI channel', 1, 1, 16, { integer: true, group: 'Notes' });

const displayFields = (isOled) => [
  ...group('Content', [
    sel('contentMode', 'Shows', 'text', [['text', 'Custom text'], ['readout', 'Parameter readout'], ['list', 'Parameter list'], ['meter', 'Level bar'], ['status', 'Instrument status'], ...(isOled ? [['scope', 'Oscilloscope'], ['spectrum', 'Spectrum']] : [])], { fresh: 'text' }),
    area('text', 'Text', '', { showIf: (c) => c.contentMode === 'text' || c.contentMode === undefined, fresh: isOled ? '{patch}\n{note}' : '{patch}\nREADY', help: 'Tokens: {patch} {note} {velocity} {power} {value} {name} {c:CONTROL LABEL} {moduleId.param}' }),
    text('title', 'Heading', '', { showIf: (c) => ['readout', 'meter', 'scope', 'spectrum'].includes(c.contentMode), help: 'Blank shows the source name.' }),
    field('paramList', 'items', 'Listed parameters', [], { tab: 'data', max: 8, showIf: (c) => c.contentMode === 'list' }),
    signal('signal', 'Signal source', { showIf: (c) => ['meter', 'scope', 'spectrum'].includes(c.contentMode), help: 'Blank listens to the master output.' }),
    bool('followTouched', 'Show the last adjusted control', false, { fresh: true }),
    num('followMs', 'Hold that readout (ms)', 1600, 300, 10000, { showIf: (c) => c.followTouched }),
    text('placeholder', 'When there is no source', 'NO SOURCE', {}),
    bool('dimWhenOff', 'Dim while audio is off', false),
    text('inactiveText', 'Text while audio is off', '', { showIf: (c) => c.dimWhenOff }),
  ]),
  ...group('Layout', [
    num('rows', 'Text rows', 4, 1, 4, { integer: true, fresh: 2 }),
    num('cols', 'Characters per row', 20, 8, 40, { integer: true, fresh: 16 }),
    sel('align', 'Alignment', 'left', ['left', 'center', 'right']),
    bool('uppercase', 'Upper case', false, { fresh: !isOled }),
    sel('overflow', 'Long lines', 'clip', [['clip', 'Cut off'], ['scroll', 'Scroll']]),
    num('scrollSpeed', 'Scroll speed (characters / s)', 4, 1, 20, { showIf: (c) => c.overflow === 'scroll' }),
    num('refreshHz', 'Refresh rate (Hz)', 20, 1, 30, { integer: true }),
  ]),
  ...FORMAT,
  ...group('Screen', [
    color('screenColor', 'Background'),
    color('inkColor', 'Characters'),
    num('brightness', 'Brightness', 1, 0.3, 1.5),
    num('contrast', 'Contrast', 1, 0.3, 1),
    bool('invertScreen', 'Inverted', false),
  ], 'appearance'),
];

export const COMPONENT_DEFS = {
  knob: {
    label: 'Knob', category: 'CONTROLS', size: [112, 138], bind: 'continuous',
    fields: [...RANGE, ...ADJUST, POLARITY, MODULATION, ...FORMAT, showValue,
      ...group('Knob', [sel('indicator', 'Pointer', 'line', ['line', 'dot', 'none']), bool('arc', 'Value arc', true), num('sweep', 'Rotation sweep (degrees)', 270, 90, 330), num('scaleMarks', 'Scale marks', 11, 0, 41, { integer: true })], 'appearance')],
  },
  dial: {
    label: 'Dial', category: 'CONTROLS', size: [112, 138], bind: 'continuous',
    fields: [...RANGE, ...ADJUST, POLARITY, MODULATION, ...FORMAT, showValue,
      ...group('Calibration', [num('majorTicks', 'Numbered divisions', 5, 2, 13, { integer: true }), num('minorTicks', 'Marks between numbers', 4, 0, 9, { integer: true }), num('sweep', 'Rotation sweep (degrees)', 270, 90, 330), area('scaleLabels', 'Custom scale labels', '', { max: 160, help: 'Comma separated, evenly spaced. Blank prints numbers.' })], 'appearance')],
  },
  encoder: {
    label: 'Rotary encoder', category: 'CONTROLS', size: [112, 138], bind: 'selectable',
    fields: [
      ...group('Range', [RANGE[0], RANGE[1], RANGE[2], RANGE[3]]),
      ...group('Encoder', [
        num('stepsPerTurn', 'Detents per turn', 24, 4, 100, { integer: true }),
        auto('increment', 'Change per detent', { min: 0, help: 'Blank moves 1% of the range, or one whole step.' }),
        num('acceleration', 'Fast-turn acceleration', 1, 0, 4),
        bool('wrap', 'Wrap past the ends', false),
        sel('pushAction', 'Push (click without turning)', 'none', [['none', 'Nothing'], ['reset', 'Restore default'], ['toggle', 'Jump between minimum and maximum']]),
        bool('invert', 'Reverse direction', false),
        num('sensitivity', 'Sensitivity', 1, 0.25, 4),
        bool('wheel', 'Mouse wheel adjusts', true),
      ]),
      MODULATION, ...FORMAT, showValue,
      ...group('Encoder', [bool('ledRing', 'Position ring', true)], 'appearance'),
    ],
  },
  slider: {
    label: 'Slider', category: 'CONTROLS', size: [74, 148], bind: 'continuous',
    fields: [
      orientation('horizontal', { fresh: 'vertical', group: 'Fader' }),
      ...RANGE,
      ...group('Interaction', [
        sel('trackClick', 'Pressing the track', 'jump', [['jump', 'Jumps to the pointer'], ['relative', 'Moves only when dragged']]),
        num('sensitivity', 'Drag sensitivity (relative mode)', 1, 0.25, 4, { showIf: (c) => c.trackClick === 'relative' }),
        bool('invert', 'Reverse direction', false),
        bool('springReturn', 'Spring back to default on release', false),
        bool('wheel', 'Mouse wheel adjusts', true),
        bool('resetOnDouble', 'Double-click restores default', true),
        num('detentCount', 'Detent positions (0 = smooth)', 0, 0, 64, { integer: true }),
        bool('centerDetent', 'Centre detent', false),
      ]),
      MODULATION, ...FORMAT, showValue,
      ...group('Fader', [sel('handle', 'Cap style', 'fader', [['fader', 'Fader cap'], ['round', 'Round'], ['line', 'Thin line']]), sel('fillFrom', 'Track fill', 'min', [['min', 'From minimum'], ['center', 'From centre'], ['none', 'No fill']]), num('scaleMarks', 'Scale marks', 0, 0, 41, { integer: true, fresh: 11 })], 'appearance'),
    ],
  },
  dropdown: {
    label: 'Dropdown', category: 'CONTROLS', size: [170, 54], bind: 'selectable',
    fields: [
      ...group('Selector', [
        sel('selectorStyle', 'Presented as', 'menu', [['menu', 'Drop-down menu'], ['segmented', 'Button row'], ['stepper', 'Previous / next']]),
        area('optionList', 'Choices', '', { help: 'One “value=Name” per line. Needed for numeric parameters; optional renaming for switched ones.' }),
        bool('wrap', 'Previous / next wraps round', true, { showIf: (c) => c.selectorStyle === 'stepper' }),
        auto('defaultValue', 'Default value'),
      ]),
    ],
  },
  button: {
    label: 'Button', category: 'CONTROLS', size: [140, 54], bind: 'selectable',
    fields: [
      ...group('Action', [
        sel('action', 'Pressing it', 'none', [['none', 'Lamp only (no engine action)'], ['parameter', 'Changes a parameter'], ['note', 'Plays a note'], ['reset', 'Restores a module’s defaults'], ['panic', 'Stops all notes']]),
        sel('mode', 'Behaviour', 'toggle', [['momentary', 'Momentary (on while held)'], ['toggle', 'Latching toggle'], ['trigger', 'Pulse'], ['set', 'Selects one value (radio)'], ['cycle', 'Steps through values']], { showIf: (c) => ['none', 'parameter'].includes(c.action) }),
        auto('onValue', 'On / selected value', { showIf: (c) => c.action === 'parameter' && c.mode !== 'cycle', help: 'Blank uses the maximum.' }),
        auto('offValue', 'Off value', { showIf: (c) => c.action === 'parameter' && ['momentary', 'toggle', 'trigger'].includes(c.mode), help: 'Blank uses the minimum.' }),
        auto('cycleStep', 'Step amount', { min: 0, showIf: (c) => c.mode === 'cycle' }),
        num('pulseMs', 'Pulse length (ms)', 120, 10, 4000, { showIf: (c) => c.mode === 'trigger' }),
        bool('defaultOn', 'On by default (lamp only)', false, { showIf: (c) => c.action === 'none' }),
        num('note', 'Note (MIDI)', 60, 0, 127, { integer: true, showIf: (c) => c.action === 'note' }),
        num('velocity', 'Velocity', 0.9, 0.05, 1, { showIf: (c) => c.action === 'note' }),
      ]),
      { ...channel, showIf: (c) => c.action === 'note' },
      { ...noteTarget, showIf: (c) => c.action === 'note' },
      ...group('Button', [text('labelOff', 'Label when off', ''), text('labelOn', 'Label when on', ''), color('colorOn', 'Lit colour'), bool('lamp', 'Status lamp', true, { tab: 'appearance' })]),
    ],
  },
  switch: {
    label: 'Toggle switch', category: 'CONTROLS', size: [110, 68], bind: 'selectable',
    fields: [
      ...group('Positions', [
        sel('positions', 'Number of positions', '2', [['2', 'Two'], ['3', 'Three']]),
        text('label0', 'Position 1 label', 'OFF', { max: 12 }),
        text('label1', 'Position 2 label', 'ON', { max: 12 }),
        text('label2', 'Position 3 label', 'III', { max: 12, showIf: (c) => c.positions === '3' }),
        auto('value0', 'Position 1 value', { help: 'Blank spreads positions from minimum to maximum.' }),
        auto('value1', 'Position 2 value'),
        auto('value2', 'Position 3 value', { showIf: (c) => c.positions === '3' }),
        num('defaultPosition', 'Default position', 1, 1, 3, { integer: true }),
        bool('springReturn', 'Momentary (springs back to position 1)', false),
      ]),
      ...group('Switch', [sel('switchStyle', 'Style', 'slide', [['slide', 'Slide'], ['rocker', 'Rocker'], ['lever', 'Lever']]), orientation('horizontal'), color('colorOn', 'Lit colour')], 'appearance'),
    ],
  },
  drawbars: {
    label: 'Nine drawbars', category: 'CONTROLS', size: [270, 160], bind: 'drawbars',
    fields: [
      ...group('Drawbars', [
        bool('snap', 'Click to the nine stops (0–8)', true),
        sel('direction', 'Pull direction', 'up', [['down', 'Down for louder (organ)'], ['up', 'Up for louder']], { fresh: 'down' }),
        text('registration', 'Default registration', '888000000', { max: 11 }),
        area('registrations', 'Registration buttons', '', { help: 'One “NAME 888000000” per line.' }),
        bool('wheel', 'Mouse wheel adjusts', true),
      ]),
      ...group('Drawbars', [sel('scheme', 'Cap colours', 'accent', [['organ', 'Organ brown / white / black'], ['accent', 'Accent']], { fresh: 'organ' }), bool('showFootage', 'Footage labels', true), bool('showNumbers', 'Position numbers', true)], 'appearance'),
    ],
  },
  meter: {
    label: 'Level meter', category: 'DISPLAYS', size: [118, 92], bind: 'continuous',
    fields: [
      ...group('Source', [
        sel('sourceType', 'Measures', 'parameter', [['master', 'Master output level'], ['signal', 'A module output level'], ['parameter', 'A parameter value'], ['velocity', 'Last note velocity']], { fresh: 'master', tab: 'data' }),
        signal('signal', 'Module output', { showIf: (c) => c.sourceType === 'signal' }),
        sel('scale', 'Level scale', 'db', [['db', 'Decibels'], ['linear', 'Linear']], { showIf: (c) => c.sourceType !== 'parameter' }),
        num('floorDb', 'Bottom of scale (dB)', -48, -90, -6, { showIf: (c) => c.sourceType !== 'parameter' && c.scale === 'db' }),
        { ...RANGE[0], showIf: (c) => c.sourceType === 'parameter' },
        { ...RANGE[1], showIf: (c) => c.sourceType === 'parameter' },
      ]),
      ...group('Ballistics', [
        num('attackMs', 'Rise time (ms)', 5, 0, 1000),
        num('releaseMs', 'Fall time (ms)', 250, 0, 4000),
        bool('peakHold', 'Peak marker', false, { fresh: true }),
        num('holdMs', 'Peak hold (ms)', 900, 100, 10000, { showIf: (c) => c.peakHold }),
      ]),
      ...FORMAT, { ...showValue },
      ...group('Meter', [
        sel('meterStyle', 'Style', 'bar', [['bar', 'Continuous bar'], ['segmented', 'LED segments'], ['needle', 'Needle gauge']]),
        orientation('horizontal'),
        num('segments', 'Segments', 16, 4, 40, { integer: true, showIf: (c) => c.meterStyle === 'segmented' }),
        num('warnAt', 'Warning zone starts (%)', 70, 0, 100),
        num('dangerAt', 'Danger zone starts (%)', 90, 0, 100),
        color('colorLow', 'Normal colour'), color('colorMid', 'Warning colour'), color('colorHigh', 'Danger colour'),
        bool('showScale', 'Scale marks', false),
      ], 'appearance'),
    ],
  },
  led: {
    label: 'LED indicator', category: 'DISPLAYS', size: [120, 42], bind: 'selectable',
    fields: [
      ...group('Lights when', [
        sel('sourceType', 'Source', 'power', [['power', 'Audio is powered'], ['parameter', 'A parameter meets a condition'], ['signal', 'A module output is active'], ['notes', 'Notes are playing'], ['control', 'A panel control is on'], ['on', 'Always'], ['off', 'Never']], { tab: 'data' }),
        signal('signal', 'Module output', { showIf: (c) => c.sourceType === 'signal' }),
        field('controlRef', 'controlId', 'Panel control', '', { tab: 'data', showIf: (c) => c.sourceType === 'control' }),
        sel('condition', 'Condition', 'above', [['above', 'At or above'], ['below', 'Below'], ['between', 'Between'], ['equals', 'Equals']], { showIf: (c) => ['parameter', 'signal', 'control'].includes(c.sourceType) }),
        num('threshold', 'Threshold', 0.5, -1e6, 1e6, { showIf: (c) => ['parameter', 'signal', 'control'].includes(c.sourceType) }),
        num('thresholdHigh', 'Upper threshold', 1, -1e6, 1e6, { showIf: (c) => c.condition === 'between' }),
        bool('invert', 'Invert', false),
        num('holdMs', 'Keep lit for at least (ms)', 60, 0, 5000),
      ]),
      ...group('Light', [
        sel('blink', 'While lit', 'none', [['none', 'Steady'], ['blink', 'Blink'], ['pulse', 'Breathe']]),
        num('blinkHz', 'Blink rate (Hz)', 2, 0.25, 12, { showIf: (c) => c.blink !== 'none' }),
        area('states', 'Extra colour states', '', { help: 'One “threshold #rrggbb LABEL” per line, e.g. “0.8 #ff5544 HOT”.' }),
        text('labelOn', 'Text when lit', ''), text('labelOff', 'Text when dark', ''),
      ]),
      ...group('Light', [color('colorOn', 'Lit colour'), num('brightness', 'Brightness', 1, 0.2, 1), num('offLevel', 'Unlit glow', 0.15, 0, 0.6), sel('shape', 'Shape', 'round', ['round', 'square', 'bar']), num('ledSize', 'Size (px)', 13, 6, 64)], 'appearance'),
    ],
  },
  screen: { label: 'LCD screen', category: 'DISPLAYS', size: [220, 76], bind: 'selectable', fields: displayFields(false) },
  oled: { label: 'OLED display', category: 'DISPLAYS', size: [180, 96], bind: 'selectable', fields: displayFields(true) },
  pad: {
    label: 'Performance pad', category: 'PERFORMANCE', size: [92, 92], bind: 'none',
    fields: [
      ...group('Pad', [
        sel('padMode', 'Behaviour', 'momentary', [['momentary', 'Plays while held'], ['latch', 'Tap on, tap off'], ['repeat', 'Note repeat while held'], ['chord', 'Chord while held']]),
        sel('velocityMode', 'Velocity', 'fixed', [['fixed', 'Fixed'], ['position', 'By strike height (higher = harder)']]),
        num('velocity', 'Fixed velocity', 0.9, 0.05, 1, { showIf: (c) => c.velocityMode === 'fixed' }),
        num('tempo', 'Repeat tempo (BPM)', 120, 40, 240, { showIf: (c) => c.padMode === 'repeat' }),
        sel('division', 'Repeat rate', '1/16', ['1/4', '1/8', '1/16', '1/32'], { showIf: (c) => c.padMode === 'repeat' }),
        text('chord', 'Chord intervals (semitones)', '0, 4, 7', { showIf: (c) => c.padMode === 'chord' }),
        num('chokeGroup', 'Choke group (0 = none)', 0, 0, 8, { integer: true, help: 'Striking a pad silences the others in its group.' }),
      ]),
      ...group('Notes', [num('note', 'Note (MIDI)', 60, 0, 127, { integer: true }), channel, noteTarget]),
      ...group('Pad', [color('colorOn', 'Struck colour'), bool('showNote', 'Show note name', false, { fresh: true, tab: 'appearance' })]),
    ],
  },
  keyboard: {
    label: 'Keyboard', category: 'PERFORMANCE', size: [520, 150], bind: 'none',
    fields: [
      ...group('Range', [num('startNote', 'Lowest C (MIDI)', 48, 0, 108, { integer: true }), num('octaves', 'Octaves', 2, 1, 5, { integer: true }), num('transpose', 'Transpose (semitones)', 0, -24, 24, { integer: true })]),
      ...group('Playing', [
        sel('velocityMode', 'Velocity', 'fixed', [['fixed', 'Fixed'], ['position', 'By key position (lower = harder)']], { fresh: 'position' }),
        num('velocity', 'Fixed velocity', 0.86, 0.05, 1, { showIf: (c) => c.velocityMode === 'fixed' }),
        bool('glissando', 'Drag across keys', true),
        bool('hold', 'Hold (tap on, tap off)', false),
      ]),
      channel, noteTarget,
      ...group('Keybed', [sel('noteLabels', 'Key labels', 'c', [['c', 'C keys'], ['all', 'All white keys'], ['none', 'None']]), bool('highlight', 'Light keys played elsewhere', true), color('colorOn', 'Pressed colour')], 'appearance'),
    ],
  },
  pitchwheel: {
    label: 'Pitch wheel', category: 'PERFORMANCE', size: [92, 172], bind: 'none',
    fields: group('Wheel', [
      num('bendRange', 'Bend range (± semitones)', 2, 0.1, 2),
      bool('springReturn', 'Spring back to centre', true),
      num('returnMs', 'Return time (ms)', 90, 0, 1000, { showIf: (c) => c.springReturn }),
      bool('invert', 'Reverse direction', false),
    ]),
  },
  modwheel: {
    label: 'Mod wheel', category: 'PERFORMANCE', size: [92, 172], bind: 'continuous',
    fields: [
      ...group('Wheel', [bool('springReturn', 'Spring back on release', false), bool('invert', 'Reverse direction', false), bool('wheel', 'Mouse wheel adjusts', true)]),
      ...group('Parameter range (when bound)', [RANGE[0], RANGE[1], RANGE[3], RANGE[4]]),
      ...FORMAT, { ...showValue, default: 'never' },
    ],
  },
  label: {
    label: 'Text label', category: 'LAYOUT', size: [170, 42], bind: 'none',
    fields: [
      area('text', 'Text', '', { group: 'Text', fresh: 'TEXT LABEL', help: 'Tokens: {patch} {note} {c:CONTROL LABEL} {moduleId.param}' }),
      ...group('Typography', [sel('align', 'Alignment', 'center', ['left', 'center', 'right']), sel('typeface', 'Typeface', 'body', [['body', 'Panel sans'], ['mono', 'Monospace'], ['serif', 'Serif']]), sel('weight', 'Weight', '600', [['400', 'Regular'], ['600', 'Semibold'], ['800', 'Heavy']]), num('letterSpacing', 'Letter spacing (px)', 0, 0, 12), bool('uppercase', 'Upper case', false), bool('framed', 'Framed badge', false)], 'appearance'),
    ],
  },
  section: {
    label: 'Section divider', category: 'LAYOUT', size: [220, 36], bind: 'none',
    fields: [
      area('text', 'Heading', '', { group: 'Text', max: 60, fresh: 'SECTION DIVIDER' }),
      ...group('Divider', [sel('sectionStyle', 'Style', 'line', [['line', 'Single line'], ['double', 'Double line'], ['box', 'Box around a group']]), sel('align', 'Heading position', 'center', ['left', 'center', 'right']), num('lineWidth', 'Line weight (px)', 1, 1, 6), orientation('horizontal')], 'appearance'),
    ],
  },
  module: {
    label: 'Module bay', category: 'MODULES', size: [190, 88], bind: 'module',
    fields: group('Bay', [
      sel('view', 'Shows', 'identity', [['identity', 'Module name'], ['parameters', 'Live parameter strip'], ['sequencer', 'Step sequencer editor']]),
      field('moduleParams', 'moduleParams', 'Parameters in the strip', [], { tab: 'data', max: 8, showIf: (c) => c.view === 'parameters' }),
      bool('openOnDouble', 'Double-click opens it in Engine View', true),
    ]),
  },
};

/** Properties every component has. */
export const UNIVERSAL_FIELDS = [
  bool('showTitle', 'Show label', true, { tab: 'layout' }),
  sel('titlePosition', 'Label position', 'top', ['top', 'bottom'], { tab: 'layout', showIf: (c) => c.showTitle }),
  text('hint', 'Tooltip', '', { tab: 'layout', max: 120 }),
];

export const COMPONENT_TYPES = Object.keys(COMPONENT_DEFS);
export const fieldsFor = (type) => [...UNIVERSAL_FIELDS, ...(COMPONENT_DEFS[type]?.fields || [])];
export const supportsBinding = (type) => !['none'].includes(COMPONENT_DEFS[type]?.bind || 'none');

export function sanitizeField(definition, raw) {
  const fallback = Array.isArray(definition.default) ? [...definition.default] : definition.default;
  if (raw === undefined) return fallback;
  if (definition.kind === 'bool') return Boolean(raw);
  if (definition.kind === 'number') {
    if (raw === null || raw === '') return fallback;
    if (!Number.isFinite(Number(raw))) return fallback;
    const value = clampNumber(raw, definition.min, definition.max);
    return definition.integer ? Math.round(value) : value;
  }
  if (definition.kind === 'select') return definition.options.some(([value]) => value === String(raw)) ? String(raw) : fallback;
  if (definition.kind === 'color') return /^#[0-9a-f]{6}$/i.test(String(raw)) ? String(raw) : '';
  if (definition.kind === 'paramList' || definition.kind === 'moduleParams') {
    return Array.isArray(raw) ? [...new Set(raw.filter((item) => typeof item === 'string' && /^[\w.-]{1,80}$/.test(item)))].slice(0, definition.max) : [];
  }
  return String(raw ?? '').slice(0, ['signal', 'noteTarget', 'controlRef'].includes(definition.kind) ? 80 : definition.max);
}

/** Type-specific and universal properties of `raw`, validated and defaulted. */
export function sanitizeProps(type, raw = {}) {
  const output = {};
  fieldsFor(type).forEach((definition) => { output[definition.key] = sanitizeField(definition, raw[definition.key]); });
  // Older saves described a bound button by its binding alone ("toggle").
  if (type === 'button' && (raw.action === 'toggle' || (raw.action === undefined && raw.bind?.paramKey))) {
    output.action = 'parameter';
  }
  if (type === 'keyboard') {
    output.startNote = clampNumber(Math.round(output.startNote / 12) * 12, 0, 12 * Math.floor((127 - 12 * output.octaves) / 12));
  }
  if (type === 'drawbars') {
    const bars = Array.isArray(raw.bars) ? raw.bars : null;
    output.bars = Array.from({ length: 9 }, (_, index) => clampNumber(bars?.[index] ?? raw.value ?? 0, 0, 1));
  }
  return output;
}

/** Properties of a newly inserted component of `type`. */
export function freshProps(type) {
  const output = sanitizeProps(type, {});
  fieldsFor(type).forEach((definition) => { if (definition.fresh !== undefined) output[definition.key] = definition.fresh; });
  if (type === 'label' || type === 'section') output.showTitle = false;
  if (type === 'slider') output.orientation = 'vertical';
  return output;
}

/** Whether a parameter can be driven by a component type. */
export function parameterFits(type, parameter) {
  const kind = COMPONENT_DEFS[type]?.bind;
  const numeric = Number.isFinite(Number(parameter?.min)) && Number(parameter?.max) > Number(parameter?.min);
  if (!numeric) return false;
  if (kind === 'continuous') return !parameter.options;
  return kind === 'selectable';
}

export const supportsMacro = (type) => ['knob', 'dial', 'slider', 'encoder', 'modwheel'].includes(type);
