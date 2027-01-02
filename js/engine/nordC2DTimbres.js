/** nordC2DTimbres.js - waveforms, registers, pipe ranks and room impulses for NordC2DEngine.js.
 *  Everything here is a synthesis model tuned by design, not sampled from hardware. */

/* ---- waveforms: sine-series amplitudes, harmonic 1 first ---------------------------------------------------- */
const series = (count, amplitude) => Array.from({ length: count }, (_, i) => amplitude(i + 1));
const saw = (count, tilt = 1) => series(count, (n) => 1 / n ** tilt);
const pulse = (count, duty) => series(count, (n) => Math.sin(Math.PI * n * duty) / n);

export const WAVES = {
  // Transistor combo organs: a filtered "flute" and a bright "reed" tap of the same divider.
  vxFlute: [1, 0.03, 0.11, 0.008, 0.035],
  vxReed: series(40, (n) => (n % 2 ? 1 : 0.45) / n),
  farfFlute: [1, 0.05, 0.13, 0.01, 0.035],
  farfString: pulse(48, 0.18),
  farfReed: pulse(40, 0.5),
  farfBrass: saw(48),
  // Pipes.
  principal: [1, 0.46, 0.29, 0.17, 0.1, 0.07, 0.04, 0.025, 0.015],
  gamba: [0.8, 0.9, 0.72, 0.56, 0.42, 0.3, 0.22, 0.16, 0.11, 0.08, 0.05, 0.035],
  gedackt: [1, 0.025, 0.2, 0.012, 0.055, 0.006, 0.018],
  rohr: [1, 0.06, 0.22, 0.03, 0.15, 0.012, 0.035],
  flute: [1, 0.13, 0.06, 0.018],
  spitz: [1, 0.32, 0.19, 0.09, 0.045, 0.02],
  trumpet: [0.7, 1, 0.9, 0.76, 0.6, 0.47, 0.36, 0.27, 0.2, 0.15, 0.11, 0.08, 0.055, 0.04],
  oboe: [0.45, 0.75, 1, 0.72, 0.48, 0.36, 0.22, 0.13, 0.08, 0.045],
  fagot: [0.85, 1, 0.72, 0.55, 0.42, 0.3, 0.21, 0.14, 0.09, 0.055],
};

const waveCache = new WeakMap();
export function periodicWave(ctx, name) {
  let cache = waveCache.get(ctx);
  if (!cache) waveCache.set(ctx, cache = new Map());
  if (!cache.has(name)) {
    const amplitudes = WAVES[name];
    const real = new Float32Array(amplitudes.length + 1);
    const imag = new Float32Array(amplitudes.length + 1);
    amplitudes.forEach((value, i) => { imag[i + 1] = value; });
    cache.set(name, ctx.createPeriodicWave(real, imag));
  }
  return cache.get(name);
}

/* ---- Farfisa: nine switched registers, each a divider wave through its own passive tone filter -------------- */
// filters: [type, frequency, Q (dB for low/highpass), peaking gain dB]
export const FARF_REGISTERS = [
  { ratio: 0.5, wave: 'farfFlute', level: 0.120, filters: [['lowpass', 900, -3]] }, // Bass 16
  { ratio: 0.5, wave: 'farfString', level: 0.075, filters: [['highpass', 140, -3], ['lowpass', 3600, 0]] }, // Strings 16
  { ratio: 1, wave: 'farfFlute', level: 0.098, filters: [['lowpass', 2600, -3]] }, // Flute 8
  { ratio: 1, wave: 'farfReed', level: 0.062, filters: [['highpass', 260, -3], ['peaking', 1150, 1.6, 9], ['lowpass', 3800, 0]] }, // Oboe 8
  { ratio: 1, wave: 'farfBrass', level: 0.064, filters: [['highpass', 300, -3], ['peaking', 1650, 1.4, 11], ['lowpass', 4600, 0]] }, // Trumpet 8
  { ratio: 1, wave: 'farfString', level: 0.070, filters: [['highpass', 420, -3], ['lowpass', 6800, -3]] }, // Strings 8
  { ratio: 2, wave: 'farfFlute', level: 0.080, filters: [['lowpass', 4200, -3]] }, // Flute 4
  { ratio: 2, wave: 'farfString', level: 0.058, filters: [['highpass', 900, -3], ['lowpass', 8200, -3]] }, // Strings 4
  { ratio: 3, wave: 'farfBrass', level: 0.045, filters: [['highpass', 1500, 0], ['peaking', 3600, 1, 6]] }, // Brilliance 2 2/3
];

/* ---- pipe ranks: Nord C2D stop order, Great 1-9, Swell 1-9, Pedal 1-3 --------------------------------------- */
export const PIPE_RANKS = [
  { name: 'Principal 8', ratio: 1, level: 0.066, wave: 'principal' },
  { name: 'Gamba 8', ratio: 1, level: 0.052, wave: 'gamba' },
  { name: 'Gedackt 8', ratio: 1, level: 0.060, wave: 'gedackt' },
  { name: 'Octava 4', ratio: 2, level: 0.052, wave: 'principal' },
  { name: 'Rohrflöte 4', ratio: 2, level: 0.050, wave: 'rohr' },
  { name: 'Qvinta 3', ratio: 3, level: 0.040, wave: 'principal' },
  { name: 'Octava 2', ratio: 4, level: 0.038, wave: 'principal' },
  { name: 'Mixtur III-IV', ratios: [4, 6, 8, 12], level: 0.022, wave: 'principal' },
  { name: 'Trumpet 8', ratio: 1, level: 0.044, wave: 'trumpet', reed: true },
  { name: 'Fugara 8', ratio: 1, level: 0.052, wave: 'gamba' },
  { name: 'Rohrflöte 8', ratio: 1, level: 0.057, wave: 'rohr' },
  { name: 'Principal 4', ratio: 2, level: 0.052, wave: 'principal' },
  { name: 'Spitzflöte 4', ratio: 2, level: 0.050, wave: 'spitz' },
  { name: 'Nasat 3', ratio: 3, level: 0.042, wave: 'flute' },
  { name: 'Flöte 2', ratio: 4, level: 0.042, wave: 'flute' },
  { name: 'Vox Celeste', ratio: 1, level: 0.038, wave: 'gamba', detunes: [0, 9] },
  { name: 'Scharf II-III', ratios: [6, 8, 12], level: 0.020, wave: 'principal' },
  { name: 'Oboe 8', ratio: 1, level: 0.040, wave: 'oboe', reed: true },
  { name: 'Subbass 16', ratio: 0.5, level: 0.085, wave: 'gedackt' },
  { name: 'Fagot 16', ratio: 0.5, level: 0.050, wave: 'fagot', reed: true },
  { name: 'Gedackt 8', ratio: 1, level: 0.054, wave: 'gedackt' },
];

/* ---- rooms --------------------------------------------------------------------------------------------------- */
// length in seconds, decay exponent, pre-delay in seconds, high-frequency damping (0 bright .. 1 dark)
export const REVERB_TYPES = {
  'Stage 1': [1.6, 2.6, 0.012, 0.55], 'Stage 2': [2.3, 2.8, 0.020, 0.45],
  'Room 1': [0.55, 2.4, 0.004, 0.6], 'Room 2': [0.9, 2.4, 0.008, 0.5],
  'Hall 1': [3.1, 3.0, 0.028, 0.6], 'Hall 2': [4.4, 3.2, 0.038, 0.65],
};
const EARLY_TAPS = [[0.0071, 0.5], [0.0113, -0.42], [0.0167, 0.36], [0.0229, -0.3], [0.0313, 0.24], [0.0409, -0.18]];

/** A stereo room: a few early reflections, then a diffuse tail that darkens as it decays. */
export function roomImpulse(ctx, type) {
  const [seconds, decay, preDelay, damping] = REVERB_TYPES[type] || REVERB_TYPES['Stage 1'];
  const rate = ctx.sampleRate;
  const length = Math.floor(rate * seconds);
  const buffer = ctx.createBuffer(2, length, rate);
  for (let channel = 0; channel < 2; channel += 1) {
    const data = buffer.getChannelData(channel);
    let seed = 7919 + channel * 104729;
    const noise = () => { seed = (seed * 48271) % 2147483647; return (seed / 2147483647) * 2 - 1; };
    const start = Math.floor(rate * preDelay);
    const build = rate * 0.018;
    let low = 0;
    for (let i = start; i < length; i += 1) {
      const t = (i - start) / Math.max(1, length - start);
      // One-pole lowpass whose corner falls over the tail.
      const coefficient = 1 - damping * Math.min(0.96, 0.35 + t * 1.4);
      low += coefficient * (noise() - low);
      data[i] = low * (1 - t) ** decay * Math.min(1, (i - start) / build) * 0.6;
    }
    EARLY_TAPS.forEach(([time, level], tap) => {
      const i = start + Math.floor(rate * time * (channel ? 1.13 : 1) * Math.min(1.6, 0.6 + seconds / 3));
      if (i < length) data[i] += level * (tap % 2 === channel ? 1 : 0.6);
    });
  }
  return buffer;
}
