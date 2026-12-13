import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import opentype from 'opentype.js';
import ClipperLib from 'clipper-lib';
import { buildFont, fontGlyphs, UNITS_PER_EM } from '../src/core/font';
import { buildModel, bounds, type Paths } from '../src/core/geometry';
import { roundPenInk } from '../src/core/ink';
import { fontFixture } from './fixtures/font-alphabet';
import { createState, restoreState } from '../src/core/session';
import { defaultFontSettings, fontFilename, fontIssues, nextFontVersion } from '../src/core/font-settings';
import { parseAlphabet } from '../src/core/alphabet';
import { updateFontDetails } from '../src/core/font-metadata';

const line = (x1: number, y1: number, x2: number, y2: number) => [{ x: x1, y: y1 }, { x: x2, y: y2 }];
const plus = [line(-40, 0, 40, 0), line(0, -40, 0, 40)];
const asterisk = Array.from({ length: 6 }, (_, i) => { const a = i * Math.PI / 3; return line(-40 * Math.cos(a), -40 * Math.sin(a), 40 * Math.cos(a), 40 * Math.sin(a)); });
const inkAt = (paths: Paths, x: number, y: number) => paths.reduce((winding, path) => {
  const ring = path.map(p => ({ X: p.x, Y: p.y }));
  return winding + (ClipperLib.Clipper.PointInPolygon({ X: x, Y: y }, ring) !== 0 ? Math.sign(ClipperLib.Clipper.Area(ring)) : 0);
}, 0) !== 0;


test('separate strokes, repeated asterisk crossings and reverse retracing all deposit solid ink', () => {
  const paths = [...asterisk, ...asterisk.toReversed().map(path => path.toReversed()), ...plus];
  const before = structuredClone(paths), output = roundPenInk(paths, 10);
  for (let x = -4; x <= 4; x++) for (let y = -4; y <= 4; y++) assert.ok(inkAt(output, x, y), `Missing ink at ${x},${y}`);
  assert.ok(!inkAt(output, 35, 35));
  assert.deepEqual(paths, before);
  assert.deepEqual(output, roundPenInk(paths.toReversed().map(p => p.toReversed()), 10));
});
test('self-intersecting strokes, dots, loops and duplicate points retain ink and genuine openings', () => {
  const crossing = roundPenInk([[{ x: -40, y: -40 }, { x: 40, y: 40 }, { x: -40, y: 40 }, { x: 40, y: -40 }]], 10);
  assert.ok(inkAt(crossing, 0, 0));
  const dot = roundPenInk([[{ x: 10, y: 10 }, { x: 10, y: 10 }]], 10);
  assert.ok(inkAt(dot, 10, 10)); assert.ok(!inkAt(dot, 16, 10));
  const loop = roundPenInk([[{ x: -30, y: -30 }, { x: 30, y: -30 }, { x: 30, y: 30 }, { x: -30, y: 30 }, { x: -30, y: -30 }]], 10);
  assert.ok(!inkAt(loop, 0, 0)); assert.ok(inkAt(loop, 30, 0));
  assert.equal(loop.length, 2);
});
test('round pen width is independent of direction, with round ends, and thicker ink contains thinner ink', () => {
  for (const paths of [plus, asterisk, [line(0, 0, 70, 70)]]) {
    const thin = roundPenInk(paths, 6), thick = roundPenInk(paths, 12);
    for (let x = -45; x < 75; x += 3) for (let y = -45; y < 75; y += 3) if (inkAt(thin, x, y)) assert.ok(inkAt(thick, x, y));
  }
  const flat = roundPenInk([line(0, 0, 50, 0)], 10), b = bounds(flat);
  assert.equal(b.minX, -5); assert.equal(b.maxX, 55); assert.equal(b.height, 10);
  assert.ok(!inkAt(flat, -5, 4)); assert.ok(inkAt(flat, -3, 3));
});
test('compiler produces actual TrueType tables, Unicode coverage, escaped metadata and an empty space', () => {
  const input = fontFixture(), before = JSON.stringify(input), result = buildFont(input), font = opentype.parse(result.bytes);
  assert.equal(new DataView(result.bytes).getUint32(0), 0x00010000);
  assert.equal(font.outlinesFormat, 'truetype');
  assert.equal(font.unitsPerEm, UNITS_PER_EM);
  // opentype.js 2 groups names by platform; its community typings describe v1.
  const names = (font.names as unknown as { windows: typeof font.names }).windows;
  assert.equal(names.fontFamily!.en, input.font.name);
  assert.equal(names.description!.en, input.font.description);
  assert.equal(names.copyright!.en, input.font.copyright);
  assert.equal(names.version!.en, 'Version 1.0');
  for (const c of input.source.project.profile.characters) assert.notEqual(font.charToGlyphIndex(c), 0, `Missing ${c}`);
  const space = font.charToGlyph(' ');
  assert.equal(space.path.commands.length, 0);
  assert.equal(space.advanceWidth, Math.round(input.settings[' ']!.right * UNITS_PER_EM / input.source.project.profile.paper.cellHeight));
  const notdef = font.glyphs.get(0); assert.ok(notdef.path.commands.length);
  assert.equal(JSON.stringify(input), before);
});
test('download metadata updates reuse the preview outlines and metrics without changing the preview bytes', () => {
  const input = fontFixture(), preview = buildFont(input), original = new Uint8Array(preview.bytes).slice();
  const details = { ...input.font, name: 'New Name 筆', version: '2.25', description: 'New description', copyright: 'New copyright' };
  const output = updateFontDetails(preview.bytes, details), before = opentype.parse(preview.bytes), after = opentype.parse(output);
  const names = (after.names as unknown as { windows: typeof after.names }).windows;
  assert.equal(names.fontFamily!.en, details.name);
  assert.equal(names.version!.en, 'Version 2.25');
  assert.equal(names.description!.en, details.description);
  assert.equal(names.copyright!.en, details.copyright);
  assert.equal(after.tables.head!.fontRevision, 2.25);
  assert.deepEqual(new Uint8Array(preview.bytes), original);
  assert.equal(after.ascender, before.ascender); assert.equal(after.descender, before.descender);
  for (const c of [' ', ...input.source.project.profile.characters]) {
    const a = before.charToGlyph(c), b = after.charToGlyph(c);
    assert.deepEqual(b.path.commands, a.path.commands);
    assert.equal(b.advanceWidth, a.advanceWidth); assert.equal(b.leftSideBearing, a.leftSideBearing);
  }
  assert.throws(() => updateFontDetails(preview.bytes, { ...details, name: '' }), /font name/);
});
test('serialized plus and asterisk retain solid centers; loop counters survive compilation', () => {
  const input = fontFixture(), font = opentype.parse(buildFont(input).bytes), glyphs = fontGlyphs(input);
  for (const character of ['+', '*', 'o']) {
    const glyph = glyphs.find(g => g.character === character)!, parsed = font.charToGlyph(character);
    const contours: Paths = [];
    for (const command of parsed.path.commands) {
      if (command.type === 'M') contours.push([{ x: command.x, y: command.y }]);
      else if (command.type === 'L') contours.at(-1)!.push({ x: command.x, y: command.y });
      else assert.equal(command.type, 'Z');
    }
    const b = bounds(glyph.contours), x = (b.minX + b.maxX) / 2, y = (b.minY + b.maxY) / 2;
    assert.equal(inkAt(contours, x, y), character !== 'o');
    assert.equal(parsed.advanceWidth, glyph.advance);
    assert.equal(parsed.leftSideBearing, Math.round(input.settings[character]!.left * UNITS_PER_EM / input.source.project.profile.paper.cellHeight));
  }
});
test('baseline and expanded bounds determine metrics without clipping descenders or changing source strokes', () => {
  const input = fontFixture(); input.settings['+']!.baseline = 60;
  const result = buildFont(input), font = opentype.parse(result.bytes);
  for (let i = 0; i < font.glyphs.length; i++) {
    const box = font.glyphs.get(i).getBoundingBox();
    if (Number.isFinite(box.y1)) { assert.ok(box.y1 >= result.descent); assert.ok(box.y2 <= result.ascent); }
  }
  input.font.thickness = 8;
  const thick = fontGlyphs(input).find(g => g.character === '+')!;
  input.font.thickness = 2;
  const thin = fontGlyphs(input).find(g => g.character === '+')!;
  assert.ok(thick.advance > thin.advance);
});
test('invalid metadata, zero width, unreviewed characters and failed models cannot be exported', () => {
  const input = fontFixture();
  for (const patch of [{ name: ' ' }, { version: 'bad' }, { thickness: 0 }, { name: 'bad\u0000' }]) assert.throws(() => buildFont({ ...input, font: { ...input.font, ...patch } }));
  input.settings[' ']!.reviewedRevision = null;
  assert.throws(() => buildFont(input), /Review Space/);
  input.settings[' ']!.reviewedRevision = 0; input.models['+'] = { error: 'incompatible samples' };
  assert.throws(() => buildFont(input), /incompatible samples/);
});
test('font drafts, legacy settings and portable backups resume without losing review or source data', () => {
  const input = fontFixture(), state = createState(input.source, 'fingerprint');
  state.font = { ...input.font, name: '', version: '' };
  assert.deepEqual(restoreState(state, input.source, 'fingerprint').font, state.font);
  const legacy = { ...state, font: { name: 'Old Font', angle: 45, depth: 3 } };
  const restored = restoreState(legacy, input.source, 'fingerprint');
  assert.deepEqual(restored.font, { ...defaultFontSettings('Writer 筆'), name: 'Old Font' });
  assert.equal(fontFilename('../ My <Font> / 筆 '), 'My-Font-筆.ttf');
  assert.equal(fontIssues(defaultFontSettings('Writer')).length, 0);
});
test('the supplied alphabet retains its existing D diagnostic; all 92 usable characters build at both thickness limits', () => {
  const source = parseAlphabet(JSON.parse(readFileSync(new URL('../docs/assets/test1-en-2026-11-29T03-21-28-617Z-r714.alphabet.json', import.meta.url), 'utf8')));
  const state = createState(source, 'real-fixture');
  for (const settings of Object.values(state.settings)) settings.reviewedRevision = settings.revision;
  const models = Object.fromEntries(source.project.groups.map(g => [g.character, buildModel(g, source.project.profile.paper, source.project.validator.settings)]));
  assert.throws(() => buildFont({ source, settings: state.settings, font: state.font, models }), /“D”.*new crossing/);
  // A development subset exercises real accepted handwriting without weakening
  // the production completion/model gate or substituting a different writer.
  source.project.profile.characters = source.project.profile.characters.filter(c => models[c]?.model);
  source.project.groups = source.project.groups.filter(g => models[g.character]?.model);
  for (const thickness of [0.5, 12]) {
    const result = buildFont({ source, settings: state.settings, font: { ...state.font, thickness }, models });
    assert.equal(result.glyphCount, 93);
    const parsed = opentype.parse(result.bytes);
    for (const character of source.project.profile.characters) assert.ok(parsed.charToGlyph(character).path.commands.length, `Empty ${character} at ${thickness}`);
  }
});

test('replacement versions increase numerically while preserving the installed font identity', () => {
  for (const [old, next] of [['1.0','1.1'],['1.09','1.10'],['1.9','2.0'],['2.999','3.000']] as const) assert.equal(nextFontVersion(old), next);
  assert.equal(nextFontVersion('999.999'),null); assert.equal(nextFontVersion('bad'),null);
  const input=fontFixture(), build=buildFont(input);
  const old=opentype.parse(build.bytes), updated=opentype.parse(updateFontDetails(build.bytes,{...input.font,version:nextFontVersion(input.font.version)!}));
  const names = (f: opentype.Font) => (f.names as unknown as { windows: typeof f.names }).windows;
  for(const key of ['fontFamily','fontSubfamily','fullName','postScriptName'] as const) assert.deepEqual(names(old)[key],names(updated)[key]);
  assert.ok(updated.tables.head!.fontRevision > old.tables.head!.fontRevision);
});
