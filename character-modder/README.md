# Character Modder

A separately runnable React, TypeScript, and Vite editor for completed Handwriter alphabets. It covers import, local save/resume, spacing and baseline adjustment, averaged handwriting, simplification, seeded variation, review navigation, and downloadable TrueType fonts. The layout follows [the supplied screen reference](docs/assets/character-modder-reference.png).

## Run locally

From `character-modder/`, with Node 20.19+ or 22.12+:

```sh
npm ci
npm run dev
```

Open **http://127.0.0.1:5174/**. Select **Upload alphabet** and choose the completed `.alphabet.json` in `docs/assets/`. The included file contains 93 drawn characters; the editor adds Space as the first of 94 items. The source file is a local test asset, not bundled into the production website.

```sh
npm test        # Pure contract, processing, metrics, review, backup, and outline tests
npm run build  # TypeScript checks and a production build in dist/
npm run test:browser # Production-browser preview, download, persistence, and failure tests
```

The editor shares the capture contract and export validation in `../app/src/core/`. Keep the repository's sibling directory arrangement. No capture application behavior was changed.

Browser tests use an installed Chrome at `/Applications/Google Chrome.app/Contents/MacOS/Google Chrome`. Set `CHROME_PATH` to your Chrome/Chromium executable on another system. They build the production app, start a temporary preview server on port 5175, and write screenshots to the ignored `test-results/` directory.

## Working with an alphabet

- Import validates the envelope, project version, coordinate declaration, inventory, accepted samples, reference relationships, ordered strokes, validation metadata, geometry, and finite original pen values.
- Sources and editing state are stored separately in IndexedDB. Settings save automatically; **Next** confirms the current character's adjustments. Changing its settings invalidates that review. **Previous** and the character picker retain progress.
- Unchanged repeat imports reopen the existing editing session. A changed source revision or fingerprint creates another session and preserves earlier work. A supported edited backup restores its settings when no session for that source already exists; an existing local session takes precedence.
- **Menu → Download edited alphabet** produces a portable `.edited.alphabet.json`, retaining the original captured project plus a versioned `modder` section. Download it before clearing browser data or switching devices. The same website origin is needed to access an existing browser library.
- Space exposes Right for word spacing and Line spacing for the distance between successive text baselines. Line spacing ranges from zero (overlapping baselines) to twice the tallest complete captured character’s height; it never resizes characters. The sentence preview repeats a single line while Space is selected so this distance is visible. Drawn characters retain the imported Unicode inventory and sample arrangement. Missing sentence characters and processing failures appear as explicit placeholders, rather than another font's handwriting.
- **In a sentence** has an always-visible horizontal scrollbar below the handwriting. Drag it, use Home/End or arrow keys, or scroll with a trackpad to see the whole line. It stays synchronized with the preview and adapts when text or viewport size changes.
- When the preview area is at least 620 CSS pixels wide, **Averaged** and **Repeated** share a row, bringing the sentence view higher in the editor. Narrow layouts stack them. The repeated row keeps its original scale and horizontal scrolling.

### Individual sample baselines

Each input sample has a centered **🔓 / 🔒** button. All five start unlocked. Locking a sample holds its current vertical correction; Baseline moves only the unlocked samples by the slider's change. Unlocking preserves the sample's position. The control then reads the first unlocked sample's offset, so changing the selection does not jump any ink. With every sample locked, Baseline is disabled. The group's available travel keeps every unlocked correction inside the character's baseline limits.

Corrections and locks are saved per character and included in edited-alphabet backups as `modder.version: 2`, with optional `sampleBaselines: [{ offset, locked }, ...]` in each drawn glyph's settings, indexed by sample index. Version 1 backups migrate automatically, interpreting their former shared Baseline as five equal, unlocked offsets. Captured points remain unchanged. Locking alone changes the editing selection and retains review confirmation; moving ink invalidates that character's review.

The mean uses the average of the five corrections. Each repeated instance uses the same convex weights for its vertical correction as for its sampled shape. Sentence placement uses the corrected mean, so the input adjustments remain visible throughout the editor. These translations do not require repeating stroke correspondence or curve fitting.

## Geometry in this stage

Coordinates remain manuscript design units. Previews use **1.35 CSS pixels per design unit**, shared across characters, independent of zoom and display density. Alignment translates each complete sample to its cell's horizontal center and places its bottom **2 units above the manuscript baseline**. It never changes the captured points or scales individual samples.

The worker checks directed construction against the captured reference, then uses the union of all five strokes' normalized arc-length vertex positions for correspondence. Each aligned sample retains every original geometric corner and its complete polyline length; only stationary duplicate positions share a knot. There is no spacing tolerance or point-count cap in this website correspondence step. It computes a five-sample mean, coherent residuals, and observed point ranges. Averaging itself can still soften differences between samples. Mean paths that introduce additional self-crossings are flagged. The supplied file still flags **D**. The tablet keeps its existing uniform correspondence for capture validation; the website explicitly selects the vertex-preserving mode of the shared helper.

Simplification **0** renders every unsimplified derived point as its exact polyline, without rounding coordinates. The input samples always show their original trajectories. Increasing Simplification fits cubic Bézier curves using the [fit-curve adapter](https://github.com/soswow/fit-curve), with the value specifying allowed deviation in design units. The mean retains the simpler valid fit if a higher tolerance would add nodes. The averaged view shows the original point count and resulting curve-node count. The unsimplified mean is still an average of five corresponding samples, rather than any one original sample.

Fitting retains stroke direction, endpoints, dots and closed-loop endpoints. Adaptive comparison polylines have a 0.03-unit flattening tolerance; fitted curve extrema supply actual bounds and metrics. Bidirectional deviation and additional-crossing checks guard against overshoot and malformed loops. Problematic local spans retain their original trajectory; a wholly rejected fit is identified in the point-count caption. Each of the ten deterministic examples uses one convex weight set across all strokes, with 90–98% assigned to one original sample and the remainder shared by the other four. Every source sample leads two examples. This retains local handwriting irregularities without inventing noise; the selected simplification is applied afterward.

For bounds of width `W`, the derived advance is `Left + W + Right`, and ink starts at `Left - minX`. Both paddings may be negative: Left can place the blue boundary to the right of the ink, and Right can place the red boundary to its left. Boundaries may meet but cannot cross. Moving one through its partner automatically pushes the other slider outwards, rounded to its half-unit step. The shared constraint uses the smallest width among all five inputs, the fitted mean, and the ten fitted variations. Simplification and regeneration also recheck this constraint. The linked values save together and invalidate review once.

Padding ranges extend in both directions beyond the character's full width. Space retains a nonnegative Right advance and a separate alphabet-wide line spacing setting. Positive Baseline lowers ink; the baseline range uses the source dimensions and paper guides so every complete sample can sit wholly below the baseline or wholly above the cap line. Preview frames include overhanging ink without scaling or clipping it. Input cells have fixed horizontal canvas margins for scrolling to guides outside their original writing areas, keeping the samples horizontally fixed when sliders move. Simplification ranges from 0 to 10 in 0.1-unit steps.

Existing backups retain their controls, seeds, sentence and source data. Processing version `vertex-mean-3-bezier` invalidates earlier review confirmations because the derived shapes changed. Re-export portable handwriting files for this processing version. All sources and models remain separate; curve fitting never rewrites captured points, pressure or timing.

## Generate a font

Review Space and every drawn character at their current revisions. **Menu → Generate font** then opens a separate page with a required font name, a version (initially **1.0**), optional description and copyright notice, and a **Thickness** slider from 0.5 to 12 design units. Font name and version must be valid before downloading. **Back to character editing** preserves the controls, review position, and font draft. Font details, committed thickness, and preview text save locally and in edited-alphabet backups. Earlier angle/depth font settings migrate to a 2-unit round pen while retaining the font name.

The sentence widget previews the **actual compiled TTF** using `FontFace`, with editable text, preserved spaces and line breaks, and a separate preview-size control. Unsupported characters have marked placeholders. Metadata fields only validate as you type: they never trigger preview compilation, replace the loaded font, or hide the preview. Current name, version, description, and copyright are applied to the cached font when **Download .ttf** is clicked, preserving the previewed contours and metrics without repeating stroke expansion or union.

Thickness is a local draft during adjustment. Its displayed value follows the slider, but the preview stays stable until pointer release, adjustment-key release, or blur commits the choice. Pointer cancellation restores the last committed value. Download stays disabled while thickness is unsettled, metadata is invalid, a build is running, the font fails to load, or review is incomplete. Committed thickness changes generate in a debounced, cancellable worker. Stale results and unused font faces are discarded. A metadata or thickness edit during preparation of a download cancels that download rather than exporting outdated settings.

Font outlines use a circular pen with round ends and joins. The simplified mean is flattened with the existing 0.03-design-unit curve tolerance and scaled to **2048 units per em**. Filled disks at vertices and filled rectangles along segments are rounded into final integer font coordinates, then passed together through Clipper's nonzero Boolean union **across the entire glyph**. Every footprint is positively oriented before merging. This handles self-crossings, separate-stroke intersections, repeated asterisk crossings, reverse retracing, loops and dots without parity cancellation. Genuine untouched openings remain holes. Round-pen boundary arcs have at most 0.25-font-unit chord error before integer rounding. Final exterior and hole windings follow TrueType's convention. Source coordinates, stroke order, direction, pressure and timing remain unchanged.

The expanded outline's actual width plus the selected Left/Right padding determines its advance. Its leftmost ink is placed at Left; baseline placement uses the corrected mean's original anchor, including the pen radius. Shared ascent/descent include all expanded ink. Space has its configured advance and no contours. The replaceable `fonteditor-core` adapter writes real TrueType `glyf` outlines, Unicode mappings (including supplementary characters), metrics, names, version and metadata. `svg2ttf` was evaluated first but rejected because its minimum-coordinate calculation includes zero for positive coordinates, losing accurate positive side bearings. The old two-path prototype is retained only as a historical reference and is not used for font export.

Open the downloaded `.ttf` in your operating system's font installer, install it, and choose the font name in Word or another text application. Automated checks parse the exported font independently and render it in Chrome, including pixel checks for solid plus/asterisk centers and an open loop counter. Direct installation and verification inside Microsoft Word still require a machine with Word. The TTF contains averaged characters; randomized plotting continues to use the original directed stroke model, with SVG intended for exact randomized previews.

Further processing work should improve landmark correspondence and diagnostics for difficult loops and extra crossings. The supplied 93-character alphabet still has its existing **D** averaging diagnostic, which correctly prevents generation until corrected; tests exercise all 92 usable characters separately without weakening that gate. Derived models are rebuilt in a worker on open; portable backups store source and editing parameters, rather than model caches.

## Inkscape stroke export

After reviewing every character, open **Generate font** and download both the TTF and **Download handwriting file**. Install the TTF in Inkscape; load the `.handwriting.json` into the [Handwriter Inkscape extensions](../inkscape-extensions/README.md). The export preserves original capture data and reviewed settings, includes the exact compiled font metrics and pen origins, and shares this editor's bounded variation and curve processing with the extensions. Download both files again after changing handwriting or font settings.

Line spacing is saved with the alphabet and exported as the font’s baseline-to-baseline advance and the handwriting file’s `font.lineAdvance`. Glyph outlines, widths, and individual baseline corrections stay unchanged. Text applications can override line spacing; some legacy applications ignore negative font line gaps needed for very tight spacing ([OpenType hhea specification](https://learn.microsoft.com/en-us/typography/opentype/spec/hhea)). The website preview applies the selected distance explicitly, including zero.

In character editing, **Control+N** activates Next (or Done on the last character); **Control+Shift+N** activates Previous. These use the actual buttons, including their review and disabled behavior. Use the Mac Control key (⌃), not Command. **Ctrl+Enter** / **Ctrl+Shift+Enter** provide the same actions when a browser reserves Ctrl+N / Ctrl+Shift+N for new windows. Shortcuts work while adjusting controls or editing preview text, ignore held-key repeats, and are inactive in the library, font page, or open menu.

On **Make it a font**, **Install font** opens Mac and Windows instructions and downloads the current validated TTF. For replacement, keep the font name unchanged and use **Increase version**; the family and PostScript identity stay stable. Font Book or Windows performs the actual replacement. Close apps using the old font first, resolve duplicates if necessary, and reopen apps to refresh their cached font. The website cannot replace installed system fonts directly.
