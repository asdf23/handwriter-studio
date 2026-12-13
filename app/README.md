# Writeable Font

An Expo / React Native / TypeScript Android application with a local Kotlin module for BOOX TouchHelper pen input. Its dependency ranges follow WritableCalendar; `package-lock.json` pins the installed versions. The pen SDK remains `onyxsdk-pen:1.5.4`.

## Run on a BOOX

Install Node.js, JDK 17, and an Android build environment with Android SDK 36, Build Tools 35.0.0 and 36.0.0, and platform tools. The generated project uses NDK 27.1.12297006 and CMake 3.22.1. Set `JAVA_HOME` and `ANDROID_HOME` to your installations. Enable USB debugging on the BOOX and authorize your computer.

From this directory:

```sh
npm ci
npm run android
```

The native BOOX module requires a development build; Expo Go cannot load it. After the first install, `npm start` serves TypeScript changes. Rebuild with `npm run android` after changing Kotlin or the Expo config plugin. Android's launcher name is **Writeable Font**. Its application ID remains `com.handwriter.capture`, so updates preserve existing projects.

To generate Android project files explicitly, run `npm run prebuild`. These generated files are ignored by Git; the local module and Maven config plugin are the maintained sources. No changes to WritableCalendar are required.

For a standalone local APK:

```sh
npm run prebuild
cd android
./gradlew :app:assembleRelease -PreactNativeArchitectures=arm64-v8a
```

The APK is generated under `android/app/build/outputs/apk/release/`. Expo's generated release configuration uses the development signing key until production signing is configured.

To sideload the standalone APK:

```sh
adb install -r android/app/build/outputs/apk/release/app-release.apk
adb shell am start -W -n com.handwriter.capture/.MainActivity
```

BOOX can automatically freeze a newly installed app. If installation succeeds but launch reports that the activity does not exist, unfreeze Writeable Font in the BOOX app settings, or run `adb shell pm enable --user 0 com.handwriter.capture`, then launch again. This enables Writeable Font individually.

## App icon

The icon uses the supplied [notes/icon.svg](../notes/icon.svg), retaining the Writable Calendar hand-and-pencil style with alphabet samples on a sheet of paper. Run `npm run icons` to rasterize the SVG and regenerate the padded 1024 px regular/adaptive images in `assets/`, then prebuild Android before rebuilding. The script requires `rsvg-convert` from librsvg. See the [artwork sources and preparation details](assets/README.md).

## Use

Enter the writer's name and select English or Japanese. English profile v2 includes all 94 printable non-space ASCII characters: lowercase, uppercase, digits, and keyboard punctuation, including backtick (`). Space is added separately in the modder. Japanese profile v1 contains 212 characters: hiragana, katakana (including voiced and small forms), the long-vowel mark, and a starter kanji collection. The character inventory and paper geometry are snapshotted into each new project.

Start in any empty area. English has five samples across each row; Japanese has five down each column, progressing from right to left. The arrows and character picker work even when earlier characters are incomplete. Only a stylus creates handwriting; finger taps select samples for review. The physical eraser does not erase stored ink or bypass locks.

**Clear character** removes every stroke from the selected writing cell, preserving the other four cells and other characters. It replaces Undo stroke and Redo sample. The selected cell and its strokes must be visible; an empty or off-page cell cannot accidentally clear another active sample. Draft/failed attempts clear immediately; saved examples ask for confirmation. Clearing a saved reference revalidates the retained examples against the earliest remaining accepted sample and updates their reference relationships without changing their strokes. If that replacement is incompatible, nothing is cleared and the app offers the whole-row/column reset instead.

**Reset entire row** (English) or **Reset entire column** (Japanese) clears all five samples, their reference, and validation results after confirmation. It requires a selected character (the current writing/retry sample or a deliberately tapped sample) and all five affected cells to be visible. Visibility and selection are checked again when either clear/reset runs, including after a resize while confirmation is open. An off-page retry group must be brought into view with **Show sample** before resetting it.

An empty draft left by earlier editing returns to an unused cell when writing moves elsewhere. It is never accepted as a sample or made a reference. Clearing a cell or resetting its row/column also releases an unrelated empty draft so it cannot block recapture. A draft containing strokes keeps its original data and must pass the usual finalization checks. Explicit retry dismisses a legacy error involving a completely empty draft without removing other samples.

Ordinary writing, review, and cleared cells have no moving outline, so cell changes do not request an outline cleanup refresh. Labels **Active 1–5** and **Review 1–5** and the inspector identify the current sample. Review selection never changes stroke ownership. Finger selection requires a short, stationary tap in the same area; drags, long contacts, releases without a matching press, multitouch, and contacts interrupted by the pen are ignored. If moving to another area fails validation, the unfinished sample remains highlighted **Retry**, and the attempted new area remains unused.

A pen lift ends a stroke. **Finish sample** ends the character attempt. Starting in another empty area also finishes the previous attempt, provided it passes validation. The first accepted sample for each character becomes its reference. Subsequent samples follow that writer's construction, rather than a prescribed stroke order. Expected stroke count does not automatically finish the sample.

When the fifth example is finished (explicitly or by starting another area), validation also checks whether averaging the five samples introduces a new self-crossing. Alignment, arc-length resampling, the mean, and crossing detection are shared with the character modder in `src/core/averaging.ts`. Intentional crossings already present in the source are allowed. A failure preserves all ink, keeps the other four examples accepted, and offers the usual retry/clear/reset controls. Incomplete groups are not checked against a premature average. Validator version `construction-2` records the added check; original points and older accepted samples remain unchanged.

When validation fails, input is blocked across the project until **Try this character again**, **Clear character**, or the row/column reset is chosen. Saved samples remain locked against ordinary pen input; **Clear character** explicitly reopens one. A replaced reference never retains stale passes: the retained examples are revalidated before the single-cell clear succeeds.

**Menu → Main page** preserves the draft and stays on the main page. Startup alone automatically resumes the selected incomplete project, falling back to the most recently worked-on incomplete project. Completed projects remain selectable. Font and plotting exports are disabled.

**Menu → Export alphabet** becomes available after every required character has five accepted samples and all strokes and saves have settled. Use **Finish sample** for the final sample. Android opens its system Save dialog for a `.alphabet.json` file; the browser preview downloads the same format. The file contains only the selected saved project, preserving its identity, language profile, manuscript geometry, validation metadata, and every original stroke and point. Canceling export leaves the project unchanged; save errors do not report success. The versioned [transfer format](../docs/ALPHABET_FORMAT.md) is the contract for the future character modder. Clearing a sample disables export until the collection is complete again.

Export also rechecks every completed group's mean, including older projects. If a new crossing is found, it names the character and stops before opening the Save dialog. Use the character picker to bring that group into view, then clear an example or reset the row/column and recapture it. Previously exported files remain importable by the modder for inspection and correction; structural import validation does not apply the newer mean check.

## Storage and recovery

Android stores projects privately in `handwriter.db` using SQLite. Project identity combines the original writer name, language, and an immutable millisecond UTC creation timestamp; duplicate identities allocate a later timestamp. Dates are displayed locally.

Project and inbox payloads are read in 64 KiB byte chunks, then decoded as UTF-8 after reassembly. Growing alphabets can reopen beyond Android's single-row cursor limit, including Japanese names and characters crossing chunk boundaries. Existing database rows and the schema are unchanged.

Version 0.1.13 passes the original project/inbox JSON records from native storage to JavaScript individually. The native loader no longer expands all pen points into JSON objects or creates one combined library JSON string. Save and export guards use a streaming metadata reader instead of materializing a whole project's point graph. This fixes the startup memory failure seen with six valid alphabets totaling about 49 MiB of JSON, while preserving every stored record and the schema. JavaScript still holds the decoded library; loading only the open alphabet and caching completed rows are possible future optimizations.

On pen up, the native view queues the complete original stroke and keeps it visible while an ordered FIFO journals it before emitting it to JavaScript. The next stroke can start immediately. JavaScript applies ownership and validation, then atomically saves the project and acknowledges that inbox entry. On restart, unacknowledged durable entries are replayed before resume. Sequence numbers preserve order across device-clock resets. Partial strokes canceled by loss of focus, display sleep, or device rotation are discarded rather than counted as complete.

TouchHelper stays open between normal strokes and through ordinary progress/save updates. Saving does not block pen input. Controls that change ownership or navigate wait for the capture queue to finish, and actual invalid mode or a storage failure blocks new handwriting. Input epochs allow rapid strokes to share a displayed revision while explicit finish, undo, retry, redo, or reset actions retire older input. Existing project files remain compatible.

Locked areas are excluded from hardware rendering. Undo, removed ink, and cleared edit/error highlights temporarily pause the hardware renderer while the raw input reader stays open. Ordinary active/review changes create no outline and request no cleanup refresh. After a clean Android frame is committed, affected cells receive a regional panel refresh and hardware rendering resumes at pen up. Strokes arriving during cleanup retain their original points and use a temporary Canvas preview. Refresh callbacks from an older frame or detached surface cannot reopen rendering early. Real coordinate changes, gap contacts, and eraser contacts reopen the hardware session; ordinary strokes do not. The feedback area reserves a stable height, and view changes are deferred while a physical stroke is in flight; coordinate transforms use the stroke's original scene. A save failure retains the current session and offers retry.

The BOOX 1.5.4 reader ignores an empty hardware exclusion list, retaining its previous regions across reader reopen. Version 0.1.12 replaces an empty list with a one-pixel region in the manuscript's unused outer margin. Resetting a row/column, clearing the last saved cell, or dismissing a menu on an empty alphabet therefore replaces temporary input blocks instead of leaving the page unwritable while it reports **BOOX pen ready**. Actual saved-cell exclusions remain unchanged.

Projects contain the language profile, paper geometry, sample identity and visit order, reference relationships, locks, draft/invalid state, view position, validation version/settings/results, and original ordered points. No smoothing, resampling, or alignment replaces stored handwriting. The comparator resamples temporary copies only. The current implementation saves complete project snapshots; latency with a large collection needs measurement on the tablet.

## Preview and verification

```sh
npm run web
npm run typecheck
npm test
npx expo export --platform all
```

Native regression tests run with `./gradlew :boox-device:testReleaseUnitTest` from the generated `android/` directory. They cover rapid consecutive strokes during journal/save work, exact FIFO ordering, merged save receipts, provisional ink classification, invalid-mode blocking, failed-journal retry, deliberate review-tap recognition with palm/multitouch cancellation, cleanup ordering across committed frames, further pen input, repeated undo, detached surfaces, and large UTF-8 payload reads with bounded database results.

The browser preview uses a separate localStorage library. Mouse and finger contacts select samples without drawing; real stylus pointer input can exercise the capture flow. Browser preview storage is independent of the Android SQLite store. Browser previews do not verify TouchHelper, native SQLite transactions, firmware callbacks, e-ink cleanup, or pen latency.

The automated suite covers project identity, resume policy, arbitrary visit order, cross-character references, missing/extra/reversed strokes, closed loops, dots, boundary ownership, invalid-mode persistence, redo/reset/undo, full collection completion, responsive geometry, inbox replay, duplicate events, and failed-write ordering. Validation thresholds are provisional and live behind the replaceable interface in `src/core/validation.ts`.

Verified: TypeScript, 107 application tests, 31 native queue/tap/refresh/storage/exclusion tests, Android prebuild, native module discovery, Android/web JavaScript exports, browser creation/navigation/resume, and a complete ARM64 release APK build including the Kotlin BOOX module. The BOOX user confirmed natural two-stroke input improved in 0.1.1, obsolete outlines cleared correctly in 0.1.3, ordinary cell changes became quiet in 0.1.4, alphabet export saved successfully in 0.1.5, and empty-draft recovery worked in 0.1.7. Version 0.1.8 introduces Clear character for one selected cell and Reset entire row/column for all five. Nine new scenarios cover clearing all strokes, selection/visibility guards, failure recovery, preservation of other samples, reference replacement/revalidation, atomic failure, and recapture through a valid completed export. The APK runs independently of Metro. Recovery under real storage failures, sleep/background behavior, firmware fallback callbacks, and broader hardware ink cleanup scenarios still require the [physical BOOX review](../docs/DEVICE_TESTING.md).

## Source map

| Location | Responsibility |
| --- | --- |
| `App.tsx` | Main page, resume, alphabet workspace, recovery, and menus |
| `src/core/project.ts` | Sample ownership, locks, transitions, references, and progress |
| `src/core/editing.ts` | Selected, visible cell clear and row/column reset guards |
| `src/core/validation.ts` | Replaceable construction validator and provisional settings |
| `src/core/geometry.ts` | Shared guide geometry, stable area identities, responsive views |
| `src/core/library.ts` | Durable inbox recovery and library decoding |
| `src/core/export.ts` | Completed-collection validation and versioned transfer envelope |
| `src/storage/export.ts` | Android Save dialog and browser download |
| `src/storage/` | Native/browser repositories and ordered failure-aware writes |
| `src/components/Manuscript*` | Android pen view wrapper and SVG browser preview |
| `modules/boox-device/` | BOOX SDK lifecycle, input gating, native drawing, SQLite store |
| `plugins/with-boox-maven.js` | Reproducible BOOX SDK Maven configuration |

Native integration was adapted from [WritableCalendar](https://github.com/asdf23/WriteableCalendar). See [source attribution](modules/boox-device/NOTICE.md) and its retained [GPLv3 license](modules/boox-device/LICENSE). The external SDK and other dependencies retain their own licenses.

For an existing English project missing backtick, open **Menu → Add missing backtick** after finishing the current sample. This appends five empty samples and opens the final rows, preserving project identity and all original ink. Complete those samples, export the alphabet again, and import the new file into the modder. The modder treats this changed source as a new revision; the previous imported alphabet remains available with its adjustments.

Version 0.1.14 adds backtick to new English projects and **Menu → Add missing backtick** for existing projects. The local BOOX update was packaged with a newly compiled Hermes bundle and the byte-for-byte unchanged 0.1.13 native components because the BOOX Maven SDK server failed HTTPS validation. Only the Android manifest version (code 15/name 0.1.14) and bundled JavaScript changed; the APK was aligned and signed with the existing development key.
