# Handwriter Inkscape extensions

Tools under **Extensions → Handwriter**:

- **Stroke Conversion** scans text, checks compatibility with your handwriting export, copies the chosen page, and replaces checked text with ordered, directed centerline strokes. The original page stays intact; unchecked text remains editable on the copy. Saved character seeds make variation reproducible. Regeneration changes strokes while keeping the saved character placements.
- **Serial Plotter** previews a read-only copy, groups flat stroke colors into pens, edits the active pen selection with box and freehand tools, and sends G-code over serial. Return releases Inkscape with the original SVG unchanged.
- **Hand-drawn QR Code** turns a URL into loose scribbled pen trajectories. It accounts for physical pen width, joins adjacent black cells, preserves white gaps and the quiet zone, and checks the actual drawn preview with a QR decoder. Only stroked paths are added; no perimeter is traced.

Path Flow has been retired from the menu. Use Inkscape's native text-on-path tools for layout. The Handwriter menu and shared extension support remain available for additional tools, and existing document metadata remains supported.

The dialog opens in your default browser and works on the document Inkscape supplied at launch. **Save to Inkscape & close**, or **Cancel**, before changing your selection in the editing tools. Serial Plotter uses **Return** and always preserves the original document. **Download SVG** also saves a standalone copy. No document data is sent to an external service.

## Install

The checked-in `web/dialog.js` is ready to use. End users need Inkscape's Python 3 interpreter and a current browser; Node is not required. Serial plotting uses the Python standard library on macOS/Linux; Windows serial requires pySerial installed in the Python interpreter used by Inkscape. The conversion and QR tools do not require third-party Python packages.

1. In Inkscape, find **Preferences → System → User extensions**.
2. Run the installer with that directory:

   ```sh
   cd inkscape-extensions
   python3 install.py --destination "/path/shown/in/User extensions"
   ```

3. Restart Inkscape. Open **Extensions → Handwriter → Stroke Conversion…** , **Hand-drawn QR Code…**, or **Serial Plotter…**.

Alternatively, copy `handwriter_convert.inx`, `handwriter_convert.py`, `handwriter_qr.inx`, `handwriter_qr.py`, `handwriter_plotter.inx`, `handwriter_plotter.py`, `plotter_serial.py`, `handwriter.py` and `web/` together into a `handwriter` subdirectory of User extensions. When updating a manual installation, remove the retired `handwriter_flow.inx` and `handwriter_flow.py` files. The installer removes those two obsolete files automatically and preserves other installed tools. To uninstall the entire Handwriter package, remove that `handwriter` subdirectory.

Fresh installation and upgrades are tested against temporary directories, including preservation of the Handwriter menu and unrelated tools when removing Path Flow. Native invocation from Inkscape, Windows and Linux installation, and Safari have not yet been verified. Legacy layout coordinate regressions are verified in Firefox and Chrome. The installed macOS app is Inkscape 1.4.4. The extension descriptor uses a custom-GUI effect and Inkscape's multipage SVG format, targeting Inkscape 1.2 or newer. This is a compatibility target, not a tested support matrix.

## Prepare handwriting for Stroke Conversion

Stroke Conversion requires a handwriting file matching the font used for layout.

In the character modder, review Space and every character, then open **Generate font**. Download and install the `.ttf`. Use **Download handwriting file** to get the matching `.handwriting.json` file. Regenerate both downloads after editing spacing, thickness, baselines, simplification, or the font name.

The handwriting file includes the complete original capture and editor settings, the compiled TTF, its SHA-256 identity, exact integer advances and rounded pen origins from the same compilation, coordinate declarations, source fingerprint, layout checksum, and processing version. An ordinary tablet `.alphabet.json` export is not yet a compatible conversion file. Original pen data is preserved.

Both applications import the same TypeScript processing implementation. The extension bundle contains the editor's validator, mean model, curve fitting, bounded convex variation and weighted baseline corrections. There is no Python reimplementation. See [FILE_FORMAT.md](FILE_FORMAT.md).

## Serial Plotter

Open **Extensions → Handwriter → Serial Plotter…**. The browser shows a snapshot of the document; plotting never saves an edited SVG. **Return** stops an active job, closes the local bridge, and releases Inkscape with the original input verbatim. Closing the tab or losing the heartbeat also stops the bridge. Browsers may leave a closed-dialog message when they do not allow a tab to close itself.

1. Choose a pen color in the scrollable list. This selects every supported stroke of that color. RGB colors are normalized; opacity and width do not split a color into different pens. The cyan overlay shows the exact centerlines that will plot. Each SVG subpath is an independent stroke, so QR paths with multiple pen lifts can be selected individually.
2. Choose **Add** or **Remove**, then **Box selection** or **Pen selection**. Drag a rectangle across strokes, or draw a line touching them. Both tools are confined to the active color. **Undo**, **Select all**, and **Clear** help refine the selection. Choosing a color again selects all its strokes. A page chooser appears for multipage documents; selecting a single page uses that page’s work origin for every pen.
3. Open **Plotter settings**. The Sovol SO-1 profile is the default: Marlin replies, 115200 baud, `M280 P0 S30` up, `M280 P0 S0` down, 800 mm/min drawing, 3000 mm/min travel, 210 × 300 mm drawing limits, and the user-confirmed 50 ms pen delay. It uses a bottom-left origin, zero XY offsets, no drawing rotation, line moves for curves, and empty before/after commands. The pen calibration follows `solVol3D/juicySVGController`; the drawing speed follows `solVol3D/so1/README.txt`. The 210 × 300 mm limits follow the user’s measured machine axes, replacing the old project’s 215 mm X limit. **Load Sovol SO-1 defaults** and **Restore defaults** both load this complete profile into the form. Click **Save settings** to apply and remember it. Previously saved custom settings are reloaded when the dialog opens.
4. Check **Machine zero and axes**, **Drawing rotation**, offsets and bed size. Output uses millimetres and absolute coordinates at the SVG’s declared physical size. There is no fit-to-selection or automatic scaling. Every color keeps the same page registration. Out-of-bed motion is rejected before a job is sent.
5. Refresh serial devices, choose the plotter, and **Connect**. Every **Test box** and **Plot** first raises the pen, waits for it to settle, and physically auto-homes, even when another job has just finished. Homing uses [Marlin `G28 X Y`](https://marlinfw.org/docs/gcode/G028.html) for the SO-1 or [Grbl `$H`](https://github.com/gnea/grbl/wiki/Grbl-v1.1-Commands#h---run-homing-cycle). The tool does not rely on a reported `(0,0)` position or use `G92` to pretend it is home. **Test box** then travels to the top-left selection corner and moves clockwise around the bounding rectangle at the travel speed with the pen raised throughout. Custom before/after plotting commands are skipped for this alignment test.
6. The toolbar places **Pen down**, **Pen up**, and **Auto home** between **Test box** and **Plot**. The pen controls use saved commands and waits without adding XY motion; Pen down leaves the pen down. **Auto home** raises the pen before homing. These three controls also work without selected strokes and are locked during a job.
7. Click **Plot** to draw only the selected pen strokes in document order and direction. After drawing and any custom finish commands, the tool raises the pen and auto-homes again. Completion is reported only after that final home finishes, giving a visible end-of-plot cue. Replace the physical pen and choose the next color. The selection and device controls are locked during a job. **Download G-code** provides the same prepared plot, including its starting and ending pen-up/homing commands, without a serial connection. Test box stays at its final selection corner instead of returning home afterwards.

**Drawing rotation** is independent of machine axis direction. The SO-1 setup is bottom-left `(0,0)`, X increasing rightwards and Y increasing upwards. Choose **90° clockwise** when the physical result needs that orientation correction, then **Save settings**. Other choices are no rotation, 180°, and 90° counterclockwise. The whole selected page is rotated in physical millimetres, rebased to the chosen origin, and then given the XY offsets. Every pen shares this mapping. Test box remains clockwise around the resulting machine bounds. The original SVG document preview stays unchanged; the bed diagram shows output placement.

The bed diagram and numeric X/Y ranges show where the selected strokes will be sent. Its solid rectangle is the bed; its dashed rectangle is the page after rotation. Quarter turns swap page width and height without scaling. For example, a 215 × 300 mm SVG becomes a 300 × 215 mm footprint at 90°, which is wider than a 210 × 300 mm bed. A full page can extend beyond the bed while a smaller selected drawing still fits; commands are rejected if the selected motion exceeds the bed limits. Neither the page nor its selection is automatically resized or centred. Rotation does not home the plotter or reset its coordinates.

**Test pen up** and **Test pen down** in Plotter settings send the displayed pen command and wait without adding XY motion. These are useful for checking the replacement servo. Test pen down leaves the pen down until you raise it.

Settings include drawing/travel feed rates, pen commands, pen settling delay, connection settling time, acknowledgement timeout, baud, machine origin, drawing rotation, XY offsets, bed dimensions, curve tolerance, and before/after plotting commands. They are stored locally in `handwriter/plotter.json` under `APPDATA`, `XDG_CONFIG_HOME`, or `~/.config`. Before-plot commands run after pen-up and auto home. Added commands must preserve millimetres, absolute positioning, and the chosen work coordinate system.

All native curve options start disabled. Unsupported cubic/quadratic curves and SVG arcs become short line moves. Dense sampled strokes are reduced across consecutive SVG segments within the configured tolerance in millimetres, preserving stroke endpoints, significant retracing and pen lifts. Half the tolerance is reserved for curve flattening and half for point reduction. This avoids sending hundreds of microscopic moves for a single letter: the [dense “u” regression fixture](tests/fixtures/plotter-dense-u.json) reduces from 730 drawing moves to 13 at the default 0.05 mm tolerance. The source SVG and preview stay unchanged. Native curves are not reduced; surrounding line runs are handled separately. Enabling native curves uses [LinuxCNC’s G5, G5.1 and G5.2/G5.3 formats](https://linuxcnc.org/docs/stable/html/gcode/g-code.html). A Bézier can be sent as a single-span, unit-weight NURBS if its direct command is disabled and NURBS is enabled. SVG does not have native NURBS elements. Only enable formats supported by the actual firmware; the SO-1 defaults use line moves. Rectangle clips are respected, with clipped curves flattened. Page edges exclude off-paper geometry.

Paths, lines, polylines, polygons, rectangles, rounded rectangles, circles, ellipses, inherited colors, transformed groups, and local clones are supported. Hidden layers are excluded. Text, fills, images, and markers are preview context, not drawing commands. Convert text to stroked paths first. Gradient/pattern strokes, complex clips, masks, and filters are omitted with document notes; the selection overlay is the source of truth for the plot.

The serial bridge sends one line and waits for `ok` before advancing. The serial log includes outgoing commands prefixed with `>` as well as controller replies. Firmware errors, controller restarts, disconnects, resends, and acknowledgement timeouts stop streaming. Marlin `M400` waits for queued motion before **every** servo change; Grbl uses a zero-second dwell. Pen delays use Marlin milliseconds or Grbl seconds. Completion waits for Marlin `M400` or a fresh Grbl `Idle` report, rather than merely counting accepted commands. **Stop** sends Grbl hold/reset or Marlin `M112`, then requires reconnection and a position/pen-height check before another job. Firmware emergency-command processing determines the physical stop response; this is not a replacement for the machine’s power switch.

The SO-1 servo reference is the [manufacturer’s manual, printed page 13](https://device.report/m/9be50a5ee46df1c26f82dfe0edb6e4e18c20db7d41c7b02f2cec2ec70412e487.pdf#page=15). The 30-degree initial value follows the user’s existing controller, rather than assuming the manual’s servo calibration.

Verified with geometry/G-code unit tests, a POSIX pseudo-terminal, simulated Grbl/Marlin controllers, installation/transport tests, and browser tests in Chrome and Firefox. **No physical SO-1 plot or native Inkscape launch has been performed. Windows serial and Linux device permissions remain unverified.**

## Hand-drawn QR Code

1. Launch **Hand-drawn QR Code…** and enter an HTTP or HTTPS URL. Bare domains receive an `https://` prefix. The URL is encoded locally and is never visited or sent to an online generator.
2. Set the physical size in millimetres, including the required four-cell blank border, and the actual width of the mark your pen produces. Wider pens automatically produce fewer hatch lines. Codes that cannot accommodate the pen width are rejected with a suggested minimum size.
3. Adjust **Density** for more or fewer passes and **Irregularity** for the squiggled appearance. **Prefer vertical lines** is off by default; enable it to favour up-and-down strokes where the shape allows. A repeatable seed controls the drawing; **New squiggle** changes it. Once a URL is present, edits update the preview automatically.
4. The optional scan feedback rasterizes the finished strokes at the selected width at three viewing scales and checks the exact URL. Natural linework takes priority over complete coverage: an unreadable preview is still ready to insert and save, with neutral advisory feedback. The generator does not add corrective passes or change the drawing to make it decode.
5. Choose the destination page and click **Add paths to document**, then **Save to Inkscape & close**. New codes are centred on the chosen page. No filled squares, background rectangle, image, or clipping mask is created.

The fill starts with a high-error-correction QR matrix (level H), unions black cells, and insets the result by the pen radius. A coverage planner finds overlapping horizontal and vertical sweep bands in those merged regions. Bands are prioritized by the uncovered area they fill and the length of their clear run. Each band receives long strokes that reverse directly at a single turning point. There is no perpendicular side-step joining parallel passes. Turn spacing and endpoint reach vary with the seed; each return has a different slope. The final gap is left alone rather than forcing another pass to complete the fill. A ring gets long top/bottom and side strokes; a solid centre is treated as one whole area. Passes do not restart at QR-cell boundaries or get split at stroke crossings. The heuristic favors long available runs; it does not claim a globally optimal route.

Connections stay inside overlapping or adjoining black bands and preserve a continuous walk through each connected region. Separate black islands require pen lifts. The contours are constraints only and are never traced as an extra outline. One SVG path stores the walks as separate subpaths. Stroke width remains physical across ordinary millimetre, pixel and shifted-viewBox SVGs. Lower density makes individual strokes more visible; the scan feedback indicates whether enough ink remains for that setting.

Select a generated QR group or its path and launch the tool again to load its settings. **Update paths in document** replaces that code while keeping its centre, including when the object has been moved. Settings and URL are saved in the SVG metadata; no handwriting export is needed. Cancel returns the original SVG verbatim.

For a second pass on top, duplicate the QR group in Inkscape, select the copy, reopen the tool, and change its seed. Updating keeps the copy's centre aligned with the original while producing different strokes. Gaps can also be filled by hand. The blank border and white areas remain clear; physical scan validation is a manual choice when readability matters.

## Stroke Conversion

1. Launch Stroke Conversion and load your `.handwriting.json`. A single saved handwriting source is reloaded automatically when reopening a converted document.
2. Select the source page. Each text row shows its label/ID, font, shortened text and compatibility issue. Hover values to read them in full.
3. Check compatible objects individually, or use **Select all** in the table header to select or clear all compatible text on the source page. The header shows a mixed state when only some objects are checked. Choose variation and a seed, then **Duplicate page & convert checked text**.
4. Save the result. The new page has the same dimensions and is placed to the right of existing pages.

Conversion preserves measured character positions, explicit line spans, font sizes, alignment, spacing, text-on-path rotations and parent transforms. It does not wrap text during replacement. Each pen stroke is a separate directed path, using cubic segments when the editor fitted curves. Dots retain a zero-length round-capped segment. Characters and strokes carry explicit order attributes.

With **Vary each character** enabled, every occurrence draws a fresh continuous mixture across the range described by all five captures. No original sample is selected as a preferred template. Mixtures include intermediate shapes and the edges of the observed range, with coherent weights across all strokes and the baseline correction. Invalid mixtures are redrawn instead of replaced with a copied original. Finished SVG geometry is checked across the converted page, and duplicate shapes are redrawn with new saved seeds. Identical captures or simplification that collapses their differences can leave no distinct alternatives; retries are bounded in that case. Regenerating with a different variation seed redraws the letters while keeping their measured placements; repeating the same seed reproduces the result.

Paint checks use the computed style of each text run. A parent with no fill or an outline is allowed when its letter spans override those settings with flat fill colors and no stroke. Errors identify the affected run and whether its fill or outline needs changing.

Font-family checks and the Font column use the text runs too. Inkscape may leave an older font family on the outer text object while its nested `tspan` or `textPath` elements use the new family. That overridden parent does not cause a mismatch; characters that still use a different family are rejected with the affected run's ID.

For a font mismatch or older container font declarations, **Fix it** sets the selected text object and every nested text run to the family from the loaded handwriting file. It also updates Inkscape's `-inkscape-font-specification` and overrides old CSS font-family rules. Existing sizes, fill colors, text and baseline paths are preserved. Changing characters that actually use a different font can change their layout. When the row also has a repairable outline, the same click applies both repairs.

For a text-outline error, **Fix it** on that row sets Stroke paint to No paint on the text object and its nested text runs. It preserves the text, fill colors, span sizes, placement and baseline path. An error naming a `textPath` may come from a stroke inherited from its parent `<text>`; the inner tspans are supported.

**Fix it is applied without Save.** Repairs are retained when you click Cancel, close the tab, or the dialog connection times out. Other unsaved conversion changes are discarded on Cancel. Inkscape receives the repaired SVG when the extension returns, as a normal undoable extension update. Use Inkscape Undo after closing to revert it. Only the selected text subtree is patched in the original SVG; unrelated XML formatting, namespaces and comments are preserved. Text on newly created draft pages must be saved and reopened before it can be repaired this way.

The copy receives new object IDs, copied definitions and dependencies, corrected links and CSS ID references, independent Handwriter group IDs, and a source-page clip. Nested groups spanning several pages are pruned to intersecting page content. Objects crossing an edge are clipped. Images are marked `scanned-background`, and flow paths are marked `baseline-guide`. External image files remain external image files; copying pages does not embed them.

Select a converted page and use **Regenerate strokes on selected page** with a new seed to vary its strokes. The same handwriting file is required. The saved positions are reused, so regeneration does not measure or reflow text.

Supported text is ordinary, visible, regular upright Handwriter text using captured characters and Space, with left-to-right horizontal layout. Explicit `x`, `y`, `dx`, `dy`, rotation, uniformly or differently sized spans, anchors, and ordinary textPath objects use browser SVG character geometry. Missing glyphs, font mismatches, styled bold/italic/stretch variants, frame-flow text, implicit Inkscape line positions, nested span transforms, text decorations/transforms, outlined/gradient/pattern paint and stretched/reversed text paths are rejected. Complex script shaping, bidi and vertical text are outside this implementation.

## Layout validation status

The actual layout measurement runs in the browser's SVG renderer. Inkscape uses a different renderer. The TTF advances and pen origins are verified numerically against the compiled font, and copied browser character positions are verified with transformed parents. **Exact browser/Inkscape rendering parity has not been demonstrated. Native text-on-path layout and line/baseline parity must be checked before treating this as plotter-qualified output.**

Native Inkscape rendering remains a manual acceptance check. The automated suite uses browsers and does not launch Inkscape, since direct sandboxed binary launches previously aborted during macOS application registration.

[examples/calibration.svg](examples/calibration.svg) provides a 210 × 148 mm registration sheet with a 100 mm horizontal measurement, a 50 mm vertical measurement, a 20 mm square, corner crosses and directed curved paths. Hide the reference-label layer and plot at 100%, with fit-to-page disabled. A physical plot has **not** been performed. Check scale and registration against a ruler and the intended paper before production plotting.

## Development and verification

Install the existing character-modder dependencies, then rebuild the self-contained dialog after shared processing changes:

```sh
cd character-modder
npm ci
cd ../inkscape-extensions
npm ci
node build.mjs
node ../character-modder/node_modules/typescript/bin/tsc --noEmit -p tsconfig.json
node tests/run.mjs
```

The dialog bundles the character modder's processing implementation. After changing shared processing code or `PROCESSING_VERSION`, rebuild and reinstall the extension as well as the character modder. Renaming a font does not update the installed extension. Processing mismatch errors report both the file's version and the converter's version.

The integration suite starts temporary loopback servers and headless Chrome, then closes them. `CHROME_PATH` overrides the Chrome executable; tests default to the macOS Google Chrome path. `PYTHON` overrides `python3` for transport tests. The extension itself uses the system's default browser.

When Firefox is installed, the suite also runs Path Flow coordinate regressions through WebDriver BiDi in a separate temporary Firefox profile and app-data directory. `FIREFOX_PATH` overrides its executable. To run that regression alone: `TEST_BROWSER=firefox node tests/flow-coordinates.mjs`.

The source-only `handwriter_flow.py` launcher is retained for legacy layout regression tests. It is not installed or registered as an Inkscape extension.

Verified in the development environment:

- 42 editor/core tests, including the handwriting file's capture retention, exact TTF advances/origins and corruption/version rejection.
- 23 Python transport/serial/repair/installation tests: current-document scan, token checks, invalid-save rollback, verbatim cancellation, atomic font/outline repairs, CSS/XML escaping, QR-mode routing, and self-contained fresh/upgrade installations. The optional original `text79` regression is skipped when the local design document no longer contains that object.
- QR verification: pen footprints stay in black regions, rings and holes preserve connected routing, wide/tall regions use long reversing strokes, finder-shaped regions get full-width and full-height passes spanning adjacent cells, deterministic seeds, density/width control, complexity limits, native physical size, path-only insertion, actual-stroke decoding in Firefox and Chrome for fine-pencil and marker examples, URL encoding, selected-code editing, and save/reopen/cancel. QR encoder, decoder and polygon library licenses are bundled in `web/QR-LICENSES.txt`.
- Plotter verification: 12 geometry/G-code tests; normalized pen colors independent of alpha/width; independent subpath selection; add/remove box and pen tools; single-color jobs; exact page scale; clips, nested viewports and clones; clockwise bounds; native-curve fallbacks; calibrated pen tests; simulated Grbl/Marlin streaming, timeouts/errors/stop; pseudo-terminal serial I/O; and verbatim Return in Chrome and Firefox.
- Browser extension workflow: custom dialog, straight/curved text, two logical groups, mixed font sizes, English/Japanese and supplementary Unicode, spaces, punctuation, transformed parents, numeric advance/placement checks, retained styles, overflow, missing glyphs, ambiguous associations, repeated updates, independent copied references, reproducible variation, regeneration with fixed layout, rollback and save/reopen.
- Firefox and Chrome conversion paint regressions: nested line spans overriding container paint, retained line positions and per-run colors, rejection of actual or inherited unsupported paint, non-mutating inspection, and conversion on an independent page.
- Firefox and Chrome font-repair regressions: overridden parent families, nested spans and text paths, actual run mismatches, computed Font column, stylesheet overrides, font/specification normalization, combined outline repairs, unchanged valid layout/text/sizes, selection retention, Save, and repaired Cancel without leaking conversion drafts.
- Firefox and Chrome variation regressions: 64 occurrences across two text objects with individual stroke geometry and seeds, forced duplicate detection and redraw across the page, reproducibility after reopening, different-seed regeneration with fixed placements, and mean glyphs with variation disabled. Core regressions check continuous interior/extreme mixtures, equal prior weights for all five observations, 512 distinct synthesized shapes, matching baseline corrections, and bounds/construction on captured letters.
- Firefox and Chrome Path Flow regressions: no handwriting upload or required source file; direct original-path references with no added text transforms; live geometry edits; millimetre, pixel and shifted viewBoxes; nested SVG viewports; transformed source paths; preservation of visible font size; repeated distribution and save/reopen; migration from legacy baseline copies. Firefox also verifies live transform-only path moves; Chromium currently refreshes transform-only DOM changes on geometry updates or reload.
- The character-modder browser suite covers the new handwriting download alongside existing font preview/download behavior.

The extension launcher listens only on `127.0.0.1` with a per-dialog token. The rendering iframe blocks SVG scripts and external resources. Cancel and tab close return the original SVG unless explicit **Fix it** repairs have been applied; those repairs are retained. A 90-second missed-heartbeat lease releases Inkscape after browser failure; opening the initial dialog has a two-minute deadline. Download SVG can preserve a browser draft if the Inkscape connection has already closed.

Native renderer/platform and physical-plot acceptance checks remain outstanding.
