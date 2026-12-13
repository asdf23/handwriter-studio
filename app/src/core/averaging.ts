import type { Paper } from './types';

export type XY = { x: number; y: number };
export type Paths = XY[][];
export const DISPLAY_GAP = 2;
export const distance = (a: XY, b: XY) => Math.hypot(b.x - a.x, b.y - a.y);
export const pathLength = (p: XY[]) => p.slice(1).reduce((sum, b, i) => sum + distance(p[i]!, b), 0);
export const translate = (paths: Paths, dx: number, dy: number): Paths => paths.map(stroke => stroke.map(p => ({ x: p.x + dx, y: p.y + dy })));
export function alignment(paths: Paths, paper: Paper) {
  let minX = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const stroke of paths) for (const p of stroke) {
    minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x); maxY = Math.max(maxY, p.y);
  }
  if (!Number.isFinite(minX)) minX = maxX = maxY = 0;
  return { dx: (paper.cellWidth - (maxX - minX)) / 2 - minX, dy: paper.guides.baseline * paper.cellHeight - DISPLAY_GAP - maxY };
}

/** Ordered normalized arc length, without changing the captured point arrays. */
export function resample(points: XY[], count: number): XY[] {
  if (!points.length) throw new Error('Cannot resample an empty stroke.');
  const total = pathLength(points);
  if (total < 0.000001) return Array.from({ length: count }, () => ({ ...points[0]! }));
  const output: XY[] = [];
  let segment = 1, before = 0;
  for (let i = 0; i < count; i++) {
    const target = total * i / (count - 1);
    while (segment < points.length - 1 && before + distance(points[segment - 1]!, points[segment]!) < target) {
      before += distance(points[segment - 1]!, points[segment]!); segment++;
    }
    const a = points[segment - 1]!, b = points[segment]!;
    const t = Math.max(0, Math.min(1, (target - before) / Math.max(0.0000001, distance(a, b))));
    output.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
  }
  output[0] = { ...points[0]! }; output[count - 1] = { ...points.at(-1)! };
  return output;
}
const cross = (a: XY, b: XY, c: XY) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
export function intersectionCount(points: XY[]): number {
  let count = 0;
  const boxes = points.slice(1).map((b, i) => { const a = points[i]!; return { minX: Math.min(a.x, b.x), maxX: Math.max(a.x, b.x), minY: Math.min(a.y, b.y), maxY: Math.max(a.y, b.y) }; });
  for (let i = 1; i < points.length; i++) for (let j = i + 2; j < points.length; j++) {
    const first = boxes[i - 1]!, second = boxes[j - 1]!;
    if (first.maxX < second.minX || second.maxX < first.minX || first.maxY < second.minY || second.maxY < first.minY) continue;
    const a = points[i - 1]!, b = points[i]!, c = points[j - 1]!, d = points[j]!;
    if (cross(a, b, c) * cross(a, b, d) < -1e-8 && cross(c, d, a) * cross(c, d, b) < -1e-8) count++;
  }
  return count;
}
export type MeanModel = {
  aligned: Paths[]; transforms: { dx: number; dy: number }[];
  mean: Paths; residuals: Paths[]; ranges: { minX: number; maxX: number; minY: number; maxY: number }[][];
  maxIntersections: number[];
};
/** Union of all five normalized arc-length vertex positions. Every original
 * corner is retained in its own aligned processing copy; only stationary
 * duplicate points share a position. No tolerance or point-count cap is used.
 */
export function correspondingVertices(strokes: XY[][]): XY[][] {
  const samples = strokes.map(points => {
    const lengths = [0];
    for (let i = 1; i < points.length; i++) lengths.push(lengths[i - 1]! + distance(points[i - 1]!, points[i]!));
    const total = lengths.at(-1)!;
    return { points, positions: lengths.map(length => total ? length / total : 0) };
  });
  const positions = [...new Set([0, 1, ...samples.flatMap(sample => sample.positions)])].sort((a, b) => a - b);
  return samples.map(sample => {
    let index = 0;
    return positions.map(t => {
      while (index < sample.points.length - 1 && sample.positions[index + 1]! <= t) index++;
      const a = sample.points[index]!;
      if (sample.positions[index] === t || index === sample.points.length - 1) return { ...a };
      const b = sample.points[index + 1]!, start = sample.positions[index]!, end = sample.positions[index + 1]!;
      const fraction = (t - start) / (end - start);
      return { x: a.x + (b.x - a.x) * fraction, y: a.y + (b.y - a.y) * fraction };
    });
  });
}
/** Shared capture/modder processing copies; original points never change. */
export function buildMeanModel(sourcePaths: Paths[], paper: Paper, correspondence: 'uniform' | 'vertices' = 'uniform'): MeanModel {
  if (sourcePaths.length !== 5 || !sourcePaths[0]!.length || sourcePaths.some(paths =>
    paths.length !== sourcePaths[0]!.length || paths.some(stroke => !stroke.length))) {
    throw new Error('Averaging requires five complete samples with matching strokes.');
  }
  const transforms = sourcePaths.map(paths => alignment(paths, paper));
  const positioned = sourcePaths.map((paths, i) => translate(paths, transforms[i]!.dx, transforms[i]!.dy));
  const counts = sourcePaths[0]!.map((_, j) => Math.min(512, Math.max(32, Math.ceil(Math.max(...positioned.map(p => pathLength(p[j]!))) / 1.5) + 1)));
  const vertexStrokes = correspondence === 'vertices' ? sourcePaths[0]!.map((_, j) => correspondingVertices(positioned.map(paths => paths[j]!))) : null;
  const aligned = positioned.map((paths, i) => paths.map((stroke, j) => vertexStrokes ? vertexStrokes[j]![i]! : resample(stroke, counts[j]!)));
  const mean = aligned[0]!.map((stroke, j) => stroke.map((_, t) => ({ x: aligned.reduce((sum, p) => sum + p[j]![t]!.x, 0) / 5, y: aligned.reduce((sum, p) => sum + p[j]![t]!.y, 0) / 5 })));
  const maxIntersections = mean.map((_, j) => Math.max(...aligned.map(p => intersectionCount(p[j]!))));
  const residuals = aligned.map(paths => paths.map((stroke, j) => stroke.map((p, t) => ({ x: p.x - mean[j]![t]!.x, y: p.y - mean[j]![t]!.y }))));
  const ranges = mean.map((stroke, j) => stroke.map((_, t) => ({ minX: Math.min(...aligned.map(p => p[j]![t]!.x)), maxX: Math.max(...aligned.map(p => p[j]![t]!.x)), minY: Math.min(...aligned.map(p => p[j]![t]!.y)), maxY: Math.max(...aligned.map(p => p[j]![t]!.y)) })));
  return { aligned, transforms, mean, residuals, ranges, maxIntersections };
}
export function introducesCrossing(model: MeanModel): boolean {
  return model.mean.some((stroke, j) => intersectionCount(stroke) > model.maxIntersections[j]!);
}
