# BOOX integration provenance

The TouchHelper initialization, hidden display interface setup, display/focus lifecycle, callback session guard, Maven configuration, and SQLite executor/transaction approach were adapted from **WritableCalendar**, by the asdf23/WriteableCalendar project:

- Public source: https://github.com/asdf23/WriteableCalendar/tree/main/calendar
- Original files: `BooxPenView.kt`, `BooxDeviceModule.kt`, `MonthInkStore.kt`, `android/build.gradle`, and `plugins/with-boox-maven.js`.
- Upstream license: GNU GPL version 3; a verbatim copy is retained in `LICENSE` in this directory.

The adapted module replaces calendar pages with alphabet manuscript areas, adds per-contact eligibility and a save/validation input gate, and replaces calendar storage with atomic alphabet project snapshots plus a durable completed-stroke inbox. The original application was not modified.

`com.onyx.android.sdk:onyxsdk-pen:1.5.4` and `org.lsposed.hiddenapibypass:hiddenapibypass:6.1` remain external dependencies with their respective upstream terms. Onyx's SDK reference is https://github.com/onyx-intl/OnyxAndroidDemo/blob/master/doc/Onyx-Pen-SDK.md.
