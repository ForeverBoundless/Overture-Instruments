import { COMMUNITY_INSTRUMENT_BY_ID as INSTRUMENTS, COMMUNITY_INSTRUMENTS } from './data/communityInstruments.js';
import { readCommunityPresetMetadata, stripCommunityInstrumentTranspose, attachCommunityPresetMetadata, COMMUNITY_INSTRUMENT_IMPORT_KEY } from './shared/communityPreset.js';
import { supabase, supabaseConfigured, configureSupabase, previewPublicUrl } from './shared/supabaseClient.js';

const byId = (id) => document.getElementById(id);

const state = {
  user: null,
  draft: null,
  draftType: 'omni_patch',
  draftInstrument: null,
  draftPresetSelection: null,
  items: [],
  directItem: null,
  offset: 0,
  pageSize: 24,
  hasMore: false,
  loading: false,
  reloadPending: false,
  pendingAppend: false,
  mine: false,
  editingId: null,
  editingOriginalPreviewPath: null,
  activePreview: null,
  moderationStatus: null,
  reportingItemId: null,
  searchTimer: null,
  authorProfiles: new Map(),
  patchDataRequests: new Map(),
  renderedCards: new Map(),
  previewRecorderWindow: null,
  previewRecorderToken: null,
  recordedPreviewUrl: null,
};

function message(id, text, error = false) {
  const node = byId(id);
  if (!node) return;
  node.textContent = text || '';
  node.classList.toggle('is-error', error);
}


function showCommunityRecorderFallback(url, token) {
  const node = byId('community-publish-status');
  if (!node) return;
  node.replaceChildren(document.createTextNode('Your browser did not open the instrument automatically. '));
  const link = document.createElement('a');
  link.className = 'community-recorder-fallback';
  link.href = url.href;
  link.target = '_blank';
  link.rel = 'opener';
  link.textContent = 'Open instrument recorder';
  link.setAttribute('aria-label', 'Open the instrument in a new tab to record its audio preview');
  link.addEventListener('click', () => {
    link.textContent = 'Opening instrument…';
    window.setTimeout(() => {
      if (state.previewRecorderToken !== token || state.previewRecorderWindow) return;
      try { sessionStorage.removeItem(COMMUNITY_INSTRUMENT_IMPORT_KEY); } catch { /* storage may be unavailable */ }
      if (node.isConnected) node.textContent = 'The instrument tab should be open. Record your take there, then return here.';
    }, 1500);
  }, { once: true });
  node.append(link);
  node.classList.remove('is-error');
}

function syncAudioConfirmationRequirement() {
  const audioInput = byId('community-audio-file');
  const checkbox = byId('community-content-confirmation');
  if (!audioInput || !checkbox) return;
  const hasUploadedAudio = !!audioInput.files?.length;
  checkbox.required = hasUploadedAudio;
  if (!hasUploadedAudio) checkbox.checked = false;
}

function safeJsonCopy(value) {
  return JSON.parse(JSON.stringify(value));
}

function normalizeCommunityItem(item) {
  if (!item || item.record_type !== 'instrument_preset' || !item.instrument_id || item.patch_data == null) return item;
  return {
    ...item,
    patch_data: stripCommunityInstrumentTranspose(item.instrument_id, item.patch_data),
  };
}

function parseJsonFileObject(raw) {
  const value = typeof raw === 'string' ? JSON.parse(raw) : raw;
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('The file must contain a JSON object.');
  return value;
}

let omniGraphModulePromise = null;
async function loadOmniGraph() {
  if (!omniGraphModulePromise) {
    omniGraphModulePromise = import('./omni/graph.js').catch((error) => {
      omniGraphModulePromise = null;
      throw error;
    });
  }
  return omniGraphModulePromise;
}

let instrumentPreviewModulePromise = null;
async function generateCommunityInstrumentPreview(instrumentId, patchData) {
  if (!instrumentPreviewModulePromise) {
    instrumentPreviewModulePromise = import('./shared/instrumentPreview.js').catch((error) => {
      instrumentPreviewModulePromise = null;
      throw error;
    });
  }
  const { generateInstrumentPreview } = await instrumentPreviewModulePromise;
  return generateInstrumentPreview(instrumentId, patchData);
}

async function extractOmniPatch(raw) {
  const object = parseJsonFileObject(raw);
  const { validatePatch } = await loadOmniGraph();
  return validatePatch(object.data ?? object.patch ?? object);
}

function extractInstrumentPreset(raw, instrumentId) {
  if (!INSTRUMENTS[instrumentId]) throw new Error('Choose a supported instrument.');
  const object = parseJsonFileObject(raw);
  let data = object.data ?? object.patch ?? object;
  if (Array.isArray(object.presets)) data = object.presets[0];
  if (Array.isArray(object.items)) data = object.items[0]?.data;
  if (data && Array.isArray(data.presets)) data = data.presets[0];
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('No instrument preset was found in that file.');
  data = stripCommunityInstrumentTranspose(instrumentId, data);

  const isObject = (value) => value && typeof value === 'object' && !Array.isArray(value);
  const has = (...keys) => keys.every((key) => Object.prototype.hasOwnProperty.call(data, key));
  switch (instrumentId) {
    case 'little-phatty':
      if (!has('osc1Shape','osc2Shape','osc1Level','osc2Level','noiseLevel','cutoff','resonance','drive','keyTrack','filterEnvAmount','ampEnv','filterEnv','lfoRate','lfoWaveform','glideTime')
        || !['ampEnv','filterEnv'].every((key) => isObject(data[key]) && ['attack','decay','sustain','release'].every((part) => Number.isFinite(Number(data[key][part]))))) {
        throw new Error('This is not a complete Little Phatty user preset.');
      }
      break;
    case 'sub-37':
      if (!has('osc1Shape','osc2Shape','osc1Level','osc2Level','cutoff','resonance','filterEnv','ampEnv','mod1','mod2')
        || !isObject(data.filterEnv) || !isObject(data.ampEnv) || !isObject(data.mod1) || !isObject(data.mod2)) throw new Error('This is not a Sub 37 program.');
      break;
    case 'prophet-10':
      if (!Array.isArray(data.layers) || data.layers.length !== 2 || data.layers.some((layer) => !isObject(layer) || !Array.isArray(layer.values) || layer.values.length !== 67 || !isObject(layer.extras)) || !isObject(data.globals)) throw new Error('A Prophet-10 program needs two complete 67-parameter layers and global settings.');
      break;
    case 'nord-c2d':
      if (!Array.isArray(data.manuals) || data.manuals.length !== 2 || data.manuals.some((manual) => !isObject(manual) || !Array.isArray(manual.drawbars) || manual.drawbars.length !== 9 || !isObject(manual.banks) || !['A','B'].every((bank) => Array.isArray(manual.banks[bank]) && manual.banks[bank].length === 9))) throw new Error('This is not a complete Nord C2D registration.');
      break;
    case 'ms-20':
      if (!isObject(data.params) || !Array.isArray(data.cables)) throw new Error('This is not an MS-20 patch (expected parameters and patch cables).');
      break;
    case 'juno-106':
      if (!['cutoff','res','lfoRate','vcaLevel','chorus'].some((key) => key in data)) throw new Error('This does not look like a Juno-106 patch.');
      break;
    case 'tr-808':
      if (!isObject(data.lanes) || !Number.isFinite(Number(data.tempo))) throw new Error('This is not a TR-808 pattern.');
      break;
    case 'dx7':
      if (!Array.isArray(data.ops) || data.ops.length !== 6) throw new Error('A DX7 voice must contain six operators.');
      break;
    case 'mellotron-m400':
      if (!has('frame','track','volume','tone','pitch')) throw new Error('This is not a Mellotron M400 frame.');
      break;
    case 'oberheim-eight-voice':
      if (!has('cutoff','resonance','voices') || !Array.isArray(data.voices) || data.voices.length !== 8) throw new Error('An Eight Voice program must contain eight voice settings.');
      break;
    case 'hohner-d6':
      if (!has('toneFilters','pickup','volume','damping','pedalboardEnabled','pedals') || !Array.isArray(data.toneFilters) || !isObject(data.pedals)) throw new Error('This is not a complete Hohner D6 program.');
      break;
    case 'ob-xa':
      if (!has('mode','voiceCount','layerB','master') || !isObject(data.layerB)) throw new Error('This is not a complete OB-Xa program.');
      break;
    case 'sequential-pro-3':
      if (!has('seqTracks','modRoutes','osc1Wave','filterType') || !Array.isArray(data.seqTracks) || data.seqTracks.length !== 16 || !Array.isArray(data.modRoutes) || data.modRoutes.length !== 32) throw new Error('This is not a complete Sequential Pro 3 program.');
      if (data.userWavetable != null && (!Array.isArray(data.userWavetable) || data.userWavetable.length < 64 || data.userWavetable.length > 65536 || data.userWavetable.some((sample) => !Number.isFinite(Number(sample))))) throw new Error('The Pro 3 user wavetable must contain 64–65,536 valid samples.');
      break;
    case 'udo-super-8':
      if (!Array.isArray(data.layers) || data.layers.length !== 2 || !data.layers.every((layer) => isObject(layer) && Array.isArray(layer.modMatrix) && layer.modMatrix.length === 64)) throw new Error('This is not a complete UDO Super 8 performance.');
      break;
    default:
      throw new Error('This instrument preset format is not supported yet.');
  }
  return safeJsonCopy(data);
}
async function readDraft() {
  try {
    const instrumentRaw = sessionStorage.getItem('overture.community.instrument-draft');
    if (instrumentRaw) {
      const payload = parseJsonFileObject(instrumentRaw);
      const data = extractInstrumentPreset(payload, payload.instrumentId);
      sessionStorage.removeItem('overture.community.instrument-draft');
      return {
        data,
        type: 'instrument_preset',
        instrumentId: payload.instrumentId,
        title: payload.title || data.name || 'Community preset',
        presetSelection: payload.presetSelection || readCommunityPresetMetadata(payload.data ?? payload.patch ?? payload),
        editingItemId: payload.editingItemId || null,
        editingOriginalPreviewPath: payload.editingOriginalPreviewPath || null,
      };
    }
    const raw = sessionStorage.getItem('overture.community.draft');
    if (!raw) return null;
    const payload = parseJsonFileObject(raw);
    const patch = await extractOmniPatch(payload);
    return {
      data: patch,
      type: 'omni_patch',
      instrumentId: null,
      title: payload.title || patch.name || 'Untitled OMNI patch',
      editingItemId: payload.editingItemId || null,
      editingOriginalPreviewPath: payload.editingOriginalPreviewPath || null,
    };
  } catch (error) {
    try { sessionStorage.removeItem('overture.community.instrument-draft'); } catch { /* storage unavailable */ }
    byId('community-draft-status').textContent = `The shared draft could not be read: ${error.message}`;
    return null;
  }
}

function ensureCommunityInstrumentOptions() {
  const select = byId('community-instrument');
  if (!select) return;
  const existing = new Set([...select.options].map((option) => option.value));
  COMMUNITY_INSTRUMENTS.forEach((instrument) => {
    if (existing.has(instrument.id)) return;
    const option = document.createElement('option');
    option.value = instrument.id;
    option.textContent = instrument.name;
    select.appendChild(option);
  });
}
function syncRecordPreviewOption() {
  const button = byId('community-record-preview');
  if (!button) return;
  const instrumentId = byId('community-instrument')?.value;
  const canRecord = byId('community-record-type')?.value === 'instrument_preset'
    && state.draftType === 'instrument_preset'
    && state.draftInstrument === instrumentId
    && !!state.draft
    && !!INSTRUMENTS[instrumentId];
  button.hidden = !canRecord;
}

function clearRecordedPreview() {
  if (state.recordedPreviewUrl) URL.revokeObjectURL(state.recordedPreviewUrl);
  state.recordedPreviewUrl = null;
  const player = byId('community-recorded-preview');
  if (player) { player.pause(); player.removeAttribute('src'); player.hidden = true; }
}

function renderRecordedPreview(file) {
  const player = byId('community-recorded-preview');
  if (!player || !file) return;
  clearRecordedPreview();
  state.recordedPreviewUrl = URL.createObjectURL(file);
  player.src = state.recordedPreviewUrl;
  player.hidden = false;
}

function receiveCommunityPreviewRecording(event) {
  if (event.origin !== window.location.origin || (state.previewRecorderWindow && event.source !== state.previewRecorderWindow)) return;
  const payload = event.data;
  if (!payload || payload.type !== 'overture-community-preview-recorded'
    || payload.token !== state.previewRecorderToken
    || payload.instrumentId !== state.draftInstrument
    || !(payload.blob instanceof Blob)) return;
  if (!['audio/webm', 'audio/ogg'].includes(String(payload.mimeType || payload.blob.type).split(';')[0].toLowerCase())) {
    message('community-publish-status', 'The browser returned an unsupported recording format. Try recording again.', true);
    return;
  }
  if (payload.blob.size > 8 * 1024 * 1024) {
    message('community-publish-status', 'The recording is larger than the 8 MB upload limit.', true);
    return;
  }
  const mime = String(payload.mimeType || payload.blob.type).split(';')[0].toLowerCase();
  const extension = mime === 'audio/ogg' ? 'ogg' : 'webm';
  const file = new File([payload.blob], `overture-${payload.instrumentId}-preview.${extension}`, { type: mime });
  const transfer = new DataTransfer();
  transfer.items.add(file);
  byId('community-audio-file').files = transfer.files;
  byId('community-audio-file').dispatchEvent(new Event('change', { bubbles: true }));
  renderRecordedPreview(file);
  message('community-publish-status', 'Your recording is attached. Preview it below, then publish to use it instead of the generated melody.');
}

function openCommunityInstrumentRecorder() {
  const instrumentId = byId('community-instrument').value;
  const instrument = INSTRUMENTS[instrumentId];
  if (!instrument || state.draftType !== 'instrument_preset' || !state.draft) {
    message('community-publish-status', 'Choose a valid instrument patch before recording.', true);
    return;
  }
  const token = crypto.randomUUID();
  const payload = {
    instrumentId,
    title: (byId('community-title').value.trim() || state.draft.name || 'Community preset').slice(0, 80),
    presetSelection: state.draftPresetSelection,
    communityItemId: null,
    previewPath: null,
    recordingToken: token,
    data: stripCommunityInstrumentTranspose(state.draftInstrument, state.draft),
  };
  try {
    sessionStorage.setItem(COMMUNITY_INSTRUMENT_IMPORT_KEY, JSON.stringify(payload));
  } catch {
    message('community-publish-status', 'Browser storage is unavailable. Allow site storage and try again.', true);
    return;
  }
  state.previewRecorderToken = token;
  const url = new URL(instrument.route, window.location.origin);
  url.searchParams.set('communityPreviewRecording', token);

  // Reserve the tab synchronously in the click handler. Navigating a reserved
  // blank tab avoids browsers treating the instrument route as a blocked popup.
  let recorderWindow = null;
  try { recorderWindow = window.open('about:blank', '_blank'); } catch { /* use the direct-link fallback below */ }
  if (!recorderWindow) {
    state.previewRecorderWindow = null;
    showCommunityRecorderFallback(url, token);
    return;
  }

  state.previewRecorderWindow = recorderWindow;
  try {
    recorderWindow.location.replace(url.href);
  } catch {
    try { recorderWindow.close(); } catch { /* the tab may already be closed */ }
    state.previewRecorderWindow = null;
    showCommunityRecorderFallback(url, token);
    return;
  }
  message('community-publish-status', 'The instrument opened in a new tab with this patch loaded. Power it on, record while you play, then return here to review the take.');
}

function syncContentType() {
  const type = byId('community-record-type').value;
  const instrument = byId('community-instrument');
  const isInstrumentPreset = type === 'instrument_preset';
  instrument.hidden = !isInstrumentPreset;
  byId('community-instrument-wrap').hidden = !isInstrumentPreset;
  if (!isInstrumentPreset) {
    instrument.value = 'omni';
    state.draftType = 'omni_patch';
    state.draftInstrument = null;
    if (state.draft) byId('community-draft-status').textContent = `OMNI patch ready: ${state.draft.name || 'Untitled'}.`;
    syncRecordPreviewOption();
    return;
  }
  // An OMNI draft has no instrument. When the user changes its content type
  // to an instrument preset, select a real supported instrument explicitly.
  if (!INSTRUMENTS[instrument.value]) instrument.value = 'little-phatty';
  state.draftType = 'instrument_preset';
  state.draftInstrument = instrument.value;
  byId('community-draft-status').textContent = state.draft && state.draftType === 'instrument_preset' && state.draftInstrument === instrument.value
    ? `${INSTRUMENTS[instrument.value]?.name || 'Instrument'} preset ready.`
    : 'Choose an instrument and export its current patch to Community, or upload a preset JSON file.';
  syncRecordPreviewOption();
}

function setDraft(data, type, instrumentId = null, title = '', presetSelection = null) {
  state.draft = type === 'instrument_preset' ? stripCommunityInstrumentTranspose(instrumentId, data) : data;
  state.draftType = type;
  state.draftInstrument = instrumentId;
  state.draftPresetSelection = presetSelection || readCommunityPresetMetadata(data);
  byId('community-record-type').value = type;
  byId('community-instrument').value = type === 'omni_patch' ? 'omni' : (instrumentId || 'little-phatty');
  syncContentType();
  byId('community-draft-status').textContent = type === 'omni_patch'
    ? `OMNI patch ready: ${data.name || title || 'Untitled'} · ${data.modules.length} modules.`
    : `${INSTRUMENTS[instrumentId]?.name || 'Instrument'} preset ready.`;
  if (!byId('community-title').value) byId('community-title').value = title || data.name || '';
  syncRecordPreviewOption();
}

function setPublishOpen(open) {
  const panel = byId('community-publish-panel');
  panel.hidden = !open;
  if (open) panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function friendlyDate(value) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return 'Recently';
  return new Intl.DateTimeFormat(undefined, { year: 'numeric', month: 'short', day: 'numeric' }).format(date);
}

function safeFilename(value) {
  return String(value || 'overture-patch').trim().toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '') || 'overture-patch';
}

async function downloadJSON(item) {
  const patchData = await ensurePatchData(item);
  const instrument = item.record_type === 'instrument_preset';
  const contents = instrument
    ? { format: 'overture-community-instrument-preset', version: 1, instrumentId: item.instrument_id, name: item.title, data: stripCommunityInstrumentTranspose(item.instrument_id, patchData) }
    : { format: 'overture-omni-patch', version: 1, data: patchData };
  const blob = new Blob([JSON.stringify(contents, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${safeFilename(item.title)}.${instrument ? 'preset' : 'omni'}.json`;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 15000);
  void supabase.rpc('increment_community_patch_downloads', { p_patch_id: item.id });
}

async function validateUserAudioFile(file) {
  if (!file || file.size > 8388608) throw new Error('Audio previews must be 8 MB or smaller.');
  const mime = (file.type || '').split(';')[0].toLowerCase();
  const allowed = ['audio/webm', 'audio/ogg', 'audio/mp4', 'audio/mpeg', 'audio/wav', 'audio/x-wav'];
  if (!allowed.includes(mime)) throw new Error('Choose a WebM, Ogg, MP4, MP3 or WAV audio preview.');
  const bytes = new Uint8Array(await file.slice(0, 16).arrayBuffer());
  const text = (start, length) => String.fromCharCode(...bytes.slice(start, start + length));
  const signatures = {
    'audio/webm': bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3,
    'audio/ogg': text(0, 4) === 'OggS',
    'audio/mp4': text(4, 4) === 'ftyp',
    'audio/mpeg': text(0, 3) === 'ID3' || (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0),
    'audio/wav': text(0, 4) === 'RIFF' && text(8, 4) === 'WAVE',
    'audio/x-wav': text(0, 4) === 'RIFF' && text(8, 4) === 'WAVE',
  };
  if (!signatures[mime]) throw new Error('The selected file does not match its audio format. Please choose a valid audio recording.');
  return mime;
}

async function uploadCommunityPreview(blob, itemId, prefix, mime) {
  if (!blob || blob.size > 8388608) throw new Error('The audio preview is larger than the 8 MB limit.');
  const extension = mime === 'audio/mpeg' ? 'mp3' : mime === 'audio/ogg' ? 'ogg' : mime === 'audio/mp4' ? 'm4a' : mime === 'audio/webm' ? 'webm' : 'wav';
  const path = `${state.user.id}/${itemId}/${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}.${extension}`;
  const { error } = await supabase.storage.from('community-previews').upload(path, blob, { contentType: mime });
  if (error) throw error;
  return path;
}

async function stopPreview() {
  const active = state.activePreview;
  if (!active) return;
  state.activePreview = null;
  active.stopped = true;
  try { active.graph?.allOff(); } catch { /* best effort */ }
  try { active.graph?.teardown(); } catch { /* best effort */ }
  try { await active.context?.close(); } catch { /* already closed */ }
  document.querySelectorAll('[data-preview-button]').forEach((button) => {
    if (button.dataset.previewButton === active.patchId) {
      button.textContent = 'LISTEN';
      button.removeAttribute('data-playing');
    }
  });
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function auditionOmniPatch(item, button) {
  if (state.activePreview?.patchId === item.id) {
    await stopPreview();
    return;
  }
  document.querySelectorAll('#community-grid audio').forEach(audio => audio.pause());
  if (state.activePreview) await stopPreview();
  button.disabled = true;
  button.textContent = 'LOADING…';
  let context = null;
  let graph = null;
  try {
    const patchData = await ensurePatchData(item);
    const { validatePatch, LiveGraph } = await loadOmniGraph();
    const patch = validatePatch(patchData);
    if (!button.isConnected) return;
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) throw new Error('Web Audio is not supported in this browser.');
    context = new AudioContextClass({ latencyHint: 'interactive' });
    await context.resume();
    const master = context.createGain();
    master.gain.value = Math.min(0.9, patch.global.master);
    master.connect(context.destination);
    graph = new LiveGraph(context, master);
    if (!await graph.build(patch)) throw new Error('The patch could not be prepared for preview.');

    const active = { patchId: item.id, context, graph, stopped: false };
    state.activePreview = active;
    button.textContent = 'STOP';
    button.dataset.playing = 'true';
    button.disabled = false;

    const hasKeyboard = [...graph.instances.values()].some((instance) => typeof instance.noteOn === 'function');
    const generators = [...graph.instances.values()].filter((instance) => typeof instance.setRunning === 'function');
    if (hasKeyboard) {
      const notes = [60, 64, 67, 72, 69, 67, 64, 62, 60, 64, 67, 72];
      for (const note of notes) {
        if (active.stopped) break;
        graph.noteOn(note, 0.72, 1);
        await wait(220);
        graph.noteOff(note, 1);
        await wait(80);
      }
    } else if (generators.length) {
      generators.forEach((instance) => instance.setRunning(true));
      await wait(6000);
      generators.forEach((instance) => instance.setRunning(false));
    } else {
      throw new Error('This patch has no keyboard or running sequencer to audition. Add an audio preview or open it in OMNI.');
    }
    if (!active.stopped) await stopPreview();
  } catch (error) {
    if (state.activePreview?.patchId === item.id) await stopPreview();
    else {
      try { graph?.teardown(); } catch { /* best effort */ }
      try { await context?.close(); } catch { /* best effort */ }
    }
    message('community-result-count', error.message, true);
  } finally {
    if (button.isConnected && button.textContent === 'LOADING…') {
      button.textContent = 'LISTEN';
      button.disabled = false;
    }
  }
}

async function openItem(item) {
  try {
    const patchData = await ensurePatchData(item);
    if (item.record_type === 'instrument_preset') {
      if (!INSTRUMENTS[item.instrument_id]) throw new Error('This instrument preset is not supported by the current prototype.');
      sessionStorage.setItem('overture.community.instrument-import', JSON.stringify({
        instrumentId: item.instrument_id,
        title: item.title,
        communityItemId: state.user?.id === item.owner_id ? item.id : null,
        previewPath: state.user?.id === item.owner_id ? item.preview_path || null : null,
        data: patchData,
      }));
      window.location.assign(INSTRUMENTS[item.instrument_id].route);
    } else {
      sessionStorage.setItem('overture.community.import', JSON.stringify({
        data: patchData,
        title: item.title,
        communityItemId: state.user?.id === item.owner_id ? item.id : null,
        previewPath: state.user?.id === item.owner_id ? item.preview_path || null : null,
      }));
      window.location.assign('/omni?editor=1');
    }
  } catch (error) {
    message('community-result-count', `Could not prepare this item: ${error.message}`, true);
  }
}

async function shareItem(item) {
  const url = new URL('/community', window.location.origin);
  url.searchParams.set('patch', item.id);
  try {
    if (navigator.share) await navigator.share({ title: item.title, text: item.description || 'Community item from Overture Instruments', url: url.href });
    else {
      await navigator.clipboard.writeText(url.href);
      message('community-result-count', 'Share link copied.');
    }
  } catch (error) {
    if (error.name !== 'AbortError') message('community-result-count', 'Could not share this link. Copy the page URL from your browser.', true);
  }
}

function addText(parent, tag, className, value) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  node.textContent = value ?? '';
  parent.append(node);
  return node;
}

async function loadAuthorProfiles(items) {
  const ids = [...new Set(items.map((item) => item.owner_id).filter(Boolean))]
    .filter((id) => !state.authorProfiles.has(id));
  if (!ids.length) return;
  const { data, error } = await supabase.from('profiles')
    .select('id,username,display_name')
    .in('id', ids);
  if (error) {
    console.warn('Could not load community author profiles:', error.message);
    return;
  }
  (data || []).forEach((profile) => state.authorProfiles.set(profile.id, profile));
}

// Patch JSON can be up to 500 KB per item. Keep it out of paginated feed
// requests and fetch it only when a user opens, auditions, downloads or edits
// a specific item. Reuse in-flight requests when multiple actions target it.
async function ensurePatchData(item) {
  if (item.patch_data !== undefined && item.patch_data !== null) return item.patch_data;
  const itemId = String(item.id);
  let pending = state.patchDataRequests.get(itemId);
  if (!pending) {
    pending = (async () => {
      const { data, error } = await supabase.from('community_patches')
        .select('patch_data')
        .eq('id', item.id)
        .maybeSingle();
      if (error) throw error;
      if (!data || data.patch_data == null) throw new Error('This community item is no longer available.');
      return normalizeCommunityItem({ ...item, patch_data: data.patch_data }).patch_data;
    })().finally(() => state.patchDataRequests.delete(itemId));
    state.patchDataRequests.set(itemId, pending);
  }
  const patchData = await pending;
  item.patch_data = patchData;
  return patchData;
}

function renderCard(item) {
  const card = document.createElement('article');
  card.className = 'community-card';
  card.dataset.communityItemId = String(item.id).toLowerCase();
  const isInstrument = item.record_type === 'instrument_preset';
  const instrumentName = INSTRUMENTS[item.instrument_id]?.name || 'Instrument preset';
  const top = addText(card, 'div', 'community-card__top', isInstrument ? instrumentName : 'OMNI PATCH');
  addText(top, 'span', '', friendlyDate(item.created_at));
  addText(card, 'h3', '', item.title);
  if (item.moderation_status === 'hidden' && state.user?.id === item.owner_id) {
    addText(card, 'span', 'community-moderation-hidden', 'HIDDEN FROM PUBLIC · UNDER REVIEW');
  }
  addText(card, 'p', 'community-card__description', item.description || 'No description provided.');

  const meta = addText(card, 'div', 'community-card__meta', '');
  const by = addText(meta, 'span', '', 'By ');
  const authorProfile = state.authorProfiles.get(item.owner_id);
  if (authorProfile?.username) {
    const authorLink = addText(by, 'a', 'community-card__author', item.author_name || authorProfile.display_name || `@${authorProfile.username}`);
    authorLink.href = `/contributions?username=${encodeURIComponent(authorProfile.username)}`;
    authorLink.title = `View @${authorProfile.username}'s contributions`;
  } else {
    by.append(document.createTextNode(item.author_name || 'OVERTURE USER'));
  }
  addText(meta, 'span', '', `${Number(item.downloads || 0).toLocaleString()} downloads`);

  const tags = addText(card, 'div', 'community-tags', '');
  (Array.isArray(item.tags) ? item.tags : []).slice(0, 8).forEach((tag) => addText(tags, 'span', 'community-tag', tag));

  card.insertBefore(tags, meta);
  const previewUrl = previewPublicUrl(item.preview_path);
  let audio = null;
  if (previewUrl) {
    audio = document.createElement('audio');
    audio.controls = true;
    audio.preload = 'none';
    audio.src = previewUrl;
    audio.setAttribute('aria-label', `Audio preview for ${item.title}`);
    card.append(audio);
  }

  const actions = addText(card, 'div', 'community-card__actions', '');
  const listen = addText(actions, 'button', 'community-button', isInstrument ? (audio ? 'PLAY PREVIEW' : 'GENERATE & PLAY') : 'LISTEN');
  listen.type = 'button';
  listen.dataset.previewButton = item.id;
  if (isInstrument) {
    const syncPlayback = () => {
      audio.addEventListener('play', () => {
        void stopPreview();
        document.querySelectorAll('#community-grid audio').forEach(other => {
          if (other !== audio) other.pause();
        });
        listen.textContent = 'PAUSE';
        listen.dataset.playing = 'true';
      });
      audio.addEventListener('pause', () => {
        listen.textContent = 'PLAY PREVIEW';
        listen.removeAttribute('data-playing');
      });
    };
    if (audio) syncPlayback();
    listen.addEventListener('click', async () => {
      if (audio) {
        try {
          if (audio.paused) await audio.play();
          else audio.pause();
        } catch (error) { message('community-result-count', error.message, true); }
        return;
      }
      listen.disabled = true;
      listen.textContent = 'RENDERING…';
      try {
        const patchData = await ensurePatchData(item);
        const blob = await generateCommunityInstrumentPreview(item.instrument_id, patchData);
        if (!card.isConnected) return;
        audio = document.createElement('audio');
        syncPlayback();
        audio.controls = true;
        audio.preload = 'none';
        audio.src = URL.createObjectURL(blob);
        audio.setAttribute('aria-label', `Generated audio preview for ${item.title}`);
        card.insertBefore(audio, actions);
        listen.textContent = 'PLAY PREVIEW';
        try {
          await audio.play();
        } catch (playError) {
          // Offline rendering may outlive the click-activation window. The
          // generated audio remains ready and can be started from its controls.
          message('community-result-count', 'Preview rendered. Press play on the audio controls to listen.');
        }
      } catch (error) {
        listen.textContent = audio ? 'PLAY PREVIEW' : 'GENERATE & PLAY';
        message('community-result-count', error.message || 'Could not generate this instrument preview.', true);
      } finally {
        listen.disabled = false;
      }
    });
  } else listen.addEventListener('click', () => auditionOmniPatch(item, listen));

  const open = addText(actions, 'button', 'community-button', isInstrument ? 'OPEN IN INSTRUMENT' : 'OPEN IN OMNI');
  open.type = 'button';
  open.addEventListener('click', async () => {
    const label = open.textContent;
    open.disabled = true;
    open.textContent = 'PREPARING…';
    try {
      await openItem(item);
    } finally {
      open.disabled = false;
      open.textContent = label;
    }
  });
  const utility = addText(card, 'div', 'community-card__utility', '');
  const download = addText(utility, 'button', 'community-button', 'Download');
  download.type = 'button';
  download.addEventListener('click', async () => {
    download.disabled = true;
    download.textContent = 'PREPARING…';
    try {
      await downloadJSON(item);
    } catch (error) {
      message('community-result-count', error.message || 'Could not download this item.', true);
    } finally {
      download.disabled = false;
      download.textContent = 'Download';
    }
  });
  const share = addText(utility, 'button', 'community-button', 'Share');
  share.type = 'button';
  share.addEventListener('click', () => shareItem(item));

  if (item.owner_id !== state.user?.id) {
    const report = addText(utility, 'button', 'community-button community-button--report', 'Report');
    report.type = 'button';
    report.addEventListener('click', () => openReport(item));
  }

  if (state.user?.id && item.owner_id === state.user.id) {
    const edit = addText(utility, 'button', 'community-button', 'EDIT');
    edit.type = 'button';
    edit.addEventListener('click', async () => {
      edit.disabled = true;
      edit.textContent = 'LOADING…';
      try {
        await beginEdit(item);
      } catch (error) {
        message('community-result-count', error.message || 'Could not load this item for editing.', true);
      } finally {
        edit.disabled = false;
        edit.textContent = 'EDIT';
      }
    });
    const remove = addText(utility, 'button', 'community-button', 'DELETE');
    remove.type = 'button'; remove.addEventListener('click', () => deleteItem(item));
  }
  return card;
}

function renderCardOnce(item, { prepend = false } = {}) {
  const grid = byId('community-grid');
  const itemId = String(item.id).toLowerCase();
  const existing = state.renderedCards.get(itemId);
  if (existing?.isConnected) {
    if (prepend && existing !== grid.firstElementChild) grid.prepend(existing);
    return existing;
  }

  const card = renderCard(item);
  state.renderedCards.set(itemId, card);
  if (prepend) grid.prepend(card);
  else grid.append(card);
  return card;
}

async function loadPatches({ append = false } = {}) {
  if (!supabase) return;
  if (state.loading) {
    state.pendingAppend = state.reloadPending ? state.pendingAppend && append : append;
    state.reloadPending = true;
    return;
  }
  state.loading = true;
  const grid = byId('community-grid');
  if (!append) {
    state.offset = 0;
    state.items = [];
    void stopPreview();
    grid.querySelectorAll('audio').forEach(audio => {
      audio.pause();
      if (audio.src.startsWith('blob:')) URL.revokeObjectURL(audio.src);
    });
    state.renderedCards.clear();
    grid.replaceChildren();
  }
  byId('community-load-more').hidden = true;
  byId('community-empty').hidden = true;
  message('community-result-count', 'Loading community items…');
  try {
    let query = supabase.from('community_patches')
      .select('id,owner_id,record_type,instrument_id,title,description,author_name,tags,visibility,moderation_status,preview_path,downloads,created_at');
    if (state.mine && state.user) query = query.eq('owner_id', state.user.id);
    else query = query.eq('visibility', 'public').eq('moderation_status', 'visible');
    const search = byId('community-search').value.trim().toLowerCase().replace(/[^a-z0-9\s-]/g, '').slice(0, 50);
    if (search) {
      const tagTerms = [...new Set(search.split(/\\s+/).filter(Boolean))].map((term) => `tags.cs.{${term}}`);
      query = query.or([`title.ilike.%${search}%`, `description.ilike.%${search}%`, ...tagTerms].join(','));
    }
    const type = byId('community-filter-type').value;
    if (type !== 'all') query = query.eq('record_type', type);
    query = query.order(byId('community-sort').value, { ascending: false }).range(state.offset, state.offset + state.pageSize);
    const { data, error } = await query;
    if (error) throw error;

    const rows = data || [];
    const page = rows.slice(0, state.pageSize).map(normalizeCommunityItem);
    await loadAuthorProfiles(page);

    // Keep pagination state unique by record ID, even if requests overlap.
    const knownIds = new Set(append ? state.items.map((item) => String(item.id).toLowerCase()) : []);
    const uniquePage = page.filter((item) => {
      const id = String(item.id).toLowerCase();
      if (knownIds.has(id)) return false;
      knownIds.add(id);
      return true;
    });
    state.items = append ? [...state.items, ...uniquePage] : uniquePage;
    state.offset += page.length;
    state.hasMore = rows.length > state.pageSize;

    // A direct-linked item stays visible across feed refreshes and pagination.
    if (state.directItem) renderCardOnce(state.directItem, { prepend: true });
    uniquePage.forEach((item) => renderCardOnce(item));

    const directItemInFeed = state.directItem
      && state.items.some((item) => String(item.id).toLowerCase() === String(state.directItem.id).toLowerCase());
    const visibleCount = state.items.length + (state.directItem && !directItemInFeed ? 1 : 0);
    byId('community-result-count').textContent = `${visibleCount}${state.hasMore ? '+' : ''} items`;
    byId('community-empty').hidden = visibleCount !== 0;
    byId('community-load-more').hidden = !state.hasMore;
  } catch (error) {
    message('community-result-count', error.message || 'Could not load community items.', true);
  } finally {
    state.loading = false;
    if (state.reloadPending) {
      const nextAppend = state.pendingAppend;
      state.reloadPending = false;
      state.pendingAppend = false;
      void loadPatches({ append: nextAppend });
    }
  }
}

async function beginEdit(item, { preserveDraft = false } = {}) {
  const patchData = await ensurePatchData(item);
  state.editingId = item.id;
  state.editingOriginalPreviewPath = item.preview_path || null;
  byId('community-edit-id').value = String(item.id);
  const type = item.record_type || 'omni_patch';
  if (!preserveDraft) setDraft(patchData, type, item.instrument_id, item.title, readCommunityPresetMetadata(patchData));
  else {
    state.draftType = type;
    state.draftInstrument = item.instrument_id || null;
    state.draftPresetSelection = readCommunityPresetMetadata(patchData);
    byId('community-record-type').value = type;
    byId('community-instrument').value = type === 'omni_patch' ? 'omni' : (item.instrument_id || 'little-phatty');
  }
  syncContentType();
  if (!preserveDraft) byId('community-title').value = item.title;
  byId('community-description').value = item.description || '';
  byId('community-tags').value = (item.tags || []).join(', ');
  byId('community-visibility').value = item.visibility;
  byId('community-audio-file').value = '';
  clearRecordedPreview();
  syncRecordPreviewOption();
  byId('community-publish-form').querySelector('[type="submit"]').textContent = 'UPDATE ITEM';
  byId('community-publish-status').textContent = 'Editing your published item. Its current audio preview is retained unless replaced.';
  setPublishOpen(true);
}

async function deleteItem(item) {
  if (!confirm(`Delete "${item.title}" from the community library? This cannot be undone.`)) return;
  try {
    const { error } = await supabase.from('community_patches').delete().eq('id', item.id);
    if (error) throw error;
    if (item.preview_path) {
      const { error: storageError } = await supabase.storage.from('community-previews').remove([item.preview_path]);
      if (storageError) console.warn('Community preview could not be removed:', storageError.message);
    }
    message('community-result-count', 'Item deleted.');
    await loadPatches();
  } catch (error) {
    message('community-result-count', error.message || 'Could not delete this item.', true);
  }
}

async function publishItem(event) {
  event.preventDefault();
  if (!state.user) {
    message('community-publish-status', 'Sign in with your email before publishing.', true);
    byId('community-account-link').hidden = false;
    return;
  }
  const submit = byId('community-publish-form').querySelector('[type="submit"]');
  if (state.moderationStatus?.can_publish === false) {
    message('community-publish-status', 'Your account is currently restricted from Community publishing.', true);
    return;
  }
  submit.disabled = true;
  message('community-publish-status', 'Publishing…');
  let uploadedPath = null;
  try {
    const recordType = byId('community-record-type').value;
    const instrumentId = recordType === 'instrument_preset' ? byId('community-instrument').value : null;
    const editingId = state.editingId || byId('community-edit-id').value || null;
    if (editingId && (!state.user?.id || state.editingId !== editingId)) {
      throw new Error('The original Community item could not be verified for editing. Reopen it from your contributions and try again.');
    }
    const editingOriginalPreviewPath = state.editingOriginalPreviewPath;
    let data = state.draft;
    let presetSelection = state.draftPresetSelection;
    let file = byId('community-patch-file').files?.[0];
    if (file) {
      if (file.size > 524288) throw new Error('Preset files must be 512 KB or smaller.');
      const parsed = JSON.parse(await file.text());
      if (recordType === 'instrument_preset') presetSelection = parsed.presetSelection || readCommunityPresetMetadata(parsed.data ?? parsed.patch ?? parsed);
      data = recordType === 'omni_patch'
        ? await extractOmniPatch(parsed)
        : extractInstrumentPreset(parsed, instrumentId);
    } else if (state.draftType !== recordType || (recordType === 'instrument_preset' && state.draftInstrument !== instrumentId)) {
      data = null;
    }
    if (!data) throw new Error(recordType === 'omni_patch'
      ? 'Choose an OMNI patch file or use OMNI’s COMMUNITY button.'
      : 'Choose an exported instrument preset JSON file.');
    if (recordType === 'omni_patch') data = (await loadOmniGraph()).validatePatch(data);
    else data = extractInstrumentPreset(data, instrumentId);
    const title = byId('community-title').value.trim();
    if (title.length < 3 || title.length > 80) throw new Error('The title must be between 3 and 80 characters.');
    // Keep the user-facing Community title in instrument formats that carry
    // their own patch name, rather than letting a factory name win on import.
    if (Object.prototype.hasOwnProperty.call(data, 'name')) data.name = title.slice(0, 60);
    const storedPatchData = recordType === 'instrument_preset' ? attachCommunityPresetMetadata(data, presetSelection) : data;
    const bytes = new TextEncoder().encode(JSON.stringify(storedPatchData)).byteLength;
    if (bytes > 500000) throw new Error('This preset is too large to publish (maximum 500 KB).');
    const tags = [...new Set(byId('community-tags').value.split(',').map((tag) => tag.trim().toLowerCase()).filter(Boolean))].slice(0, 8);
    const previewFile = byId('community-audio-file').files?.[0];
    let previewPath = null;
    const itemId = editingId || crypto.randomUUID();
    const existingPreviewIsGenerated = String(editingOriginalPreviewPath || '').includes('/auto-preview-');
    if (previewFile) {
      const mime = await validateUserAudioFile(previewFile);
      message('community-publish-status', 'Uploading your audio preview…');
      previewPath = await uploadCommunityPreview(previewFile, itemId, 'preview', mime);
      uploadedPath = previewPath;
    } else if (recordType === 'instrument_preset' && (!editingId || !editingOriginalPreviewPath || existingPreviewIsGenerated)) {
      message('community-publish-status', 'Rendering an automatic instrument preview…');
      const generatedAudio = await generateCommunityInstrumentPreview(instrumentId, data);
      previewPath = await uploadCommunityPreview(generatedAudio, itemId, 'auto-preview', 'audio/wav');
      uploadedPath = previewPath;
    } else if (editingId && editingOriginalPreviewPath) {
      // Existing user-uploaded recordings are retained unless replaced.
      previewPath = editingOriginalPreviewPath;
    }

    const { data: authorProfile } = await supabase.from('profiles').select('username,display_name').eq('id', state.user.id).maybeSingle();
    const userName = authorProfile?.display_name || authorProfile?.username || 'Overture user';
    const record = {
      record_type: recordType,
      instrument_id: instrumentId,
      title,
      description: byId('community-description').value.trim().slice(0, 600),
      author_name: String(userName).slice(0, 48),
      tags,
      visibility: byId('community-visibility').value,
      patch_data: storedPatchData,
    };
    if (previewPath) record.preview_path = previewPath;
    else if (!editingId) record.preview_path = null;

    let result;
    if (editingId) {
      result = await supabase.from('community_patches').update(record)
        .eq('id', editingId).eq('owner_id', state.user.id).select('id').single();
    } else {
      result = await supabase.from('community_patches').insert({ ...record, owner_id: state.user.id }).select('id').single();
    }
    if (result.error) throw result.error;

    if (previewPath && editingOriginalPreviewPath && previewPath !== editingOriginalPreviewPath) {
      await supabase.storage.from('community-previews').remove([editingOriginalPreviewPath]);
    }
    state.editingId = null;
    byId('community-edit-id').value = '';
    state.editingOriginalPreviewPath = null;
    state.draft = data;
    state.draftType = recordType;
    state.draftInstrument = instrumentId;
    state.draftPresetSelection = presetSelection;
    try { sessionStorage.removeItem('overture.community.draft'); } catch { /* optional draft */ }
    byId('community-patch-file').value = '';
    byId('community-audio-file').value = '';
    clearRecordedPreview();
    byId('community-publish-form').querySelector('[type="submit"]').textContent = 'PUBLISH ITEM';
    message('community-publish-status', editingId
      ? 'Updated. Your changes are saved to the existing Community item.'
      : 'Published. Your item is now available in the community library.');
    state.mine = false;
    byId('community-my-items').textContent = 'MY ITEMS';
    await loadPatches();
  } catch (error) {
    if (uploadedPath) {
      try { await supabase.storage.from('community-previews').remove([uploadedPath]); } catch { /* best effort cleanup */ }
    }
    message('community-publish-status', error.message || 'Could not publish this item.', true);
  } finally {
    submit.disabled = false;
  }
}

function renderAccount(session) {
  const status = byId('community-account-status');
  if (!supabaseConfigured) {
    status.textContent = 'Community backend not configured.';
    byId('community-setup').hidden = false;
    byId('community-publish-open').disabled = true;
    byId('community-my-items').hidden = true;
    byId('community-my-items').textContent = 'MY ITEMS';
    return;
  }
  byId('community-setup').hidden = true;
  state.user = session?.user || null;
  if (state.user) {
    status.textContent = 'You are signed in to Overture. You can publish and manage your community patches.';
    byId('community-account-link').hidden = true;
    byId('community-signout').hidden = false;
    byId('community-my-items').hidden = false;
    byId('community-publish-open').disabled = false;
  } else {
    status.textContent = 'Sign in to publish and manage your items. Browsing and downloading public items does not require an account.';
    byId('community-account-link').hidden = false;
    byId('community-signout').hidden = true;
    byId('community-my-items').hidden = true;
    byId('community-publish-open').disabled = true;
    state.mine = false;
  }
}

async function updateAccount() {
  if (!supabaseConfigured) { renderAccount(null); return; }
  const { data, error } = await supabase.auth.getSession();
  if (error) message('community-account-status', error.message, true);
  renderAccount(data?.session || null);
  await refreshModerationStatus();
}

function formatStrikeStatus(status) {
  if (!status) return '';
  if (status.protected) return 'Protected maintainer account · exempt from Community strikes, suspensions and moderation takedowns.';
  if (status.banned) return 'Community publishing is permanently disabled for this account.';
  if (status.suspended_until && new Date(status.suspended_until).getTime() > Date.now()) {
    return `Community publishing is suspended until ${new Date(status.suspended_until).toLocaleString()}.`;
  }
  if (status.strikes === 1) return 'Community warning: one upheld violation. A further upheld report will result in a 7-day publishing suspension.';
  if (status.strikes > 1) return `${status.strikes} upheld Community violations. Further violations may result in a longer suspension or permanent ban.`;
  return 'Community account in good standing.';
}

async function refreshModerationStatus() {
  const statusNode = byId('community-moderation-status');
  const moderationPanel = byId('community-moderation-panel');
  const publishButton = byId('community-publish-form').querySelector('[type="submit"]');
  state.moderationStatus = null;
  if (!state.user) {
    statusNode.textContent = '';
    moderationPanel.hidden = true;
    publishButton.disabled = false;
    return;
  }

  const { data, error } = await supabase.rpc('get_community_account_status');
  if (error) {
    statusNode.textContent = 'Community moderation status is unavailable. Please contact Overture support if publishing is blocked.';
    console.warn('Could not load Community moderation status:', error.message);
    moderationPanel.hidden = true;
    return;
  }

  state.moderationStatus = data || null;
  statusNode.textContent = formatStrikeStatus(state.moderationStatus);
  publishButton.disabled = state.moderationStatus?.can_publish === false;

  if (state.moderationStatus?.protected) {
    moderationPanel.hidden = false;
    await refreshModerationReports();
  } else {
    moderationPanel.hidden = true;
  }
}

const REPORT_REASONS = {
  inappropriate_audio: 'Inappropriate audio',
  hate_or_harassment: 'Hate speech or harassment',
  sexual_content: 'Sexual content',
  threats_or_violence: 'Threats or violence',
  copyright_or_ownership: 'Copyright or ownership',
  spam_or_misleading: 'Spam or misleading content',
  other: 'Other',
};

function openReport(item) {
  if (!state.user) {
    window.location.assign('/account?returnTo=%2Fcommunity');
    return;
  }
  state.reportingItemId = item.id;
  byId('community-report-reason').value = 'inappropriate_audio';
  byId('community-report-details').value = '';
  message('community-report-status', '');
  byId('community-report-dialog').showModal();
}

async function submitReport(event) {
  event.preventDefault();
  if (!state.reportingItemId || !state.user) return;
  const submit = byId('community-report-form').querySelector('[type="submit"]');
  submit.disabled = true;
  message('community-report-status', 'Submitting report…');
  try {
    const { data, error } = await supabase.rpc('submit_community_patch_report', {
      p_patch_id: state.reportingItemId,
      p_reason: byId('community-report-reason').value,
      p_details: byId('community-report-details').value.trim(),
    });
    if (error) throw error;
    if (!data?.ok) throw new Error('The report could not be submitted.');
    byId('community-report-dialog').close();
    state.reportingItemId = null;
    message('community-result-count', 'Report submitted privately. An Overture moderator will review it.');
  } catch (error) {
    message('community-report-status', error.message || 'Could not submit this report.', true);
  } finally {
    submit.disabled = false;
  }
}

async function refreshModerationReports() {
  const list = byId('community-moderation-list');
  const status = byId('community-moderation-queue-status');
  const empty = byId('community-moderation-empty');
  list.replaceChildren();
  status.textContent = 'Loading open reports…';
  empty.hidden = true;
  try {
    const { data, error } = await supabase.rpc('get_community_moderation_reports');
    if (error) throw error;
    const reports = Array.isArray(data) ? data : [];
    status.textContent = `${reports.length} open report${reports.length === 1 ? '' : 's'}`;
    empty.hidden = reports.length !== 0;
    reports.forEach((report) => {
      const card = addText(list, 'article', 'community-moderation-card', '');
      addText(card, 'h3', '', report.patch_title || 'Deleted Community item');
      addText(card, 'p', 'community-moderation-meta',
        `${REPORT_REASONS[report.reason] || report.reason} · reported by @${report.reporter_username || 'unknown'} · creator @${report.patch_owner_username || 'unknown'} · ${friendlyDate(report.reported_at)}`);
      if (report.details) addText(card, 'p', 'community-moderation-details', report.details);
      const actions = addText(card, 'div', 'community-moderation-actions', '');
      [
        ['DISMISS', 'dismiss'],
        ['ISSUE STRIKE', 'strike'],
        ['STRIKE + HIDE PATCH', 'strike_and_hide'],
      ].forEach(([label, action]) => {
        const button = addText(actions, 'button', 'community-button', label);
        button.type = 'button';
        button.addEventListener('click', () => reviewReport(report, action, button));
      });
    });
  } catch (error) {
    status.textContent = error.message || 'Could not load moderation reports.';
  }
}

async function reviewReport(report, action, button) {
  const prompts = {
    dismiss: 'Dismiss this report without issuing a strike?',
    strike: 'Uphold this report and issue an account strike?',
    strike_and_hide: 'Uphold this report, issue an account strike, and hide the patch?',
  };
  if (!confirm(prompts[action])) return;
  const note = prompt('Optional private moderator note:', '') ?? '';
  button.disabled = true;
  try {
    const { data, error } = await supabase.rpc('review_community_patch_report', {
      p_report_id: report.report_id,
      p_action: action,
      p_note: note,
    });
    if (error) throw error;
    if (data?.status === 'protected') {
      message('community-moderation-status', 'The creator is a protected account. No strike or content action was applied.');
    } else if (data?.status === 'dismissed') {
      message('community-moderation-status', 'Report dismissed. No strike was issued.');
    } else if (data?.status === 'actioned') {
      const consequence = data.banned ? 'The creator is permanently banned from Community publishing.'
        : data.suspended_until && new Date(data.suspended_until).getTime() > Date.now()
          ? `Publishing suspended until ${new Date(data.suspended_until).toLocaleString()}.`
          : 'A warning was recorded.';
      message('community-moderation-status', `Strike ${data.strikes}. ${consequence}`);
    }
    await refreshModerationReports();
    await loadPatches();
  } catch (error) {
    message('community-moderation-status', error.message || 'Could not review this report.', true);
    button.disabled = false;
  }
}

async function initialise() {
  if (!supabaseConfigured) {
    renderAccount(null);
    return;
  }
  try {
    await configureSupabase();
  } catch (error) {
    byId('community-setup').hidden = false;
    byId('community-account-status').textContent = `Supabase could not be loaded: ${error.message || error}`;
    byId('community-publish-open').disabled = true;
    byId('community-my-items').hidden = true;
    return;
  }

  ensureCommunityInstrumentOptions();
  const params = new URLSearchParams(window.location.search);
  const requestedType = params.get('type');
  if (['omni_patch', 'instrument_preset'].includes(requestedType)) {
    byId('community-filter-type').value = requestedType;
  }
  const importedDraft = await readDraft();
  if (importedDraft) {
    setDraft(importedDraft.data, importedDraft.type, importedDraft.instrumentId, importedDraft.title, importedDraft.presetSelection);
    if (importedDraft.editingItemId) {
      state.editingId = importedDraft.editingItemId;
      state.editingOriginalPreviewPath = importedDraft.editingOriginalPreviewPath || null;
      byId('community-edit-id').value = String(importedDraft.editingItemId);
      byId('community-publish-form').querySelector('[type="submit"]').textContent = 'UPDATE ITEM';
      message('community-publish-status', 'Editing the existing Community item. Its description, tags, visibility and preview will be retained.');
    }
  }

  byId('community-publish-open').addEventListener('click', () => setPublishOpen(true));
  byId('community-publish-close').addEventListener('click', () => setPublishOpen(false));
  byId('community-publish-form').addEventListener('submit', publishItem);
  byId('community-audio-file').addEventListener('change', () => {
    syncAudioConfirmationRequirement();
    const file = byId('community-audio-file').files?.[0];
    if (file) renderRecordedPreview(file);
    else clearRecordedPreview();
  });
  byId('community-record-preview').addEventListener('click', openCommunityInstrumentRecorder);
  window.addEventListener('message', receiveCommunityPreviewRecording);
  syncAudioConfirmationRequirement();
  byId('community-report-form').addEventListener('submit', submitReport);
  byId('community-report-close').addEventListener('click', () => byId('community-report-dialog').close());
  byId('community-report-cancel').addEventListener('click', () => byId('community-report-dialog').close());
  byId('community-moderation-refresh').addEventListener('click', () => refreshModerationReports());
  byId('community-record-type').addEventListener('change', syncContentType);
  byId('community-instrument').addEventListener('change', () => {
    state.draftType = 'instrument_preset';
    state.draftInstrument = byId('community-instrument').value;
    syncRecordPreviewOption();
  });
  syncContentType();
  byId('community-patch-file').addEventListener('change', async (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    try {
      if (file.size > 524288) throw new Error('Preset files must be 512 KB or smaller.');
      const parsed = JSON.parse(await file.text());
      const type = byId('community-record-type').value;
      const instrumentId = type === 'instrument_preset' ? byId('community-instrument').value : null;
      const data = type === 'omni_patch' ? await extractOmniPatch(parsed) : extractInstrumentPreset(parsed, instrumentId);
      setDraft(data, type, instrumentId, parsed.name || file.name.replace(/\.json$/i, ''));
    } catch (error) {
      state.draft = null;
      syncRecordPreviewOption();
      message('community-publish-status', error.message || 'Invalid preset file.', true);
      byId('community-draft-status').textContent = 'The selected file could not be validated for this content type.';
    }
  });
  byId('community-signout').addEventListener('click', async () => {
    const { error } = await supabase.auth.signOut();
    if (error) message('community-account-status', error.message, true);
    renderAccount(null);
    await loadPatches();
  });
  byId('community-my-items').addEventListener('click', () => {
    state.mine = !state.mine;
    byId('community-my-items').textContent = state.mine ? 'PUBLIC LIBRARY' : 'MY ITEMS';
    loadPatches();
  });
  byId('community-sort').addEventListener('change', () => loadPatches());
  byId('community-filter-type').addEventListener('change', (event) => {
    const url = new URL(location.href);
    if (event.target.value === 'all') url.searchParams.delete('type');
    else url.searchParams.set('type', event.target.value);
    history.replaceState(history.state, '', url);
    loadPatches();
  });
  byId('community-search').addEventListener('input', () => {
    clearTimeout(state.searchTimer);
    state.searchTimer = setTimeout(() => loadPatches(), 250);
  });
  byId('community-load-more').addEventListener('click', () => loadPatches({ append: true }));

  // Do not call auth methods inside this callback: Supabase serializes auth
  // state changes and recursive auth calls can deadlock its internal lock.
  supabase.auth.onAuthStateChange((event, session) => {
    renderAccount(session);
    if (event !== 'INITIAL_SESSION') setTimeout(() => {
      void refreshModerationStatus();
      if (!state.mine) void loadPatches();
    }, 0);
  });

  await updateAccount();
  if (params.get('publish') === '1') {
    if (state.user || importedDraft) setPublishOpen(true);
    else {
      const signIn = byId('community-account-link');
      signIn.href = '/account?returnTo=' + encodeURIComponent('/community?publish=1');
      signIn.focus();
      signIn.scrollIntoView({ block:'center' });
    }
  }
  await loadPatches();

  const requestedPatch = params.get('patch');
  const editRequested = params.get('edit') === '1';
  if (requestedPatch) {
    const requestedId = String(requestedPatch).toLowerCase();
    let item = state.items.find((entry) => String(entry.id).toLowerCase() === requestedId);
    if (!item) {
      const { data, error } = await supabase.rpc('get_community_patch_by_id', { p_patch_id: requestedPatch });
      item = normalizeCommunityItem(Array.isArray(data) ? data[0] : data);
      if (error) {
        message('community-result-count', error.message || 'The shared item could not be opened.', true);
      } else if (item) {
        await loadAuthorProfiles([item]);
      }
    }
    if (item) {
      state.directItem = item;
      const sharedCard = renderCardOnce(item, { prepend: true });
      sharedCard.classList.add('is-shared');
      byId('community-empty').hidden = true;
      if (!editRequested) sharedCard.scrollIntoView({ block:'center' });
    }
    if (item && editRequested) {
      if (state.user?.id && item.owner_id === state.user.id) {
        const preserveDraft = !!importedDraft?.editingItemId
          && String(importedDraft.editingItemId) === String(item.id);
        try {
          await beginEdit(item, { preserveDraft });
        } catch (error) {
          message('community-result-count', error.message || 'Could not load this item for editing.', true);
        }
      } else message('community-result-count', 'Only the owner can edit this contribution.', true);
    }
  }
}

initialise();
