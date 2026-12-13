# App icon artwork

- [`../../notes/icon.svg`](../../notes/icon.svg): the supplied Writeable Font artwork, with vector paper/lettering and an embedded raster hand holding a pencil. This is the source for the launcher icon; preparation does not modify it.
- `app-icon-source.png`: a 1024 × 1024 rasterization of that SVG on white.
- `app-icon.png`: 1024 × 1024 square launcher image, with the artwork fitted into an 800 px square.
- `app-icon-foreground.png`: 1024 × 1024 Android adaptive foreground, with the artwork fitted into a 560 px square to protect it inside launcher masks.
- `reference/writable-calendar-icon-source.png`: an unchanged copy of the original [Writable Calendar artwork](https://github.com/asdf23/WriteableCalendar/blob/main/calendar/assets/app-icon-source.png).

Regenerate the PNGs with `npm run icons` from `app/`. This requires `rsvg-convert` from librsvg for the SVG rasterization and the installed `@expo/image-utils` dependency for resizing and padding. Run Android prebuild after regeneration, then rebuild the APK. All padding is white, matching Writable Calendar and the configured Android adaptive background.

The earlier generated paper variant is no longer used. The supplied SVG replaces it as the maintained artwork source.
