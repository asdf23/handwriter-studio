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
const fixture = JSON.parse(await readFile(process.argv[2], 'utf8'));
const temp = await mkdtemp(path.join(tmpdir(), 'handwriter-variation-'));
let browser, page, server;
try {
  const lines = ys => ys.map(y => `<tspan x="15" y="${y}">${'+'.repeat(16)}</tspan>`).join('');
  await writeFile(path.join(temp, 'source.svg'), `<svg xmlns="http://www.w3.org/2000/svg" width="210mm" height="297mm" viewBox="0 0 210 297"><g font-family="${fixture.font.family}" font-size="9" fill="black" stroke="none"><text id="repeated">${lines([30,50])}</text><text id="repeated-other">${lines([70,90])}</text></g></svg>`);
  const urlFile = path.join(temp, 'url');
  server = spawn('python3', [path.join(root, 'handwriter_convert.py'), path.join(temp, 'source.svg'), '--no-browser', `--url-file=${urlFile}`], { stdio: ['ignore', 'ignore', 'pipe'] });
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
    let w = window.handwriter.workspace;
    const Workspace = w.constructor, frame = w.frame, HW = 'https://handwriter.app/ns/1';
    await w.loadHandwriting(fixture);
    const ids=['repeated-other','repeated'];
    const sourceXML=()=>ids.map(id=>new XMLSerializer().serializeToString(w.el(id))).join('\n');
    const original = sourceXML();
    // Reverse selection order also exercises deterministic page-wide retries
    // when regeneration later visits the objects in document order.
    const converted = await w.convert(w.pages()[0].id, ids, true, 7341);
    const snapshot = pageId => {
      const wrapper = [...w.svg.querySelectorAll('g')].find(e => e.getAttributeNS(HW, 'page') === pageId);
      const characters = [...wrapper.querySelectorAll('g')].filter(e => e.hasAttributeNS(HW, 'character'));
      const data = [...wrapper.getElementsByTagNameNS(HW, 'conversion')].map(e=>JSON.parse(e.textContent));
      return {
        paths: characters.map(e => [...e.querySelectorAll('path')].map(p => p.getAttribute('d')).join('|')),
        transforms: characters.map(e => e.getAttribute('transform')),
        seeds: characters.map(e => e.getAttributeNS(HW, 'seed')),
        widths: characters.map(e => e.getBBox().width),
        placement: data.flatMap(d=>d.layout.map(({ seed, ...p }) => p)),
      };
    };
    const first = snapshot(converted.id);
    await w.regenerate(converted.id, 7341);
    const same = snapshot(converted.id);
    await w.regenerate(converted.id, 7342);
    const changed = snapshot(converted.id);
    w = await new Workspace(frame, w.serialize()).mount();
    await w.loadHandwriting(fixture);
    await w.regenerate(converted.id, 7342);
    const reopened = snapshot(converted.id);
    const unvariedPage = await w.convert(w.pages()[0].id, ids, false, 7341);
    const unvaried = snapshot(unvariedPage.id);
    // Deliberately make half the seeds collide. The converter must redraw
    // those shapes across both text objects, and persist reproducible seeds.
    const draw=w.handwriting.shape.bind(w.handwriting);
    let forcedCollisions=0;
    w.handwriting.shape=(character,seed,variation)=>{
      if(variation&&(seed&1)===0){forcedCollisions++;return draw(character,0,true);}
      return draw(character,seed,variation);
    };
    const collisionPage=await w.convert(w.pages()[0].id,ids,true,8173);
    const collisions=snapshot(collisionPage.id);
    await w.regenerate(collisionPage.id,8173);
    const collisionRepeat=snapshot(collisionPage.id);
    return { first, same, changed, reopened, unvaried, collisions, collisionRepeat, forcedCollisions, originalUnchanged: original === sourceXML() };
  }, fixture);
  assert.equal(result.first.paths.length, 64);
  assert.equal(new Set(result.first.paths).size, 64, 'Repeated characters must have individual stroke geometry.');
  assert.equal(new Set(result.first.seeds).size, 64);
  const sampleWidths = fixture.alphabet.project.groups.find(g => g.character === '+').samples.map(s => {
    const xs = s.strokes.flatMap(stroke => stroke.points.map(p => p.x));
    return Math.max(...xs) - Math.min(...xs);
  });
  const observedRange = (Math.max(...sampleWidths) - Math.min(...sampleWidths)) * 2048 / fixture.alphabet.project.profile.paper.cellHeight;
  assert.ok(Math.max(...result.first.widths) - Math.min(...result.first.widths) > observedRange * .45, 'Variations should span the captured range.');
  assert.deepEqual(result.first.paths, result.same.paths);
  assert.deepEqual(result.first.seeds, result.same.seeds);
  assert.notDeepEqual(result.first.paths, result.changed.paths);
  assert.equal(new Set(result.changed.paths).size, 64);
  assert.deepEqual(result.changed.paths, result.reopened.paths);
  assert.deepEqual(result.first.placement, result.changed.placement);
  assert.deepEqual(result.first.transforms, result.changed.transforms);
  assert.equal(new Set(result.unvaried.paths).size, 1);
  assert.ok(result.forcedCollisions>16);
  assert.equal(new Set(result.collisions.paths).size,64,'Colliding shapes must be redrawn across all text objects on the page.');
  assert.deepEqual(result.collisions.paths,result.collisionRepeat.paths);
  assert.deepEqual(result.collisions.seeds,result.collisionRepeat.seeds);
  assert.ok(result.originalUnchanged);
  console.log(`PASS (${process.env.TEST_BROWSER || 'chrome'}): continuous variation across 64 occurrences in two text objects, page-wide duplicate redraw, reproducible seeds/reopen, fixed placements and variation-off mean glyph.`);
} finally {
  if (page?.close) await page.close();
  if (browser) await browser.close();
  if (server) server.kill();
  await rm(temp, { recursive: true, force: true });
}
