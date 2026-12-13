import { parseAlphabet, sourceFingerprint, type AlphabetExport } from './alphabet';
import { buildModel, meanBaseline, occurrenceVariation, simplify, type ModelResult } from './geometry';
import type { FontBuild, FontInput, GlyphLayout } from './font';
import { PROCESSING_VERSION, restoreState, type EditingState } from './session';
import { lineSpacing } from './line-spacing';

export const HANDWRITING_VERSION = 1;
export type HandwritingFile = {
  format: 'handwriter-strokes'; formatVersion: 1; processingVersion: string;
  sourceId: string; sourceFingerprint: string; fontId: string; layoutId: string;
  coordinates: { units: 'font-units'; unitsPerEm: number; yAxis: 'down'; origin: 'baseline' };
  font: { family: string; version: string; thickness: number; ascent: number; descent: number; lineAdvance?: number; ttf: string };
  glyphs: Record<string, GlyphLayout>; alphabet: AlphabetExport;
};
export function base64(bytes: ArrayBuffer): string {
  const data = new Uint8Array(bytes); let binary = '';
  for (let i = 0; i < data.length; i += 8192) binary += String.fromCharCode(...data.subarray(i, i + 8192));
  return btoa(binary);
}
async function digest(bytes: ArrayBuffer): Promise<string> {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), n => n.toString(16).padStart(2, '0')).join('');
}
async function layoutDigest(file: Omit<HandwritingFile, 'layoutId'>): Promise<string> {
  return digest(new TextEncoder().encode(JSON.stringify([file.fontId, file.sourceFingerprint, file.processingVersion, file.coordinates, Object.entries(file.glyphs).sort(([a],[b])=>a<b?-1:a>b?1:0)])).buffer);
}
/** Layout is taken from the SAME compilation as the TTF, including integer pen bounds. */
export async function handwritingFile(input: FontInput, state: EditingState, build: FontBuild, bytes = build.bytes): Promise<HandwritingFile> {
  const fingerprint = await sourceFingerprint(input.source.project);
  if (fingerprint !== state.sourceFingerprint) throw new Error('The source fingerprint changed. Reimport the alphabet.');
  const file = { format: 'handwriter-strokes' as const, formatVersion: HANDWRITING_VERSION as 1, processingVersion: PROCESSING_VERSION,
    sourceId: input.source.project.id, sourceFingerprint: fingerprint, fontId: await digest(bytes),
    coordinates: { units: 'font-units' as const, unitsPerEm: build.unitsPerEm, yAxis: 'down' as const, origin: 'baseline' as const },
    font: { family: state.font.name.trim(), version: state.font.version, thickness: state.font.thickness * build.unitsPerEm / input.source.project.profile.paper.cellHeight, ascent: build.ascent, descent: build.descent, lineAdvance: build.lineAdvance, ttf: base64(bytes) },
    glyphs: build.layouts, alphabet: { ...input.source, modder: structuredClone(state) as unknown as Record<string, unknown> } };
  return { ...file, layoutId: await layoutDigest(file) };
}
export class Handwriting {
  private constructor(public file: HandwritingFile, public state: EditingState, private models: Record<string, ModelResult>) {}
  static async load(value: unknown): Promise<Handwriting> {
    const f = value as HandwritingFile;
    if (!f || typeof f !== 'object' || Array.isArray(f) || f.format !== 'handwriter-strokes') throw new Error('Choose the .handwriting.json file from Download handwriting file in the character modder. An alphabet or editor backup is a different file.');
    if (f.formatVersion !== HANDWRITING_VERSION) throw new Error(`Handwriting file format ${String(f.formatVersion)} is unsupported; this converter supports format ${HANDWRITING_VERSION}. Use matching character-modder and extension versions.`);
    if (f.processingVersion !== PROCESSING_VERSION) throw new Error(`Handwriting processing version “${String(f.processingVersion)}” does not match this converter (“${PROCESSING_VERSION}”). Update the extension or export with the matching character-modder version.`);
    if (f.coordinates?.units !== 'font-units' || f.coordinates.unitsPerEm !== 2048 || f.coordinates.yAxis !== 'down' || f.coordinates.origin !== 'baseline') throw new Error('Unsupported handwriting coordinates.');
    if (!f.font || typeof f.font.ttf !== 'string' || !f.glyphs || f.layoutId !== await layoutDigest(f)) throw new Error('The handwriting layout checksum does not match. Export the file again.');
    const source = parseAlphabet(f.alphabet), fingerprint = await sourceFingerprint(source.project);
    if (f.sourceFingerprint !== fingerprint || f.sourceId !== source.project.id) throw new Error('The handwriting source identity does not match.');
    const state = restoreState(source.modder, source, fingerprint);
    const expectedAdvance = Math.round(lineSpacing(source, state) * 2048 / source.project.profile.paper.cellHeight);
    if ((f.font.lineAdvance !== undefined && f.font.lineAdvance !== expectedAdvance) || (state.lineSpacing !== undefined && f.font.lineAdvance === undefined)) throw new Error('The line spacing does not match the editing settings. Export the file again.');
    const bytes = Uint8Array.from(atob(f.font.ttf), c => c.charCodeAt(0));
    if (await digest(bytes.buffer) !== f.fontId || state.font.name.trim() !== f.font.family || state.font.version !== f.font.version || f.font.thickness !== state.font.thickness * 2048 / source.project.profile.paper.cellHeight) throw new Error('The font identity does not match the editing settings.');
    for (const c of [' ', ...source.project.profile.characters]) {
      const g = f.glyphs?.[c];
      if (!g || ![g.advance, g.origin?.x, g.origin?.y].every(Number.isFinite) || g.advance < 0 || state.settings[c]!.reviewedRevision !== state.settings[c]!.revision) throw new Error(`Invalid or unreviewed glyph: ${c}.`);
    }
    const models = Object.fromEntries(source.project.groups.map(g => [g.character, buildModel(g, source.project.profile.paper, source.project.validator.settings)]));
    for (const [c, model] of Object.entries(models)) if (!model.model) throw new Error(`${c}: ${model.error}`);
    return new Handwriting(f, state, models);
  }
  shape(character: string, seed: number, variation: boolean) {
    const model = this.models[character]?.model;
    if (!model) throw new Error(`Missing character: ${character}`);
    const settings = { ...this.state.settings[character]!, seed };
    const occurrence = variation ? occurrenceVariation(model, settings) : undefined;
    const shape = occurrence?.shape ?? simplify(model.mean, settings.simplification);
    // Keep the baseline correction paired with this occurrence's stroke weights.
    const baseline = occurrence ? occurrence.baseline - meanBaseline(settings) : 0;
    return { shape, baseline: baseline * 2048 / this.file.alphabet.project.profile.paper.cellHeight };
  }
}
