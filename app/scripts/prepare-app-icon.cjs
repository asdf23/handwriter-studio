const { writeFile } = require('node:fs/promises');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { generateImageAsync, generateImageBackgroundAsync, compositeImagesAsync } = require('@expo/image-utils');

// Keep the supplied SVG unchanged. Rasterize its paths and embedded hand image,
// then add white padding to fit Android's circular and adaptive launcher masks.
async function main() {
  const projectRoot = path.resolve(__dirname, '..');
  const sourcePath = path.join(projectRoot, 'assets/app-icon-source.png');
  execFileSync('rsvg-convert', [
    '--width', '1024', '--height', '1024', '--background-color', '#ffffff',
    '--output', sourcePath, path.join(projectRoot, '../notes/icon.svg'),
  ]);
  const background = await generateImageBackgroundAsync({ width: 1024, height: 1024, backgroundColor: '#ffffff' });
  for (const [name, size] of [['app-icon.png', 800], ['app-icon-foreground.png', 560]]) {
    const { source: foreground } = await generateImageAsync({ projectRoot }, {
      src: sourcePath,
      width: size, height: size, resizeMode: 'contain', backgroundColor: '#ffffff',
    });
    const inset = (1024 - size) / 2;
    await writeFile(path.join(projectRoot, 'assets', name),
      await compositeImagesAsync({ foreground, background, x: inset, y: inset }));
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
