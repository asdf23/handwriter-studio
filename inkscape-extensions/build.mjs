import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const require = createRequire(new URL('../character-modder/package.json', import.meta.url));
const { build } = require('esbuild');
await build({ entryPoints: [fileURLToPath(new URL('src/dialog.ts', import.meta.url))], bundle: true, format: 'iife', target: 'es2022', outfile: fileURLToPath(new URL('web/dialog.js', import.meta.url)), legalComments: 'eof', minify: true });
await build({ entryPoints: [fileURLToPath(new URL('src/qr-dialog.ts', import.meta.url))], bundle: true, format: 'iife', target: 'es2022', outfile: fileURLToPath(new URL('web/qr.js', import.meta.url)), legalComments: 'eof', minify: true });
await build({ entryPoints: [fileURLToPath(new URL('src/plotter-dialog.ts', import.meta.url))], bundle: true, format: 'iife', target: 'es2022', outfile: fileURLToPath(new URL('web/plotter.js', import.meta.url)), legalComments: 'eof', minify: true });
