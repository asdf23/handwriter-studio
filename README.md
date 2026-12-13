# Handwriter Studio

Capture your handwriting on a BOOX tablet, turn it into a TrueType font, and prepare directed strokes for a pen plotter in Inkscape.

The project has three parts:

| Component | Purpose |
| --- | --- |
| [Capture app](app/README.md) | An Expo / React Native Android app, named **Writeable Font**, that records five examples of each character with original stroke order, direction, pressure, and timing. |
| [Character Modder](character-modder/README.md) | A browser editor for importing alphabets, adjusting spacing and baselines, reviewing averaged handwriting, and exporting fonts and plotting data. |
| [Inkscape extensions](inkscape-extensions/README.md) | Tools for converting text into directed handwriting strokes, drawing QR codes, and controlling a serial pen plotter. |

Probably the best way to understand this software is to watch the following videos:


https://github.com/user-attachments/assets/1d552764-b90b-4980-bcbb-7c9cb0955367



https://github.com/user-attachments/assets/3c8a7118-c006-4dab-949c-65e1e47c4a97



https://github.com/user-attachments/assets/6b172777-8c65-49ba-9cbd-0a6a6aab6314



https://github.com/user-attachments/assets/fbf68c37-51c4-43bc-8b19-c1fcd159d352



## Workflow

1. In the capture app, create an English or Japanese alphabet and record five consistent examples of each required character.
2. Finish the final sample, then choose **Menu → Export alphabet** to save a `.alphabet.json` file.
3. Open Character Modder, upload the alphabet, adjust and review Space and every character, then generate a font.
4. Download the `.ttf` and matching `.handwriting.json`. Install the font to use it in other applications.
5. In Inkscape, lay out text with that font, then use **Extensions → Handwriter → Stroke Conversion** with the matching handwriting file. Use **Serial Plotter** to preview and send the strokes to supported hardware.

Original captures remain separate from derived shapes. The TrueType font uses averaged outlines; the handwriting file retains the ordered strokes and reviewed settings used for plotting. Download both files again after changing font or handwriting settings.

## Run Character Modder

Use Node.js **20.19+ in the 20.x series, or 22.12+** and npm. From the repository root:

```sh
cd character-modder
npm ci
npm run dev
```

Open <http://127.0.0.1:5174/> and upload an exported alphabet. Editing sessions save in the browser's IndexedDB; use **Download edited alphabet** to keep a portable backup.

The sample alphabet in `character-modder/docs/assets/` is also a regression fixture. It has a known **D** averaging diagnostic and requires correction before a complete font can be generated.

## Run the capture app

Install Node.js and npm, JDK 17, Android SDK 36 and the Android build tools described in the [app setup guide](app/README.md). Enable USB debugging on the BOOX tablet and authorize the computer. From the repository root:

```sh
cd app
npm ci
npm run android
```

The native pen module requires a development build; Expo Go cannot load it. After installation, `npm start` serves JavaScript changes. `npm run web` starts a browser preview with separate local storage.

See the [BOOX device review](docs/DEVICE_TESTING.md) for hardware verification and recovery scenarios.

## Install the Inkscape extensions

The browser bundles are included, so installation does not require Node.js. Use Python 3, Inkscape, and a current browser. Find **Preferences → System → User extensions** in Inkscape, then run this from the repository root:

```sh
python3 inkscape-extensions/install.py --destination "/path/to/your/Inkscape/extensions"
```

Restart Inkscape and open **Extensions → Handwriter**. Serial plotting uses the Python standard library on macOS and Linux; Windows serial connections require pySerial in Inkscape's Python environment. See the [extension guide](inkscape-extensions/README.md) for supported commands, setup, and calibration.

## Development

Keep the three component folders together: Character Modder imports the capture app's core types and validation, and the Inkscape extensions share Character Modder's processing code.

Install dependencies with `npm ci` in each component before running its checks. From the repository root:

```sh
cd app
npm ci
npm run typecheck
npm test

cd ../character-modder
npm ci
npm test
npm run build

cd ../inkscape-extensions
npm ci
npm run build
```

Character Modder's `npm run test:browser` and the extensions' `npm test` run browser integration checks. Set `CHROME_PATH` to a Chrome/Chromium executable when it is not installed at the default macOS location. The extension suite also runs Firefox checks when available; `FIREFOX_PATH` overrides its location. Native Kotlin tests require the generated Android project; see the [app guide](app/README.md).

The [alphabet format](docs/ALPHABET_FORMAT.md) and [handwriting file format](inkscape-extensions/FILE_FORMAT.md) describe the data exchanged between components. Supporting documentation, regression fixtures, examples, and launcher icon artwork are included. Videos, development plans, scratch notes, dependencies, and local build output are excluded.

## License

The project is licensed under the [GNU General Public License, version 3](LICENSE). The BOOX integration retains its [upstream attribution](app/modules/boox-device/NOTICE.md) and [license](app/modules/boox-device/LICENSE). Bundled QR dependencies have [separate license notices](inkscape-extensions/web/QR-LICENSES.txt); other dependencies and external SDKs retain their respective licenses.
