# Alphabet transfer format, version 1

The capture application's **Menu → Export alphabet** saves one UTF-8 JSON file named `writer-language-createdAt-rREV.alphabet.json`. Android uses the system Save dialog with MIME type `application/json`; the browser preview downloads the same format. No font or plotting paths are generated. The character modder will consume this captured source.

## Envelope

The TypeScript definition and builder live in [`app/src/core/export.ts`](../app/src/core/export.ts). The complete project definition is [`app/src/core/types.ts`](../app/src/core/types.ts).

| Field | Version 1 meaning |
| --- | --- |
| `format` | Exactly `"handwriter-alphabet"`. |
| `formatVersion` | Integer `1`, the transfer-envelope version. |
| `exportedAt` | UTC ISO 8601 timestamp of this export. |
| `exporter` | `{ "name": "Handwriter", "version": "0.1.5" }`; version identifies the installed capture app. |
| `sourceRevision` | The exported `project.revision`, allowing identity/revision comparison on repeat imports. |
| `coordinates` | `{ "units": "manuscript-design-units", "origin": "writing-area-top-left", "xAxis": "right", "yAxis": "down" }`. |
| `project` | The entire selected, saved `Project` object. `project.schemaVersion` is independently `1`. |
| `modder` | Optional object reserved for later editor settings, review state, font settings, preview seed, and processing versions. Initial tablet exports omit it. |

The envelope version and project schema version are separate. An importer must reject unsupported versions, rather than reinterpret their coordinates. Future editor exports may add `modder`, keeping `project` as the captured source and deriving previews from it.

## Captured source

The project retains its immutable identity, writer and script, UTC creation date, language-profile snapshot/version and ordered character inventory, revision, paper geometry and guides, current manuscript offset, validator version/settings, character-group references, and five accepted samples for each required character.

Each sample retains its identifier, area identifier, character, index, explicit visit order, accepted state, reference relationship, and validation metadata. Each stroke retains its identifier, explicit global sequence, pen tool, pen-down/up boundaries, and ordered original `x`, `y`, `pressure`, and `time` values. Array order and sequence remain as captured. The export does not smooth, simplify, reverse, resample, align, normalize, or round trajectories.

Points are local to the sample's writing-area origin in manuscript design units. `project.profile.paper.cellWidth`, `cellHeight`, and guide fractions define their shared frame. Guide coordinates are `guideFraction * cellHeight`. Coordinates are independent of screen density, viewport size, and page offset. Natural differences in size, placement, and aspect ratio remain present; a boundary tolerance can permit points just outside a cell. Pressure is the recorded device value. Point times and pen boundaries are the recorded device-event milliseconds, not UTC timestamps; clocks can restart across sessions. Use explicit stroke sequence and sample visit order for ordering across those sessions.

Space is absent from the captured inventory unless a future capture profile explicitly requires it. The planned modder creates its metric-only Space glyph without modifying the original capture requirements.

## Completion and consistency

Export is unavailable until every character in the saved profile has exactly five accepted samples, with no active draft or invalid sample. Pending native capture/journal work, pending project writes, and unresolved save errors block export. A final fifth sample still needs **Finish sample**.

The Android store reads the selected project on its ordered executor, verifies that its durable stroke inbox is empty and that the requested identity/revision matches the saved row, then returns that immutable snapshot. The transfer builder checks the full inventory, unique identities and ordering, accepted validation/reference relationships, matching stroke counts, finite original points/times, and usable manuscript geometry before opening the Save dialog. It also checks each five-sample mean for new self-crossings, including projects accepted before `construction-2`, naming a failing character without changing its ink or saved acceptance state. It does not rerun a newer individual shape validator against previously accepted source data. Structural validation remains separate so the modder can import older files that need correction.

Only that saved project is included, not the local library or other writers' alphabets. Redo makes the affected collection incomplete and disables export again. Export never changes the SQLite project, its revision, locks, or handwriting. Canceling the dialog reports no success; file-write errors leave the source intact and allow retry.

The modder must independently validate the format, inventory, geometry, finite values, stroke correspondence, and compatibility for averaging. Capture acceptance is not a guarantee of usable font contours. Reimport the same identity/revision into its existing editor session; preserve prior edits explicitly when a later source revision arrives. Do not rely on an unverified completion flag.

## Verification

`app/tests/export.test.cjs` uses synthetic complete English/Japanese projects with deliberately small declared inventories. These fixtures do not weaken the production rule requiring the full saved profile. Tests cover exact JSON round-tripping, Unicode, original dots and timing, missing samples/references, redo, nonfinite data, invalid geometry/order, unsaved work, a changed persisted revision, cancellation, and write failures. Large persisted sources use the same chunked SQLite reader as project recovery.
