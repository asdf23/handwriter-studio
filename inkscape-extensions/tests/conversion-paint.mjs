import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { firefoxPage } from './firefox.mjs';

const require = createRequire(new URL('../../character-modder/package.json', import.meta.url));
const { chromium } = require('playwright');
const root = fileURLToPath(new URL('..', import.meta.url));
const fixture = JSON.parse(await readFile(process.argv[2] || '/private/tmp/handwriter-fixture.json', 'utf8'));
const temp = await mkdtemp(path.join(tmpdir(), 'handwriter-paint-'));
let browser, page, server;
try {
  await writeFile(path.join(temp, 'source.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="210mm" height="297mm" viewBox="0 0 210 297"/>');
  const urlFile = path.join(temp, 'url');
  server = spawn('python3', [path.join(root, 'handwriter_flow.py'), path.join(temp, 'source.svg'), '--no-browser', `--url-file=${urlFile}`], { stdio: ['ignore', 'ignore', 'pipe'] });
  let url, errors = '';
  server.stderr.on('data', data => errors += data);
  for (let i = 0; i < 100; i++) {
    try { url = await readFile(urlFile, 'utf8'); break; } catch { await new Promise(resolve => setTimeout(resolve, 50)); }
  }
  assert.ok(url, errors || 'The dialog server did not start.');
  if (process.env.TEST_BROWSER === 'firefox') page = await firefoxPage();
  else {
    browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' });
    page = await browser.newPage();
  }
  await page.goto(url);
  const result = await page.evaluate(async fixture => {
    for (let i = 0; i < 100 && !window.handwriter; i++) await new Promise(resolve => setTimeout(resolve, 50));
    const initial = window.handwriter.workspace, Workspace = initial.constructor;
    // Match Inkscape's nested, explicitly positioned line spans. The parent
    // paint is overridden on the actual text runs, as in the reported SVG.
    const xml = `<svg xmlns="http://www.w3.org/2000/svg" width="210mm" height="297mm" viewBox="0 0 210 297">
      <defs><rect id="frame" x="84" y="146" width="646" height="521"/><linearGradient id="gradient"><stop stop-color="black"/></linearGradient><pattern id="pattern" width="10" height="10" patternUnits="userSpaceOnUse"><rect width="10" height="10"/></pattern></defs>
      <g id="layer"><text id="text1" xml:space="preserve" transform="scale(0.26458333)" style="font-size:37.3333px;font-family:'${fixture.font.family}';white-space:pre;shape-inside:url(#frame);fill:none;stroke:black;stroke-width:0.302362"><tspan x="84.564453" y="176.66692"><tspan id="run1" style="fill:black;stroke:none">+o\n</tspan></tspan><tspan x="84.564453" y="223.33355"><tspan id="run2" style="fill:#123456;stroke:none">あ𠮷</tspan></tspan></text></g>
    </svg>`;
    const w = await new Workspace(initial.frame, xml).mount();
    await w.loadHandwriting(fixture);
    const text = w.el('text1'), run = w.el('run1'), before = w.serialize();
    const supported = w.inspect(text), inspectionUnchanged = before === w.serialize();
    text.style.fill = 'black'; text.style.stroke = 'none';
    const cleanParent = w.inspect(text);
    text.style.fill = 'none'; text.style.stroke = 'black';
    const rejected = {};
    for (const [name, fill, stroke] of [
      ['noFill', 'none', 'none'], ['gradient', 'url(#gradient)', 'none'],
      ['pattern', 'url(#pattern)', 'none'], ['outline', 'black', 'red'],
    ]) {
      run.style.fill = fill; run.style.stroke = stroke;
      rejected[name] = w.inspect(text).problems;
    }
    run.style.fill = 'black'; run.style.removeProperty('stroke');
    rejected.inheritedOutline = w.inspect(text).problems;
    run.style.stroke = 'none';
    text.insertBefore(w.svg.ownerDocument.createTextNode('+'), text.firstChild);
    rejected.directText = w.inspect(text).problems;
    text.firstChild.remove();
    const original = new XMLSerializer().serializeToString(text);
    const page = await w.convert('single-page', ['text1'], false, 42);
    const output = [...w.svg.getElementsByTagNameNS('https://handwriter.app/ns/1', 'conversion')][0];
    const conversion = JSON.parse(output.textContent);
    return {
      supported, cleanParent, inspectionUnchanged, rejected, conversion,
      originalUnchanged: original === new XMLSerializer().serializeToString(w.el('text1')),
      pages: w.pages().length, width: page.width, height: page.height,
      paths: output.parentElement.querySelectorAll('path').length,
    };
  }, fixture);
  assert.deepEqual(result.supported.problems, []);
  assert.equal(result.supported.layout.map(p => p.character).join(''), '+oあ𠮷');
  assert.deepEqual(result.supported.layout, result.cleanParent.layout, 'Overridden parent paint changed the letter layout.');
  assert.ok(result.inspectionUnchanged);
  assert.ok(result.originalUnchanged);
  assert.deepEqual(result.conversion.layout.map(({ seed, ...p }) => p), result.supported.layout.map(({ seed, ...p }) => p));
  assert.ok(Math.abs(result.supported.layout[0].x - 84.564453) < 0.001);
  assert.ok(Math.abs(result.supported.layout[0].y - 176.66692) < 0.001);
  assert.ok(Math.abs(result.supported.layout[2].y - 223.33355) < 0.001);
  assert.notEqual(result.supported.layout[0].color, result.supported.layout[2].color);
  for (const [name, problems] of Object.entries(result.rejected)) {
    assert.equal(problems.length, 1, `${name} was not rejected.`);
    assert.match(problems[0], /fill|outline/i, `${name} did not identify its paint problem.`);
  }
  assert.equal(result.pages, 2); assert.equal(result.width, 210); assert.equal(result.height, 297); assert.ok(result.paths > 0);
  console.log(`PASS (${process.env.TEST_BROWSER || 'chrome'}): overridden container paint, nested line positions, per-run colors, inherited/actual unsupported paint, non-mutating inspection and page conversion.`);
} finally {
  if (page?.close) await page.close();
  if (browser) await browser.close();
  if (server) server.kill();
  await rm(temp, { recursive: true, force: true });
}
