import { MidiManager } from '../engine/MidiManager.js';

/**
 * Shared exchange between every Overture emulator and the Community library.
 * Community records are validated again by the receiving emulator before use.
 */
export const COMMUNITY_INSTRUMENT_IMPORT_KEY = 'overture.community.instrument-import';
const IMPORT_KEY = COMMUNITY_INSTRUMENT_IMPORT_KEY;
export const COMMUNITY_PREVIEW_MAX_DURATION_MS = 10_000;
const DRAFT_KEY = 'overture.community.instrument-draft';
const SOURCE_KEY = 'overture.community.source-item';
export const COMMUNITY_PRESET_SELECTION_KEY = '__overturePresetSelection';

function getSessionStorage() {
  try { return typeof window !== 'undefined' ? window.sessionStorage : null; }
  catch { return null; }
}
function cloneJson(value) { return JSON.parse(JSON.stringify(value)); }

function normalizePresetSelection(selection) {
  if (!selection || typeof selection !== 'object' || Array.isArray(selection)) return null;
  const kind = selection.kind === 'factory' || selection.kind === 'user' ? selection.kind : null;
  const name = typeof selection.name === 'string' ? selection.name.slice(0, 80) : '';
  if (!kind || !name) return null;
  const result = { kind, name };
  if (selection.value !== undefined && selection.value !== null) result.value = String(selection.value).slice(0, 100);
  if (selection.index !== undefined && Number.isInteger(Number(selection.index))) result.index = Number(selection.index);
  if (typeof selection.id === 'string' && selection.id) result.id = selection.id.slice(0, 100);
  return result;
}

export function readCommunityPresetMetadata(data) {
  try { return normalizePresetSelection(data?.[COMMUNITY_PRESET_SELECTION_KEY]); }
  catch { return null; }
}
export function stripCommunityPresetMetadata(data) {
  const copy = cloneJson(data);
  if (copy && typeof copy === 'object' && !Array.isArray(copy)) delete copy[COMMUNITY_PRESET_SELECTION_KEY];
  return copy;
}

/**
 * Transpose is a performance control, not part of a shareable instrument patch.
 * Walk nested patch objects so legacy Prophet-10 globals and layered instruments
 * are normalized in the same way as patches with root-level transpose settings.
 */
export function stripCommunityInstrumentTranspose(instrumentId, data) {
  const copy = stripCommunityPresetMetadata(data);
  if (typeof instrumentId !== 'string' || !instrumentId || !copy || typeof copy !== 'object') return copy;

  const excludedKeys = new Set(['transpose', 'transposeUp', 'transposeDown']);
  const visit = (value, depth = 0, parentKey = '') => {
    if (Array.isArray(value)) {
      value.forEach((item) => visit(item, depth, parentKey));
      return;
    }
    if (!value || typeof value !== 'object') return;
    Object.keys(value).forEach((key) => {
      const isObXaTimbreTranspose = instrumentId === 'ob-xa'
        && key === 'transpose'
        && (depth === 0 || (depth === 1 && parentKey === 'layerB'));
      const isSuper8LayerTranspose = instrumentId === 'udo-super-8'
        && key === 'transpose'
        && depth === 1
        && parentKey === 'layers';
      if (excludedKeys.has(key) && !isObXaTimbreTranspose && !isSuper8LayerTranspose) delete value[key];
      else visit(value[key], depth + 1, key);
    });
  };
  visit(copy);
  return copy;
}
export function attachCommunityPresetMetadata(data, selection) {
  const copy = stripCommunityPresetMetadata(data);
  const normalized = normalizePresetSelection(selection);
  if (normalized && copy && typeof copy === 'object' && !Array.isArray(copy)) copy[COMMUNITY_PRESET_SELECTION_KEY] = normalized;
  return copy;
}
function currentPresetSelection() {
  if (typeof document === 'undefined') return null;
  const selector = document.querySelector('[data-overture-preset-selector="true"]');
  try { return normalizePresetSelection(selector?.getCommunityPresetSelection?.()); }
  catch { return null; }
}
export function restoreCommunityPresetSelection(selection) {
  const normalized = normalizePresetSelection(selection);
  if (!normalized || typeof document === 'undefined') return false;
  const selector = document.querySelector('[data-overture-preset-selector="true"]');
  if (!selector) return false;
  try {
    if (typeof selector.restoreCommunityPresetSelection === 'function') return !!selector.restoreCommunityPresetSelection(normalized);
    const options = [...(selector.options || [])];
    const exact = normalized.value && options.find((option) => option.value === normalized.value);
    const named = options.find((option) => option.textContent.trim().endsWith(normalized.name));
    const match = exact || named;
    if (!match) return false;
    selector.value = match.value;
    return true;
  } catch { return false; }
}
export function setCommunitySource(source) {
  try {
    const storage = getSessionStorage();
    if (!storage) return false;
    if (!source) storage.removeItem(SOURCE_KEY);
    else storage.setItem(SOURCE_KEY, JSON.stringify(source));
    return true;
  } catch { return false; }
}
export function consumeCommunitySource(recordType, instrumentId = null) {
  try {
    const storage = getSessionStorage();
    if (!storage) return null;
    const raw = storage.getItem(SOURCE_KEY);
    if (!raw) return null;
    storage.removeItem(SOURCE_KEY);
    const source = JSON.parse(raw);
    if (!source || source.recordType !== recordType || (instrumentId && source.instrumentId !== instrumentId)) return null;
    return source;
  } catch {
    try { getSessionStorage()?.removeItem(SOURCE_KEY); } catch { /* storage unavailable */ }
    return null;
  }
}

function installCommunityPreviewRecorder({ instrumentId, getAudioOutput }) {
  const search = typeof window !== 'undefined' ? (window.location?.search || '') : '';
  const token = new URLSearchParams(search).get('communityPreviewRecording');
  if (!token) return null;

  const style = document.createElement('style');
  style.textContent = `
    .oi-community-recorder {
      --oi-rec-bg: rgba(14,18,26,.97);
      --oi-rec-border: rgba(196,147,255,.28);
      --oi-rec-ink: #edf1f7;
      --oi-rec-muted: #aab4c2;
      --oi-rec-soft: rgba(196,147,255,.09);
      position: fixed;
      z-index: 2147483000;
      top: 18px;
      right: 18px;
      width: min(410px, calc(100vw - 28px));
      padding: 0;
      overflow: hidden;
      border: 1px solid var(--oi-rec-border);
      border-radius: 13px;
      background: var(--oi-rec-bg);
      color: var(--oi-rec-ink);
      box-shadow: 0 18px 54px rgba(0,0,0,.46), inset 0 1px rgba(255,255,255,.045);
      font: 13px/1.5 'Inter Variable', Inter, system-ui, sans-serif;
      backdrop-filter: blur(18px);
      -webkit-backdrop-filter: blur(18px);
    }
    .oi-community-recorder__head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding: 13px 15px 11px;
      border-bottom: 1px solid rgba(255,255,255,.08);
      background: linear-gradient(135deg, rgba(196,147,255,.105), transparent 72%);
    }
    .oi-community-recorder__identity {
      display: flex;
      min-width: 0;
      align-items: center;
      gap: 10px;
    }
    .oi-community-recorder__identity img {
      width: 23px;
      height: 23px;
      flex: 0 0 23px;
      object-fit: contain;
    }
    .oi-community-recorder__identity > div {
      display: grid;
      min-width: 0;
      gap: 2px;
    }
    .oi-community-recorder__identity strong {
      color: #dec4ff;
      font: 650 9px/1.25 'Inter Variable', Inter, sans-serif;
      letter-spacing: .13em;
    }
    .oi-community-recorder__identity span {
      color: var(--oi-rec-muted);
      font: 600 9px/1.25 'DM Mono', monospace;
      letter-spacing: .065em;
    }
    .oi-community-recorder__limit {
      flex: 0 0 auto;
      padding: 5px 7px;
      border: 1px solid rgba(196,147,255,.22);
      border-radius: 5px;
      background: var(--oi-rec-soft);
      color: #d9c0f7;
      font: 600 8px/1 'DM Mono', monospace;
      letter-spacing: .07em;
      white-space: nowrap;
    }
    .oi-community-recorder__copy {
      margin: 0 !important;
      padding: 13px 15px 10px;
      color: var(--oi-rec-muted);
      font-size: 12px;
      line-height: 1.55;
    }
    .oi-community-recorder__status {
      display: flex;
      min-height: 34px;
      align-items: center;
      margin: 0 15px 13px !important;
      padding: 7px 9px;
      border: 1px solid rgba(196,147,255,.16);
      border-radius: 7px;
      background: var(--oi-rec-soft);
      color: #d9c0f7 !important;
      font-size: 11px !important;
      line-height: 1.35;
    }
    .oi-community-recorder__actions {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 8px;
      padding: 11px 15px 13px;
      border-top: 1px solid rgba(255,255,255,.075);
      background: rgba(0,0,0,.13);
    }
    .oi-community-recorder button {
      min-height: 32px;
      padding: 0 11px;
      border: 1px solid rgba(196,147,255,.24);
      border-radius: 6px;
      background: rgba(196,147,255,.08);
      color: #e8d8fb;
      font: 650 9px/1 'Inter Variable', Inter, sans-serif;
      letter-spacing: .075em;
      cursor: pointer;
      transition: background .16s ease, border-color .16s ease, color .16s ease, opacity .16s ease;
    }
    .oi-community-recorder button[data-record-start] {
      border-color: rgba(196,147,255,.7);
      background: linear-gradient(135deg, #e0caff, #bd91f0);
      color: #28153b;
      box-shadow: inset 0 1px rgba(255,255,255,.55), 0 3px 10px rgba(156,93,221,.18);
    }
    .oi-community-recorder button[data-record-start]:hover:not(:disabled) {
      background: linear-gradient(135deg, #ebdcff, #cba8f8);
    }
    .oi-community-recorder button[data-record-stop],
    .oi-community-recorder button.is-recording {
      border-color: rgba(255,112,112,.35);
      background: rgba(255,112,112,.08);
      color: #ffaaaa;
    }
    .oi-community-recorder button[data-record-return] {
      margin-left: auto;
      border-color: transparent;
      background: transparent;
      color: var(--oi-rec-muted);
    }
    .oi-community-recorder button:hover:not(:disabled) {
      border-color: rgba(196,147,255,.55);
      background: rgba(196,147,255,.15);
      color: #fff;
    }
    .oi-community-recorder button:focus-visible {
      outline: 2px solid #c493ff;
      outline-offset: 2px;
    }
    .oi-community-recorder button:disabled {
      opacity: .42;
      cursor: not-allowed;
    }
    html[data-theme="light"] .oi-community-recorder {
      --oi-rec-bg: rgba(250,252,255,.98);
      --oi-rec-border: rgba(116,59,184,.22);
      --oi-rec-ink: #1c2939;
      --oi-rec-muted: #596b80;
      --oi-rec-soft: rgba(116,59,184,.07);
      border-color: var(--oi-rec-border);
      box-shadow: 0 18px 48px rgba(45,60,81,.2), inset 0 1px rgba(255,255,255,.95);
    }
    html[data-theme="light"] .oi-community-recorder__head {
      border-bottom-color: rgba(43,59,78,.1);
      background: linear-gradient(135deg, rgba(116,59,184,.09), transparent 72%);
    }
    html[data-theme="light"] .oi-community-recorder__identity img { filter: brightness(0); }
    html[data-theme="light"] .oi-community-recorder__identity strong { color: #6930aa; }
    html[data-theme="light"] .oi-community-recorder__limit {
      border-color: rgba(116,59,184,.2);
      color: #6930aa;
    }
    html[data-theme="light"] .oi-community-recorder__status {
      border-color: rgba(116,59,184,.16);
      color: #6930aa !important;
    }
    html[data-theme="light"] .oi-community-recorder__actions {
      border-top-color: rgba(43,59,78,.1);
      background: rgba(230,235,243,.48);
    }
    html[data-theme="light"] .oi-community-recorder button {
      border-color: rgba(116,59,184,.22);
      background: rgba(116,59,184,.06);
      color: #54228f;
    }
    html[data-theme="light"] .oi-community-recorder button[data-record-start] {
      border-color: #b88cde;
      background: linear-gradient(135deg, #ead8ff, #cfb1f1);
      color: #39204f;
    }
    html[data-theme="light"] .oi-community-recorder button[data-record-stop],
    html[data-theme="light"] .oi-community-recorder button.is-recording {
      border-color: rgba(178,55,55,.26);
      background: rgba(178,55,55,.06);
      color: #a42f2f;
    }
    html[data-theme="light"] .oi-community-recorder button[data-record-return] {
      color: #596b80;
    }
    html[data-theme="light"] .oi-community-recorder button:hover:not(:disabled) {
      border-color: rgba(116,59,184,.42);
      background: rgba(116,59,184,.12);
      color: #54228f;
    }
    @media (max-width: 480px) {
      .oi-community-recorder { top: 10px; right: 10px; width: calc(100vw - 20px); }
      .oi-community-recorder__head { padding-inline: 12px; }
      .oi-community-recorder__copy { padding-inline: 12px; }
      .oi-community-recorder__status { margin-inline: 12px !important; }
      .oi-community-recorder__actions { padding-inline: 12px; }
      .oi-community-recorder button[data-record-return] { margin-left: 0; }
    }
    @media (prefers-reduced-motion: reduce) {
      .oi-community-recorder button { transition: none; }
    }
  `;
  document.head.appendChild(style);

  const panel = document.createElement('aside');
  panel.className = 'oi-community-recorder';
  panel.setAttribute('aria-label', 'Community preview recording');
  panel.innerHTML = `
    <div class="oi-community-recorder__head">
      <div class="oi-community-recorder__identity">
        <img src="/ui/Logos/OvertureLogo.png" alt="">
        <div>
          <strong>OVERTURE COMMUNITY</strong>
          <span>PATCH PREVIEW RECORDING</span>
        </div>
      </div>
      <span class="oi-community-recorder__limit">MAX 10 SEC</span>
    </div>
    <p class="oi-community-recorder__copy">Power on the instrument, then record yourself playing. This captures the instrument's audio output, not your microphone. You can record up to 10 seconds.</p>
    <p class="oi-community-recorder__status" role="status" aria-live="polite">Ready when the instrument is powered on.</p>
    <div class="oi-community-recorder__actions">
      <button type="button" data-record-start>START RECORDING</button>
      <button type="button" class="is-recording" data-record-stop disabled>STOP</button>
      <button type="button" data-record-return>RETURN TO COMMUNITY</button>
    </div>`;
  document.body.appendChild(panel);

  const status = panel.querySelector('.oi-community-recorder__status');
  const startButton = panel.querySelector('[data-record-start]');
  const stopButton = panel.querySelector('[data-record-stop]');
  const returnButton = panel.querySelector('[data-record-return]');
  let recorder = null;
  let source = null;
  let destination = null;
  let chunks = [];
  let startedAt = 0;
  let stopTimer = 0;
  let displayTimer = 0;

  const cleanup = () => {
    clearTimeout(stopTimer);
    clearInterval(displayTimer);
    if (source && destination) {
      try { source.disconnect(destination); } catch { /* the audio graph may already be closed */ }
    }
    destination?.stream?.getTracks?.().forEach((track) => track.stop());
    source = null;
    destination = null;
    recorder = null;
    startButton.disabled = false;
    stopButton.disabled = true;
  };

  const stop = () => {
    if (!recorder || recorder.state === 'inactive') return;
    clearTimeout(stopTimer);
    clearInterval(displayTimer);
    stopButton.disabled = true;
    status.textContent = 'Finishing recording…';
    recorder.stop();
  };

  startButton.addEventListener('click', async () => {
    if (recorder && recorder.state !== 'inactive') return;
    if (!window.MediaRecorder) {
      status.textContent = 'This browser does not support in-browser audio recording.';
      return;
    }
    try {
      source = getAudioOutput?.();
      const context = source?.context;
      if (!source || !context || typeof context.createMediaStreamDestination !== 'function') {
        throw new Error('Power on the instrument first, then start recording.');
      }
      if (context.state === 'suspended') await context.resume();
      if (context.state !== 'running') throw new Error('The instrument audio engine is not running. Press Power and try again.');

      destination = context.createMediaStreamDestination();
      source.connect(destination);
      const mimeTypes = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/webm', 'audio/ogg'];
      const mimeType = mimeTypes.find((type) => MediaRecorder.isTypeSupported?.(type));
      recorder = mimeType ? new MediaRecorder(destination.stream, { mimeType }) : new MediaRecorder(destination.stream);
      chunks = [];
      recorder.addEventListener('dataavailable', (event) => {
        if (event.data?.size) chunks.push(event.data);
      });
      recorder.addEventListener('error', () => {
        cleanup();
        status.textContent = 'Recording failed. Check that the instrument is powered on and try again.';
      }, { once: true });
      recorder.addEventListener('stop', () => {
        const blob = new Blob(chunks, { type: recorder?.mimeType || mimeType || 'audio/webm' });
        const actualMime = blob.type.split(';')[0] || 'audio/webm';
        cleanup();
        if (!blob.size) {
          status.textContent = 'No audio was captured. Play a few notes while recording and try again.';
          return;
        }
        if (!window.opener || window.opener.closed) {
          status.textContent = 'The Community publishing tab is no longer available. Reopen the recorder from the publishing form.';
          return;
        }
        window.opener.postMessage({
          type: 'overture-community-preview-recorded',
          token,
          instrumentId,
          blob,
          mimeType: actualMime,
        }, window.location.origin);
        status.textContent = 'Recording sent to Community. You can record another take or return to the publishing form.';
        chunks = [];
      }, { once: true });

      recorder.start(200);
      startedAt = Date.now();
      startButton.disabled = true;
      stopButton.disabled = false;
      status.textContent = 'Recording… 10.0s remaining';
      displayTimer = window.setInterval(() => {
        const remaining = Math.max(0, COMMUNITY_PREVIEW_MAX_DURATION_MS - (Date.now() - startedAt));
        status.textContent = `Recording… ${(remaining / 1000).toFixed(1)}s remaining`;
        if (remaining <= 0) stop();
      }, 100);
      stopTimer = window.setTimeout(stop, COMMUNITY_PREVIEW_MAX_DURATION_MS);
    } catch (error) {
      cleanup();
      status.textContent = error?.message || 'Could not start recording.';
    }
  });

  stopButton.addEventListener('click', stop);
  returnButton.addEventListener('click', () => {
    if (recorder && recorder.state !== 'inactive') stop();
    window.close();
  });
  window.addEventListener('pagehide', cleanup, { once: true });
  return panel;
}


const EMULATOR_TOPBAR_INFO = {
  'sub-37': {
    title: 'MOOG SUB 37',
    detail: '37-KEY MONOPHONIC ANALOG SYNTHESIZER',
    help: {
      summary: 'The Sub 37 is a two-oscillator synth with a ladder filter, two modulation busses, an arpeggiator and a 64-step sequencer. DUO MODE, in the output section, lets it sound two notes at once.',
      sections: [
        ['Play notes', 'Power on the instrument first; browsers do not allow sound until you do. Use the on-screen keyboard, a MIDI keyboard or your computer keyboard. Computer keys A W S E D F T G Y H U J K O L P ; \' play notes and - / = shift their octave. Tab bends up, Left Shift bends down, and the Up and Down arrows move the mod wheel. KB OCT - and + also shift the octave.'],
        ['Shape the sound', 'Set the oscillators and mixer, then the ladder filter and its slope, and the filter and amplifier envelopes (delay, attack, hold, decay, sustain, release, with optional LOOP). Each MOD bus sends a source to a destination by a set amount. Drag a knob up or down, right-drag for fine adjustment, use the mouse wheel to nudge it, or double-click to reset it.'],
        ['Arpeggiator', 'Turn ON, choose a pattern, rate and range, and use LATCH to keep it running after you let go. SYNC follows MIDI clock.'],
        ['Sequencer', 'Select a step, turn on REC and play notes to fill steps in order. REST and TIE change the selected step, CLEAR empties the sequence, PAGE moves through the 64 steps and PLAY runs it.'],
        ['Programs and MIDI', 'Choose a program from the BANK / PRESET list; INIT resets the panel. SAVE stores the panel, arpeggiator and sequence as a named program in this browser; saved programs appear at the top of the list, and DELETE removes the one that is loaded. MIDI notes, pitch bend, mod wheel, sustain, volume, program changes, controller messages and clock are supported.']
      ]
    }
  },
  'nord-c2d': {
    title: 'NORD C2D',
    detail: 'DUAL-MANUAL COMBO ORGAN',
    help: {
      summary: 'The C2D has two 61-key manuals, a drawbar field, four organ models (B3, Vox, Farfisa and Pipe) and an optional 25-note pedalboard.',
      sections: [
        ['Play the manuals', 'Power on the instrument first; browsers do not allow sound until you do. Click either on-screen keyboard. On your computer the upper manual uses Q 2 W 3 E R 5 T 6 Y 7 U I 9 O 0 P [ = ] and the lower manual uses Z S X D C V G B H N J M , L . ; /. Each manual has OCTAVE buttons.'],
        ['Organ models and drawbars', 'Choose B3, VOX, FARF or PIPE under ORGAN MODEL. The drawbars relabel to match, and Pipe uses stops and couplers. DRWB A and DRWB B choose which set sounds on each manual.'],
        ['Effects and performance', 'VIB / CHORUS offers V1 to V3 and C1 to C3, applied to the upper or lower manual. ROTOR SPEAKER has STOP, SLOW and FAST. PERCUSSION works with the B3 Swell B set, and the SYSTEM box sets B3 crosstalk and key click. REVERB and OVERDRIVE each have a knob and ON button.'],
        ['Pedals', 'PEDAL shows the pedalboard. TO GREAT plays the pedal drawbars from the bottom of the lower manual.'],
        ['MIDI', 'Channel 1 plays the upper manual and channel 2 the lower. Channel 3 plays the pedals when PEDAL is on, or the lower manual when TO GREAT is engaged. Notes on other channels are ignored. Sustain, expression, volume, program number and the mod wheel (rotor slow or fast) are recognised.'],
        ['Programs', 'DOWN and UP step the program number but do not load a different registration. STORE is locked by memory protect.']
      ]
    }
  },
  'dx7': {
    title: 'YAMAHA DX7',
    detail: 'SIX-OPERATOR FM DIGITAL SYNTHESIZER',
    help: {
      summary: 'The DX7 builds sounds with frequency modulation (FM). Six operators act as carriers or modulators, and one of 32 algorithms decides how they connect. The panel works like the real one: a few mode switches change what the 32 numbered switches do.',
      sections: [
        ['Play notes and voices', 'Use the on-screen keys, a MIDI controller, or the computer keys A through apostrophe (- / = shift their octave, Tab and Left Shift bend, the Up and Down arrows move the mod wheel, and Esc stops all notes). Press MEMORY SELECT INTERNAL or CARTRIDGE, then a numbered switch, to call up one of 32 voices.'],
        ['Edit a voice', 'Press EDIT/COMPARE, then a switch to choose the parameter named in violet above it. Press it again to step through parameters that share a switch. Set the value with DATA ENTRY or NO and YES. Switches 1 to 6 turn operators on and off, OPERATOR SELECT picks the operator being edited, and EDIT/COMPARE again plays the unedited voice.'],
        ['Function settings', 'Press FUNCTION, then a switch to use the brown legend under it: tuning, poly or mono, pitch bend, portamento, MIDI channel, controller ranges and destinations, edit recall, voice init and cartridge save or load.'],
        ['Store and name', 'Memory protect is on at start-up: press a MEMORY PROTECT switch, then NO. To store, press STORE, MEMORY SELECT, then a number. To copy an envelope, press STORE while editing, then an operator number. To name a voice, choose switch 32, press EDIT/COMPARE once to type characters and again to finish.'],
        ['Librarian and MIDI', 'The tray under the instrument saves, imports, exports and shares voices and shows the operators. MIDI notes, bend, wheels, sustain, aftertouch, volume and program changes are received when a controller is connected. Power on the instrument before expecting sound.']
      ]
    }
  },
  'tr-808': {
    title: 'ROLAND TR-808',
    detail: 'STEP-PROGRAMMABLE RHYTHM COMPOSER',
    help: {
      summary: 'The TR-808 is a drum machine. Build a pattern on the step grid, shape each drum voice and set the tempo.',
      sections: [
        ['Enter a pattern', 'Pick a sound with the INSTRUMENT SELECT dial or its name plate, then press the 16 step keys. Shift-click for an accented hit; AC accents a whole step. The PATTERN CHART below shows every lane at once. Turn on 32 STEPS to use BAR 2. COPY 1 → 2, CLEAR BAR and CLEAR ALL edit the pattern.'],
        ['Shape the kit', 'Adjust each drum\'s level and voice controls. The instrument switch on some drums selects the alternate sound, such as a conga for a tom. Press ▶, or a lane name in the pattern chart, to audition it.'],
        ['Transport', 'Power on the instrument first; browsers do not allow sound until you do. START or Space starts and stops, CONTINUE resumes, and Esc stops. TEMPO ranges from 40 to 300 BPM.'],
        ['Patterns and MIDI', 'Choose from the PRESET list. SAVE, RENAME, DELETE, EXPORT and IMPORT manage your own entries, which are kept in this browser. PANIC stops stuck notes. MIDI plays the General MIDI drum notes (high velocity adds accent), and MIDI Start, Stop, Continue and volume are recognised. MIDI clock does not set the tempo.']
      ]
    }
  },
  'ob-xa': {
    title: 'OBERHEIM OB-Xa',
    detail: 'DUAL-TIMBRE POLYPHONIC ANALOG SYNTHESIZER',
    help: {
      summary: 'The OB-Xa is a two-oscillator polysynth with two timbres. It can run as one full keyboard, split the keyboard, or layer both timbres.',
      sections: [
        ['Play notes', 'Power on the instrument first; browsers do not allow sound until you do. Use the 61-key on-screen keyboard, a MIDI keyboard or your computer keyboard. Computer keys A W S E D F T G Y H U J K O L P ; \' play notes and - / = shift their octave. Tab bends up, Left Shift bends down, the Up and Down arrows move the mod wheel, and Esc stops all notes.'],
        ['Voice modes', 'Choose FULL, SPLIT or DOUBLE under KEYBOARD MODE, with 4, 6 or 8 voices. Set SPLIT POINT and the lower and upper balance, and use UNISON to stack voices. EDIT TIMBRE picks which timbre the sound controls change.'],
        ['Modulation and hold', 'The LFO and modulation panel route movement to pitch, filter and pulse width. In SPLIT or DOUBLE, choose which voice bank responds. To capture a chord, turn HOLD / CAPTURE on, play and release it, then turn HOLD off and use CHORD MEMORY.'],
        ['Programmer', 'Pick a GROUP and PROGRAM, then LOAD or WRITE. MANUAL returns to the live panel, and MEMORY PROTECT blocks writing. Split and double memories have their own RECALL and WRITE.'],
        ['Controls and MIDI', 'Drag a knob up or down, right-drag for fine adjustment, use the mouse wheel to nudge it, or double-click to reset it. MIDI notes, pitch bend, mod wheel, sustain, program changes and controllers for cutoff, resonance, volume and hold are supported.']
      ]
    }
  },
  'udo-super-8': {
    title: 'UDO SUPER 8',
    detail: '16-VOICE HYBRID POLYSYNTH',
    help: {
      summary: 'The Super 8 is a two-layer, 16-voice synth with two digital oscillators, analog-style filtering, effects, an 8 × 8 modulation matrix, an arpeggiator and a 64-step sequencer.',
      sections: [
        ['Play notes', 'Power on the instrument first; browsers do not allow sound until you do. Use the on-screen keys (drag on a held key for pressure), a MIDI keyboard or your computer keyboard. Computer keys A W S E D F T G Y H U J K O L P ; \' play notes, plus ] and \\. - / = shift their octave, and Esc stops all notes.'],
        ['Layers and voices', 'Pick UPPER or LOWER to choose which layer the controls edit. KEYBOARD sets SINGLE, DUAL or SPLIT, with a SPLIT KEY. VOICE ASSIGN chooses solo, legato or poly modes and unison; BINAURAL and MPE are alongside.'],
        ['Shape a patch', 'Work across the oscillators, mixer, filter, VCA, envelopes, LFOs and effects. The readout below the panel names the control you are moving. For knobs and faders, use the mouse wheel to nudge and double-click to reset.'],
        ['Modulation and bender', 'MOD ASSIGN opens the matrix: pick a source 1 to 8, a destination A to H, then set MOD AMOUNT. Drag the bender pad sideways for pitch and vertically for pressure.'],
        ['Sequencer and arpeggiator', 'TRACK chooses what a step button edits: step, slide, accent, rest or gate length. Use the page buttons for steps 17 to 64, PLAY to run, RECORD NOTES to play steps in, and SEQ SLOT to store or load. ARP ON starts the arpeggiator.'],
        ['Saving and MIDI', 'Save performance keeps both layers and Save layer keeps one, in this browser. Load waves imports your own .wav files. MIDI notes, pitch bend, mod wheel, aftertouch, sustain, expression, program changes and clock are supported.']
      ]
    }
  },
  'sequential-pro-3': {
    title: 'SEQUENTIAL PRO 3',
    detail: 'THREE-OSCILLATOR MONO / PARAPHONIC SYNTHESIZER',
    help: {
      summary: 'The Pro 3 is a synth with three oscillators, three filter models, four envelopes, three LFOs, a 32-route modulation matrix, effects, an arpeggiator and a sequencer. It plays mono or three-note paraphonic.',
      sections: [
        ['Play notes', 'Power on the instrument first; browsers do not allow sound until you do. Use the on-screen keys (drag on a held key for aftertouch), a MIDI controller or your computer keyboard. Computer keys A W S E D F T G Y H U J K O L P ; \' play notes, plus ] and \\. - / = shift their octave, and Esc stops all notes. Use the Pitch and Mod wheels and the Touch strip for expression.'],
        ['Create a sound', 'Set the oscillators and mixer, choose PROPHET-6, LADDER or STATE VAR filtering, then shape the envelopes and LFOs. MOD MATRIX opens the routing list. Drag knobs (Shift for fine), use the mouse wheel, or double-click to reset.'],
        ['Arpeggiator and sequencer', 'Turn the arpeggiator On and use Latch to hold it. For the sequencer, pick a track and phrase, toggle steps or use Record to play notes in, then press Play. Tracks 4 to 16 can modulate a chosen destination.'],
        ['Programs and extras', 'Turn the Bank and Program dials to browse, and use Write or Save program to keep a sound in this browser. Load wavetable imports a .wav file. Store A and Store B, then move Morph to blend them.'],
        ['MIDI', 'MIDI notes, pitch bend, mod wheel, aftertouch, sustain, program changes, clock and transport are supported.']
      ]
    }
  },
  'little-phatty': {
    title: 'MOOG LITTLE PHATTY',
    detail: '37-KEY ANALOG MONOPHONIC SYNTHESIZER',
    help: {
      summary: 'The Little Phatty is a monophonic synth. Its signal runs from two oscillators through the mixer and filter to the amplifier. As on the hardware, each sound section has one large knob: press a button, then turn that section\'s knob.',
      sections: [
        ['Play notes', 'Power on the instrument first; browsers do not allow sound until you do. Use the on-screen keyboard, a MIDI keyboard or your computer keyboard. Computer keys A W S E D F T G Y H U J K O L P ; \' play notes. - and = or the OCTAVE buttons shift the octave, up to three each way.'],
        ['Edit a sound', 'Press a parameter button so it lights, then drag that section\'s knob up or down (right-drag for fine, mouse wheel to nudge, double-click to reset). The ring of lights and the display show the value.'],
        ['Modulation', 'SOURCE steps through the LFO waves and DESTINATION through pitch, filter, wave, mix and amp; you can also click a name. AMOUNT sets the depth for the lit destination, and each destination keeps its own. Raise the mod wheel to hear it.'],
        ['Pitch and glide', 'Tab bends up and Left Shift bends down, returning to centre on release. The Up and Down arrows move the mod wheel. GLIDE is heard when you play a new note while still holding the previous one.'],
        ['Presets', 'Turn VALUE or press the CURSOR arrows to browse, or click the display to pick from the list. ENTER/STORE saves your own preset. MASTER holds rename, delete, export, import and high contrast.'],
        ['MIDI', 'A connected controller can play notes and send pitch bend, mod wheel, sustain, program changes and controller messages. MIDI MAP can assign your controller to any parameter.']
      ]
    }
  },
  'mellotron-m400': {
    title: 'MELLOTRON M400',
    detail: 'THREE-TRACK TAPE-REPLAY KEYBOARD',
    help: {
      summary: 'The M400 plays tape-style recordings rather than oscillators. Choose a tape frame and one of its three tracks, then play.',
      sections: [
        ['Choose a sound', 'Pick an INSTALLED FRAME below the cabinet, then set the A, B, C track selector on the control panel, or press a track name under the frame. The tape head monitor shows the current sound.'],
        ['Play notes', 'Power on the instrument first; browsers do not allow sound until you do. The on-screen keyboard has 35 keys, and KEYBOARD OCTAVE moves them between G2–F5 and G3–F6. A MIDI keyboard or your computer keyboard also works, and notes outside the shown range still sound. Computer keys A W S E D F T G Y H U J K O L P ; \' play notes, - / = shift their octave, and Esc stops all notes. Each note lasts about 8 seconds, so a held key does not loop.'],
        ['Tone and pitch', 'VOLUME sets level, TONE sets brightness and PITCH changes tape speed. Drag a knob up or down, right-drag for fine adjustment, use the mouse wheel to nudge it, or double-click to reset it.'],
        ['Registrations and MIDI', 'Choose from the PRESET list. SAVE, RENAME, DELETE, EXPORT and IMPORT manage your own entries, which are kept in this browser. PANIC stops stuck notes. MIDI notes, pitch bend, program changes, volume (CC7) and tone (CC74) are recognised. The sustain pedal has no effect.']
      ]
    }
  },
  'hohner-d6': {
    title: 'HOHNER CLAVINET D6',
    detail: 'ELECTROMECHANICAL CLAVINET EMULATOR',
    help: {
      summary: 'The Clavinet D6 models struck strings, two pickups, four tone filters, a damper and a separate effects pedalboard.',
      sections: [
        ['Play notes', 'Power on the instrument first; browsers do not allow sound until you do. Use the 60-note on-screen keyboard, a MIDI keyboard or your computer keyboard. Computer keys A W S E D F T G Y H U J K O L P ; \' play notes, - / = shift their octave, and Esc stops all notes.'],
        ['Pickups, tone and damper', 'The A/B and C/D switches combine to select the pickup setting. The four tone rockers can be used together. The DAMPER slider mutes the strings.'],
        ['Pedalboard', 'BOARD ON enables the chain, and each pedal has its own switch and controls. The order is fixed: compressor, overdrive, wah, phaser, chorus, spring reverb.'],
        ['Programs and MIDI', 'Choose from the PRESET list. SAVE, RENAME, DELETE, EXPORT and IMPORT manage your own entries, which are kept in this browser. PANIC stops stuck notes. MIDI notes, pitch bend, sustain, program changes, volume (CC7) and damper (CC74) are recognised.']
      ]
    }
  },
  'oberheim-eight-voice': {
    title: 'OBERHEIM EIGHT VOICE',
    detail: 'EIGHT-VOICE SEM POLYSYNTH',
    help: {
      summary: 'The Eight Voice combines eight SEM-style voices, each with two oscillators and a state-variable filter, plus shared envelope and LFO controls.',
      sections: [
        ['Play notes', 'Power on the instrument first; browsers do not allow sound until you do. Use the on-screen keyboard, a MIDI controller or your computer keyboard. Computer keys A W S E D F T G Y H U J K O L P ; \' play notes and - / = shift their octave. Tab bends up, Left Shift bends down, the Up and Down arrows move the mod wheel, and Esc stops all notes.'],
        ['Global sound', 'Moving the global VCO mix or waveform, filter cutoff, resonance, envelope amount or response control sets all eight voices, replacing their individual values. Set the global sound first.'],
        ['Individual voices', 'Each voice panel then adjusts one SEM: level, pan, fine tune, filter and oscillator settings. Small differences between voices widen the sound.'],
        ['Controls, programs and MIDI', 'Drag a knob up or down, right-drag for fine adjustment, use the mouse wheel to nudge it, or double-click to reset it. Choose from the PRESET list. SAVE, RENAME, DELETE, EXPORT and IMPORT manage your own entries, which are kept in this browser. PANIC stops stuck notes. MIDI notes, pitch bend, mod wheel, sustain, program changes and controllers for volume, cutoff and resonance are supported.']
      ]
    }
  },
  'juno-106': {
    title: 'ROLAND JUNO-106',
    detail: 'SIX-VOICE DCO POLYSYNTH',
    help: {
      summary: 'The Juno-106 is a six-voice polysynth with one DCO per voice, high-pass and low-pass filters, an ADSR envelope and stereo chorus.',
      sections: [
        ['Play notes', 'Power on the instrument first; browsers do not allow sound until you do. Use the on-screen keyboard, a MIDI keyboard or your computer keyboard. Computer keys A W S E D F T G Y H U J K O L P ; \' play notes and - / = shift their octave. Tab bends up, Left Shift bends down, the Up and Down arrows move the mod wheel, and Esc stops all notes.'],
        ['Shape the tone', 'Set RANGE, PULSE, SAW, sub and noise, then the HPF, VCF and ENV sliders. VCA follows the envelope or a simple gate. Choose chorus OFF, I or II. Double-click a slider to reset it.'],
        ['Bender and portamento', 'Move the bender lever sideways to bend, or push it back for LFO vibrato. The DCO, VCF and LFO sliders set its effect. PORTAMENTO ON enables glide.'],
        ['Patch memory', 'Press a BANK then a NUMBER to load a patch; empty slots say so. WRITE saves your sound. Choose from the PRESET list. SAVE, RENAME, DELETE, EXPORT and IMPORT manage your own entries, which are kept in this browser. PANIC stops stuck notes.'],
        ['MIDI', 'MIDI notes, pitch bend, mod wheel, sustain, program changes and controllers for volume, cutoff, resonance and portamento are supported.']
      ]
    }
  },
  'ms-20': {
    title: 'KORG MS-20',
    detail: 'SEMI-MODULAR MONOPHONIC SYNTHESIZER',
    help: {
      summary: 'The MS-20 is a monophonic semi-modular synth. It sounds without cables, and the patch panel lets you reroute audio and control signals. The lowest held note has priority.',
      sections: [
        ['Play notes', 'Power on the instrument first; browsers do not allow sound until you do. Use the on-screen keyboard, a MIDI controller or your computer keyboard. Computer keys A W S E D F T G Y H U J K O L P ; \' play notes and - / = shift their octave. Tab bends up, Left Shift bends down, the Up and Down arrows move the mod wheel, and Esc stops all notes.'],
        ['Shape the sound', 'Set both VCOs and the mixer, then the high-pass and low-pass filters and two envelope generators. Drag a knob (Shift or right-drag for fine), use the mouse wheel, or double-click to reset.'],
        ['Patch cables', 'Drag from an output jack to an input jack, or click one then the other. Click a cable to remove it, or press REMOVE ALL CABLES. Jacks marked EXTRA are Overture additions.'],
        ['External signal processor', 'SIGNAL IN (MIC) feeds your microphone in after you grant permission. PITCH TO CV tracks a clear single note; patch its output to the oscillators or load ESP Processing.'],
        ['Patches and MIDI', 'Choose from the PRESET list. SAVE, RENAME, DELETE, EXPORT and IMPORT manage your own entries, which are kept in this browser. PANIC stops stuck notes. MIDI notes, pitch bend, mod wheel, program changes and controllers for volume, cutoff and peak are supported.']
      ]
    }
  }
};

function createEmulatorHelpButton(actions, instrumentId) {
  const info = EMULATOR_TOPBAR_INFO[instrumentId];
  if (!info?.help) return null;

  const help = document.createElement('button');
  help.type = 'button';
  help.className = 'oi-emulator-topbar__help';
  help.textContent = 'HELP';

  help.addEventListener('click', () => {
    let dialog = document.querySelector('.oi-emulator-help');
    if (dialog?.open) {
      dialog.close();
      return;
    }
    if (!dialog) {
      dialog = document.createElement('dialog');
      dialog.className = 'oi-emulator-help';
      dialog.setAttribute('aria-labelledby', 'oi-emulator-help-title');

      const head = document.createElement('header');
      head.className = 'oi-emulator-help__header';
      const heading = document.createElement('div');
      const eyebrow = document.createElement('span');
      eyebrow.className = 'oi-emulator-help__eyebrow';
      eyebrow.textContent = 'OVERTURE INSTRUMENT GUIDE';
      const title = document.createElement('h2');
      title.id = 'oi-emulator-help-title';
      title.textContent = info.title + ' · PLAYING GUIDE';
      heading.append(eyebrow, title);

      const close = document.createElement('button');
      close.type = 'button';
      close.className = 'oi-emulator-help__close';
      close.setAttribute('aria-label', 'Close help');
      close.textContent = '×';
      close.addEventListener('click', () => dialog.close());
      head.append(heading, close);

      const content = document.createElement('div');
      content.className = 'oi-emulator-help__content';
      const summary = document.createElement('p');
      summary.className = 'oi-emulator-help__summary';
      summary.textContent = info.help.summary;
      content.appendChild(summary);

      info.help.sections.forEach(([sectionTitle, detail]) => {
        const section = document.createElement('section');
        section.className = 'oi-emulator-help__section';
        const h3 = document.createElement('h3');
        h3.textContent = sectionTitle;
        const p = document.createElement('p');
        p.textContent = detail;
        section.append(h3, p);
        content.appendChild(section);
      });

      const footer = document.createElement('footer');
      footer.className = 'oi-emulator-help__footer';
      const done = document.createElement('button');
      done.type = 'button';
      done.className = 'oi-emulator-help__done';
      done.textContent = 'CLOSE GUIDE';
      done.addEventListener('click', () => dialog.close());
      footer.appendChild(done);
      dialog.append(head, content, footer);
      dialog.addEventListener('click', (event) => {
        if (event.target === dialog) dialog.close();
      });
      dialog.addEventListener('close', () => help.focus());
      document.body.appendChild(dialog);
    }
    dialog.showModal();
  });

  actions.appendChild(help);
  return help;
}

function updateEmulatorMidiStatus(mid, secondary) {
  const names = MidiManager.connectedNames;
  if (names.length) {
    mid.textContent = 'MIDI: ' + names.join(', ');
    secondary.textContent = names.length === 1 ? '1 INPUT CONNECTED' : names.length + ' INPUTS CONNECTED';
    mid.classList.add('is-connected');
  } else {
    const supported = typeof navigator !== 'undefined' && typeof navigator.requestMIDIAccess === 'function';
    mid.textContent = supported ? 'MIDI: no device connected' : 'MIDI: not supported';
    secondary.textContent = supported ? 'CONNECT A MIDI CONTROLLER' : 'WEB MIDI UNAVAILABLE IN THIS BROWSER';
    mid.classList.remove('is-connected');
  }
}

function placeCommunityButtonInEmulatorTopbar(button, instrumentId) {
  // Prophet-10 already has the full info-bar treatment and its own Help guide.
  if (!button || instrumentId === 'prophet-10' || document.querySelector('.p10-info')) return;

  const root = document.querySelector('body > main[id$="-root"]');
  if (!root) return;

  document.body.classList.add('oi-emulator-topbar-active');

  if (!document.getElementById('oi-emulator-topbar-styles')) {
    const stylesheet = document.createElement('link');
    stylesheet.id = 'oi-emulator-topbar-styles';
    stylesheet.rel = 'stylesheet';
    stylesheet.href = '/css/emulator-topbar.css?v=20261227-help';
    document.head.appendChild(stylesheet);
  }

  const info = EMULATOR_TOPBAR_INFO[instrumentId] || {
    title: instrumentId.replace(/-/g, ' ').toUpperCase(),
    detail: 'OVERTURE INSTRUMENT EMULATOR'
  };

  const bar = document.createElement('header');
  bar.className = 'oi-emulator-topbar';
  bar.setAttribute('aria-label', info.title + ' instrument controls');

  const identity = document.createElement('div');
  identity.className = 'oi-emulator-topbar__identity';

  // One brand mark per page: the top-left lockup is also the way back to the Library.
  const home = document.createElement('a');
  home.className = 'oi-emulator-topbar__home';
  home.href = '/library';
  home.setAttribute('aria-label', 'Back to the Overture Instruments Library');

  const wordmark = document.createElement('span');
  wordmark.className = 'oi-emulator-topbar__wordmark';
  wordmark.textContent = 'OVERTURE';

  const logo = document.createElement('img');
  logo.className = 'oi-emulator-topbar__logo';
  logo.src = '/ui/Logos/OvertureLogo.png';
  logo.alt = '';
  logo.width = 24;
  logo.height = 24;
  home.append(logo, wordmark);

  const label = document.createElement('div');
  label.className = 'oi-emulator-topbar__label';

  const title = document.createElement('strong');
  title.textContent = info.title;

  const detail = document.createElement('span');
  detail.textContent = info.detail;

  label.append(title, detail);
  identity.append(home, label);

  const midi = document.createElement('div');
  midi.className = 'oi-emulator-topbar__midi';

  const midiStatus = document.createElement('span');
  midiStatus.className = 'oi-emulator-topbar__midi-status';

  const midiDetail = document.createElement('span');
  midiDetail.className = 'oi-emulator-topbar__midi-detail';

  midi.append(midiStatus, midiDetail);

  const actions = document.createElement('div');
  actions.className = 'oi-emulator-topbar__actions';

  createEmulatorHelpButton(actions, instrumentId);

  button.className = 'oi-community-share oi-emulator-topbar__share';
  button.textContent = 'COMMUNITY';
  actions.appendChild(button);

  bar.append(identity, midi, actions);
  root.parentNode.insertBefore(bar, root);

  updateEmulatorMidiStatus(midiStatus, midiDetail);
  const refreshMidi = () => updateEmulatorMidiStatus(midiStatus, midiDetail);
  MidiManager.connectionListeners.add(refreshMidi);

  // Also reflects a controller that was connected before this toolbar was
  // mounted; the status listener keeps subsequent hot-plug changes current.
  window.addEventListener('pagehide', () => MidiManager.connectionListeners.delete(refreshMidi), { once: true });
}

export function createCommunityShareButton(parent, {
  instrumentId, getData, getTitle, getAudioOutput, className = 'pn-btn', label = 'COMMUNITY',
}) {
  if (!parent || typeof getData !== 'function' || !instrumentId) return null;
  const button = document.createElement('button');
  button.type = 'button';
  button.className = className;
  button.classList.add('oi-community-share');
  button.textContent = label;
  button.title = 'Share the current instrument patch to the Overture Community library';
  button.addEventListener('click', () => {
    try {
      const rawData = getData();
      if (!rawData || typeof rawData !== 'object' || Array.isArray(rawData)) throw new Error('There is no valid patch to share yet.');
      const storage = getSessionStorage();
      if (!storage) throw new Error('Community sharing needs browser session storage. Please use a regular browser tab.');
      const source = consumeCommunitySource('instrument_preset', instrumentId);
      const presetSelection = currentPresetSelection()
        || normalizePresetSelection(source?.presetSelection)
        || readCommunityPresetMetadata(rawData);
      const payload = {
        format: 'overture-community-instrument-preset',
        version: 1,
        instrumentId,
        title: String(source?.title || getTitle?.() || 'Untitled patch').slice(0, 80),
        presetSelection,
        editingItemId: source?.id || null,
        editingOriginalPreviewPath: source?.previewPath || null,
        data: stripCommunityInstrumentTranspose(instrumentId, rawData),
      };
      storage.setItem(DRAFT_KEY, JSON.stringify(payload));
      const query = new URLSearchParams({ publish: '1' });
      if (payload.editingItemId) {
        query.set('patch', payload.editingItemId);
        query.set('edit', '1');
      }
      window.location.assign(`/community?${query.toString()}`);
    } catch (error) {
      console.error('Could not prepare this community preset.', error);
      window.alert(error?.message || 'Could not prepare this patch for Community.');
    }
  });
  parent.appendChild(button);
  placeCommunityButtonInEmulatorTopbar(button, instrumentId);
  installCommunityPreviewRecorder({ instrumentId, getAudioOutput });
  return button;
}
export function clearCommunitySource() {
  try { getSessionStorage()?.removeItem(SOURCE_KEY); } catch { /* storage unavailable */ }
}
export function consumeCommunityInstrumentPreset(instrumentId, validate = (value) => value) {
  try {
    const storage = getSessionStorage();
    if (!storage) return null;
    const raw = storage.getItem(IMPORT_KEY);
    if (!raw) return null;
    const payload = JSON.parse(raw);
    if (!payload || payload.instrumentId !== instrumentId) return null;
    storage.removeItem(IMPORT_KEY);
    const title = String(payload.title || 'Community preset').slice(0, 80);
    const presetSelection = normalizePresetSelection(payload.presetSelection) || readCommunityPresetMetadata(payload.data);
    const data = validate(stripCommunityInstrumentTranspose(instrumentId, payload.data));
    restoreCommunityPresetSelection(presetSelection);
    setCommunitySource({
      id: payload.communityItemId || null, recordType: 'instrument_preset', instrumentId,
      title, previewPath: payload.previewPath || null, presetSelection,
    });
    return { title, data, presetSelection };
  } catch (error) {
    try { getSessionStorage()?.removeItem(IMPORT_KEY); } catch { /* storage unavailable */ }
    console.warn('Community preset could not be imported.', error);
    return null;
  }
}
