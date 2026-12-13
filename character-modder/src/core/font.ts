import { createFont, type TTF } from 'fonteditor-core';
import type { AlphabetExport } from './alphabet';
import { bounds, metrics, simplify, type ModelResult, type Paths } from './geometry';
import { roundPenInk } from './ink';
import { characters, isReviewed, type EditingState } from './session';
import { fontIssues } from './font-settings';
import { setFontDetails } from './font-metadata';
import { lineSpacing } from './line-spacing';

export const UNITS_PER_EM = 2048;
export type FontInput = { source: AlphabetExport; settings: EditingState['settings']; font: EditingState['font']; models: Record<string, ModelResult>; lineSpacing?: number };
export type GlyphLayout = { advance: number; origin: { x: number; y: number } };
export type FontBuild = { bytes: ArrayBuffer; glyphCount: number; unitsPerEm: number; ascent: number; descent: number; lineAdvance: number; layouts: Record<string, GlyphLayout> };
export type FontGlyph = { character: string; contours: Paths; advance: number; origin: { x: number; y: number } };

export function fontGlyphs(input: FontInput, progress?: (current: number, total: number) => void): FontGlyph[] {
  const issues = fontIssues(input.font);
  if (issues.length) throw new Error(issues.join(' '));
  const chars = characters(input.source), paper = input.source.project.profile.paper, scale = UNITS_PER_EM / paper.cellHeight;
  const baseline = paper.guides.baseline * paper.cellHeight;
  return chars.map((character, index) => {
    const settings = input.settings[character];
    if (!settings || !isReviewed(settings)) throw new Error(`Review ${character === ' ' ? 'Space' : `“${character}”`} before generating a font.`);
    progress?.(index + 1, chars.length);
    if (character === ' ') return { character, contours: [], advance: Math.round(settings.right * scale), origin: { x: 0, y: 0 } };
    const result = input.models[character];
    if (!result?.model) throw new Error(`“${character}”: ${result?.error ?? 'The character has not finished processing.'}`);
    try {
      const shape = simplify(result.model.mean, settings.simplification), m = metrics(shape, settings, paper);
      const paths = shape.paths.map(stroke => stroke.map(p => ({ x: p.x * scale, y: (baseline - p.y - m.dy) * scale })));
      const contours = roundPenInk(paths, input.font.thickness * scale), b = bounds(contours);
      const dx = Math.round(settings.left * scale) - b.minX;
      const placed = contours.map(ring => ring.map(p => ({ x: p.x + dx, y: p.y })));
      const advance = Math.max(0, Math.round((settings.left + settings.right) * scale + b.width));
      if (placed.flat().some(p => Math.max(Math.abs(p.x), Math.abs(p.y)) > 16383) || advance > 65535) throw new Error('The ink or spacing exceeds the font coordinate range. Reduce the baseline or padding.');
      if (placed.reduce((n, path) => n + path.length, 0) > 65500) throw new Error('This outline has too many points. Increase simplification and review it again.');
      return { character, contours: placed, advance, origin: { x: dx, y: (m.dy - baseline) * scale } };
    } catch (error) { throw new Error(`“${character}”: ${error instanceof Error ? error.message : String(error)}`); }
  });
}

/** Replaceable compiler adapter; only already-unioned, integer contours enter it.
 * svg2ttf was evaluated first, but its bounds include zero for positive bearings.
 * fonteditor-core preserves the actual bounds and horizontal metrics directly.
 */
export function buildFont(input: FontInput, progress?: (current: number, total: number) => void): FontBuild {
  const glyphs = fontGlyphs(input, progress), b = bounds(glyphs.flatMap(g => g.contours));
  const paper = input.source.project.profile.paper;
  const ascent = Math.ceil(Math.max(paper.guides.baseline * UNITS_PER_EM, b.maxY + 32));
  const descent = Math.floor(Math.min(-(1 - paper.guides.baseline) * UNITS_PER_EM, b.minY - 32));
  const lineAdvance = Math.round(lineSpacing(input.source, input) * UNITS_PER_EM / paper.cellHeight);
  const lineGap = lineAdvance - (ascent - descent);
  if (!Number.isFinite(lineGap) || lineGap < -32768 || lineGap > 32767) throw new Error('Line spacing exceeds the font metric range. Reduce the baseline adjustments or line spacing.');
  const compiler = createFont(), data = compiler.get();
  const toGlyph = (glyph: FontGlyph): TTF.Glyph => {
    const box = bounds(glyph.contours);
    return { name: `uni${glyph.character.codePointAt(0)!.toString(16)}`, unicode: [glyph.character.codePointAt(0)!], contours: glyph.contours.map(ring => ring.map(p => ({ ...p, onCurve: true }))), xMin: box.minX, yMin: box.minY, xMax: box.maxX, yMax: box.maxY, leftSideBearing: box.minX, advanceWidth: glyph.advance };
  };
  data.glyf = [data.glyf[0]!, ...glyphs.map(toGlyph)];
  setFontDetails(data, input.font);
  Object.assign(data.head, { unitsPerEm: UNITS_PER_EM, created: Date.parse(input.source.project.createdAt), modified: Date.parse(input.source.project.updatedAt), flags: 3 });
  Object.assign(data.hhea, { ascent, descent, lineGap });
  Object.assign(data['OS/2'], { sTypoAscender: ascent, sTypoDescender: descent, sTypoLineGap: lineGap, usWinAscent: ascent, usWinDescent: -descent, fsType: 0, fsSelection: 0xc0, usWeightClass: 400, usWidthClass: 5, bFamilyType: 3, usBreakChar: 32, sxHeight: 0, sCapHeight: 0 });
  Object.assign(data.post, { underlinePosition: -150, underlineThickness: 80, italicAngle: 0, isFixedPitch: 0 });
  const bytes = compiler.write({ type: 'ttf', toBuffer: false });
  if (!(bytes instanceof ArrayBuffer)) throw new Error('The font compiler returned an unsupported format.');
  return { bytes, glyphCount: glyphs.length, unitsPerEm: UNITS_PER_EM, ascent, descent, lineAdvance, layouts: Object.fromEntries(glyphs.map(g => [g.character, { advance: g.advance, origin: g.origin }])) };
}
