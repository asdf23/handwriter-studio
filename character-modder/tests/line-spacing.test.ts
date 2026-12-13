import { test } from 'node:test';
import assert from 'node:assert/strict';
import opentype from 'opentype.js';
import { fontFixture } from './fixtures/font-alphabet';
import { buildFont, fontGlyphs, UNITS_PER_EM } from '../src/core/font';
import { createState, restoreState, updateLineSpacing } from '../src/core/session';
import { tallestCharacterHeight, maximumLineSpacing, lineSpacing } from '../src/core/line-spacing';
import { sourceFingerprint } from '../src/core/alphabet';
import { handwritingFile, Handwriting } from '../src/core/handwriting';

test('line spacing ranges from zero to twice the tallest complete captured character', () => {
  const { source } = fontFixture();
  const expected = Math.max(...source.project.groups.flatMap(g => g.samples.map(sample => {
    const ys = sample.strokes.flatMap(stroke => stroke.points.map(p => p.y));
    return Math.max(...ys) - Math.min(...ys);
  })));
  assert.equal(tallestCharacterHeight(source), expected);
  assert.equal(maximumLineSpacing(source), expected * 2);
  const state = createState(source, 'test');
  assert.ok(lineSpacing(source, state) >= 0 && lineSpacing(source, state) <= expected * 2);
  assert.equal(lineSpacing(source, updateLineSpacing(state, source, -1)), 0);
  assert.equal(lineSpacing(source, updateLineSpacing(state, source, 10000)), expected * 2);
});

test('spacing changes only the newline distance and Space review, preserving all glyph adjustments and source', () => {
  const input = fontFixture(), state = createState(input.source, 'test');
  state.settings = input.settings;
  const before = structuredClone(state), source = structuredClone(input.source);
  const next = updateLineSpacing(state, input.source, 0);
  assert.equal(next.lineSpacing, 0);
  assert.equal(next.settings[' ']!.baseline, 0);
  assert.equal(next.settings[' ']!.reviewedRevision, null);
  assert.equal(next.settings[' ']!.revision, state.settings[' ']!.revision + 1);
  for (const c of input.source.project.profile.characters) assert.strictEqual(next.settings[c], state.settings[c]);
  assert.deepEqual(fontGlyphs({ ...input, lineSpacing: 0 }), fontGlyphs(input));
  assert.deepEqual(state, before); assert.deepEqual(input.source, source);
  assert.strictEqual(updateLineSpacing(next, input.source, 0), next);
});

test('saved spacing including zero restores; invalid values fail and old backups still load', () => {
  const { source } = fontFixture(), state = createState(source, 'test');
  for (const value of [0, maximumLineSpacing(source) / 2, maximumLineSpacing(source)]) {
    const next = updateLineSpacing(state, source, value);
    assert.deepEqual(restoreState(JSON.parse(JSON.stringify(next)), source, 'test'), next);
  }
  for (const value of [-1, Infinity, NaN, maximumLineSpacing(source) + .1, '50', null]) {
    assert.throws(() => restoreState({ ...state, lineSpacing: value }, source, 'test'), /Line spacing/);
  }
  assert.deepEqual(restoreState(state, source, 'test'), state);
});

test('font line advance matches the chosen spacing including zero, without changing glyphs or clipping bounds', () => {
  const input = fontFixture();
  const baselineGlyphs = fontGlyphs(input);
  for (const spacing of [0, maximumLineSpacing(input.source) / 2, maximumLineSpacing(input.source)]) {
    const build = buildFont({ ...input, lineSpacing: spacing }), font = opentype.parse(build.bytes);
    const expected = Math.round(spacing * UNITS_PER_EM / input.source.project.profile.paper.cellHeight);
    assert.ok(font.tables.hhea && font.tables.os2);
    assert.equal(build.lineAdvance, expected);
    assert.equal(font.tables.hhea.ascender - font.tables.hhea.descender + font.tables.hhea.lineGap, expected);
    assert.equal(font.tables.os2.sTypoAscender - font.tables.os2.sTypoDescender + font.tables.os2.sTypoLineGap, expected);
    assert.ok(font.tables.os2.usWinAscent >= build.ascent && font.tables.os2.usWinDescent >= -build.descent);
    assert.deepEqual(fontGlyphs({ ...input, lineSpacing: spacing }), baselineGlyphs);
  }
});

test('portable handwriting carries line advance and preserves directed stroke geometry', async () => {
  const input = fontFixture(), state = createState(input.source, await sourceFingerprint(input.source.project));
  state.settings = input.settings; state.font = input.font; state.lineSpacing = 0;
  const sized = { ...input, lineSpacing: 0 }, build = buildFont(sized), file = await handwritingFile(sized, state, build);
  assert.equal(file.font.lineAdvance, 0);
  const loaded = await Handwriting.load(JSON.parse(JSON.stringify(file)));
  assert.equal(loaded.state.lineSpacing, 0);
  assert.deepEqual(loaded.shape('+', 1, false).shape.paths, input.models['+']!.model!.mean);
  await assert.rejects(() => Handwriting.load({ ...file, font: { ...file.font, lineAdvance: 1 } }), /line spacing/);
});
