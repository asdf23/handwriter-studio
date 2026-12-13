import type { AlphabetExport } from './alphabet';

const heights = new WeakMap<AlphabetExport['project'], number>();
/** Fixed reference: tallest complete captured sample, independent of edits and locks. */
export function tallestCharacterHeight(source: AlphabetExport): number {
  const cached = heights.get(source.project);
  if (cached !== undefined) return cached;
  let height = 0;
  for (const group of source.project.groups) for (const sample of group.samples) {
    let top = Infinity, bottom = -Infinity;
    for (const stroke of sample.strokes) for (const p of stroke.points) { top = Math.min(top, p.y); bottom = Math.max(bottom, p.y); }
    if (Number.isFinite(top)) height = Math.max(height, bottom - top);
  }
  heights.set(source.project, height);
  return height;
}
export const maximumLineSpacing = (source: AlphabetExport) => 2 * tallestCharacterHeight(source);
export const lineSpacing = (source: AlphabetExport, state: { lineSpacing?: number }) => state.lineSpacing ?? Math.min(source.project.profile.paper.cellHeight, maximumLineSpacing(source));
export function restoreLineSpacing(value: unknown, source: AlphabetExport): number | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > maximumLineSpacing(source)) throw new Error('Line spacing must be between zero and twice the tallest captured character’s height.');
  return value;
}
