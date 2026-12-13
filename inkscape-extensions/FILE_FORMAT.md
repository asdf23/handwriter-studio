# Handwriter stroke transfer and SVG metadata, version 1

The source of truth for handwriting processing remains `character-modder/src/core/geometry.ts`, `curves.ts`, `session.ts`, and `app/src/core/averaging.ts`. `character-modder/src/core/handwriting.ts` exports and loads the portable file. `font.ts` supplies layout records during the same compilation that produces the font.

## `.handwriting.json`

| Field | Meaning |
| --- | --- |
| `format`, `formatVersion` | `handwriter-strokes`, integer `1`. |
| `processingVersion` | Exactly the character modder's processing version. Unsupported versions are rejected. |
| `sourceId`, `sourceFingerprint` | Original project ID and canonical project SHA-256. |
| `fontId` | SHA-256 of the included compiled TTF bytes. |
| `layoutId` | SHA-256 of the font/source/processing identities, coordinate record and sorted glyph records. Detects damaged layout data. |
| `coordinates` | Font units; 2048 units/em; baseline origin; positive Y downward. |
| `font` | Family, version, pen thickness in font units, ascent/descent in the original font's upward-positive metrics, and base64 TTF bytes. |
| `glyphs[character]` | Rounded font `advance` and a font-unit `origin: {x,y}` translating processed design coordinates to a baseline-relative centerline. Space is metric-only. |
| `alphabet` | Entire original alphabet envelope and project, with the reviewed editor state in `modder`. Pressure, timing, stroke direction and capture ordering are retained. |

For a processed design point `(x,y)`, let `s = 2048 / paper.cellHeight`. The mean stroke point relative to a font baseline is `(x*s + origin.x, y*s + origin.y)`. Origins come from the rounded expanded pen contours used for the TTF, including side bearings. Advances come from the compiler's rounded pen-expanded widths and padding. Neither is substituted with a centerline bounding-box width. The browser places the point at `fontSize / 2048`, after character translation/rotation and the source text's local transform.

Variation selects the first of the editor's ten bounded convex blends for the occurrence seed. Its baseline offset uses the same convex sample weights as that blend. The mean font origin and actual measured character placement remain fixed. Stroke fitting and crossing guards are the shared implementation.

## SVG namespace

Handwriter uses `https://handwriter.app/ns/1`. Prefix spelling is not significant. Root `<metadata>` contains:

- `<hw:document>`: JSON `{version:1, groups:[...]}`. Each group has an independent ID, display number, complete source `text`, ordered SVG `paths`, default family/size in points, path-to-text map, legacy `helpers` map, placed source ranges (UTF-16 offsets), and complete overflow. New output leaves `helpers` empty; redistribution migrates older helper-backed text to original paths and removes unused helpers.
- `<hw:source font-id="…">`: the complete handwriting JSON used for conversion, saved once per font identity. This is also a portable backup of the original capture and editing settings.

Path membership uses `hw:group`; associated text uses `hw:path` and a native textPath reference to the original path ID. Text lives alongside its path without an added transform, so path edits use native SVG text-on-path behavior. Baseline guides and images carry identifiable `hw:role` attributes. Logical groups do not require an SVG `<g>` and paths are never reparented for group creation or ordering.

Each converted text is replaced on the copied page by an SVG `<g hw:role="directed-strokes">`, retaining the copied text's ID. Its `<hw:conversion>` JSON contains `version`, `fontId`, `processingVersion`, base `seed`, variation flag, archived source text XML, and an ordered layout array. Each placement saves the Unicode character, measured local `(x,y)`, angle in degrees, font size, occurrence seed, stroke color and fill opacity. The archived source XML is provenance; active copied links and group maps are rewritten to copied IDs.

Occurrence seeds use 32-bit FNV-1a over `baseSeed/outputObjectId/occurrenceIndex`. Each character group saves `hw:character`, `hw:seed` and zero-based `hw:order`; each directed stroke path also saves zero-based `hw:order`. Regeneration reuses this layout and changes only seeds and stroke geometry. Physical stroke sequence follows character order, then stroke order; point and cubic command direction follows the captured pen direction.

Save/reopen preserves IDs, group ordering, original captures and seeds. Unsupported envelope/processing/metadata versions fail instead of being silently migrated. Editing settings still use the editor's existing restoration/migration rules.

## Hand-drawn QR Code

Generated codes are SVG groups marked `hw:role="hand-drawn-qr"`. Each contains one visible SVG path with `fill:none`, a round pen stroke, and one subpath per connected ink region. No background, filled cells, raster images or clipping masks are added. Local path coordinates and stroke width are millimetres; the group transform maps those to the containing SVG's native units.

A group-local `<metadata><hw:qr>` element stores JSON `{format:"handwriter-qr",version:1,algorithm:"zigzag-4",quietZone:4,errorCorrection:"H",modules,options}`. Options contain the normalized HTTP(S) URL, physical `size` including the blank border, `pen` width, `density` percentage, `irregularity` percentage, 32-bit integer `seed`, and boolean `preferVertical` (default `false`, including when absent in older metadata). The vertical preference biases routing toward up-and-down strokes while retaining long horizontal strokes in narrow horizontal areas. This metadata is separate from handwriting sources and requires no `.handwriting.json`. Selecting the group or its path lets the QR dialog reopen its settings. Updating preserves the existing group ID and its current centre. Older `crosshatch-1`, `scribble-2`, and `long-sweep-3` codes remain editable and receive direct, irregular zigzag reversals when updated. Scan feedback does not modify geometry or gate insertion.
