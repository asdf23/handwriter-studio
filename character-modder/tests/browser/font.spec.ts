import { test, expect, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import opentype from 'opentype.js';
import { fontFixture } from '../fixtures/font-alphabet';
import { sourceFingerprint } from '../../src/core/alphabet';
import { createState } from '../../src/core/session';
import { Handwriting } from '../../src/core/handwriting';

async function openAlphabet(page: Page, reviewed = true) {
  const input = fontFixture(), state = createState(input.source, await sourceFingerprint(input.source.project));
  if (reviewed) for (const settings of Object.values(state.settings)) settings.reviewedRevision = settings.revision;
  state.font = input.font; state.sentence = '+ * o  .\nあ 𠮷';
  await page.goto('/');
  await page.getByLabel('Upload alphabet file').setInputFiles({ name: 'test.edited.alphabet.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ ...input.source, modder: state })) });
  await expect(page.getByText('All character models ready', { exact: false })).toBeVisible();
  return input;
}
async function fontPage(page: Page) {
  await page.getByRole('button', { name: 'Menu', exact: false }).click();
  await page.getByRole('button', { name: 'Generate font', exact: false }).click();
  await expect(page.getByRole('heading', { name: 'Make it a font.' })).toBeVisible();
}

test('handwriting download includes the matching compiled font, capture and reviewed layout', async ({ page }) => {
  const input = await openAlphabet(page); await fontPage(page);
  await page.getByRole('textbox', { name: 'Font name', exact: true }).fill('Inkscape Test Hand');
  const button = page.getByRole('button', { name: 'Download handwriting file', exact: true });
  await expect(button).toBeEnabled();
  const event = page.waitForEvent('download'); await button.click(); const download = await event;
  expect(download.suggestedFilename()).toBe('Inkscape-Test-Hand.handwriting.json');
  const loaded = await Handwriting.load(JSON.parse(await readFile((await download.path())!, 'utf8')));
  expect(loaded.file.font.family).toBe('Inkscape Test Hand');
  expect(loaded.file.alphabet.project).toEqual(input.source.project);
  expect(loaded.file.glyphs['+']!.advance).toBeGreaterThan(0);
  await page.getByRole('textbox', { name: 'Version', exact: true }).fill('bad');
  await expect(button).toBeDisabled();
});

test('font setup previews actual bytes, merges crossings, blocks stale/invalid downloads and saves settings', async ({ page }, info) => {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.addInitScript(() => {
    window.FontFace = new Proxy(window.FontFace, { construct(target, args) {
      if (args[1] instanceof ArrayBuffer) (window as unknown as { previewBytes: number[] }).previewBytes = Array.from(new Uint8Array(args[1]));
      return Reflect.construct(target, args);
    } });
  });
  await openAlphabet(page); await fontPage(page);
  const download = page.getByRole('button', { name: 'Download .ttf' });
  await expect(download).toBeEnabled();
  await expect(page.locator('[data-preview="compiled-font"]')).toBeVisible();
  await page.getByRole('textbox', { name: 'Font name', exact: false }).fill('My Round Hand');
  await expect(download).toBeEnabled();
  const event = page.waitForEvent('download'); await download.click(); const file = await event;
  expect(file.suggestedFilename()).toBe('My-Round-Hand.ttf');
  const bytes = await readFile((await file.path())!);
  const font = opentype.parse(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
  const preview = opentype.parse(new Uint8Array(await page.evaluate(() => (window as unknown as { previewBytes: number[] }).previewBytes)).buffer);
  expect((font.names as unknown as { windows: typeof font.names }).windows.fontFamily!.en).toBe('My Round Hand');
  for (const c of [' ', '+', '*', 'o', '.', 'あ', '𠮷']) {
    expect(font.charToGlyph(c).path.commands).toEqual(preview.charToGlyph(c).path.commands);
    expect(font.charToGlyph(c).advanceWidth).toBe(preview.charToGlyph(c).advanceWidth);
  }
  const samplePoints = ['+', '*', 'o'].map(c => { const b = font.charToGlyph(c).getBoundingBox(); return { c, x: (b.x1 + b.x2) / 2, y: (b.y1 + b.y2) / 2 }; });
  const pixels = await page.evaluate(points => {
    const family = getComputedStyle(document.querySelector('.compiled-sentence')!).fontFamily;
    return points.map(p => {
      const canvas = document.createElement('canvas'); canvas.width = 400; canvas.height = 400;
      const ctx = canvas.getContext('2d')!; ctx.font = `256px ${family}`; ctx.fillText(p.c, 40, 230);
      return ctx.getImageData(Math.round(40 + p.x / 8), Math.round(230 - p.y / 8), 1, 1).data[3];
    });
  }, samplePoints);
  expect(pixels[0]).toBeGreaterThan(200); expect(pixels[1]).toBeGreaterThan(200); expect(pixels[2]).toBe(0);
  await page.getByRole('textbox', { name: 'Font name', exact: false }).fill(' ');
  await expect(download).toBeDisabled(); await expect(page.getByText('Enter a font name of 1–63 characters.')).toBeVisible();
  await page.getByRole('textbox', { name: 'Font name', exact: false }).fill('My Round Hand');
  await page.getByRole('textbox', { name: 'Version', exact: true }).fill('bad');
  await expect(download).toBeDisabled();
  await page.getByRole('textbox', { name: 'Version', exact: true }).fill('1.1');
  const thickness = page.getByRole('slider', { name: 'Thickness', exact: true });
  await thickness.fill('7.5'); await expect(download).toBeDisabled(); await thickness.blur(); await expect(download).toBeEnabled();
  await page.getByRole('textbox', { name: 'Preview text' }).fill('+ * o  +\nあ 𠮷 ?');
  await expect(page.getByText('Unavailable characters:', { exact: false })).toBeVisible();
  await expect(download).toBeEnabled();
  expect(await page.evaluate(() => document.fonts.size)).toBe(1);
  await page.screenshot({ path: info.outputPath('font-page-desktop.png'), fullPage: true });
  await page.getByRole('button', { name: 'Back to character editing', exact: false }).click();
  await expect(page.getByRole('slider', { name: 'Right', exact: true })).toBeVisible();
  await page.reload();
  await page.getByRole('button', { name: 'Open alphabet', exact: true }).click();
  await expect(page.getByText('All character models ready', { exact: false })).toBeVisible(); await fontPage(page);
  await expect(thickness).toHaveValue('7.5');
  await expect(page.getByRole('textbox', { name: 'Font name', exact: false })).toHaveValue('My Round Hand');
  await expect(page.getByRole('textbox', { name: 'Version', exact: true })).toHaveValue('1.1');
  await expect(download).toBeEnabled();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: info.outputPath('font-page-mobile.png'), fullPage: true });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect(errors).toEqual([]);
});

test('review completion gates generation and a later character change makes review stale', async ({ page }) => {
  await openAlphabet(page, false);
  await page.getByRole('button', { name: 'Menu', exact: false }).click();
  await expect(page.getByRole('button', { name: 'Generate font', exact: false })).toBeDisabled();
  await page.keyboard.press('Escape');
  for (let i = 0; i < 9; i++) await page.getByRole('button', { name: 'Next', exact: false }).click();
  await page.getByRole('button', { name: 'Done', exact: false }).click();
  await fontPage(page); await expect(page.getByRole('button', { name: 'Download .ttf' })).toBeEnabled();
  await page.getByRole('button', { name: 'Back to character editing', exact: false }).click();
  await page.getByRole('slider', { name: 'Right', exact: true }).fill('3');
  await page.getByRole('button', { name: 'Menu', exact: false }).click();
  await expect(page.getByRole('button', { name: 'Generate font', exact: false })).toBeDisabled();
});

test('worker failure is visible and cannot download an earlier successful font', async ({ page }) => {
  await openAlphabet(page); await fontPage(page);
  const download = page.getByRole('button', { name: 'Download .ttf' }); await expect(download).toBeEnabled();
  const workerUrl = /font\.worker.*\.(ts|js)(\?.*)?$/;
  await page.route(workerUrl, route => route.abort());
  const thickness = page.getByRole('slider', { name: 'Thickness', exact: true });
  await thickness.fill('8'); await thickness.blur();
  await expect(download).toBeDisabled();
  await expect(page.getByText('Font generation stopped unexpectedly.', { exact: false })).toBeVisible();
  await page.unroute(workerUrl);
  await page.getByRole('button', { name: 'Try again' }).click(); await expect(download).toBeEnabled();
});

test('metadata only validates and thickness commits once after a pointer or keyboard adjustment finishes', async ({ page }) => {
  const workers: string[] = [];
  page.on('worker', worker => { if (/font\.worker/.test(worker.url())) workers.push(worker.url()); });
  await openAlphabet(page); await fontPage(page);
  const download = page.getByRole('button', { name: 'Download .ttf' }), preview = page.locator('.compiled-sentence');
  await expect(download).toBeEnabled();
  const originalCount = workers.length, originalFamily = await preview.evaluate(element => getComputedStyle(element).fontFamily);
  const name = page.getByRole('textbox', { name: 'Font name', exact: true });
  await name.fill(''); await expect(download).toBeDisabled(); await expect(preview).toBeVisible();
  // Pauses exceed the old debounce: typing slowly must still never start a build.
  await name.pressSequentially('New Font', { delay: 350 });
  await page.getByRole('textbox', { name: 'Version', exact: true }).fill('2.0');
  await page.getByRole('textbox', { name: 'Description', exact: true }).fill('New description');
  await page.getByRole('textbox', { name: 'Copyright notice', exact: true }).fill('New copyright');
  await page.waitForTimeout(450);
  await expect(download).toBeEnabled();
  expect(workers).toHaveLength(originalCount);
  expect(await preview.evaluate(element => getComputedStyle(element).fontFamily)).toBe(originalFamily);
  const event = page.waitForEvent('download'); await download.click(); const file = await event;
  const bytes = await readFile((await file.path())!);
  const font = opentype.parse(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
  const names = (font.names as unknown as { windows: typeof font.names }).windows;
  expect(names.fontFamily!.en).toBe('New Font'); expect(names.version!.en).toBe('Version 2.0');
  expect(names.description!.en).toBe('New description'); expect(names.copyright!.en).toBe('New copyright');
  expect(workers).toHaveLength(originalCount);
  const thickness = page.getByRole('slider', { name: 'Thickness', exact: true }), box = (await thickness.boundingBox())!;
  await page.mouse.move(box.x + box.width * .4, box.y + box.height / 2); await page.mouse.down();
  for (const fraction of [.5, .6, .7]) {
    await page.mouse.move(box.x + box.width * fraction, box.y + box.height / 2, { steps: 4 });
    await page.waitForTimeout(400);
    expect(workers).toHaveLength(originalCount);
    expect(await preview.evaluate(element => getComputedStyle(element).fontFamily)).toBe(originalFamily);
  }
  await expect(download).toBeDisabled();
  await page.mouse.move(box.x + box.width * .7, box.y - 30); await page.mouse.up();
  await expect(download).toBeEnabled(); expect(workers).toHaveLength(originalCount + 1);
  await thickness.focus();
  await page.keyboard.down('ArrowRight'); await page.keyboard.down('ArrowRight');
  await page.waitForTimeout(450); expect(workers).toHaveLength(originalCount + 1);
  await page.keyboard.up('ArrowRight');
  await expect(download).toBeEnabled(); expect(workers).toHaveLength(originalCount + 2);
  // Tab/blur also settles changes made by accessibility tools without pointerup.
  await thickness.fill('6.5'); await page.keyboard.press('Tab');
  await expect(download).toBeEnabled(); expect(workers).toHaveLength(originalCount + 3);
});
