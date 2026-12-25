/** omni.js - OMNI modular instrument designer: library, canvas, inspector, toolbar, performance input. */
// Load the engine in observable batches. Static imports would delay all startup
// code until every dependency had arrived, leaving the progress bar at zero.
const boot = window.__overtureOmniBoot;
const bootStartedAt = performance.now();
const dependencyGroups = [
  // Keep this order aligned with the first four module bindings below.
  ['./omni/modules.js?v=20261118-organ-drawbar-r1', './omni/moduleInfo.js?v=20261117-omni-module-expansion-r3', './omni/graph.js?v=20261223-panel-r1', './omni/templates.js?v=20261223-panel-r1'],
  ['./shared/presetStore.js', './shared/audioRecorder.js', './shared/midiRecorder.js'],
  ['../ui/Keyboard.js', '../ui/Wheel.js', './engine/MidiManager.js'],
  ['./shared/panel.js', './shared/midiMap.js']
];
let completedGroups = 0;
const loaded = [];
for (let groupIndex = 0; groupIndex < dependencyGroups.length; groupIndex += 1) {
  const group = dependencyGroups[groupIndex];
  for (const path of group) {
    boot?.update?.(
      4 + completedGroups * 11,
      'Preparing the module library and audio engine…',
      `Loading ${path.split('/').pop().split('?')[0]} (${groupIndex + 1}/${dependencyGroups.length})`
    );
    try {
      loaded.push(await import(path));
    } catch (error) {
      console.error(`[OMNI] Failed to load dependency: ${path}`, error);
      boot?.fail?.('OMNI could not load a required module', `${path.split('/').pop().split('?')[0]}: ${error?.message || String(error)}`);
      throw error;
    }
  }
  completedGroups += 1;
  boot?.update?.(4 + completedGroups * 11, 'Loading the synthesis engine…', `Loaded dependency group ${completedGroups} of ${dependencyGroups.length}`);
  await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
}
const [
  { MODULES, CATEGORIES, SIGNAL_COLORS, modulePorts },
  { MODULE_INFO, assertModuleInfoCoverage },
  { defaultPatch, validatePatch, connectionError, LiveGraph, patchToSVG, defaultParams },
  { TEMPLATES, templatePreview },
  { PresetStore, downloadText, pickFile },
  { AudioRecorder },
  { MidiRecorder },
  { Keyboard },
  { PitchWheel, ModWheel },
  { MidiManager, midiNoteName },
  { noteToMidi, KEY_TO_SEMI },
  { registerMidiTarget, registerMidiTargetProvider }
] = loaded;
assertModuleInfoCoverage(MODULES);

const el = (tag, cls, parent, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; if (parent) parent.appendChild(n); return n; };
const uid = (p) => `${p}${Math.random().toString(36).slice(2, 8)}`;
const updateRangeFill = (input) => {
  const min = Number(input.min), max = Number(input.max), value = Number(input.value);
  const ratio = Number.isFinite(value) && max > min ? Math.min(1, Math.max(0, (value - min) / (max - min))) : 0;
  input.style.setProperty('--omni-slider-fill', `${ratio * 100}%`);
};
const ORGAN_DRAWBARS = [
  { key: 'drawbar1', label: '16′', name: '16 foot' },
  { key: 'drawbar2', label: '5⅓′', name: '5 and one-third foot' },
  { key: 'drawbar3', label: '8′', name: '8 foot' },
  { key: 'drawbar4', label: '4′', name: '4 foot' },
  { key: 'drawbar5', label: '2⅔′', name: '2 and two-thirds foot' },
  { key: 'drawbar6', label: '2′', name: '2 foot' },
  { key: 'drawbar7', label: '1⅗′', name: '1 and three-fifths foot' },
  { key: 'drawbar8', label: '1⅓′', name: '1 and one-third foot' },
  { key: 'drawbar9', label: '1′', name: '1 foot' },
];
const NS = 'http://www.w3.org/2000/svg';

class OmniApp {
  constructor() {
    this.store = new PresetStore({ key: 'overture.omni.patches', version: 2, validate: validatePatch, migrations: { 1: (stored) => ({ ...stored, version: 2 }) } });
    this.patch = defaultPatch();
    this.workspaceRestored = false;
    this.currentId = null;
    let launchOpened = false;
    try {
      const launchRaw = sessionStorage.getItem('overture.omni.launch-patch');
      if (launchRaw) {
        launchOpened = true;
        sessionStorage.removeItem('overture.omni.launch-patch');
        const launch = JSON.parse(launchRaw);
        this.patch = validatePatch(launch.data);
        this.currentId = launch.source === 'local' ? launch.id : null;
        this.launchCloudId = launch.source === 'account' ? launch.id : null;
        this.workspaceRestored = false;
      }
    } catch (error) { console.warn('Could not open the selected OMNI patch.', error); }
    this.view = { x: 20, y: 20, scale: 0.66 };
    let savedWorkspace = null;
    try {
      const raw = localStorage.getItem('overture.omni.workspace.v1');
      if (raw) {
        const candidate = JSON.parse(raw);
        if (!launchOpened && candidate?.version === 1 && candidate.patch) {
          const patch = validatePatch(candidate.patch);
          savedWorkspace = candidate;
          this.patch = patch;
          if (candidate.view && ['x', 'y', 'scale'].every((key) => Number.isFinite(Number(candidate.view[key])))) {
            this.view = { x: Number(candidate.view.x), y: Number(candidate.view.y), scale: Math.min(2.5, Math.max(0.3, Number(candidate.view.scale))) };
          }
          this.currentId = candidate.currentId || null;
          this.workspaceRestored = true;
        }
      }
    } catch (error) { console.warn('Could not restore the local OMNI workspace.', error); }
    try {
      const communityImport = sessionStorage.getItem('overture.community.import');
      if (communityImport) {
        sessionStorage.removeItem('overture.community.import');
        const payload = JSON.parse(communityImport);
        const patchData = payload?.data && payload?.communityItemId ? payload.data : payload;
        this.patch = validatePatch(patchData);
        this.currentId = null;
        this.workspaceRestored = false;
        this.communitySource = payload?.communityItemId ? {
          id: payload.communityItemId, title: payload.title || this.patch.name, previewPath: payload.previewPath || null,
        } : null;
        this.msgOnLoad = `Loaded "${this.communitySource?.title || this.patch.name}" from the community library.`;
      }
    } catch (error) {
      try { sessionStorage.removeItem('overture.community.import'); } catch { /* storage may be unavailable */ }
      console.warn('Could not open the community patch.', error);
    }
    try { this.performanceVisible = localStorage.getItem('overture.omni.performance-visible') !== 'false'; }
    catch { this.performanceVisible = true; }
    if (savedWorkspace && typeof savedWorkspace.performanceVisible === 'boolean' && !this.communitySource) this.performanceVisible = savedWorkspace.performanceVisible;
    const keyboardModule = this.patch.modules.find((module) => module.type === 'keyboard');
    this.workspaceView = 'engine';
    this.voiceMode = keyboardModule ? (Number(keyboardModule.params?.mode) === 1 ? 'mono' : 'poly') : (savedWorkspace?.voiceMode === 'mono' ? 'mono' : 'poly');
    this.octaveShift = Number.isFinite(Number(savedWorkspace?.octaveShift)) ? Math.min(3, Math.max(-3, Number(savedWorkspace.octaveShift))) : 0;
    this.keyboardPointerNotes = new Map();
    this.performanceListeners = new Set();
    this.pitchBend = 0; this.modWheelValue = 0; this._modKeyDirection = 0; this._modRampRAF = null;
    this._wireResizeObserver = typeof ResizeObserver === 'function' ? new ResizeObserver(() => this.renderWires()) : null;
    this.ctx = null; this.live = null; this.selected = null; this.selectedWire = null; this.pending = null;
    this.selectedModules = new Set(); this.clipboard = null; this.snapEnabled = true;
    this.audioRecorder = null; this.midiRecorder = new MidiRecorder();
    this.view = this.view || { x: 20, y: 20, scale: 0.66 }; this.history = []; this.future = []; this.rebuildTimer = null;
    this._build();
    window.addEventListener('pagehide', () => this.persistWorkspace());
  }

  initialize() {
    this.render();
    this.pushHistory();
    if (this.msgOnLoad) this.msg(this.msgOnLoad);
    this._bindMidi();
    this._bindKeys();
    return this;
  }

  // ------------------------------------------------------------------ layout
  _build() {
    const root = document.getElementById('omni-root');
    const bar = el('header', 'omni-app-header', root);
    this.appHeader = bar;
    const topbar = el('div', 'omni-topbar', bar);
    const brand = el('div', 'omni-logo', topbar);
    brand.innerHTML = '<a class="omni-logo-mark" href="/omni" title="Back to Overture OMNI"><img src="/ui/Logos/OvertureLogo.png" alt="Overture"></a><span class="omni-logo-wording"><strong>OMNI</strong></span>';
    const project = el('label', 'omni-project', topbar);
    el('span', 'omni-project-label', project, 'INSTRUMENT');
    this.nameInput = el('input', 'omni-name', project); this.nameInput.value = this.patch.name; this.nameInput.placeholder = 'Untitled instrument'; this.nameInput.setAttribute('aria-label', 'Instrument name'); this.nameInput.addEventListener('change', () => { this.patch.name = this.nameInput.value.slice(0, 60) || 'Untitled'; this.nameInput.value = this.patch.name; this.pushHistory(); });
    this.viewSwitch = el('div', 'omni-view-switch', topbar);
    this.viewSwitch.setAttribute('role', 'group'); this.viewSwitch.setAttribute('aria-label', 'Instrument design workspace');
    this.engineViewButton = el('button', 'omni-view-switch__button', this.viewSwitch, 'ENGINE VIEW');
    this.frontViewButton = el('button', 'omni-view-switch__button', this.viewSwitch, 'FRONT-END VIEW');
    [this.engineViewButton, this.frontViewButton].forEach((button) => { button.type = 'button'; });
    this.engineViewButton.addEventListener('click', () => this.setWorkspaceView('engine'));
    this.frontViewButton.addEventListener('click', () => this.setWorkspaceView('front'));
    this.status = el('div', 'omni-status', topbar, 'Ready. Power on the audio to hear the instrument.');

    this.fullscreenBtn = el('button', 'omni-fullscreen-toggle', topbar);
    this.fullscreenBtn.type = 'button';
    this.fullscreenBtn.setAttribute('aria-pressed', 'false');
    const fullscreenIcon = (active) => active
      ? '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 3v6H3M15 3v6h6M21 15h-6v6M3 15h6v6"/></svg>'
      : '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 3H5a2 2 0 0 0-2 2v3M16 3h3a2 2 0 0 1 2 2v3M21 16v3a2 2 0 0 1-2 2h-3M8 21H5a2 2 0 0 1-2-2v-3"/></svg>';
    const syncFullscreenButton = () => {
      const active = Boolean(document.fullscreenElement);
      this.fullscreenBtn.innerHTML = fullscreenIcon(active);
      this.fullscreenBtn.setAttribute('aria-label', active ? 'Exit fullscreen' : 'Enter fullscreen');
      this.fullscreenBtn.title = active ? 'Exit fullscreen' : 'Enter fullscreen';
      this.fullscreenBtn.setAttribute('aria-pressed', String(active));
    };
    this.fullscreenBtn.addEventListener('click', async () => {
      try {
        if (document.fullscreenElement) {
          await document.exitFullscreen();
          return;
        }
        const editor = document.getElementById('omni-root');
        if (!editor?.requestFullscreen) {
          this.msg('Fullscreen is not supported by this browser.', true);
          return;
        }
        await editor.requestFullscreen();
      } catch (_error) {
        this.msg('Could not change fullscreen mode. Check your browser permissions.', true);
      }
    });
    document.addEventListener('fullscreenchange', syncFullscreenButton);
    syncFullscreenButton();

    const account = el('a', 'header-account omni-account', topbar);
    account.href = '/account'; account.setAttribute('aria-label', 'Log in to your Overture account');
    const accountLabel = el('span', 'header-account__label', account, 'LOG IN');

    const commandbar = el('nav', 'omni-commandbar', bar);
    commandbar.setAttribute('aria-label', 'OMNI menus');
    const group = (label) => {
      const details = el('details', 'omni-menu', commandbar);
      const summary = el('summary', 'omni-menu__trigger', details, label);
      summary.setAttribute('aria-label', `${label} menu`);
      details.addEventListener('pointerleave', (event) => {
        if (event.pointerType === 'mouse') details.open = false;
      });
      const panel = el('div', 'omni-menu__panel', details);
      panel.setAttribute('role', 'group');
      panel.setAttribute('aria-label', `${label} commands`);
      return { details, panel };
    };
    const tb = (label, fn, title, parent, variant = '') => {
      const button = el('button', `omni-tb${variant ? ` ${variant}` : ''}`, parent, label);
      button.type = 'button';
      if (title) button.title = title;
      button.addEventListener('click', fn);
      return button;
    };
    const action = (menu, label, fn, title, variant = '') => {
      const button = tb(label, () => { menu.details.open = false; fn(); }, title, menu.panel, variant);
      button.classList.add('omni-menu__item');
      button.setAttribute('role', 'menuitem');
      return button;
    };
    const separator = (menu) => el('div', 'omni-menu__separator', menu.panel);

    const fileMenu = group('File');
    action(fileMenu, 'New patch', () => this.load(defaultPatch()), 'Create a new instrument');
    action(fileMenu, 'Templates…', () => this.templates(), 'Open the starter patch library');
    action(fileMenu, 'Save patch…', () => this.save(), 'Save this instrument in this browser', 'omni-menu__item--primary');
    const loadField = el('label', 'omni-menu__field', fileMenu.panel);
    el('span', '', loadField, 'OPEN SAVED PATCH');
    this.loadSel = el('select', 'omni-menu__select', loadField);
    this.loadSel.setAttribute('aria-label', 'Open saved instrument');
    this.loadSel.title = 'Open a saved instrument';
    this.loadSel.addEventListener('change', () => {
      const item = this.store.get(this.loadSel.value);
      if (item) this.load(JSON.parse(JSON.stringify(item.data)), item.id);
      this.loadSel.value = '';
      fileMenu.details.open = false;
    });
    this.refreshLoadList();
    action(fileMenu, 'Delete saved patch…', () => {
      if (!this.currentId) { this.msg('This patch has not been saved yet.'); return; }
      if (confirm('Delete the saved patch?')) {
        this.store.remove(this.currentId);
        this.currentId = null;
        this.refreshLoadList();
        this.msg('Saved patch deleted.');
      }
    }, 'Delete the current saved patch', 'omni-menu__item--danger');
    separator(fileMenu);
    action(fileMenu, 'Publish to Community…', () => this.publishToCommunity(), 'Publish this patch to the Overture community');
    action(fileMenu, 'Import patch JSON…', () => pickFile('.json,application/json', (text) => {
      try { const { data } = this.store.parseImport(text); this.load(data); this.msg('Patch imported.'); }
      catch (error) { this.msg(error.message, true); }
    }), 'Import an OMNI patch');
    action(fileMenu, 'Export patch JSON', () => downloadText(
      `${this.patch.name.replace(/\W+/g, '-') || 'omni'}.omni.json`,
      this.store.exportJSON({ name: this.patch.name, data: this.patch }),
    ), 'Export the current patch');
    action(fileMenu, 'Import library backup…', () => pickFile('.json,application/json', (text) => {
      try { const items = this.store.importAll(text); this.refreshLoadList(); this.msg(`Imported ${items.length} saved patch${items.length === 1 ? '' : 'es'}.`); }
      catch (error) { this.msg(error.message, true); }
    }), 'Import an OMNI library backup');
    action(fileMenu, 'Export library backup', () => downloadText('omni-library.json', this.store.exportAllJSON()), 'Export every saved OMNI patch');
    action(fileMenu, 'Export SVG schematic', () => downloadText(
      `${this.patch.name.replace(/\W+/g, '-') || 'omni'}.schematic.svg`,
      patchToSVG(this.patch),
      'image/svg+xml',
    ), 'Export the current patch as an SVG schematic');
    const panelFileImport = action(fileMenu, 'Import front-panel design…', () => this.frontPanelEditor?.importJSON(), 'Import a validated front-panel JSON file');
    panelFileImport.classList.add('omni-front-only-command');
    const panelFileExport = action(fileMenu, 'Export front-panel design JSON', () => this.frontPanelEditor?.exportJSON(), 'Save the editable front-panel layout');
    panelFileExport.classList.add('omni-front-only-command');

    const editMenu = group('Edit');
    this.undoBtn = action(editMenu, 'Undo', () => this.undo(), 'Undo · Ctrl/⌘ Z');
    this.redoBtn = action(editMenu, 'Redo', () => this.redo(), 'Redo · Ctrl/⌘ Shift Z');
    separator(editMenu);
    action(editMenu, 'Select all modules', () => this.selectAllModules(), 'Select all · Ctrl/⌘ A');
    action(editMenu, 'Copy selection', () => this.copySelection(), 'Copy · Ctrl/⌘ C');
    action(editMenu, 'Paste selection', () => this.pasteSelection(), 'Paste · Ctrl/⌘ V');
    action(editMenu, 'Duplicate selection', () => this.duplicateSelection(), 'Duplicate · Ctrl/⌘ D');
    action(editMenu, 'Delete selection', () => this.deleteSelection(), 'Delete or Backspace', 'omni-menu__item--danger');
    const duplicatePanel = action(editMenu, 'Duplicate selected control', () => this.frontPanelEditor?.duplicateSelected(), 'Duplicate selected front-panel controls · Ctrl/⌘ D');
    duplicatePanel.classList.add('omni-front-only-command');
    const deletePanel = action(editMenu, 'Delete selected control', () => this.frontPanelEditor?.removeSelected(), 'Delete selected front-panel controls');
    deletePanel.classList.add('omni-front-only-command','omni-menu__item--danger');
    const selectAllPanel = action(editMenu, 'Select all front-panel controls', () => this.frontPanelEditor?.selectAllComponents(), 'Select every visible front-panel control');
    selectAllPanel.classList.add('omni-front-only-command');
    const clearPanel = action(editMenu, 'Clear front-panel layout…', () => {
      if (confirm('Clear the faceplate and start with an empty layout?')) this.frontPanelEditor?.clearLayout();
    }, 'Remove all controls from the faceplate', 'omni-menu__item--danger');
    clearPanel.classList.add('omni-front-only-command');

    const viewMenu = group('View');
    action(viewMenu, 'Zoom in', () => this.zoom(1.25), 'Zoom in');
    action(viewMenu, 'Zoom out', () => this.zoom(0.8), 'Zoom out');
    action(viewMenu, 'Fit patch to canvas', () => this.fitView(), 'Fit all modules in the canvas');
    this.snapBtn = action(viewMenu, 'Snap to grid: ON', () => this.toggleSnap(), 'Toggle module snapping');
    this.performanceToggleBtn = action(viewMenu, this.performanceVisible ? 'Hide Performance Pane' : 'Show Performance Pane', () => this.togglePerformancePane(), 'Show or hide the keyboard, pitch wheel, mod wheel and performance controls');
    this.performanceToggleBtn.setAttribute('aria-pressed', String(this.performanceVisible));
    const panelViewItems = [
      ['Fit faceplate to workspace', () => this.frontPanelEditor?.fitToViewport()],
      ['Zoom in on faceplate', () => this.frontPanelEditor?.zoomBy(1.2)],
      ['Zoom out on faceplate', () => this.frontPanelEditor?.zoomBy(0.8)],
      ['Toggle rulers', () => this.frontPanelEditor?.toggleViewSetting('showRulers')],
      ['Toggle grid', () => this.frontPanelEditor?.toggleViewSetting('showGrid')],
      ['Toggle guides', () => this.frontPanelEditor?.toggleViewSetting('showGuides')],
      ['Toggle smart guides', () => this.frontPanelEditor?.toggleViewSetting('showSmartGuides')],
      ['Toggle safe area', () => this.frontPanelEditor?.toggleViewSetting('showSafeMargin')],
      ['Toggle snapping', () => this.frontPanelEditor?.toggleViewSetting('snap')],
      ['Measure distance', () => this.frontPanelEditor?.toggleMeasureTool()],
      ['Add vertical guide', () => this.frontPanelEditor?.startGuide('x')],
      ['Add horizontal guide', () => this.frontPanelEditor?.startGuide('y')],
      ['Preview front panel', () => this.frontPanelEditor?.openPreview()],
    ];
    panelViewItems.forEach(([label, fn]) => {
      const item = action(viewMenu, label, fn, label);
      item.classList.add('omni-front-only-command');
    });

    const audioMenu = group('Audio');
    this.audioRecordBtn = action(audioMenu, 'Record audio…', () => this.toggleAudioRecording(), 'Record the live OMNI output');
    this.midiRecordBtn = action(audioMenu, 'Record MIDI…', () => this.toggleMidiRecording(), 'Record keyboard and controller performance');
    separator(audioMenu);
    action(audioMenu, 'Panic · All notes off', () => this.allOff(), 'Stop all currently held notes');

    const midiMenu = group('MIDI');
    action(midiMenu, 'MIDI assignments…', () => document.querySelector('.oi-midi-tab')?.click(), 'Assign physical MIDI controls');
    action(midiMenu, 'Request MIDI access', () => this.midi?.init().then((ok) => {
      this.midiEl.textContent = ok ? (this.midi.isConnected ? `MIDI: ${this.midi.deviceNames.join(', ')}` : 'MIDI: no device') : 'MIDI: permission not granted';
    }), 'Connect a MIDI controller');

    const helpMenu = group('Help');
    this.omniGuideBtn = action(helpMenu, 'OMNI guide…', () => {
      if (this.workspaceView === 'front') window.location.assign('/omni/documentation');
      else this.guide();
    }, 'Open the OMNI guide');
    action(helpMenu, 'Keyboard shortcuts', () => this.showShortcuts(), 'View performance and editing shortcuts');
    const panelGuide = action(helpMenu, 'Front-panel studio guide…', () => this.frontPanelEditor?.openGuide(), 'Learn the layout, styling, preview and export workflow');
    panelGuide.classList.add('omni-front-only-command');
    const designCheck = action(helpMenu, 'Run front-panel design check', () => this.frontPanelEditor?.runDesignCheck(), 'Check spacing, bounds, labels and parameter bindings');
    designCheck.classList.add('omni-front-only-command');
    this.midiMapButton = tb('MIDI MAP', () => document.querySelector('.oi-midi-tab')?.click(), 'Open MIDI assignments', commandbar);
    this.midiMapButton.classList.add('omni-midi-map-button');
    this.midiMapButton.setAttribute('aria-label', 'Open MIDI assignments');
    const frontOnlyGroup = (label) => {
      const menu = group(label);
      menu.details.classList.add('omni-menu--front-only');
      return menu;
    };
    const frontAction = (menu, label, fn, title = label) => action(menu, label, fn, title);
    const insertMenu = frontOnlyGroup('Insert');
    [
      ['Knob','knob'],['Calibrated dial','dial'],['Rotary encoder','encoder'],['Fader','slider'],['Dropdown','dropdown'],
      ['Push button','button'],['Toggle switch','switch'],['Nine drawbars','drawbars'],['Keyboard','keyboard'],
      ['Pitch wheel','pitchwheel'],['Mod wheel','modwheel'],['Performance pad','pad'],['Module bay','module'],
      ['LCD display','screen'],['OLED display','oled'],['LED indicator','led'],['Level meter','meter'],
      ['Text label','label'],['Section divider','section']
    ].forEach(([label,type]) => frontAction(insertMenu,label,()=>this.frontPanelEditor?.addComponent(type),'Add '+label.toLowerCase()));
    const arrangeMenu = frontOnlyGroup('Arrange');
    [
      ['Align left','left'],['Align horizontal centre','centerX'],['Align right','right'],
      ['Align top','top'],['Align vertical centre','centerY'],['Align bottom','bottom'],
      ['Distribute horizontally','distributeX'],['Distribute vertically','distributeY'],
      ['Match width','sameWidth'],['Match height','sameHeight'],
      ['Centre on faceplate horizontally','panelCenterX'],['Centre on faceplate vertically','panelCenterY']
    ].forEach(([label,mode])=>frontAction(arrangeMenu,label,()=>this.frontPanelEditor?.alignSelection(mode),label));
    frontAction(arrangeMenu,'Bring forward',()=>this.frontPanelEditor?.stepSelectedLayer(1));
    frontAction(arrangeMenu,'Send backward',()=>this.frontPanelEditor?.stepSelectedLayer(-1));
    frontAction(arrangeMenu,'Duplicate controls',()=>this.frontPanelEditor?.duplicateSelected());
    frontAction(arrangeMenu,'Remove controls',()=>this.frontPanelEditor?.removeSelected());
    const inspectMenu = frontOnlyGroup('Inspect');
    frontAction(inspectMenu,'Panel properties',()=>{this.frontPanelEditor?.select(null);});
    frontAction(inspectMenu,'Selected control properties',()=>this.frontPanelEditor?.focusInspector());
    frontAction(inspectMenu,'Run design check',()=>this.frontPanelEditor?.runDesignCheck());
    frontAction(inspectMenu,'Open visual preview',()=>this.frontPanelEditor?.openPreview());
    frontAction(inspectMenu,'Test live front-panel controls',()=>this.frontPanelEditor?.toggleTestMode());
    frontAction(inspectMenu,'Performance report',()=>this.frontPanelEditor?.showPerformanceReport());
    const exportMenu = frontOnlyGroup('Export');
    frontAction(exportMenu,'Export vector artwork · SVG',()=>this.frontPanelEditor?.exportSVG());
    frontAction(exportMenu,'Export raster · PNG · 1×',()=>this.frontPanelEditor?.exportPNG(1));
    frontAction(exportMenu,'Export raster · PNG · 2×',()=>this.frontPanelEditor?.exportPNG(2));
    frontAction(exportMenu,'Export raster · PNG · 3×',()=>this.frontPanelEditor?.exportPNG(3));
    frontAction(exportMenu,'Export raster · JPEG · 1×',()=>this.frontPanelEditor?.exportJPEG(1));
    frontAction(exportMenu,'Export raster · JPEG · 2×',()=>this.frontPanelEditor?.exportJPEG(2));
    frontAction(exportMenu,'Export editable layout · JSON',()=>this.frontPanelEditor?.exportJSON());
    frontAction(exportMenu,'Print sheet / Save as PDF',()=>this.frontPanelEditor?.printPDF());
    this.frontPanelCommandMenus = [insertMenu.details,arrangeMenu.details,inspectMenu.details,exportMenu.details];
    this.frontPanelCommandMenus.forEach((menu) => commandbar.insertBefore(menu, audioMenu.details));

    this.commandbar = commandbar;
    this.menuDetails = [...commandbar.querySelectorAll('.omni-menu')];
    this.status.classList.add('omni-status--command');
    commandbar.appendChild(this.status);
    document.addEventListener('pointerdown', (event) => {
      if (event.target?.closest?.('.omni-menu')) return;
      this.menuDetails.forEach((menu) => { menu.open = false; });
    });
    document.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') return;
      const openMenu = this.menuDetails.find((menu) => menu.open);
      if (openMenu) { openMenu.open = false; openMenu.querySelector('summary')?.focus(); }
    });
    const main = el('div', 'omni-main', root);
    this.main = main;
    main.dataset.mobileView = 'canvas';
    const mobileNav = el('nav', 'omni-mobile-nav', main);
    mobileNav.setAttribute('aria-label', 'Workspace panels');
    this.mobileNavButtons = new Map();
    [['canvas', 'CANVAS'], ['modules', 'MODULES'], ['controls', 'CONTROLS']].forEach(([view, label]) => {
      const button = el('button', 'omni-mobile-nav__button', mobileNav, label);
      button.type = 'button'; button.setAttribute('aria-pressed', String(view === 'canvas'));
      button.addEventListener('click', () => this.setMobileView(view));
      this.mobileNavButtons.set(view, button);
    });
    // Library
    const lib = el('aside', 'omni-library', main);
    el('h2', '', lib, 'MODULES');
    el('p', 'omni-hint', lib, 'Click to add at the centre, or drag onto the canvas.');
    this.moduleSearch = el('input', 'omni-module-search', lib);
    this.moduleSearch.type = 'search'; this.moduleSearch.placeholder = 'Search modules…';
    this.moduleSearch.setAttribute('aria-label', 'Search OMNI modules');
    this.moduleGroups = [];
    CATEGORIES.forEach((cat) => {
      const heading = el('h3', '', lib, cat.toUpperCase());
      const buttons = [];
      Object.entries(MODULES).filter(([, d]) => d.category === cat).forEach(([type, d]) => {
        const b = el('button', 'omni-lib-item', lib, d.name); b.type = 'button'; b.style.setProperty('--c', d.color); b.draggable = true;
        b.dataset.moduleName = d.name.toLowerCase();
        b.addEventListener('click', () => this.addModule(type));
        b.addEventListener('dragstart', (e) => { e.dataTransfer.setData('text/omni-module', type); e.dataTransfer.effectAllowed = 'copy'; });
        buttons.push(b);
      });
      this.moduleGroups.push({ heading, buttons });
    });
    this.moduleSearch.addEventListener('input', () => this.filterModules());
    // Canvas
    this.canvas = el('div', 'omni-canvas', main); this.canvas.tabIndex = 0; this.canvas.setAttribute('aria-label', 'Patch canvas');
    const canvasHud = el('div', 'omni-canvas-hud', this.canvas);
    const canvasTitle = el('div', 'omni-canvas-hud__title', canvasHud);
    el('span', 'omni-canvas-hud__live', canvasTitle);
    el('span', '', canvasTitle, 'PATCH CANVAS');
    el('span', 'omni-canvas-hud__hint', canvasHud, 'DRAG TO PAN  ·  SCROLL TO ZOOM');
    this.world = el('div', 'omni-world', this.canvas);
    this.worldContent = el('div', 'omni-world-content', this.world);
    this.selectionRect = el('div', 'omni-selection-rect', this.canvas);
    this.wires = document.createElementNS(NS, 'svg'); this.wires.classList.add('omni-wires'); this.worldContent.appendChild(this.wires);
    this.cards = el('div', 'omni-cards', this.worldContent);
    this.canvas.addEventListener('dragover', (e) => { if (e.dataTransfer.types.includes('text/omni-module')) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; } });
    this.canvas.addEventListener('drop', (e) => { const type = e.dataTransfer.getData('text/omni-module'); if (!type) return; e.preventDefault(); const p = this.toWorld(e.clientX, e.clientY); this.addModule(type, p.x - 90, p.y - 20); });
    this._bindCanvas();
    // Inspector
    this.inspector = el('aside', 'omni-inspector', main);
    const inspectorHead = el('div', 'omni-inspector__head', this.inspector);
    el('h2', '', inspectorHead, 'INSPECTOR');
    this.moduleInfoButton = el('button', 'omni-info-button', inspectorHead);
    this.moduleInfoButton.type = 'button';
    this.moduleInfoButton.textContent = 'i';
    this.moduleInfoButton.title = 'Read about this module';
    this.moduleInfoButton.setAttribute('aria-label', 'Open module information');
    this.moduleInfoButton.setAttribute('aria-haspopup', 'dialog');
    this.moduleInfoButton.setAttribute('aria-controls', 'omni-info-dialog');
    this.moduleInfoButton.hidden = true;
    this.moduleInfoButton.addEventListener('click', () => {
      const selectedModule = this.patch.modules.find((item) => item.id === this.selected);
      if (selectedModule) this.openModuleInfo(selectedModule.type);
    });
    this.inspBody = el('div', '', this.inspector);

    // The reference window is built once and populated from the complete module catalogue.
    this.moduleInfoOverlay = el('div', 'omni-info-overlay', root);
    this.moduleInfoOverlay.hidden = true;
    this.moduleInfoOverlay.setAttribute('aria-hidden', 'true');
    this.moduleInfoOverlay.addEventListener('click', (event) => {
      if (event.target === this.moduleInfoOverlay) this.closeModuleInfo();
    });
    this.moduleInfoDialog = el('section', 'omni-info-dialog', this.moduleInfoOverlay);
    this.moduleInfoDialog.id = 'omni-info-dialog';
    this.moduleInfoDialog.setAttribute('role', 'dialog');
    this.moduleInfoDialog.setAttribute('aria-modal', 'true');
    this.moduleInfoDialog.setAttribute('aria-labelledby', 'omni-info-title');
    this.moduleInfoDialog.tabIndex = -1;
    const infoHeader = el('header', 'omni-info-dialog__header', this.moduleInfoDialog);
    const infoHeading = el('div', 'omni-info-dialog__heading', infoHeader);
    el('span', 'omni-info-dialog__eyebrow', infoHeading, 'OMNI MODULE REFERENCE');
    this.moduleInfoCategory = el('span', 'omni-info-dialog__category', infoHeading);
    this.moduleInfoClose = el('button', 'omni-info-dialog__close', infoHeader, '×');
    this.moduleInfoClose.type = 'button';
    this.moduleInfoClose.setAttribute('aria-label', 'Close module information');
    this.moduleInfoClose.addEventListener('click', () => this.closeModuleInfo());
    this.moduleInfoContent = el('div', 'omni-info-dialog__content', this.moduleInfoDialog);
    this.moduleInfoTitle = el('h2', 'omni-info-dialog__title', this.moduleInfoContent);
    this.moduleInfoSummary = el('p', 'omni-info-dialog__summary', this.moduleInfoContent);
    this.moduleInfoSummary.id = 'omni-info-summary';
    this.moduleInfoDialog.setAttribute('aria-describedby', 'omni-info-summary');
    const makeInfoSection = (label) => {
      const section = el('section', 'omni-info-section', this.moduleInfoContent);
      el('h3', '', section, label);
      return el('p', '', section);
    };
    this.moduleInfoCircuit = makeInfoSection('Circuit architecture');
    this.moduleInfoUse = makeInfoSection('How it is used');
    this.moduleInfoImplementation = makeInfoSection('OMNI implementation');
    this.moduleInfoOverlay.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        this.closeModuleInfo();
      } else if (event.key === 'Tab') {
        // The close control is the only interactive element in this reading dialog.
        event.preventDefault();
        this.moduleInfoClose.focus();
      }
    });

    // Performance deck: compact transport, tactile wheels and a full-width keybed.
    const perf = el('section', 'omni-perf', root);
    this.performancePane = perf;
    perf.hidden = !this.performanceVisible;
    const perfTop = el('div', 'omni-perf__top', perf);
    const perfTitle = el('div', 'omni-perf__title', perfTop);
    el('span', 'omni-perf__live', perfTitle);
    el('span', '', perfTitle, 'PERFORMANCE');
    const perfTools = el('div', 'omni-perf__tools', perfTop);
    this.powerBtn = el('button', 'omni-tb omni-power', perfTools, 'POWER ON');
    this.powerBtn.type = 'button';
    this.powerBtn.addEventListener('click', () => this.power());
    const master = el('label', 'omni-master', perfTools);
    el('span', '', master, 'MASTER');
    this.masterInput = el('input', '', master);
    this.masterInput.type = 'range';
    this.masterInput.min = 0; this.masterInput.max = 1; this.masterInput.step = 0.01;
    this.masterInput.value = this.patch.global.master;
    this.masterInput.setAttribute('aria-label', 'Master output level');
    this.masterInput.addEventListener('input', () => {
      this.patch.global.master = Number(this.masterInput.value);
      if (this.master && this.ctx) this.master.gain.setTargetAtTime(this.patch.global.master, this.ctx.currentTime, 0.01);
      this.persistWorkspace();
    });
    registerMidiTarget(this.masterInput, {
      id: 'omni::master', label: 'MASTER', group: 'OUTPUT',
      get: () => Number(this.masterInput.value),
      set: (value) => { this.masterInput.value = value; this.masterInput.dispatchEvent(new Event('input')); },
    });
    const panic = el('button', 'omni-tb omni-panic', perfTools, 'PANIC');
    panic.type = 'button';
    panic.addEventListener('click', () => this.allOff());
    const voiceMode = el('div', 'omni-voice-mode', perfTools);
    el('span', 'omni-voice-mode__label', voiceMode, 'VOICE');
    const voiceButtons = el('div', 'omni-voice-mode__buttons', voiceMode);
    this.voiceModeButtons = new Map();
    [['mono', 'MONO'], ['poly', 'POLY']].forEach(([mode, label]) => {
      const button = el('button', 'omni-voice-mode__button', voiceButtons, label);
      button.type = 'button'; button.setAttribute('aria-pressed', String(this.voiceMode === mode));
      button.addEventListener('click', () => this.setVoiceMode(mode));
      this.voiceModeButtons.set(mode, button);
    });
    this.midiEl = el('span', 'omni-midi', perfTop, 'MIDI: searching…');

    const perfDeck = el('div', 'omni-perf__deck', perf);
    const wheelBank = el('div', 'omni-wheel-bank', perfDeck);
    const pitchWrap = el('div', 'omni-wheel-control', wheelBank);
    el('span', 'omni-wheel-control__title', pitchWrap, 'PITCH');
    this.pitchWheel = new PitchWheel({ onChange: (value) => {
      this.pitchBend = value;
      this.live?.setPitchBend(value * 2);
      this.frontPanelEditor?.refreshValues();
    } });
    pitchWrap.append(this.pitchWheel.el);
    const modWrap = el('div', 'omni-wheel-control', wheelBank);
    el('span', 'omni-wheel-control__title', modWrap, 'MOD');
    this.modWheel = new ModWheel({ onChange: (value) => {
      this.modWheelValue = value;
      this.live?.setModWheel(value);
      this.frontPanelEditor?.refreshValues();
    } });
    modWrap.append(this.modWheel.el);
    registerMidiTarget(this.pitchWheel.el, {
      id: 'omni::pitch-bend', label: 'PITCH BEND', group: 'PERFORMANCE',
      get: () => (this.pitchWheel.value + 1) / 2,
      set: (value) => this.pitchWheel.setExternalValue(value * 2 - 1),
    });
    registerMidiTarget(this.modWheel.el, {
      id: 'omni::mod-wheel', label: 'MOD WHEEL', group: 'PERFORMANCE',
      get: () => this.modWheel.value,
      set: (value) => this.modWheel.setExternalValue(value),
    });

    const keyboardGroup = el('div', 'omni-key-group', perfDeck);
    const keyboardMeta = el('div', 'omni-key-group__head', keyboardGroup);
    const keyboardIdentity = el('div', 'omni-key-group__identity', keyboardMeta);
    el('span', 'omni-key-group__title', keyboardIdentity, 'BUILT-IN KEYBOARD');
    el('span', 'omni-key-group__hint', keyboardIdentity, 'C2 - C7');
    const kbWrap = el('div', 'omni-keys', keyboardGroup);
    this.keyboard = new Keyboard({
      startOctave: 2,
      octaves: 5,
      onNoteOn: (note, velocity) => {
        const midi = noteToMidi(note) + this.octaveShift * 12;
        this.keyboardPointerNotes.set(note, midi);
        this.noteOn(midi, velocity, 1, note);
      },
      onNoteOff: (note) => {
        const midi = this.keyboardPointerNotes.get(note) ?? (noteToMidi(note) + this.octaveShift * 12);
        this.keyboardPointerNotes.delete(note);
        this.noteOff(midi, 1, note);
      },
    });
    kbWrap.appendChild(this.keyboard.el);

    const octavePanel = el('div', 'omni-octave', keyboardMeta);
    el('span', 'omni-octave__title', octavePanel, 'OCTAVE');
    const octaveButtons = el('div', 'omni-octave__buttons', octavePanel);
    this.octaveDownBtn = el('button', 'omni-octave__step', octaveButtons, '−');
    this.octaveDownBtn.type = 'button';
    this.octaveDownBtn.setAttribute('aria-label', 'Shift keyboard down one octave');
    this.octaveDownBtn.addEventListener('click', () => this.setKeyboardOctave(this.octaveShift - 1));
    this.octaveReadout = el('output', 'omni-octave__readout', octaveButtons, '0');
    this.octaveUpBtn = el('button', 'omni-octave__step', octaveButtons, '+');
    this.octaveUpBtn.type = 'button';
    this.octaveUpBtn.setAttribute('aria-label', 'Shift keyboard up one octave');
    this.octaveUpBtn.addEventListener('click', () => this.setKeyboardOctave(this.octaveShift + 1));
    el('span', 'omni-octave__hint', octavePanel, '− / +');
    this.setKeyboardOctave(this.octaveShift);
    registerMidiTargetProvider(() => [{
      id: 'omni::keyboard-octave', label: 'KEYBOARD OCTAVE', group: 'PERFORMANCE',
      get: () => (this.octaveShift + 3) / 6,
      set: (value) => this.setKeyboardOctave(Math.round(value * 6) - 3),
    }]);
    // Every numeric module parameter is assignable, even when its module is not in the inspector.
    registerMidiTargetProvider(() => {
      const out = [];
      this.patch.modules.forEach((m) => {
        const def = MODULES[m.type]; if (!def) return;
        (def.getVisibleParams ? def.getVisibleParams(m.params) : def.params).forEach((p) => {
          if (p.options) return;
          const log = !!p.log;
          const norm = (v) => (log ? (Math.log(v) - Math.log(p.min)) / (Math.log(p.max) - Math.log(p.min)) : (v - p.min) / (p.max - p.min));
          const denorm = (t) => { let v = log ? Math.exp(Math.log(p.min) + t * (Math.log(p.max) - Math.log(p.min))) : p.min + t * (p.max - p.min); if (p.step) v = Math.round(v / p.step) * p.step; return Math.min(p.max, Math.max(p.min, v)); };
          out.push({ id: `omni::${m.id}::${p.key}`, label: p.label, group: `${def.name} (${m.id})`, el: document.getElementById(`p-${m.id}-${p.key}`),
            get: () => norm(m.params[p.key]),
            set: (t) => { const previous = m.params[p.key]; const v = denorm(t); this.setParam(m.id, p.key, v, false); if (v !== previous && ((m.type === 'chord' && p.key === 'voices') || (m.type === 'mixer' && p.key === 'channels'))) this.syncModulePorts(m.id); const inp = document.getElementById(`p-${m.id}-${p.key}`); if (inp) { inp.value = log ? Math.log(v) : v; updateRangeFill(inp); const o = inp.parentElement?.querySelector('output'); if (o) o.textContent = v.toFixed(p.step === 1 ? 0 : 2); } } });
        });
      });
      this.patch.macros.forEach((macro) => {
        out.push({
          id: `omni::macro::${macro.id}`, label: macro.name, group: 'MACROS',
          get: () => macro.value,
          set: (value) => {
            macro.value = Math.min(1, Math.max(0, value));
            this.applyMacro(macro);
            const input = document.getElementById(`macro-${macro.id}`);
            if (input) {
              input.value = macro.value;
              const output = input.parentElement?.querySelector('output');
              if (output) output.textContent = Math.round(macro.value * 100).toString();
            }
          },
        });
      });
      return out;
    });
    this.setWorkspaceView(this.workspaceView || 'engine', false);
  }

  ensureFrontPanelEditor() {
    if (this.frontPanelEditor) return Promise.resolve(this.frontPanelEditor);
    if (!this.frontPanelEditorPromise) {
      this.frontPanelEditorPromise = import('./omni/front-panel.js?v=20261223-panel-r1')
        .then(({ FrontPanelEditor }) => {
          if (typeof FrontPanelEditor !== 'function') throw new Error('The front-panel editor module did not export its editor.');
          const root = document.getElementById('omni-root');
          if (!root) throw new Error('The OMNI workspace is unavailable.');
          this.frontPanelEditor = new FrontPanelEditor(this, root);
          this.frontPanelEditor.el.hidden = this.workspaceView !== 'front';
          return this.frontPanelEditor;
        })
        .catch((error) => {
          this.frontPanelEditorPromise = null;
          throw error;
        });
    }
    return this.frontPanelEditorPromise;
  }

  setWorkspaceView(view, announce = true) {
    if (!['engine','front'].includes(view)) return;
    this.workspaceView = view;
    if (this.omniGuideBtn) {
      this.omniGuideBtn.textContent = view === 'front' ? 'OMNI Documentation' : 'OMNI guide…';
      this.omniGuideBtn.title = view === 'front' ? 'Open OMNI documentation' : 'Open the OMNI guide';
    }
    this.appHeader?.classList.toggle('is-front-view', view === 'front');
    if (view !== 'front') this.frontPanelEditor?.el.querySelectorAll('details[open]').forEach(menu => { menu.open = false; });
    this.main.hidden = view === 'front';
    if (this.frontPanelEditor) this.frontPanelEditor.el.hidden = view !== 'front';
    this.performancePane.hidden = view === 'front' || !this.performanceVisible;
    this.engineViewButton.setAttribute('aria-pressed', String(view === 'engine'));
    this.frontViewButton.setAttribute('aria-pressed', String(view === 'front'));
    this.commandbar?.querySelectorAll('.omni-front-only-command').forEach((item) => { item.hidden = view !== 'front'; });
    this.commandbar?.querySelectorAll('.omni-menu--front-only').forEach((item) => { item.hidden = view !== 'front'; });
    if (this.midiMapButton) this.midiMapButton.hidden = view === 'front';
    this.persistWorkspace();

    if (view === 'engine') {
      // Show parameter changes made from the front panel.
      requestAnimationFrame(() => {
        if (this.workspaceView !== 'engine') return;
        this.renderCards();
        this.renderInspector();
        this.applyView();
        this.renderWires();
      });
      if (announce) this.msg('Sound engine workspace.');
      return;
    }

    if (!this.frontPanelEditor && announce) this.msg('Loading front-panel studio…');
    this.ensureFrontPanelEditor().then((editor) => {
      if (this.workspaceView !== 'front') {
        editor.el.hidden = true;
        return;
      }
      editor.el.hidden = false;
      requestAnimationFrame(() => editor.scaleFaceplate());
      if (announce) this.msg('Front-end design workspace.');
    }).catch((error) => {
      if (this.workspaceView !== 'front') return;
      this.setWorkspaceView('engine', false);
      this.msg('Front-panel studio could not be loaded: ' + (error?.message || String(error)), true);
    });
  }

  msg(text, error = false) { this.status.textContent = text; this.status.classList.toggle('is-error', error); }

  filterModules() {
    const query = this.moduleSearch.value.trim().toLowerCase();
    this.moduleGroups.forEach(({ heading, buttons }) => {
      let visible = 0;
      buttons.forEach((button) => {
        const match = !query || button.dataset.moduleName.includes(query);
        button.hidden = !match;
        if (match) visible += 1;
      });
      heading.hidden = visible === 0;
    });
  }

  setMobileView(view) {
    if (!['canvas', 'modules', 'controls'].includes(view)) return;
    this.main.dataset.mobileView = view;
    this.mobileNavButtons.forEach((button, key) => button.setAttribute('aria-pressed', String(key === view)));
    if (view === 'canvas') requestAnimationFrame(() => { this.applyView(); this.renderWires(); });
  }
  updateVoiceModeButtons() {
    this.voiceModeButtons?.forEach((button, mode) => button.setAttribute('aria-pressed', String(mode === this.voiceMode)));
  }
  setVoiceMode(mode) {
    if (!['mono', 'poly'].includes(mode) || mode === this.voiceMode) return;
    this.allOff(); this.voiceMode = mode;
    const value = mode === 'mono' ? 1 : 0; let changed = false;
    this.patch.modules.filter((module) => module.type === 'keyboard').forEach((module) => {
      if (Number(module.params.mode) !== value) { module.params.mode = value; changed = true; this.live?.setParam(module.id, 'mode', value); }
    });
    this.updateVoiceModeButtons();
    if (changed) this.pushHistory(); else this.persistWorkspace();
    this.msg(mode === 'mono' ? 'Mono mode: last-note priority is active. Set an oscillator Glide value for portamento.' : 'Poly mode: simultaneous notes can form chords; oscillator glide is bypassed.');
  }
  persistWorkspace() {
    try {
      localStorage.setItem('overture.omni.workspace.v1', JSON.stringify({
        version: 1, patch: this.patch, view: this.view, currentId: this.currentId || null,
        performanceVisible: this.performanceVisible, octaveShift: this.octaveShift, voiceMode: this.voiceMode, workspaceView: this.workspaceView || 'engine',
      }));
    } catch (error) { console.warn('Could not save the local OMNI workspace.', error); }
  }

  togglePerformancePane() {
    this.performanceVisible = !this.performanceVisible;
    this.performancePane.hidden = !this.performanceVisible || this.workspaceView === 'front';
    this.performanceToggleBtn.textContent = this.performanceVisible ? 'Hide Performance Pane' : 'Show Performance Pane';
    this.performanceToggleBtn.setAttribute('aria-pressed', String(this.performanceVisible));
    try { localStorage.setItem('overture.omni.performance-visible', String(this.performanceVisible)); }
    catch { /* UI toggle works even when local storage is unavailable */ }
    this.persistWorkspace();
    requestAnimationFrame(() => { this.applyView(); this.renderWires(); });
  }

  toggleSnap() {
    this.snapEnabled = !this.snapEnabled;
    this.snapBtn.textContent = `Snap to grid: ${this.snapEnabled ? 'ON' : 'OFF'}`;
    this.msg(this.snapEnabled ? 'Module snapping enabled.' : 'Module snapping disabled.');
  }

  snapCoordinate(value) {
    return this.snapEnabled ? Math.round(value / 28) * 28 : value;
  }

  setInitialView() {
    // Size the entire patch to the canvas rather than relying on a fixed zoom.
    // This is also used for newly loaded templates and is called after the
    // workspace has entered its normal grid layout during initial startup.
    this.fitView();
    this.renderWires();
    this.persistWorkspace();
  }
  fitView() {
    const modules = [...this.cards.querySelectorAll('.omni-module')];
    if (!modules.length) {
      this.view = { x: 20, y: 20, scale: 1 };
      this.applyView();
      this.persistWorkspace();
      return;
    }
    const bounds = modules.map((card) => ({
      x: Number.parseFloat(card.style.left) || 0,
      y: Number.parseFloat(card.style.top) || 0,
      width: card.offsetWidth || 180,
      height: card.offsetHeight || 100,
    }));
    const minX = Math.min(...bounds.map((item) => item.x));
    const minY = Math.min(...bounds.map((item) => item.y));
    const maxX = Math.max(...bounds.map((item) => item.x + item.width));
    const maxY = Math.max(...bounds.map((item) => item.y + item.height));
    const width = Math.max(1, maxX - minX), height = Math.max(1, maxY - minY);
    const availableWidth = Math.max(120, this.canvas.clientWidth - 72);
    const availableHeight = Math.max(100, this.canvas.clientHeight - 72);
    const scale = Math.min(2.5, Math.max(0.3, Math.min(availableWidth / width, availableHeight / height)));
    this.view = {
      scale,
      x: (this.canvas.clientWidth - width * scale) / 2 - minX * scale,
      y: (this.canvas.clientHeight - height * scale) / 2 - minY * scale,
    };
    this.applyView();
  }

  recordingName(extension) {
    const stem = (this.patch.name || 'overture-patch').trim().toLowerCase()
      .replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '') || 'overture-patch';
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    return `${stem}-${stamp}.${extension}`;
  }

  downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const link = el('a', '', document.body);
    link.href = url; link.download = filename; link.click(); link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 30000);
  }

  async toggleAudioRecording() {
    if (this.audioRecorder?.recording) { await this.stopAudioRecording(); return; }
    if (!this.ctx || !this.master || !this.live) {
      this.msg('Power on OMNI audio before recording.', true); return;
    }
    try {
      this.audioRecorder = new AudioRecorder(this.ctx, this.master);
      this.audioRecorder.start();
      this.audioRecordBtn.textContent = 'STOP AUDIO';
      this.audioRecordBtn.classList.add('is-recording');
      this.msg('Recording OMNI audio output…');
    } catch (error) {
      this.audioRecorder = null;
      this.audioRecordBtn.textContent = 'AUDIO REC';
      this.audioRecordBtn.classList.remove('is-recording');
      this.msg(error.message || 'Audio recording could not start.', true);
    }
  }

  async stopAudioRecording() {
    const recorder = this.audioRecorder;
    if (!recorder) return;
    this.audioRecorder = null;
    try {
      const blob = await recorder.stop();
      if (!blob?.size) { this.msg('The audio recording was empty.', true); return; }
      const mime = (blob.type || '').toLowerCase();
      const extension = mime.includes('ogg') ? 'ogg' : mime.includes('webm') ? 'webm' : mime.includes('mp4') ? 'm4a' : 'dat';
      this.downloadBlob(blob, this.recordingName(extension));
      this.msg(`Audio recording saved (${(blob.size / (1024 * 1024)).toFixed(2)} MB).`);
    } catch (error) {
      this.msg(error.message || 'Audio recording could not be finalised.', true);
    } finally {
      this.audioRecordBtn.textContent = 'AUDIO REC';
      this.audioRecordBtn.classList.remove('is-recording');
    }
  }

  toggleMidiRecording() {
    if (this.midiRecorder.recording) {
      const bytes = this.midiRecorder.stop();
      this.midiRecordBtn.textContent = 'MIDI REC';
      this.midiRecordBtn.classList.remove('is-recording');
      if (!bytes) { this.msg('No MIDI notes were recorded.'); return; }
      this.downloadBlob(new Blob([bytes], { type: 'audio/midi' }), this.recordingName('mid'));
      this.msg('MIDI performance exported.');
      return;
    }
    if (this.ctx) this.midiRecorder.clock = () => this.ctx?.currentTime ?? performance.now() / 1000;
    if (!this.ctx || !this.live) { this.msg('Power on audio before recording MIDI so note timing uses the audio clock.', true); return; }
    this.midiRecorder.clock = () => this.ctx?.currentTime ?? 0;
    this.midiRecorder.start();
    this.midiRecordBtn.textContent = 'SAVE MIDI';
    this.midiRecordBtn.classList.add('is-recording');
    this.msg('Recording keyboard and MIDI input…');
  }

  publishToCommunity() {
    try {
      const source = this.communitySource;
      const payload = {
        format: 'overture-omni-community-draft',
        version: 1,
        title: source?.title || this.patch.name,
        editingItemId: source?.id || null,
        editingOriginalPreviewPath: source?.previewPath || null,
        data: this.patch,
      };
      sessionStorage.setItem('overture.community.draft', JSON.stringify(payload));
      const query = new URLSearchParams({ publish: '1' });
      if (source?.id) {
        query.set('patch', source.id);
        query.set('edit', '1');
      }
      window.location.assign(`/community?${query.toString()}`);
    } catch (error) {
      this.msg(`Could not prepare this patch for publishing: ${error.message}`, true);
    }
  }

  applyMacro(macro) {
    const value = Math.min(1, Math.max(0, Number(macro.value) || 0));
    macro.bindings.forEach((binding) => {
      const module = this.patch.modules.find((item) => item.id === binding.moduleId);
      if (!module) return;
      const parameter = MODULES[module.type].params.find((item) => item.key === binding.paramKey);
      if (!parameter) return;
      const next = parameter.log
        ? Math.exp(Math.log(binding.min) + value * (Math.log(binding.max) - Math.log(binding.min)))
        : binding.min + value * (binding.max - binding.min);
      this.setParam(module.id, binding.paramKey, next, false);
      const input = document.getElementById(`p-${module.id}-${binding.paramKey}`);
      if (input) {
        input.value = parameter.log ? Math.log(next) : next;
        const output = input.parentElement?.querySelector('output');
        if (output) output.textContent = Number(next).toFixed(parameter.step === 1 ? 0 : 2);
      }
    });
  }

  openMacros() {
    const overlay = el('div', 'omni-guide', document.body);
    const card = el('div', 'omni-guide-card omni-macros', overlay);
    el('h2', '', card, 'Macro controls');
    el('p', 'omni-hint', card, 'A macro can control several numeric parameters at once. Bind a target, then move its slider or assign that macro to a MIDI CC.');
    const list = el('div', 'omni-macro-list', card);
    const render = () => {
      list.replaceChildren();
      this.patch.macros.forEach((macro, index) => {
        const row = el('section', 'omni-macro', list);
        const head = el('div', 'omni-macro__head', row);
        const name = el('input', 'omni-module-search', head);
        name.value = macro.name; name.maxLength = 32; name.setAttribute('aria-label', 'Macro name');
        name.addEventListener('change', () => { macro.name = name.value.trim().slice(0, 32) || `Macro ${index + 1}`; this.pushHistory(); });
        const remove = el('button', 'omni-tb omni-tb--danger', head, 'REMOVE');
        remove.type = 'button'; remove.addEventListener('click', () => {
          this.patch.macros = this.patch.macros.filter((item) => item.id !== macro.id);
          this.pushHistory(); render();
        });
        const control = el('label', 'omni-macro__control', row);
        const slider = el('input', '', control); slider.type = 'range'; slider.min = 0; slider.max = 1; slider.step = 0.001;
        slider.value = macro.value; slider.id = `macro-${macro.id}`;
        const value = el('output', '', control, Math.round(macro.value * 100).toString());
        slider.addEventListener('input', () => {
          macro.value = Number(slider.value);
          value.textContent = Math.round(macro.value * 100).toString();
          this.applyMacro(macro);
        });
        slider.addEventListener('change', () => this.pushHistory());

        const bindings = el('div', 'omni-macro__bindings', row);
        macro.bindings.forEach((binding) => {
          const targetModule = this.patch.modules.find((item) => item.id === binding.moduleId);
          const definition = targetModule && MODULES[targetModule.type];
          const parameter = definition?.params.find((item) => item.key === binding.paramKey);
          const chip = el('span', 'omni-macro__chip', bindings, `${definition?.name || targetModule?.type || 'Missing'} · ${parameter?.label || binding.paramKey}`);
          const unbind = el('button', '', chip, '×'); unbind.type = 'button';
          unbind.setAttribute('aria-label', 'Remove macro binding');
          unbind.addEventListener('click', () => {
            macro.bindings = macro.bindings.filter((item) => item !== binding);
            this.pushHistory(); render();
          });
        });

        const bindRow = el('div', 'omni-macro__bind', row);
        const select = el('select', '', bindRow);
        const placeholder = el('option', '', select, 'Choose a parameter…'); placeholder.value = '';
        this.patch.modules.forEach((module) => {
          const definition = MODULES[module.type];
          definition.params.filter((parameter) => !parameter.options).forEach((parameter) => {
            const option = el('option', '', select, `${definition.name} · ${parameter.label}`);
            option.value = `${module.id}::${parameter.key}`;
          });
        });
        const bind = el('button', 'omni-tb', bindRow, 'BIND');
        bind.type = 'button';
        bind.addEventListener('click', () => {
          const [moduleId, paramKey] = select.value.split('::');
          const module = this.patch.modules.find((item) => item.id === moduleId);
          const parameter = module && MODULES[module.type].params.find((item) => item.key === paramKey);
          if (!module || !parameter || macro.bindings.some((item) => item.moduleId === moduleId && item.paramKey === paramKey)) return;
          macro.bindings.push({ moduleId, paramKey, min: parameter.min, max: parameter.max });
          this.pushHistory(); render();
          this.msg(`Bound ${parameter.label} to ${macro.name}.`);
        });
      });
    };
    const add = el('button', 'omni-tb omni-tb--primary', card, 'ADD MACRO');
    add.type = 'button';
    add.disabled = this.patch.macros.length >= 8;
    add.addEventListener('click', () => {
      this.patch.macros.push({ id: uid('macro'), name: `Macro ${this.patch.macros.length + 1}`, value: 0, bindings: [] });
      this.pushHistory(); render();
    });
    render();
    const close = el('button', '', card, 'CLOSE'); close.type = 'button'; close.addEventListener('click', () => overlay.remove());
    overlay.addEventListener('click', (event) => { if (event.target === overlay) overlay.remove(); });
  }

  refreshLoadList() { this.loadSel.replaceChildren(); const o = el('option', '', this.loadSel, 'LOAD…'); o.value = ''; this.store.items.forEach((it) => { const op = el('option', '', this.loadSel, it.name); op.value = it.id; }); }

  // ------------------------------------------------------------------ audio
  async power() {
    if (this.ctx) {
      await this.stopAudioRecording();
      if (this.midiRecorder.recording) this.toggleMidiRecording();
      clearTimeout(this.rebuildTimer);
      this.live?.teardown(); this.live = null;
      const oldContext = this.ctx; this.ctx = null; this.master = null;
      await oldContext.close();
      this.powerBtn.textContent = 'POWER ON'; this.powerBtn.classList.remove('lit'); this.frontPanelEditor?.refreshValues(); this.msg('Audio off.'); return;
    }
    try {
      const AC = window.AudioContext || window.webkitAudioContext; this.ctx = new AC({ latencyHint: 'interactive' }); await this.ctx.resume();
      this.master = this.ctx.createGain(); this.master.gain.value = this.patch.global.master; this.master.connect(this.ctx.destination);
      this.live = new LiveGraph(this.ctx, this.master, { onNoteEvent: (event) => this._recordGraphNote(event) });
      await this.live.build(this.patch);
      this.live.setPitchBend(this.pitchBend * 2);
      this.live.setModWheel(this.modWheelValue);
      this.powerBtn.textContent = 'POWER OFF'; this.powerBtn.classList.add('lit'); this.frontPanelEditor?.refreshValues(); this.msg('Audio running - play the keyboard or your MIDI controller.');
    } catch (err) { this.msg(`Audio could not start: ${err.message}`, true); }
  }
  scheduleRebuild() {
    if (!this.live) return;
    clearTimeout(this.rebuildTimer);
    this.rebuildTimer = setTimeout(async () => {
      try { await this.live.build(this.patch); }
      catch (err) { this.msg(`Graph error: ${err.message}`, true); }
    }, 60);
  }
  /** Lets the front panel follow notes from any source. Returns unsubscribe. */
  onPerformance(listener) {
    this.performanceListeners.add(listener);
    return () => this.performanceListeners.delete(listener);
  }

  _notifyPerformance(event) { this.performanceListeners?.forEach((listener) => listener(event)); }

  _recordGraphNote(event) {
    if (event && Number.isFinite(event.note)) this._notifyPerformance({ on: Boolean(event.on), note: event.note, velocity: event.velocity, channel: event.channel || 1 });
    if (!this.midiRecorder.recording || !event || !Number.isFinite(event.note)) return;
    const options = { time: Number.isFinite(event.time) ? event.time : this.ctx?.currentTime, channel: event.channel || 1 };
    if (event.on) this.midiRecorder.noteOn(event.note, event.velocity ?? 0.8, options);
    else this.midiRecorder.noteOff(event.note, options);
  }

  noteOn(midi, vel, channel = 1, visualNote = null) {
    this.keyboard.setKeyActive(visualNote || midiNoteName(midi), true);
    this.live?.noteOn(midi, vel, channel);
    this._notifyPerformance({ on: true, note: midi, velocity: vel, channel });
  }

  noteOff(midi, channel = 1, visualNote = null) {
    this.keyboard.setKeyActive(visualNote || midiNoteName(midi), false);
    this.live?.noteOff(midi, channel);
    this._notifyPerformance({ on: false, note: midi, velocity: 0, channel });
  }
  allOff() { this.live?.allOff(); this.keyboardPointerNotes.clear(); this._stopModWheelRamp(); this.keyboard.el.querySelectorAll('.lp-key.active').forEach((k) => k.classList.remove('active')); this._notifyPerformance({ type: 'alloff' }); }

  _bindMidi() {
    this.midi = new MidiManager({
      onNoteOn: (n, v, channel) => this.noteOn(n, v, channel),
      onNoteOff: (n, channel) => this.noteOff(n, channel),
      onAllNotesOff: () => this.allOff(), onAllSoundOff: () => this.allOff(),
      onControlChange: (controller, value, channel) => this.midiRecorder.controlChange(controller, value, { channel, time: this.ctx?.currentTime }),
      onPitchBend: (_range, normalized, channel, raw) => { this.pitchWheel.setExternalValue(normalized); this.frontPanelEditor?.refreshValues(); this.midiRecorder.pitchBend(raw, { channel, time: this.ctx?.currentTime }); },
      onModWheel: (value) => { this.modWheel.setExternalValue(value); this.frontPanelEditor?.refreshValues(); },
      onAftertouch: (value, channel) => this.midiRecorder.aftertouch(Math.round(value * 127), { channel, time: this.ctx?.currentTime }),
      onPolyAftertouch: (note, value, channel) => this.midiRecorder.polyAftertouch(note, Math.round(value * 127), { channel, time: this.ctx?.currentTime }),
      onProgramChange: (program, channel) => this.midiRecorder.programChange(program, { channel, time: this.ctx?.currentTime }),
      onConnectionChange: (c, _n, names) => { this.midiEl.textContent = c ? `MIDI: ${names.join(', ')}` : 'MIDI: no device'; },
    });
    this.midi.init().then((ok) => { if (!ok) this.midiEl.textContent = this.midi.supported ? 'MIDI: permission not granted' : 'MIDI: not supported'; else if (!this.midi.isConnected) this.midiEl.textContent = 'MIDI: no device'; });
  }

  setKeyboardOctave(value) {
    this.octaveShift = Math.max(-3, Math.min(3, Math.round(Number(value) || 0)));
    if (this.octaveReadout) this.octaveReadout.textContent = this.octaveShift > 0 ? `+${this.octaveShift}` : String(this.octaveShift);
    if (this.octaveDownBtn) this.octaveDownBtn.disabled = this.octaveShift <= -3;
    if (this.octaveUpBtn) this.octaveUpBtn.disabled = this.octaveShift >= 3;
    if (this.octaveReadout) this.octaveReadout.title = `Keyboard octave shift: ${this.octaveShift > 0 ? '+' : ''}${this.octaveShift}`;
  }

  _startModWheelRamp(direction) {
    this._modKeyDirection = direction;
    if (this._modRampRAF) return;
    let previous = performance.now();
    const step = (now) => {
      if (!this._modKeyDirection) { this._modRampRAF = null; return; }
      const elapsed = Math.min(0.05, Math.max(0, (now - previous) / 1000));
      previous = now;
      this.modWheel.setExternalValue(this.modWheel.value + this._modKeyDirection * elapsed * 1.4);
      this._modRampRAF = requestAnimationFrame(step);
    };
    this._modRampRAF = requestAnimationFrame(step);
  }

  _stopModWheelRamp() {
    this._modKeyDirection = 0;
    if (this._modRampRAF) cancelAnimationFrame(this._modRampRAF);
    this._modRampRAF = null;
  }

  _bindKeys() {
    const held = new Map();
    const isTyping = (target) => ['INPUT', 'TEXTAREA', 'SELECT'].includes(target?.tagName) || target?.isContentEditable;
    window.addEventListener('keydown', (e) => {
      const typing = isTyping(e.target);
      if ((e.ctrlKey || e.metaKey) && !typing) {
        const key = e.key.toLowerCase();
        if (key === 'z') { e.preventDefault(); if (e.shiftKey) this.redo(); else this.undo(); return; }
        if (key === 'a') { e.preventDefault(); this.selectAllModules(); return; }
        if (key === 'c' && (this.selectedModules.size || this.selected)) { e.preventDefault(); this.copySelection(); return; }
        if (key === 'v' && this.clipboard) { e.preventDefault(); this.pasteSelection(); return; }
        if (key === 'd' && (this.selectedModules.size || this.selected)) { e.preventDefault(); this.duplicateSelection(); return; }
      }
      if (typing || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === 'Tab' && !e.repeat) { e.preventDefault(); this.pitchWheel.setExternalValue(1); return; }
      if (e.key === 'Shift' && e.location === KeyboardEvent.DOM_KEY_LOCATION_LEFT && !e.repeat) {
        e.preventDefault(); this.pitchWheel.setExternalValue(-1); return;
      }
      if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        e.preventDefault();
        if (!e.repeat) this._startModWheelRamp(e.key === 'ArrowUp' ? 1 : -1);
        return;
      }
      if (e.repeat) return;
      if (e.key === '-' || e.key === '_') { this.setKeyboardOctave(this.octaveShift - 1); return; }
      if (e.key === '=' || e.key === '+') { this.setKeyboardOctave(this.octaveShift + 1); return; }
      if (e.target?.closest?.('button, a, summary, select, [role="menuitem"]')) return;
      if (e.key === 'Delete' || e.key === 'Backspace') {
        if (this.selectedWire) this.removeConnection(this.selectedWire);
        else if (this.selectedModules.size || this.selected) this.deleteSelection();
        return;
      }
      if (e.key === 'Escape') { this.pending = null; this.renderWires(); this.allOff(); return; }
      const semi = KEY_TO_SEMI[e.key.toLowerCase()];
      if (semi === undefined || held.has(e.code || e.key)) return;
      const baseNote = 48 + semi;
      const midi = baseNote + this.octaveShift * 12;
      const visualNote = midiNoteName(baseNote);
      held.set(e.code || e.key, { midi, visualNote });
      this.noteOn(midi, 0.8, 1, visualNote);
    });
    window.addEventListener('keyup', (e) => {
      const key = e.code || e.key;
      const heldNote = held.get(key);
      if (heldNote) {
        held.delete(key);
        this.noteOff(heldNote.midi, 1, heldNote.visualNote);
      }
      if (e.key === 'Tab' || (e.key === 'Shift' && e.location === KeyboardEvent.DOM_KEY_LOCATION_LEFT)) {
        this.pitchWheel.springReturnToCenter();
      }
      if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        if ((e.key === 'ArrowUp' && this._modKeyDirection === 1) || (e.key === 'ArrowDown' && this._modKeyDirection === -1)) this._stopModWheelRamp();
      }
    });
    window.addEventListener('blur', () => {
      held.forEach(({ midi, visualNote }) => this.noteOff(midi, 1, visualNote));
      held.clear();
      this.pitchWheel.springReturnToCenter();
      this._stopModWheelRamp();
      this.allOff();
    });
  }

  // ------------------------------------------------------------------ patch editing
  pushHistory() { this.history.push(JSON.stringify(this.patch)); if (this.history.length > 60) this.history.shift(); this.future = []; this.refreshHistoryButtons(); this.persistWorkspace(); }
  refreshHistoryButtons() { this.undoBtn.disabled = this.history.length <= 1; this.redoBtn.disabled = !this.future.length; }
  undo() { if (this.history.length <= 1) return; this.future.push(this.history.pop()); this.patch = JSON.parse(this.history[this.history.length - 1]); this.afterLoad(); }
  redo() { if (!this.future.length) return; const s = this.future.pop(); this.history.push(s); this.patch = JSON.parse(s); this.afterLoad(); }
  afterLoad() {
    this.selected = null; this.selectedModules.clear(); this.selectedWire = null;
    this.frontPanelEditor?.setPatch(this.patch);
    this.nameInput.value = this.patch.name; this.masterInput.value = this.patch.global.master;
    const keyboardModule = this.patch.modules.find((module) => module.type === 'keyboard');
    this.voiceMode = keyboardModule ? (Number(keyboardModule.params?.mode) === 1 ? 'mono' : 'poly') : (this.voiceMode || 'poly');
    this.updateVoiceModeButtons(); this.render(); this.scheduleRebuild(); this.refreshHistoryButtons(); this.persistWorkspace();
  }
  load(patch, id = null) { try { this.patch = validatePatch(patch); this.currentId = id; this.communitySource = null; this.afterLoad(); this.setInitialView(); this.pushHistory(); } catch (err) { this.msg(err.message, true); } }
  async save() {
    const existing = this.currentId ? this.store.get(this.currentId) : null;
    const name = prompt('Instrument name', existing?.name || this.patch.name);
    if (name === null) return;
    this.patch.name = name.trim().slice(0, 60) || 'Untitled';
    this.nameInput.value = this.patch.name;
    try {
      if (this.launchCloudId) {
        const { configureSupabase } = await import('./shared/supabaseClient.js');
        const client = await configureSupabase();
        const { data: { session } } = await client.auth.getSession();
        if (!session?.user) throw new Error('Sign in again to update this account patch.');
        const { error } = await client.from('omni_user_patches')
          .update({ title: this.patch.name.slice(0, 80), patch_data: validatePatch(this.patch) })
          .eq('id', this.launchCloudId).eq('owner_id', session.user.id);
        if (error) throw error;
        this.refreshLoadList(); this.persistWorkspace(); this.msg(`Saved "${this.patch.name}" to your Overture account.`);
        return;
      }
      const it = this.store.save(this.patch.name, this.patch, existing?.id);
      this.currentId = it.id;
      this.refreshLoadList(); this.persistWorkspace(); this.msg(`Saved "${it.name}" on this device.`);
    } catch (error) { this.msg(error.message || 'Could not save this patch.', true); }
  }

  addModule(type, x, y) {
    const def = MODULES[type];
    if (def.single && this.patch.modules.some((m) => m.type === type)) { this.msg('Only one Audio Output per instrument.', true); return; }
    const centre = this.toWorld(this.canvas.clientWidth / 2 + this.canvas.getBoundingClientRect().left, this.canvas.clientHeight / 2 + this.canvas.getBoundingClientRect().top);
    const rawX = x ?? centre.x - 90 + (this.patch.modules.length % 4) * 18;
    const rawY = y ?? centre.y - 40 + (this.patch.modules.length % 4) * 18;
    const m = { id: uid(type.slice(0, 3)), type, x: this.snapCoordinate(rawX), y: this.snapCoordinate(rawY), params: defaultParams(type) };
    if (type === 'keyboard') m.params.mode = this.voiceMode === 'mono' ? 1 : 0;
    this.patch.modules.push(m); this.selected = m.id; this.selectedModules = new Set([m.id]); this.render(); this.scheduleRebuild(); this.pushHistory(); this.msg(`Added ${def.name}.`);
  }
  removeModule(id) {
    this.patch.modules = this.patch.modules.filter((m) => m.id !== id);
    this.patch.connections = this.patch.connections.filter((c) => c.from.module !== id && c.to.module !== id);
    this.selected = null; this.selectedModules.delete(id);
    this.render(); this.scheduleRebuild(); this.pushHistory();
  }

  copySelection() {
    const ids = this.selectedModules.size ? this.selectedModules : (this.selected ? new Set([this.selected]) : new Set());
    if (!ids.size) return false;
    this.clipboard = {
      modules: this.patch.modules.filter((m) => ids.has(m.id)).map((m) => JSON.parse(JSON.stringify(m))),
      connections: this.patch.connections.filter((c) => ids.has(c.from.module) && ids.has(c.to.module)).map((c) => JSON.parse(JSON.stringify(c))),
    };
    this.msg(`Copied ${this.clipboard.modules.length} modules.`);
    return true;
  }

  pasteSelection() {
    if (!this.clipboard?.modules?.length) return false;
    const copied = this.clipboard.modules.filter((m) => !MODULES[m.type].single);
    if (!copied.length) { this.msg('The Audio Output module cannot be duplicated.', true); return false; }
    const idMap = new Map(copied.map((m) => [m.id, uid(m.type.slice(0, 3))]));
    const modules = copied.map((m) => ({
      ...JSON.parse(JSON.stringify(m)), id: idMap.get(m.id),
      x: m.x + 28, y: m.y + 28, params: { ...m.params },
    }));
    const connections = this.clipboard.connections
      .filter((c) => idMap.has(c.from.module) && idMap.has(c.to.module))
      .map((c) => ({ id: uid('c'), from: { module: idMap.get(c.from.module), port: c.from.port }, to: { module: idMap.get(c.to.module), port: c.to.port } }));
    this.patch.modules.push(...modules);
    this.patch.connections.push(...connections);
    this.selectedModules = new Set(modules.map((m) => m.id));
    this.selected = modules.length === 1 ? modules[0].id : null;
    this.selectedWire = null;
    this.render(); this.scheduleRebuild(); this.pushHistory();
    this.msg(`Pasted ${modules.length} modules.`);
    return true;
  }

  duplicateSelection() {
    if (!this.copySelection()) return false;
    return this.pasteSelection();
  }

  deleteSelection() {
    const ids = new Set(this.selectedModules);
    if (!ids.size && this.selected) ids.add(this.selected);
    if (!ids.size) return false;
    this.patch.modules = this.patch.modules.filter((m) => !ids.has(m.id));
    this.patch.connections = this.patch.connections.filter((c) => !ids.has(c.from.module) && !ids.has(c.to.module));
    this.selectedModules.clear(); this.selected = null; this.selectedWire = null;
    this.render(); this.scheduleRebuild(); this.pushHistory();
    this.msg(`Deleted ${ids.size} modules.`);
    return true;
  }

  selectAllModules() {
    this.selectedModules = new Set(this.patch.modules.map((m) => m.id));
    this.selected = this.selectedModules.size === 1 ? [...this.selectedModules][0] : null;
    this.selectedWire = null;
    this.renderSelection(); this.renderInspector();
  }

  duplicateModule(id) {
    const m = this.patch.modules.find((item) => item.id === id);
    if (!m || MODULES[m.type].single) return;
    this.selectedModules = new Set([id]); this.selected = id;
    this.duplicateSelection();
  }
  tryConnect(from, to) {
    const byId = Object.fromEntries(this.patch.modules.map((m) => [m.id, m]));
    const err = connectionError(byId, from, to, this.patch.connections);
    if (err) { this.msg(`Cannot connect: ${err}`, true); return false; }
    this.patch.connections.push({ id: uid('c'), from, to }); this.render(); this.scheduleRebuild(); this.pushHistory(); this.msg('Connected.'); return true;
  }
  removeConnection(id) { this.patch.connections = this.patch.connections.filter((c) => c.id !== id); this.selectedWire = null; this.selected = null; this.selectedModules.clear(); this.render(); this.scheduleRebuild(); this.pushHistory(); }
  syncModulePorts(id) {
    const module = this.patch.modules.find((item) => item.id === id);
    if (!module || !['chord', 'mixer'].includes(module.type)) return;
    const validInputs = new Set(modulePorts(module, 'inputs').map((port) => port.id));
    const validOutputs = new Set(modulePorts(module, 'outputs').map((port) => port.id));
    const previousLength = this.patch.connections.length;
    this.patch.connections = this.patch.connections.filter((connection) => {
      if (connection.from.module === id && !validOutputs.has(connection.from.port)) return false;
      if (connection.to.module === id && !validInputs.has(connection.to.port)) return false;
      return true;
    });
    if (this.patch.connections.length !== previousLength) {
      this.scheduleRebuild();
      this.msg(`Removed connections to inactive ${module.type === 'chord' ? 'chord voices' : 'mixer inputs'}.`);
    }
    this.renderCards();
    this.renderWires();
    this.renderInspector();
  }

  setParam(id, key, value, commit) {
    const m = this.patch.modules.find((x) => x.id === id); if (!m) return;
    m.params[key] = value;

    // The organ's on-card drawbars and inspector sliders share the same parameters.
    this.cards?.querySelectorAll('.omni-organ-drawbar__input').forEach((input) => {
      if (input.dataset.moduleId !== id || input.dataset.paramKey !== key) return;
      input.value = String(value);
      updateRangeFill(input);
      const readout = input.parentElement?.querySelector('.omni-organ-drawbar__value');
      if (readout) {
        const position = Math.round(Number(value) * 8);
        readout.textContent = String(position);
        input.setAttribute('aria-valuetext', `${position} of 8`);
      }
    });
    this.inspBody?.querySelectorAll('input.omni-slider[data-module-id][data-param-key]').forEach((input) => {
      if (input.dataset.moduleId !== id || input.dataset.paramKey !== key) return;
      input.value = input.dataset.log === 'true' ? Math.log(value) : String(value);
      updateRangeFill(input);
      const output = input.parentElement?.querySelector('output');
      if (output) output.textContent = Number(value).toFixed(input.dataset.precision === '0' ? 0 : 2);
    });

    if (this.live) { const ok = this.live.setParam(id, key, value); if (!ok) this.scheduleRebuild(); }
    const portCountChanged = (m.type === 'chord' && key === 'voices') || (m.type === 'mixer' && key === 'channels');
    if (commit && portCountChanged) this.syncModulePorts(id);
    if (commit) this.pushHistory();
    else this.persistWorkspace();
    this.frontPanelEditor?.refreshValues();
  }

  // ------------------------------------------------------------------ canvas
  toWorld(cx, cy) { const r = this.canvas.getBoundingClientRect(); return { x: (cx - r.left - this.view.x) / this.view.scale, y: (cy - r.top - this.view.y) / this.view.scale }; }
  applyView() {
    // Pan with layout positioning rather than a transformed compositing layer.
    // Zoom is applied as layout zoom to the inner world so text, borders, ports,
    // and SVG wires are re-rasterized sharply at the current scale instead of
    // being enlarged from a cached texture.
    this.world.style.left = `${this.view.x}px`;
    this.world.style.top = `${this.view.y}px`;
    this.world.style.transform = 'none';
    this.worldContent.style.zoom = String(this.view.scale);

    // Keep the canvas grid aligned with the same world-space pan and zoom.
    const gridSize = Math.max(12, 28 * this.view.scale);
    this.canvas.style.setProperty('--omni-grid-x', `${this.view.x}px`);
    this.canvas.style.setProperty('--omni-grid-y', `${this.view.y}px`);
    this.canvas.style.setProperty('--omni-grid-size', `${gridSize}px`);
  }
  zoom(f, cx, cy) { const r = this.canvas.getBoundingClientRect(); const px = cx ?? r.width / 2; const py = cy ?? r.height / 2; const next = Math.min(2.5, Math.max(0.3, this.view.scale * f)); this.view.x = px - (px - this.view.x) * (next / this.view.scale); this.view.y = py - (py - this.view.y) * (next / this.view.scale); this.view.scale = next; this.applyView(); this.persistWorkspace(); }

  _bindCanvas() {
    let drag = null;
    this.canvas.addEventListener('pointerdown', (e) => {
      const organDrawbar = e.target.closest('.omni-organ-drawbar__input');
      if (organDrawbar) {
        const card = organDrawbar.closest('.omni-module');
        const module = this.patch.modules.find((item) => item.id === card?.dataset.id);
        if (module && (this.selected !== module.id || this.selectedModules.size !== 1)) {
          this.selected = module.id;
          this.selectedWire = null;
          this.selectedModules = new Set([module.id]);
          this.renderSelection();
          this.renderInspector();
        }
        return;
      }
      const port = e.target.closest('.omni-port'), card = e.target.closest('.omni-module'), wire = e.target.closest('.omni-wire');
      if (port) {
        e.preventDefault();
        const ref = { module: port.dataset.module, port: port.dataset.port };
        if (port.dataset.dir === 'out') {
          drag = { kind: 'wire', from: ref, x: e.clientX, y: e.clientY };
          this.pending = ref; this.highlightTargets(ref); this.canvas.setPointerCapture(e.pointerId);
        } else if (this.pending) {
          this.tryConnect(this.pending, ref); this.pending = null; this.highlightTargets(null);
        } else this.msg('Drag from an output port to an input port, or click an output first.');
        return;
      }
      if (wire) {
        this.selectedWire = wire.dataset.id; this.selected = null; this.selectedModules.clear();
        this.renderWires(); this.renderInspector(); return;
      }
      if (card) {
        const module = this.patch.modules.find((item) => item.id === card.dataset.id);
        if (e.shiftKey) {
          const ids = new Set(this.selectedModules);
          if (ids.has(module.id)) ids.delete(module.id); else ids.add(module.id);
          this.selectedModules = ids;
          this.selected = ids.size === 1 ? [...ids][0] : null;
        } else if (!this.selectedModules.has(module.id)) {
          this.selectedModules = new Set([module.id]); this.selected = module.id;
        } else this.selected = this.selectedModules.size === 1 ? module.id : null;
        this.selectedWire = null;
        this.renderSelection(); this.renderInspector();
        if (e.target.closest('.omni-module-head') && this.selectedModules.has(module.id)) {
          e.preventDefault();
          const items = [...this.selectedModules].map((id) => this.patch.modules.find((item) => item.id === id))
            .filter(Boolean).map((item) => ({ module: item, x: item.x, y: item.y }));
          drag = { kind: 'move', items, ox: e.clientX, oy: e.clientY };
          this.canvas.setPointerCapture(e.pointerId);
        }
        return;
      }
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      e.preventDefault(); window.getSelection?.()?.removeAllRanges?.();
      if (e.shiftKey) {
        const rect = this.canvas.getBoundingClientRect();
        drag = { kind: 'select', x: e.clientX, y: e.clientY, rect };
        Object.assign(this.selectionRect.style, { display: 'block', left: `${e.clientX - rect.left}px`, top: `${e.clientY - rect.top}px`, width: '0px', height: '0px' });
        this.canvas.setPointerCapture(e.pointerId);
      } else {
        drag = { kind: 'pan', ox: e.clientX, oy: e.clientY, sx: this.view.x, sy: this.view.y };
        this.canvas.setPointerCapture(e.pointerId); this.canvas.classList.add('is-panning');
        this.selected = null; this.selectedModules.clear(); this.selectedWire = null;
        this.renderSelection(); this.renderInspector();
      }
    });
    this.canvas.addEventListener('pointermove', (e) => {
      if (!drag) return;
      if (drag.kind === 'move') {
        const dx = (e.clientX - drag.ox) / this.view.scale, dy = (e.clientY - drag.oy) / this.view.scale;
        drag.items.forEach(({ module, x, y }) => { module.x = x + dx; module.y = y + dy; this.positionCard(module); });
        this.renderWires();
      } else if (drag.kind === 'pan') {
        this.view.x = drag.sx + e.clientX - drag.ox; this.view.y = drag.sy + e.clientY - drag.oy; this.applyView();
      } else if (drag.kind === 'wire') {
        this.renderWires({ from: drag.from, to: this.toWorld(e.clientX, e.clientY) });
      } else if (drag.kind === 'select') {
        const left = Math.min(drag.x, e.clientX) - drag.rect.left;
        const top = Math.min(drag.y, e.clientY) - drag.rect.top;
        Object.assign(this.selectionRect.style, {
          left: `${left}px`, top: `${top}px`,
          width: `${Math.abs(e.clientX - drag.x)}px`, height: `${Math.abs(e.clientY - drag.y)}px`,
        });
      }
    });
    const up = (e) => {
      if (!drag) return;
      if (drag.kind === 'wire') {
        const target = document.elementFromPoint(e.clientX, e.clientY)?.closest?.('.omni-port[data-dir="in"]');
        if (target) {
          this.tryConnect(drag.from, { module: target.dataset.module, port: target.dataset.port });
          this.pending = null; this.highlightTargets(null);
        } else if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) > 6) {
          this.pending = null; this.highlightTargets(null); this.msg('Released away from an input - cable dropped.');
        } else this.msg(`${drag.from.port} selected - now click a highlighted input.`);
        this.renderWires();
      } else if (drag.kind === 'move') {
        drag.items.forEach(({ module }) => {
          module.x = this.snapCoordinate(module.x); module.y = this.snapCoordinate(module.y);
          this.positionCard(module);
        });
        this.renderWires(); this.pushHistory();
      } else if (drag.kind === 'select') {
        const left = Math.min(drag.x, e.clientX), right = Math.max(drag.x, e.clientX);
        const top = Math.min(drag.y, e.clientY), bottom = Math.max(drag.y, e.clientY);
        const selected = [...this.cards.querySelectorAll('.omni-module')].filter((item) => {
          const box = item.getBoundingClientRect();
          return box.right >= left && box.left <= right && box.bottom >= top && box.top <= bottom;
        }).map((item) => item.dataset.id);
        this.selectedModules = new Set(selected); this.selected = selected.length === 1 ? selected[0] : null;
        this.selectedWire = null; this.selectionRect.style.display = 'none';
        this.renderSelection(); this.renderInspector();
      }
      this.selectionRect.style.display = 'none'; this.canvas.classList.remove('is-panning'); drag = null;
    };
    this.canvas.addEventListener('pointerup', up);
    this.canvas.addEventListener('pointercancel', up);
    this.canvas.addEventListener('wheel', (e) => {
      e.preventDefault(); const rect = this.canvas.getBoundingClientRect();
      this.zoom(e.deltaY < 0 ? 1.1 : 0.9, e.clientX - rect.left, e.clientY - rect.top);
    }, { passive: false });
  }

  highlightTargets(ref) {
    this.cards.querySelectorAll('.omni-port').forEach((p) => p.classList.remove('is-valid', 'is-pending'));
    if (!ref) return;
    const byId = Object.fromEntries(this.patch.modules.map((m) => [m.id, m]));
    this.cards.querySelector(`.omni-port[data-dir="out"][data-module="${ref.module}"][data-port="${ref.port}"]`)?.classList.add('is-pending');
    this.cards.querySelectorAll('.omni-port[data-dir="in"]').forEach((p) => { if (!connectionError(byId, ref, { module: p.dataset.module, port: p.dataset.port }, this.patch.connections)) p.classList.add('is-valid'); });
  }

  // ------------------------------------------------------------------ rendering
  render() {
    this.renderCards();
    this.frontPanelEditor?.refreshValues();
    this.frontPanelEditor?.refreshModuleReferences();
    // Apply layout zoom before measuring ports. Otherwise initial SVG paths
    // are calculated at 1× while the module layer is subsequently scaled.
    this.applyView();
    this.renderWires();
    this.renderInspector();
  }
  positionCard(m) { const c = this.cards.querySelector(`[data-id="${m.id}"]`); if (c) { c.style.left = `${m.x}px`; c.style.top = `${m.y}px`; } }
  renderCards() {
    this._wireResizeObserver?.disconnect();
    this.cards.replaceChildren();
    this.patch.modules.forEach((m) => {
      const def = MODULES[m.type];
      const card = el('div', 'omni-module', this.cards); card.dataset.id = m.id; card.style.setProperty('--c', def.color); this.positionCard(m);
      const head = el('div', 'omni-module-head', card); el('span', '', head, def.name); el('small', '', head, m.id);
      const ports = el('div', 'omni-ports', card);
      const inCol = el('div', 'omni-port-col', ports); const outCol = el('div', 'omni-port-col omni-port-col--out', ports);
      modulePorts(m, 'inputs').forEach((p) => { const row = el('div', 'omni-port-row', inCol); const dot = el('button', `omni-port omni-port--${p.type}`, row); dot.type = 'button'; dot.dataset.dir = 'in'; dot.dataset.module = m.id; dot.dataset.port = p.id; dot.title = `${p.label} (${p.type} in)`; dot.setAttribute('aria-label', `${def.name} ${p.label} input`); el('span', '', row, p.label); });
      modulePorts(m, 'outputs').forEach((p) => { const row = el('div', 'omni-port-row', outCol); el('span', '', row, p.label); const dot = el('button', `omni-port omni-port--${p.type}`, row); dot.type = 'button'; dot.dataset.dir = 'out'; dot.dataset.module = m.id; dot.dataset.port = p.id; dot.title = `${p.label} (${p.type} out)`; dot.setAttribute('aria-label', `${def.name} ${p.label} output`); });

      if (m.type === 'nordOrgan') {
        card.classList.add('omni-module--organ');
        const bank = el('section', 'omni-organ-drawbars', card);
        bank.setAttribute('aria-label', 'Nine tonewheel organ drawbars');
        el('div', 'omni-organ-drawbars__title', bank, 'TONEWHEEL DRAWBARS');
        const row = el('div', 'omni-organ-drawbars__row', bank);
        ORGAN_DRAWBARS.forEach(({ key, label, name }) => {
          const control = el('label', 'omni-organ-drawbar', row);
          el('span', 'omni-organ-drawbar__label', control, label);
          const input = el('input', 'omni-organ-drawbar__input', control);
          input.type = 'range';
          input.min = '0'; input.max = '1'; input.step = '0.001';
          input.value = String(m.params[key]);
          input.dataset.moduleId = m.id;
          input.dataset.paramKey = key;
          input.title = `${name} drawbar`;
          input.setAttribute('aria-label', `${name} drawbar`);
          input.setAttribute('aria-valuetext', `${Math.round(Number(input.value) * 8)} of 8`);
          updateRangeFill(input);
          el('output', 'omni-organ-drawbar__value', control, String(Math.round(Number(input.value) * 8)));
          input.addEventListener('input', () => this.setParam(m.id, key, Number(input.value), false));
          input.addEventListener('change', () => this.setParam(m.id, key, Number(input.value), true));
        });
      }

      const sum = def.params.slice(0, 2).map((p) => `${p.label.split(' (')[0]} ${p.options ? p.options[Math.round(m.params[p.key])] : +Number(m.params[p.key]).toFixed(2)}`).join(' · ');
      el('div', 'omni-module-summary', card, sum);
    });
    this._wireResizeObserver?.disconnect();
    this.cards.querySelectorAll('.omni-module').forEach((card) => this._wireResizeObserver?.observe(card));
    this.renderSelection();
  }
  renderSelection() { this.cards.querySelectorAll('.omni-module').forEach((c) => { c.classList.toggle('is-selected', this.selectedModules.has(c.dataset.id) && this.selectedModules.size === 1); c.classList.toggle('is-multi-selected', this.selectedModules.has(c.dataset.id) && this.selectedModules.size > 1); }); }
  portPos(ref, dir) {
    const dot = this.cards.querySelector(`.omni-port[data-dir="${dir}"][data-module="${ref.module}"][data-port="${ref.port}"]`); if (!dot) return null;
    const r = dot.getBoundingClientRect(); const w = this.world.getBoundingClientRect();
    return { x: (r.left + r.width / 2 - w.left) / this.view.scale, y: (r.top + r.height / 2 - w.top) / this.view.scale };
  }
  renderWires(temp = null) {
    this.wires.replaceChildren();
    const byId = Object.fromEntries(this.patch.modules.map((m) => [m.id, m]));
    const draw = (a, b, color, id, type = '') => {
      const path = document.createElementNS(NS, 'path'); const dx = Math.max(40, Math.abs(b.x - a.x) * 0.5);
      path.setAttribute('d', `M${a.x} ${a.y} C ${a.x + dx} ${a.y}, ${b.x - dx} ${b.y}, ${b.x} ${b.y}`); path.setAttribute('stroke', color); path.classList.add('omni-wire');
      if (type) path.classList.add(`omni-wire--${type}`);
      if (id) { path.dataset.id = id; if (id === this.selectedWire) path.classList.add('is-selected'); } else path.classList.add('is-temp');
      this.wires.appendChild(path);
    };
    this.patch.connections.forEach((c) => { const a = this.portPos(c.from, 'out'); const b = this.portPos(c.to, 'in'); if (!a || !b) return; const type = modulePorts(byId[c.from.module], 'outputs').find((p) => p.id === c.from.port)?.type; draw(a, b, SIGNAL_COLORS[type], c.id, type); });
    if (temp) { const a = this.portPos(temp.from, 'out'); if (a) draw(a, temp.to, '#fff', null); }
  }
  openModuleInfo(type) {
    const def = MODULES[type];
    const info = MODULE_INFO[type];
    if (!def || !info) {
      this.msg(`No technical reference is registered for module “${type}”.`, true);
      return;
    }
    this._moduleInfoReturnFocus = document.activeElement;
    this.moduleInfoTitle.textContent = def.name;
    this.moduleInfoCategory.textContent = def.category.toUpperCase();
    this.moduleInfoSummary.textContent = info.summary;
    this.moduleInfoCircuit.textContent = info.circuit;
    this.moduleInfoUse.textContent = info.use;
    this.moduleInfoImplementation.textContent = info.implementation;
    this.moduleInfoOverlay.hidden = false;
    this.moduleInfoOverlay.setAttribute('aria-hidden', 'false');
    this.moduleInfoClose.focus();
  }

  closeModuleInfo() {
    if (this.moduleInfoOverlay.hidden) return;
    this.moduleInfoOverlay.hidden = true;
    this.moduleInfoOverlay.setAttribute('aria-hidden', 'true');
    if (this._moduleInfoReturnFocus?.isConnected) this._moduleInfoReturnFocus.focus();
    this._moduleInfoReturnFocus = null;
  }

  renderInspector() {
    this.moduleInfoButton.hidden = true;
    const body = this.inspBody; body.replaceChildren();
    if (this.selectedWire) { const c = this.patch.connections.find((x) => x.id === this.selectedWire); if (c) { el('p', 'omni-hint', body, `${c.from.module}.${c.from.port} → ${c.to.module}.${c.to.port}`); const b = el('button', 'omni-tb', body, 'REMOVE WIRE'); b.type = 'button'; b.addEventListener('click', () => this.removeConnection(c.id)); } return; }
    const m = this.patch.modules.find((x) => x.id === this.selected);
    if (this.selectedModules.size > 1) {
      el('h3', '', body, `${this.selectedModules.size} modules selected`);
      el('p', 'omni-hint', body, 'Drag any selected module header to move the group. Copy, paste, duplicate and delete operate on the whole selection. Internal connections are preserved when duplicated.');
      const actions = el('div', 'omni-insp-buttons', body);
      const duplicate = el('button', 'omni-tb', actions, 'DUPLICATE GROUP'); duplicate.type = 'button'; duplicate.addEventListener('click', () => this.duplicateSelection());
      const remove = el('button', 'omni-tb omni-tb--danger', actions, 'DELETE GROUP'); remove.type = 'button'; remove.addEventListener('click', () => this.deleteSelection());
      return;
    }
    if (!m) { el('p', 'omni-hint', body, 'Select a module to edit its parameters. Drag module headers to move them; drag from a right-hand port to a left-hand port to connect.'); const miss = this.missingReport(); if (miss) el('p', 'omni-warn', body, miss); return; }
    const def = MODULES[m.type];
    this.moduleInfoButton.hidden = false;
    this.moduleInfoButton.setAttribute('aria-label', `Read about ${def.name}`);
    this.moduleInfoButton.title = `Read about ${def.name}`;
    el('h3', '', body, def.name); el('p', 'omni-hint', body, `${m.id} · ${def.category}`);
    (def.getVisibleParams ? def.getVisibleParams(m.params) : def.params).forEach((p) => {
      const row = el('label', 'omni-param', body); const lab = el('span', '', row, p.label);
      if (p.options) {
        const s = el('select', '', row); p.options.forEach((o, i) => { const op = el('option', '', s, o); op.value = i; }); s.value = Math.round(m.params[p.key]);
        s.addEventListener('change', () => { this.setParam(m.id, p.key, Number(s.value), true); this.renderCards(); this.renderWires(); });
      } else {
        const inp = el('input', 'omni-slider', row); inp.type = 'range'; const log = !!p.log; inp.min = log ? Math.log(p.min) : p.min; inp.max = log ? Math.log(p.max) : p.max; inp.step = p.step ?? (log ? 0.001 : (p.max - p.min) / 400);
        const chordInterval = m.type === 'chord' && /^v[2-8]$/.test(p.key);
        if (chordInterval) {
          inp.setAttribute('aria-label', `${p.label}, from ${p.min} to +${p.max} semitones`);
          inp.setAttribute('aria-valuemin', String(p.min));
          inp.setAttribute('aria-valuemax', String(p.max));
        }
        inp.value = log ? Math.log(m.params[p.key]) : m.params[p.key];
        inp.dataset.moduleId = m.id;
        inp.dataset.paramKey = p.key;
        inp.dataset.log = String(log);
        inp.dataset.precision = String(p.step === 1 ? 0 : 2);
        updateRangeFill(inp);
        const out = el('output', '', row, (+m.params[p.key]).toFixed(p.step === 1 ? 0 : 2));
        if (chordInterval) {
          const bounds = el('div', 'omni-param__bounds', row);
          el('span', '', bounds, `${p.min} st`);
          el('span', '', bounds, `+${p.max} st`);
        }
        const val = () => (log ? Math.exp(Number(inp.value)) : Number(inp.value));
        inp.addEventListener('input', () => { updateRangeFill(inp); this.setParam(m.id, p.key, val(), false); out.textContent = val().toFixed(p.step === 1 ? 0 : 2); });
        inp.addEventListener('change', () => { this.setParam(m.id, p.key, val(), true); this.renderCards(); this.renderWires(); });
        lab.htmlFor = inp.id = `p-${m.id}-${p.key}`;
        inp.setAttribute('role', 'slider');
        inp._oiMidi = { id: `omni::${m.id}::${p.key}`, label: p.label, group: `${def.name} (${m.id})`, get: () => 0, set: () => {} };
      }
    });
    const bb = el('div', 'omni-insp-buttons', body);
    const dup = el('button', 'omni-tb', bb, 'DUPLICATE'); dup.type = 'button'; dup.addEventListener('click', () => this.duplicateModule(m.id)); if (def.single) dup.disabled = true;
    const del = el('button', 'omni-tb', bb, 'DELETE'); del.type = 'button'; del.addEventListener('click', () => this.removeModule(m.id));
    const miss = this.missingReport(); if (miss) el('p', 'omni-warn', body, miss);
  }
  missingReport() {
    const out = this.patch.modules.find((m) => m.type === 'output');
    if (!out) return 'No Audio Output module - nothing will be heard.';
    if (!this.patch.connections.some((c) => c.to.module === out.id)) return 'The Audio Output has nothing connected to it.';
    const reaches = new Set([out.id]); let grew = true;
    while (grew) { grew = false; this.patch.connections.forEach((c) => { if (reaches.has(c.to.module) && !reaches.has(c.from.module)) { reaches.add(c.from.module); grew = true; } }); }
    const unheard = this.patch.modules.filter((m) => !reaches.has(m.id) && modulePorts(m, 'outputs').length);
    return unheard.length ? `Not reaching the output: ${unheard.map((m) => m.id).join(', ')}.` : '';
  }
  templates() {
    const o = el('div', 'omni-guide', document.body);
    const card = el('div', 'omni-guide-card omni-templates', o);
    el('h2', '', card, 'Templates'); el('p', 'omni-hint', card, 'Click a template to load it. Unsaved changes are replaced (Ctrl+Z restores them).');
    const grid = el('div', 'omni-tpl-grid', card);
    TEMPLATES.forEach((t) => {
      const b = el('button', 'omni-tpl', grid); b.type = 'button';
      el('div', 'omni-tpl-prev', b).innerHTML = templatePreview(t.patch);
      el('strong', '', b, t.name); el('span', '', b, t.desc);
      b.addEventListener('click', () => { this.load(JSON.parse(JSON.stringify(t.patch))); this.setInitialView(); o.remove(); this.msg(`Loaded template "${t.name}".`); });
    });
    const close = el('button', '', card, 'CLOSE'); close.type = 'button'; close.addEventListener('click', () => o.remove());
    o.addEventListener('click', (e) => { if (e.target === o) o.remove(); });
  }
  showShortcuts() {
    const overlay = el('div', 'omni-guide', document.body);
    const card = el('div', 'omni-guide-card omni-shortcuts', overlay);
    el('h2', '', card, 'Keyboard shortcuts');
    const rows = [
      ['Play notes', 'A-; and W/E/T/Y/U/O/P note keys'],
      ['Pitch bend up / down', 'Tab / Left Shift (release to centre)'],
      ['Mod wheel', 'Hold Arrow Up / Arrow Down'],
      ['Keyboard octave', '− / +'],
      ['Undo / Redo', 'Ctrl/⌘ Z / Ctrl/⌘ Shift Z'],
      ['Select all / Copy / Paste', 'Ctrl/⌘ A / C / V'],
      ['Duplicate / Delete', 'Ctrl/⌘ D / Delete'],
      ['Canvas', 'Drag to pan · Scroll to zoom · Fit in View menu'],
    ];
    const list = el('dl', 'omni-shortcuts__list', card);
    rows.forEach(([label, value]) => {
      el('dt', '', list, label);
      el('dd', '', list, value);
    });
    const close = el('button', 'omni-shortcuts__close', card, 'CLOSE');
    close.type = 'button';
    close.addEventListener('click', () => overlay.remove());
    overlay.addEventListener('click', (event) => { if (event.target === overlay) overlay.remove(); });
    overlay.addEventListener('keydown', (event) => { if (event.key === 'Escape') overlay.remove(); });
    close.focus();
  }

  guide() {
    const o = el('div', 'omni-guide', document.body);
    o.innerHTML = `<div class="omni-guide-card"><h2>OMNI guide</h2>
<p><b>Build:</b> click a module in the library (or drag it onto the canvas). Drag a module by its header. Scroll to zoom, drag empty space to pan.</p>
<p><b>Connect:</b> drag from an output port (right edge) to an input port (left edge), or click an output then a highlighted input. Colours: <span style="color:#ff9f0a">audio</span>, <span style="color:#7de4ff">control voltage</span>, <span style="color:#82e6a8">note/gate events</span>. Audio feeds audio inputs; CV feeds modulation inputs (filter cutoff, VCA gain, oscillator pitch mod); note ports carry key presses from the keyboard, sequencer, clock, arpeggiator or rhythm generators to oscillators, drums, envelopes and the FM voice. Note utilities (Chord, Transpose, Echo) sit between a note source and its destination.</p>
<p><b>Edit:</b> select a module to change its parameters. Shift-click modules or Shift-drag on empty canvas to select a group; drag any selected header to move the group. Ctrl/Cmd+A selects all; Ctrl/Cmd+C/V copies and pastes; Ctrl/Cmd+D duplicates; Delete removes the selection. SNAP aligns modules to the grid and FIT VIEW frames the whole patch. Ctrl/Cmd+Z and Ctrl/Cmd+Shift+Z undo and redo.</p>
<p><b>Play:</b> press POWER ON, then play the on-screen keys, your computer keys (A-') or a MIDI controller. Notes are monophonic per keyboard module (last note wins).</p>
<p><b>Record:</b> AUDIO REC captures the live master output after you power on audio and downloads a browser-supported audio file. MIDI REC records notes played on the on-screen/computer keyboard or an incoming MIDI controller, then exports a standard MIDI file at 120 BPM. It records note events, not sequencer-generated notes or controller automation.</p>
<p><b>Keep:</b> SAVE stores the instrument in this browser; EXPORT/IMPORT JSON moves it between browsers; LIBRARY export backs up all saved patches; EXPORT SVG produces a schematic drawing. Structural changes rebuild the audio graph (a brief gap in sound is expected); parameter changes are live.</p>
<button type="button">CLOSE</button></div>`;
    o.querySelector('button').addEventListener('click', () => o.remove()); o.addEventListener('click', (e) => { if (e.target === o) o.remove(); });
  }
}
const setOmniBootProgress = (value, message, detail) => {
  if (window.__overtureOmniBoot?.update) {
    window.__overtureOmniBoot.update(value, message, detail);
    return;
  }
  const fill = document.getElementById('omni-boot-progress');
  if (fill) fill.style.width = `${Math.max(0, Math.min(100, value))}%`;
};
const nextPaint = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
const startOmni = async () => {
  try {
    setOmniBootProgress(52, 'Preparing the workspace…', 'Engine dependencies are ready');
    await nextPaint();
    setOmniBootProgress(60, 'Building the module library…', 'Creating the patch canvas and controls');
    await nextPaint();
    const app = new OmniApp();
    window.__omniApp = app;
    setOmniBootProgress(78, 'Rendering the workspace…', 'Drawing modules, ports and connections');
    await nextPaint();
    app.initialize();
    setOmniBootProgress(91, 'Finishing the workspace…', 'Measuring modules and positioning the canvas');
    await nextPaint();
    await nextPaint();
    const visibleFor = performance.now() - bootStartedAt;
    if (visibleFor < 720) await new Promise((resolve) => setTimeout(resolve, 720 - visibleFor));
    setOmniBootProgress(100, 'Workspace ready', 'OMNI is ready to use');
    await nextPaint();
    await new Promise((resolve) => setTimeout(resolve, 140));
    const root = document.getElementById('omni-root');
    // Remove the boot card before measuring the canvas: while the boot card is
    // a grid child it occupies the first workspace row and distorts its height.
    root?.removeAttribute('aria-busy');
    document.documentElement.classList.add('omni-ready');
    document.getElementById('omni-boot')?.remove();

    // Read the now-uncovered canvas dimensions and fit every default module
    // inside the real viewport before the browser paints the workspace.
    if (app.workspaceRestored) {
      app.applyView(); app.renderWires(); app.persistWorkspace();
    } else app.setInitialView();
    try { localStorage.setItem('overture.omni.intro-seen', 'true'); } catch { /* optional first-visit marker */ }
    window.dispatchEvent(new CustomEvent('overture:omni-ready'));
  } catch (error) {
    console.error('OMNI could not initialize.', error);
    window.__overtureOmniBoot?.fail?.('OMNI could not start', 'Reload the page to try again.');
    const root = document.getElementById('omni-root');
    root?.setAttribute('aria-busy', 'false');
  }
};

// Dynamic imports can finish after DOMContentLoaded. Start immediately when the
// document is already interactive/complete; otherwise wait for the event once.
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', startOmni, { once: true });
} else {
  void startOmni();
}
