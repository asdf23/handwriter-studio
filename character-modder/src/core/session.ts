import type { AlphabetExport } from './alphabet';
import { baselineSelectionRange, controlRanges, minimumSpacingWidth, sampleBaselines } from './geometry';
import { defaultFontSettings, restoreFontSettings, type FontSettings } from './font-settings';
import { lineSpacing, maximumLineSpacing, restoreLineSpacing } from './line-spacing';

export const PROCESSING_VERSION = 'vertex-mean-3-bezier';
export type SampleBaseline = { offset: number; locked: boolean };
export type GlyphSettings = { left: number; right: number; simplification: number; baseline: number; sampleBaselines?: SampleBaseline[]; seed: number; revision: number; reviewedRevision: number | null };
export type EditingState = {
  version: 2; processingVersion: string; sourceFingerprint: string;
  activeIndex: number; sentence: string; settings: Record<string, GlyphSettings>;
  font: FontSettings;
  lineSpacing?: number;
};
export type Session = { id: string; source: AlphabetExport; state: EditingState; updatedAt: string };
export type LibraryEntry = { id: string; projectId: string; writer: string; language: string; createdAt: string; sourceRevision: number; fingerprint: string; updatedAt: string; reviewed: number; total: number };
export const characters = (source: AlphabetExport) => [' ', ...source.project.profile.characters];
export const defaults = (space = false): GlyphSettings => ({ left: space ? 0 : 2, right: space ? 24 : 2, simplification: 0, baseline: 0, seed: 72417, revision: 0, reviewedRevision: null });
export const isReviewed = (s: GlyphSettings) => s.reviewedRevision === s.revision;
export function createState(source: AlphabetExport, fingerprint: string): EditingState {
  const inventory = new Set(source.project.profile.characters);
  const english = 'The quick brown fox jumps over the lazy dog.';
  const sentence = Array.from(english).every(c => c === ' ' || inventory.has(c)) ? english : source.project.profile.characters.join(' ');
  return { version: 2, processingVersion: PROCESSING_VERSION, sourceFingerprint: fingerprint, activeIndex: 0, sentence, settings: Object.fromEntries(characters(source).map(c => [c, defaults(c === ' ')])), font: defaultFontSettings(source.project.writer) };
}
/** Backups are untrusted, too. An unsupported editor section must not erase saved work. */
export function restoreState(value: unknown, source: AlphabetExport, fingerprint: string): EditingState {
  if (!value || typeof value !== 'object') throw new Error('The edited-alphabet settings are invalid.');
  const s = value as Omit<EditingState, 'version'> & { version: number };
  if (s.version !== 1 && s.version !== 2) throw new Error('This editor backup version is unsupported.');
  if (s.sourceFingerprint !== fingerprint) throw new Error('The backup settings belong to different source strokes. Import the original tablet file instead.');
  const chars = characters(source);
  if (!Number.isInteger(s.activeIndex) || s.activeIndex < 0 || s.activeIndex >= chars.length || typeof s.sentence !== 'string' || !s.settings || typeof s.settings !== 'object') throw new Error('The saved editor position or sentence is invalid.');
  const font = restoreFontSettings(s.font, source.project.writer);
  const spacing = restoreLineSpacing(s.lineSpacing, source);
  const next = createState(source, fingerprint);
  for (const c of chars) {
    const g = s.settings[c];
    const group = source.project.groups.find(group => group.character === c);
    const ranges = controlRanges(group, source.project.profile.paper);
    if (!g || ![g.left, g.right, g.baseline, g.simplification, g.seed, g.revision].every(Number.isFinite) ||
      Math.abs(g.left) > ranges.bearing || Math.abs(g.right) > ranges.bearing || g.baseline < ranges.baselineMin || g.baseline > ranges.baselineMax || g.simplification < 0 || g.simplification > 10 || !Number.isInteger(g.seed) || !Number.isSafeInteger(g.revision) || g.revision < 0 ||
      !(g.reviewedRevision === null || (Number.isInteger(g.reviewedRevision) && g.reviewedRevision >= 0 && g.reviewedRevision <= g.revision))) throw new Error(`Invalid editor settings for ${c === ' ' ? 'Space' : `“${c}”`}.`);
    if (c === ' ' && (g.left !== 0 || g.baseline !== 0 || g.right < 0)) throw new Error('Space can only have a nonnegative right padding.');
    if (g.sampleBaselines !== undefined) {
      if (c === ' ' || !Array.isArray(g.sampleBaselines) || g.sampleBaselines.length !== 5 || g.sampleBaselines.some(sample => !sample || !Number.isFinite(sample.offset) || sample.offset < ranges.baselineMin || sample.offset > ranges.baselineMax || typeof sample.locked !== 'boolean')) throw new Error(`Invalid sample baseline corrections for “${c}”.`);
      const firstUnlocked = g.sampleBaselines.find(sample => !sample.locked);
      if (firstUnlocked && Math.abs(firstUnlocked.offset - g.baseline) > 1e-8) throw new Error(`The saved baseline control for “${c}” does not match its unlocked samples.`);
    }
    if (g.left + g.right + minimumSpacingWidth(group, undefined, g) < -1e-8) throw new Error(`The spacing boundaries for “${c}” cross.`);
    next.settings[c] = { ...g, ...(g.sampleBaselines ? { sampleBaselines: g.sampleBaselines.map(sample => ({ ...sample })) } : {}), reviewedRevision: s.processingVersion === PROCESSING_VERSION ? g.reviewedRevision : null };
  }
  return { ...next, activeIndex: s.activeIndex, sentence: s.sentence, font, ...(spacing === undefined ? {} : { lineSpacing: spacing }) };
}
/** Only the synthetic Space review covers line spacing; glyph geometry is unchanged. */
export function updateLineSpacing(state: EditingState, source: AlphabetExport, value: number): EditingState {
  if (!Number.isFinite(value)) throw new Error('Line spacing must be finite.');
  const spacing = Math.max(0, Math.min(maximumLineSpacing(source), value));
  if (spacing === lineSpacing(source, state)) return state;
  const space = state.settings[' ']!;
  return { ...state, lineSpacing: spacing, settings: { ...state.settings, ' ': { ...space, revision: space.revision + 1, reviewedRevision: null } } };
}
export function constrainPadding(settings: GlyphSettings, minimumWidth: number, moved: 'left' | 'right' = 'left'): GlyphSettings {
  if (settings.left + settings.right + minimumWidth >= 0) return settings;
  // Snap the pushed slider outwards to its half-unit step, never through its partner.
  return moved === 'right'
    ? { ...settings, left: Math.ceil((-minimumWidth - settings.right) * 2) / 2 }
    : { ...settings, right: Math.ceil((-minimumWidth - settings.left) * 2) / 2 };
}
export function updateGlyph(state: EditingState, char: string, patch: Partial<Pick<GlyphSettings, 'left' | 'right' | 'baseline' | 'simplification' | 'seed'>>, minimumWidth = 0, limits = { baselineMin: -Infinity, baselineMax: Infinity }): EditingState {
  const before = state.settings[char]!;
  let next = char === ' '
    ? { ...before, right: Math.max(0, patch.right ?? before.right) }
    : constrainPadding({ ...before, ...patch }, minimumWidth, 'right' in patch ? 'right' : 'left');
  if (char !== ' ' && patch.baseline !== undefined) {
    const selection = baselineSelectionRange(before, limits);
    const value = selection.allLocked ? before.baseline : Math.max(selection.min, Math.min(selection.max, patch.baseline));
    const delta = value - before.baseline;
    next = { ...next, baseline: value };
    if (delta) next.sampleBaselines = sampleBaselines(before).map(sample => sample.locked ? { ...sample } : { ...sample, offset: sample.offset + delta });
  }
  if (Object.keys(next).every(k => before[k as keyof GlyphSettings] === next[k as keyof GlyphSettings])) return state;
  return { ...state, settings: { ...state.settings, [char]: { ...next, revision: before.revision + 1, reviewedRevision: null } } };
}
/** Locking changes the editing selection, never the ink or its review revision. */
export function toggleSampleLock(state: EditingState, char: string, index: number): EditingState {
  if (char === ' ' || !Number.isInteger(index) || index < 0 || index >= 5) return state;
  const before = state.settings[char]!;
  const samples = sampleBaselines(before).map((sample, i) => ({ ...sample, locked: i === index ? !sample.locked : sample.locked }));
  const baseline = samples.find(sample => !sample.locked)?.offset ?? before.baseline;
  return { ...state, settings: { ...state.settings, [char]: { ...before, baseline, sampleBaselines: samples } } };
}
export function reviewCurrent(state: EditingState, source: AlphabetExport): EditingState {
  const chars = characters(source), c = chars[state.activeIndex]!, g = state.settings[c]!;
  return { ...state, activeIndex: Math.min(state.activeIndex + 1, chars.length - 1), settings: { ...state.settings, [c]: { ...g, reviewedRevision: g.revision } } };
}
export function libraryEntry(session: Session): LibraryEntry {
  const p = session.source.project;
  return { id: session.id, projectId: p.id, writer: p.writer, language: p.profile.name, createdAt: p.createdAt, sourceRevision: p.revision, fingerprint: session.state.sourceFingerprint, updatedAt: session.updatedAt, reviewed: characters(session.source).filter(c => isReviewed(session.state.settings[c]!)).length, total: characters(session.source).length };
}
export function editedAlphabet(session: Session): AlphabetExport {
  return { ...session.source, exportedAt: new Date().toISOString(), modder: structuredClone(session.state) as unknown as Record<string, unknown> };
}
