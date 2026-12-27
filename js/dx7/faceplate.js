/**
 * faceplate.js - the DX7 front panel as data and artwork.
 *
 * All coordinates are in one design space measured from a straight-on photo of
 * the instrument: VIEW is the visible chassis, and the page positions every
 * control as a percentage of it, so the whole panel scales as one piece.
 */
import { ALGORITHMS } from '../data/dx7Algorithms.js';

export const VIEW = { x: 6, y: 12, w: 1546, h: 493 };

/** CSS position (percent of the chassis) for a design-space rectangle. */
export const place = (node, x, y, w, h) => {
  node.style.left = `${((x - VIEW.x) / VIEW.w) * 100}%`;
  node.style.top = `${((y - VIEW.y) / VIEW.h) * 100}%`;
  node.style.width = `${(w / VIEW.w) * 100}%`;
  node.style.height = `${(h / VIEW.h) * 100}%`;
  return node;
};

/* ------------------------------------------------------------------ buttons */

const rowX = (i) => (i < 8 ? 746.7 + i * 32.45 : 1011.3 + (i - 8) * 31.95);
/** The 32 numbered membrane switches: position and the small character printed on each. */
export const NUMBERED = Array.from({ length: 32 }, (_, i) => ({
  n: i + 1,
  char: '1234567890ABCDEFGHIJKLMNOPQRSTUV'[i],
  x: rowX(i % 16), y: i < 16 ? 155.5 : 208, w: 29.5, h: 13.5,
}));

/** The named switches left of the display. `legend` is printed on the key itself. */
export const NAMED = [
  { id: 'store', label: 'STORE', char: 'W', tone: 'red', x: 376.7, y: 154.5, w: 29.5, h: 13 },
  { id: 'protInt', label: 'MEMORY PROTECT INTERNAL', char: 'X', tone: 'teal', x: 409.3, y: 154.5, w: 29.5, h: 13 },
  { id: 'protCart', label: 'MEMORY PROTECT CARTRIDGE', char: 'Y', tone: 'teal', x: 441.6, y: 154.5, w: 29.5, h: 13 },
  { id: 'opSelect', label: 'OPERATOR SELECT', char: 'Z', tone: 'violet', x: 474, y: 154.5, w: 29.5, h: 13 },
  { id: 'edit', label: 'EDIT / COMPARE', legend: 'CHARACTER', tone: 'violet', x: 376.7, y: 207.3, w: 29.5, h: 13 },
  { id: 'memInt', label: 'MEMORY SELECT INTERNAL', char: '-', tone: 'teal', x: 409.3, y: 207.3, w: 29.5, h: 13 },
  { id: 'memCart', label: 'MEMORY SELECT CARTRIDGE', char: '.', tone: 'teal', x: 441.6, y: 207.3, w: 29.5, h: 13 },
  { id: 'func', label: 'FUNCTION', legend: 'SPACE', tone: 'brown', x: 474, y: 207.3, w: 29.5, h: 13 },
  { id: 'no', label: 'NO / -1 / OFF', char: '◄', tone: 'teal', x: 258.7, y: 206.8, w: 29.5, h: 13 },
  { id: 'yes', label: 'YES / +1 / ON', char: '►', tone: 'teal', x: 291.2, y: 206.8, w: 29.5, h: 13 },
];

/* ------------------------------------------------------------- SVG helpers */

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
const text = (x, y, value, cls = 'w', extra = '') => `<text x="${x}" y="${y}" class="${cls}" ${extra}>${esc(value)}</text>`;
/**
 * A legend with a width budget. The page squeezes any that run over once the
 * font has loaded (see fitLegends), so neighbours never collide.
 */
const fit = (x, y, value, width, cls) => text(x, y, value, cls, `data-fit="${width}"`);
const line = (x1, y1, x2, y2, cls) => `<path class="${cls}" d="M${x1} ${y1}L${x2} ${y2}"/>`;

/* --------------------------------------------------------- algorithm chart */

// Operator placement per algorithm as [column, level], level 0 = carrier row.
const A = [[0, 0], [0, 1], [1, 0], [1, 1], [1, 2], [1, 3]];
const B = [[0, 0], [0, 1], [0, 2], [1, 0], [1, 1], [1, 2]];
const C = [[0, 0], [0, 1], [1, 0], [1, 1], [2, 0], [2, 1]];
const D = [[0, 0], [0, 1], [1, 0], [1, 1], [2, 1], [2, 2]];
const E = [[0, 0], [0, 1], [0, 2], [1.5, 0], [1, 1], [2, 1]];
const F = [[0, 0], [0, 1], [2, 0], [1, 1], [2, 1], [3, 1]];
const G = [[0, 0], [0, 1], [1.5, 0], [1.5, 1], [1, 2], [2, 2]];
const H = [[1, 0], [0, 1], [1, 1], [1, 2], [2, 1], [2, 2]];
const I = [[0, 0], [1, 0], [0.5, 1], [2.5, 0], [2, 1], [3, 1]];
const J = [[0, 0], [1, 0], [1, 1], [2.5, 0], [2, 1], [3, 1]];
export const ALG_LAYOUT = [
  A, A, B, B, C, C, D, D, D, E, E, F, F, G, G, H, H,
  [[1, 0], [0, 1], [1, 1], [2, 1], [2, 2], [2, 3]],
  [[0, 0], [0, 1], [0, 2], [1, 0], [2, 0], [1.5, 1]],
  I,
  [[0, 0], [1, 0], [0.5, 1], [2, 0], [3, 0], [2.5, 1]],
  [[0, 0], [0, 1], [1, 0], [2, 0], [3, 0], [2, 1]],
  [[0, 0], [1, 0], [1, 1], [2, 0], [3, 0], [2.5, 1]],
  [[0, 0], [1, 0], [2, 0], [3, 0], [4, 0], [3, 1]],
  [[0, 0], [1, 0], [2, 0], [3, 0], [4, 0], [3.5, 1]],
  J, J,
  [[0, 0], [0, 1], [1, 0], [1, 1], [1, 2], [2, 0]],
  [[0, 0], [1, 0], [2, 0], [2, 1], [3, 0], [3, 1]],
  [[0, 0], [1, 0], [2, 0], [2, 1], [2, 2], [3, 0]],
  [[0, 0], [1, 0], [2, 0], [3, 0], [4, 0], [4, 1]],
  [[0, 0], [1, 0], [2, 0], [3, 0], [4, 0], [5, 0]],
];

export const algColumns = (index) => Math.max(...ALG_LAYOUT[index].map(([c]) => c)) + 1;

/**
 * Geometry of one algorithm drawn with its baseline at (ox, oy):
 * operator boxes, modulation wires, the carrier bus and the feedback loop.
 * `loop` lets the printed chart show the hardware's multi-operator loops.
 */
export function algorithmShape(index, { ox, oy, cw, rh, size, loop = null }) {
  const alg = ALGORITHMS[index];
  const pos = ALG_LAYOUT[index].map(([c, r]) => ({ x: ox + c * cw, y: oy - r * rh - size }));
  const mid = (n) => pos[n - 1].x + size / 2;
  const wires = [];
  Object.entries(alg.mods).forEach(([target, mods]) => mods.forEach((m) => {
    const t = pos[target - 1];
    const from = pos[m - 1];
    const bend = t.y - (rh - size) / 2;
    wires.push(`M${mid(m)} ${from.y + size}V${bend}H${mid(Number(target))}V${t.y}`);
  }));
  const bus = oy + size * 0.55;
  alg.carriers.forEach((c) => wires.push(`M${mid(c)} ${oy}V${bus}`));
  const xs = alg.carriers.map(mid);
  if (xs.length > 1) wires.push(`M${Math.min(...xs)} ${bus}H${Math.max(...xs)}`);
  const [from, to] = loop || [alg.fbFrom ?? alg.fb, alg.fb];
  const right = Math.max(pos[from - 1].x, pos[to - 1].x) + size + size * 0.4;
  const top = pos[to - 1].y - size * 0.35;
  const low = pos[from - 1].y + size * 0.75;
  const feedback = `M${pos[from - 1].x + size} ${low}H${right}V${top}H${mid(to)}V${pos[to - 1].y}`;
  return { pos, wires: wires.join(''), feedback };
}

const HARDWARE_LOOPS = { 3: [4, 6], 5: [5, 6] }; // algorithms 4 and 6
export const CHART = (() => {
  const rows = [[0, 18, 74.5], [18, 32, 103]];
  const cells = [];
  rows.forEach(([a, b, oy]) => {
    const units = [];
    for (let i = a; i < b; i += 1) units.push(algColumns(i) + 0.55);
    const unit = 512 / units.reduce((s, u) => s + u, 0);
    let x = 755;
    for (let i = a; i < b; i += 1) {
      const w = units[i - a] * unit;
      cells.push({ n: i + 1, x, w, y: oy - 28.5, h: 31, oy, ox: x + unit * 0.3, unit });
      x += w;
    }
  });
  return cells;
})();

function chartArt() {
  let s = text(753, 42, 'ALGORITHM', 'w tiny');
  s += '<path class="rule" d="M752 45H1270V106H752ZM752 75.5H1270"/>';
  CHART.forEach(({ n, x, w, oy, ox, unit }) => {
    const size = Math.min(5.6, unit * 0.74);
    const shape = algorithmShape(n - 1, { ox, oy, cw: unit, rh: 6.6, size, loop: HARDWARE_LOOPS[n - 1] });
    s += `<path class="wire" d="${shape.wires}${shape.feedback}"/>`;
    shape.pos.forEach((p, i) => {
      s += `<rect class="opbox" x="${p.x}" y="${p.y}" width="${size}" height="${size}"/>`;
      s += text(p.x + size / 2, p.y + size - 1.1, i + 1, 'opnum', 'text-anchor="middle"');
    });
    s += text(x + w / 2, oy + 6.6, n, 'w micro', 'text-anchor="middle"');
  });
  return s;
}

/* -------------------------------------------------- envelope and KLS plots */

function diagrams() {
  let s = text(1273, 42, 'ENVELOPE GENERATOR (EG)', 'w micro');
  for (let i = 0; i <= 5; i += 1) s += line(1273 + i * 20, 45, 1273 + i * 20, 106, 'grid');
  for (let i = 0; i <= 4; i += 1) s += line(1273, 45 + i * 15.25, 1373, 45 + i * 15.25, 'grid');
  s += '<path class="curve" d="M1275 100L1283 96L1296 51L1309 78L1322 86H1337L1352 99L1372 101"/>';
  [['R1', 1280, 76], ['L1', 1299, 52], ['R2', 1307, 66], ['L2', 1311, 84], ['R3', 1322, 82], ['L3', 1335, 83], ['R4', 1348, 92], ['L4', 1361, 97]].forEach(([t, x, y]) => { s += text(x, y, t, 'w micro'); });
  s += text(1277, 104.5, 'KEY ON', 'w micro') + text(1335, 104.5, 'KEY OFF', 'w micro');
  s += text(1392, 37, 'KEYBOARD LEVEL SCALING', 'w micro');
  s += text(1390, 43, 'LEFT CURVE', 'w micro') + text(1423, 43, 'RIGHT CURVE', 'w micro');
  s += '<path class="rule" d="M1389 45H1451V100H1389ZM1420 45V104"/>';
  s += '<path class="curve" d="M1420 72L1391 47M1420 72Q1400 70 1391 47M1420 72L1391 97M1420 72Q1400 74 1391 97M1420 72L1449 47M1420 72Q1440 70 1449 47M1420 72L1449 97M1420 72Q1440 74 1449 97"/>';
  s += text(1393, 52, '+LIN', 'w micro') + text(1438, 52, '+EXP', 'w micro') + text(1393, 94, '-EXP', 'w micro') + text(1438, 94, '-LIN', 'w micro');
  s += text(1420, 110, 'BREAK POINT', 'w micro', 'text-anchor="middle"');
  return s;
}

/* ---------------------------------------------------------- printed legends */

function logo() {
  let s = '<text class="brand" x="97" y="105.5" textLength="70" lengthAdjust="spacingAndGlyphs">YAMAHA</text>';
  // The model name: heavy striped D and X, outlined 7.
  s += '<pattern id="dx7stripes" width="4" height="3" patternUnits="userSpaceOnUse"><rect width="4" height="2.1" fill="#d9d5cb"/></pattern>';
  s += '<path fill="url(#dx7stripes)" fill-rule="evenodd" d="M184 75H216C232 75 236 82 232 91C228 101 217 106 203 106H184ZM197 83V98H205C213 98 219 95 220 90C221 85 217 83 210 83ZM231 75H247L254 84L265 75H283L262 90L276 106H260L252 96L240 106H222L244 90Z"/>';
  s += '<path fill="none" stroke="#d9d5cb" stroke-width="1.3" d="M284 75H322L298 106H283L303 83H280Z"/>';
  s += text(327, 105, 'DIGITAL PROGRAMMABLE ALGORITHM SYNTHESIZER', 'w sub', 'textLength="123" lengthAdjust="spacingAndGlyphs"');
  return s;
}

const group = (x1, x2, y, title, cls) => text(x1, y - 1.5, title, cls) + line(x1, y, x2, y, `${cls}-rule`);

function editLegends() {
  const at = (n) => NUMBERED[n - 1].x;
  const end = (n) => NUMBERED[n - 1].x + 29.5;
  let s = '';
  // Upper row (violet: edit mode).
  s += group(at(1), end(6), 145, 'OPERATOR ON-OFF / EG COPY', 'v');
  for (let n = 1; n <= 6; n += 1) s += text(at(n) + 1, 152.5, n, 'v');
  s += fit(at(7), 152.5, 'ALGORITHM', 30, 'v') + fit(at(8), 152.5, 'FEEDBACK', 30, 'v');
  s += group(at(9), end(14), 145, 'LFO', 'v');
  ['WAVE', 'SPEED', 'DELAY', 'PMD', 'AMD', 'SYNC'].forEach((t, i) => { s += fit(at(9 + i), 152.5, t, 30, 'v'); });
  s += group(at(15), end(16), 145, 'MOD SENSITIVITY', 'v') + fit(at(15), 152.5, 'PITCH', 30, 'v') + fit(at(16), 152.5, 'AMPLITUDE', 30, 'v');
  // Lower row.
  s += group(at(17), end(20), 192, 'OSCILLATOR', 'v');
  [['MODE/', 'SYNC'], ['FREQUENCY', 'COARSE'], ['FREQUENCY', 'FINE'], ['', 'DETUNE']].forEach((t, i) => { s += fit(at(17 + i), 198.5, t[0], 30, 'v') + fit(at(17 + i), 204.5, t[1], 30, 'v'); });
  s += group(at(21), end(22), 192, 'EG', 'v') + fit(at(21), 204.5, 'RATE', 30, 'v') + fit(at(22), 204.5, 'LEVEL', 30, 'v');
  s += group(at(23), end(25), 192, 'KEYBOARD LEVEL SCALING', 'v');
  s += fit(at(23), 198.5, 'BREAK', 30, 'v') + fit(at(23), 204.5, 'POINT', 30, 'v') + fit(at(24), 204.5, 'CURVE', 30, 'v') + fit(at(25), 204.5, 'DEPTH', 30, 'v');
  ['KEYBOARD', 'RATE', 'SCALING'].forEach((t, i) => { s += fit(at(26), 192.5 + i * 6, t, 30, 'v'); });
  s += group(at(27), end(28), 192, 'OPERATOR', 'v');
  s += fit(at(27), 198.5, 'OUTPUT', 30, 'v') + fit(at(27), 204.5, 'LEVEL', 30, 'v') + fit(at(28), 198.5, 'KEY VELOCITY', 31, 'v') + fit(at(28), 204.5, 'SENSITIVITY', 30, 'v');
  s += group(at(29), end(30), 192, 'PITCH EG', 'v') + fit(at(29), 204.5, 'RATE', 30, 'v') + fit(at(30), 204.5, 'LEVEL', 30, 'v');
  s += fit(at(31), 198.5, 'KEY', 30, 'v') + fit(at(31), 204.5, 'TRANSPOSE', 30, 'v') + fit(at(32), 198.5, 'VOICE', 30, 'v') + fit(at(32), 204.5, 'NAME', 30, 'v');
  return s;
}

function functionLegends() {
  const at = (n) => NUMBERED[n - 1].x;
  const end = (n) => NUMBERED[n - 1].x + 29.5;
  const under = (n, t, y = 176) => fit(at(n), y, t, 30.5, 't');
  const span = (a, b, y, title) => text(at(a), y - 1.2, title, 't') + line(at(a) + title.length * 4 + 2, y - 2.5, end(b), y - 2.5, 't-rule');
  let s = under(1, 'MASTER') + under(1, 'TUNE ADJ', 182) + under(2, 'POLY/MONO');
  s += under(3, 'RANGE') + under(4, 'STEP') + span(3, 4, 182.5, 'PITCH BEND');
  s += under(5, 'MODE') + under(6, 'GLISSANDO') + under(7, 'TIME') + span(5, 7, 182.5, 'PORTAMENTO');
  s += under(8, 'MIDI') + under(9, 'EDIT RECALL') + under(10, 'VOICE INIT') + under(14, 'BATTERY') + under(14, 'CHECK', 182);
  s += under(15, 'SAVE') + under(16, 'LOAD') + span(15, 16, 182.5, 'CARTRIDGE');
  [['MODULATION WHEEL', 17], ['FOOT CONTROL', 21], ['BREATH CONTROL', 25], ['AFTER TOUCH', 29]].forEach(([title, first]) => {
    ['RANGE', 'PITCH', 'AMPLITUDE', 'EG BIAS'].forEach((t, i) => { s += under(first + i, t, 229); });
    s += span(first, first + 3, 235.5, title);
  });
  return s;
}

function leftLegends() {
  let s = text(137, 147, 'VOLUME') + text(213.5, 147, 'DATA ENTRY') + line(213.5, 149.5, 320, 149.5, 'w-rule');
  [[171, 'MAX', 'MIN'], [249, '', '']].forEach(([x, top, bottom]) => {
    for (let i = 0; i <= 15; i += 1) s += line(x, 163 + i * 3.1, x + 7, 163 + i * 3.1, 'tick');
    s += text(x + 9, 165, top, 'w tiny') + text(x + 9, 211, bottom, 'w tiny');
  });
  s += text(259, 203, 'NO') + text(292, 203, 'YES') + text(259, 228, 'OFF') + text(292, 228, 'ON');
  s += text(377, 151.5, 'STORE') + text(409.5, 144.5, 'MEMORY PROTECT') + line(409.5, 146, 471, 146, 'w-rule');
  s += fit(409.5, 151.5, 'INTERNAL', 29, 'w') + fit(441.6, 151.5, 'CARTRIDGE', 29.5, 'w');
  s += text(474, 145.5, 'OPERATOR') + text(474, 151.5, 'SELECT');
  s += text(377, 198, 'EDIT/') + text(377, 204.5, 'COMPARE') + text(409.5, 197.5, 'MEMORY SELECT') + line(409.5, 199, 471, 199, 'w-rule');
  s += fit(409.5, 204.5, 'INTERNAL', 29, 'w') + fit(441.6, 204.5, 'CARTRIDGE', 29.5, 'w') + fit(474, 204.5, 'FUNCTION', 30, 'w');
  s += '<rect x="409.5" y="222.5" width="61.6" height="5.6" fill="#e8e4d8"/>' + text(440, 227.2, 'PLAY', 'ink tiny', 'text-anchor="middle"');
  return s;
}

/** Everything printed on the chassis, as one scalable SVG. */
export function faceplateSVG() {
  const jacks = [['OUTPUT', 66], ['VOLUME', 112], ['MODULATION', 147], ['SUSTAIN', 188], ['PORTAMENTO', 222], ['IN', 320], ['OUT', 381], ['THRU', 442]]
    .map(([t, x]) => text(x, 19, t, 'dim micro')).join('');
  return `<svg class="dx7-print" viewBox="${VIEW.x} ${VIEW.y} ${VIEW.w} ${VIEW.h}" preserveAspectRatio="none" aria-hidden="true">${jacks}${logo()}${chartArt()}${diagrams()}${leftLegends()}${editLegends()}${functionLegends()}
    ${text(99.5, 331, 'PITCH', 'w tiny', 'text-anchor="middle"')}${text(114, 344, 'UP', 'w micro')}${text(106, 437, 'DOWN', 'w micro')}
    ${text(160, 331, 'MODULATION', 'w tiny', 'text-anchor="middle"')}${text(171, 344, 'MAX', 'w micro')}${text(170, 437, 'MIN', 'w micro')}
    <path class="wedge" d="M115 347L118 387H112ZM115 432L112 391H118ZM176 347H180L176.5 432H175.5Z"/></svg>`;
}

export function fitLegends(root) {
  root.querySelectorAll('.dx7-print [data-fit]').forEach((node) => {
    const width = Number(node.dataset.fit);
    node.removeAttribute('textLength');
    if (node.getComputedTextLength() <= width) return;
    node.setAttribute('textLength', width);
    node.setAttribute('lengthAdjust', 'spacingAndGlyphs');
  });
}
