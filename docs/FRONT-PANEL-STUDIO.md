# OMNI Front-Panel Studio

The Front-end View is the visual design workspace for the instrument controls presented by an OMNI patch. New patches open with an empty faceplate. The editor is separate from the sound-engine graph, but its controls write directly to existing OMNI module parameters through the app's shared parameter API; the panel does not create, remove, or rewire audio nodes.

## Workspace structure

The OMNI command bar is shared by Engine View and Front-end View. The Front-end View reveals additional commands in **Insert**, **Arrange**, **Inspect**, and **Export**, placed beside **View**. The MIDI Map button is hidden in this workspace. The brightness toggle sits immediately to the left of the account control, and the Engine View / Front-end View switch remains centred.

The editor has three working areas:

- **Component library:** searchable, collapsible categories with small visual previews. Select a part to add it or drag it onto the faceplate.
- **Faceplate canvas:** move and resize parts, use rulers and guides, and test live controls without changing the layout.
- **Inspector and layers:** the inspector separates Layout, Style, Behaviour, and Binding. The layer list controls selection, visibility, locking, and stacking order. Knobs, calibrated dials and rotary encoders are distinct controls.

The global theme control sits immediately beside the account control. The Engine View / Front-end View selector stays centred in the top bar.

## Typical workflow

1. Build a patch in Engine View and add the modules that will produce sound.
2. Open Front-end View. Insert controls from the visual library or drag them onto the faceplate.
3. Select a component and use **Layout** for position, size and label, **Style** for materials and type-specific looks, **Behaviour** for how it works, and **Binding** to choose an **OMNI module** (or macro) followed by a compatible **parameter**, signal source or note destination. Unbound controls keep their own value and do not change the sound engine. After binding, the inspector shows the parameter range and a LIVE status.
4. Use multi-selection and the Arrange menu for alignment, distribution, and matched dimensions. Use the layer stack to hide, lock, or reorder overlapping elements.
5. Use rulers, grid snapping, guides, and measurements to refine placement. These are editing aids and are not included in exports.
6. Run **Design Check** to find out-of-bounds controls, very small controls, empty labels, unbound engine controls, and likely overlaps.
7. Use **Test Panel** to interact with the live keyboard, wheels, pads, and bound controls while temporarily disabling layout edits. Choose the **Pan tool** in the View group to drag the canvas even when the pointer starts over a control. Otherwise, drag blank canvas space, use Space+drag or middle-button drag, and use Ctrl/⌘+wheel or the zoom controls to zoom. The preview renders the generated SVG inline rather than loading a separate image URL. Exit test mode to continue editing.
8. Preview the artwork, then export it in the format needed.

## Component settings

Every type shows only the settings it supports. All have a label (on/off, top/bottom) and tooltip.

| Component | Behaviour and settings |
| --- | --- |
| Knob, dial | Range, step, default, linear/log/exponential curve, value format and units, drag direction, sensitivity, detents, centre detent, reverse, wheel and double-click reset, bipolar arc, modulation indicator, scale marks or calibrated labels |
| Rotary encoder | Relative turning, detents per turn, change per detent, acceleration, wrap, push action, position ring |
| Slider | Orientation, track click (jump or relative), handle shape, fill origin, scale marks, snapping |
| Drawbars | Nine independent positions, pull direction, 0-8 snapping, footage and number legends, organ or panel colours, saved registrations (`Name 888000000`, one per line) |
| Switch | Two or three positions with a value and label each; rocker, toggle or slide style; momentary option |
| Button | Latching or momentary; lamp; drives a parameter, plays a note, resets a module, or stops all notes |
| Selector | Dropdown, segmented or stepper; custom choice names (`0 = Name`); wrap |
| Meter | Measures the master output, a module output, a parameter or note velocity; dB or percent; bar, segmented or needle; attack, release, peak hold, warning regions. Power on audio for signal readings |
| Indicator | Follows power, notes, a signal, a parameter or another panel control; threshold condition, extra colour states, blink, pulse, hold time |
| LCD / OLED | Text with tokens, parameter readout, parameter list, level bar, instrument status; OLED also oscilloscope and spectrum. Rows, columns, alignment, scrolling, refresh rate, colours, brightness, contrast, inactive text |
| Pad | Momentary, latch, note repeat or chord; fixed or strike-height velocity; choke groups; MIDI channel and destination |
| Keyboard | Range, transpose, fixed or position velocity, glissando, hold, key labels, MIDI channel and destination |
| Pitch / mod wheel | Spring return, bend range, return time, reverse; the mod wheel can drive a parameter |
| Module bay | Module name, live parameter strip, or step editor for the Step Sequencer |
| Label, divider | Tokens, typography; line, double or box style and orientation |

Display and label tokens: `{patch}`, `{note}`, `{velocity}`, `{power}`, `{value}`, `{name}`, `{c:CONTROL LABEL}` and `{moduleId.param}`.

**Reuse:** under Layout → Reuse and reset, copy and paste settings (also Ctrl/⌘+C and V), reset a component, set its value to the default, or save named presets per component type. Presets are kept in this browser only and do not travel with the patch. Pasting between different types copies appearance only.

Components added by the editor live in `js/omni/panel/`: `schema.js` declares each type's properties (also used to validate saved patches), `views/` renders and drives them, `runtime.js` connects them to the engine, and `inspector.js` builds the forms. A new type needs a schema entry and a view.

## Appearance and materials

Panel-level settings control the faceplate dimensions, finish, frame and global colours. Component settings control surface, accent, legend and border colours; material finish; spacing and padding; corner radius; border thickness; shadow; and type-specific properties such as keyboard octave count or slider orientation. Hardware palettes provide coordinated starting combinations, and the individual colour fields remain editable.

The component library and the canvas use the same control families. A visual palette preview is illustrative; the selected component's actual geometry and values are determined by its inspector settings and patch binding.

## Export formats

| Format | Intended use |
| --- | --- |
| SVG | Scalable vector faceplate artwork for documentation and further graphic editing |
| PNG 1× / 2× / 3× | Raster artwork at the selected scale |
| JPEG 1× / 2× | Flattened raster artwork for previews and documents |
| Front-panel JSON | Editable panel-only layout that can be imported into another patch |
| Print sheet / Save as PDF | Browser print layout; choose “Save as PDF” in the print dialog |
| OMNI patch JSON | Full patch data, including the optional front-panel layout |

Rulers, grids, guides, safe margins, selections and measurements are editor overlays; they are not exported as part of the instrument faceplate. The PDF workflow uses the browser's print dialog. It is not a native vector PDF authoring pipeline.

Native CAD/B-rep export, constraint solving, and manufacturer-ready mechanical drawings are not implemented. SVG is the vector interchange format for the current studio; it is not a CAD model.

## Performance and design inspection

The Performance Report provides a snapshot of visible and hidden component counts, a per-type breakdown, SVG source size, and the time spent in the most recent synchronous editor DOM build. That timing does **not** include browser paint, GPU compositing, audio rendering, or end-to-end interaction latency.

The Design Check is a geometry and binding review. It is not a substitute for listening to the instrument, testing MIDI hardware, or checking the design on target screen sizes. Use Test Panel to try the live controls, and return to Engine View for audio/MIDI routing and performance diagnostics.

## Manual verification

After making changes to the editor, run the automated checks and then verify the interaction paths in a current desktop browser.

- Open a new patch and confirm the faceplate is empty. Open an unmodified legacy demo panel and confirm it migrates to the empty design; customized saved panels must remain intact.
- Switch between Engine View and Front-end View. Confirm the selector remains centred and the theme toggle is immediately to the left of the account control.
- Search the component library, expand and collapse categories, add a knob, calibrated dial, rotary encoder and keyboard, and drag a slider onto the faceplate.
- Change each inspector tab. Change the knob finish and colours, alter the keyboard octave count, select an OMNI module and a compatible parameter, and confirm both the patch parameter and live sound change as the control moves. Try a discrete dropdown parameter and a button configured to toggle a bound parameter.
- Move, resize, duplicate, hide, lock, reorder, align, and distribute components. Verify grid, snapping, guides and measurements. Pan from blank canvas, pan with Space+drag and middle-button drag, then zoom with Ctrl/⌘+wheel and the zoom controls.
- Enter Test Panel mode. Play and release keyboard keys and pads; move pitch/modulation wheels and bound controls. Confirm components cannot be moved while test mode is enabled, then exit.
- Run Design Check on a clean layout and on an intentionally overlapping or unbound layout.
- Open the visual preview and confirm the inline SVG appears without waiting on an image URL. Export SVG, PNG at 1× / 2× / 3×, JPEG at 1× / 2×, front-panel JSON, and a print sheet. Reimport a panel JSON file and confirm its layout is validated.
- Open an exported SVG at a different zoom level and verify that the typography and control shapes remain crisp. Check PNG/JPEG dimensions against the selected scale.
- Test both dark and light themes, a narrow window, and a larger panel with many components. Confirm that menus and dialogs remain usable and that the canvas can be scrolled.

## Data and validation

The panel is stored under the patch's optional `frontPanel` property. Geometry, component types, colours, material names, guides, measurements, and engine bindings are validated by the existing OMNI patch validator. A front-panel-only JSON import passes through that validator before replacing the current panel. Legacy patches without panel data remain supported.
