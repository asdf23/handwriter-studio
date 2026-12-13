import type { CharacterGroup, Paper } from './alphabet';
import { constructionValidator } from '../../../app/src/core/validation';
import type { ValidatorSettings } from '../../../app/src/core/types';
import type { GlyphSettings, SampleBaseline } from './session';
import { fitStroke, shapeFrom, type Shape } from './curves';
import { alignment, buildMeanModel, DISPLAY_GAP, intersectionCount, introducesCrossing, pathLength, type MeanModel, type Paths, type XY } from '../../../app/src/core/averaging';
export { alignment, distance, DISPLAY_GAP, intersectionCount, pathLength, resample, translate } from '../../../app/src/core/averaging';
export type { MeanModel, Paths, XY } from '../../../app/src/core/averaging';
export type { Shape } from './curves';

export type Bounds = { minX: number; minY: number; maxX: number; maxY: number; width: number; height: number };
export const PREVIEW_SCALE = 1.35;
/** Legacy sessions imply five unlocked samples at the former shared baseline. */
export const sampleBaselines = (settings: GlyphSettings): SampleBaseline[] => settings.sampleBaselines ?? Array.from({ length: 5 }, () => ({ offset: settings.baseline, locked: false }));
export const meanBaseline = (settings: GlyphSettings): number => sampleBaselines(settings).reduce((sum, sample) => sum + sample.offset, 0) / 5;
export function baselineSelectionRange(settings: GlyphSettings, limits: { baselineMin: number; baselineMax: number }) {
  const unlocked = sampleBaselines(settings).filter(sample => !sample.locked);
  return unlocked.length ? {
    min: settings.baseline + Math.max(...unlocked.map(sample => limits.baselineMin - sample.offset)),
    max: settings.baseline + Math.min(...unlocked.map(sample => limits.baselineMax - sample.offset)),
    allLocked: false,
  } : { min: limits.baselineMin, max: limits.baselineMax, allLocked: true };
}
export function bounds(paths: Paths | Shape): Bounds {
  if (!Array.isArray(paths)) return paths.bounds;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const stroke of paths) for (const p of stroke) { minX = Math.min(minX, p.x); minY = Math.min(minY, p.y); maxX = Math.max(maxX, p.x); maxY = Math.max(maxY, p.y); }
  if (!Number.isFinite(minX)) return { minX: 0, minY: 0, maxX: 0, maxY: 0, width: 0, height: 0 };
  return { minX, minY, maxX, maxY, width: maxX - minX, height: maxY - minY };
}
export type ModelResult = { model: MeanModel; error?: undefined } | { model?: undefined; error: string };
export function buildModel(group: CharacterGroup, paper: Paper, validation: ValidatorSettings): ModelResult {
  const reference = group.samples.find(s => s.id === group.referenceId);
  if (!reference) return { error: 'The capture reference is missing. Recapture this group on the tablet.' };
  for (const sample of group.samples) {
    const reason = constructionValidator.sample(sample, reference, paper, validation);
    if (reason) return { error: `Sample ${sample.index + 1}: ${reason === 'direction' ? 'stroke direction differs from the reference' : reason === 'placement' ? 'stroke roles or relative placement differ' : `incompatible ${reason}`}. Correct or recapture this group on the tablet.` };
  }
  const model = buildMeanModel(group.samples.map(s => s.strokes.map(stroke => stroke.points)), paper, 'vertices');
  if (introducesCrossing(model)) return { error: 'Averaging introduces a new crossing. This group needs correction before it can be reviewed.' };
  return { model };
}

const fitCache = new WeakMap<Paths, Map<number, Shape>>();
const variationFitCache = new WeakMap<Paths, Map<number, Shape>>();
function fitShape(paths: Paths, tolerance: number): Shape {
  return shapeFrom(paths.map(stroke => {
    const crossings = intersectionCount(stroke);
    return fitStroke(stroke, tolerance, candidate => intersectionCount(candidate) <= crossings);
  }), paths);
}
function fitVariation(paths: Paths, tolerance: number): Shape {
  let cache = variationFitCache.get(paths);
  if (!cache) { cache = new Map(); variationFitCache.set(paths, cache); }
  const cached = cache.get(tolerance);
  if (cached) return cached;
  const shape = fitShape(paths, tolerance);
  if (cache.size >= 24) cache.delete(cache.keys().next().value!);
  cache.set(tolerance, shape);
  return shape;
}
/** Zero is the exact input polyline. Positive values fit directed cubic curves. */
export function simplify(paths: Paths, tolerance: number): Shape {
  let cache = fitCache.get(paths);
  if (!cache) { cache = new Map(); fitCache.set(paths, cache); }
  const level = Math.max(0, Math.floor(tolerance * 10 + 1e-8));
  const cached = cache.get(level);
  if (cached) return cached;
  const crossings = paths.map(intersectionCount);
  const fit = (value: number) => shapeFrom(paths.map((stroke, i) => fitStroke(stroke, value, candidate => intersectionCount(candidate) <= crossings[i]!)), paths);
  if (!cache.has(0)) cache.set(0, fit(0));
  const start = Math.max(...[...cache.keys()].filter(key => key < level), 0);
  let best = cache.get(start)!;
  // A looser fit is occasionally more complex after an overshoot repair. Retain
  // the least complex valid fit from every preceding slider step. This makes
  // node counts nonincreasing and results independent of dragging history.
  for (let i = start + 1; i <= level; i++) {
    const candidate = fit(i / 10);
    if (candidate.nodeCount <= best.nodeCount) best = candidate;
    cache.set(i, best);
    if (cache.size > 24) cache.delete([...cache.keys()].find(key => key !== 0)!);
  }
  return best;
}
function random(seed: number): () => number {
  let state = seed >>> 0;
  return () => { state += 0x6D2B79F5; let t = state; t = Math.imul(t ^ t >>> 15, t | 1); t ^= t + Math.imul(t ^ t >>> 7, t | 61); return ((t ^ t >>> 14) >>> 0) / 4294967296; };
}
type Variation = { paths: Paths; weights: number[] };
function blendVariation(model: MeanModel, weights: number[]): Variation | undefined {
  const total = weights.reduce((a, b) => a + b, 0);
  const paths = model.mean.map((stroke, j) => stroke.map((_, t) => ({ x: model.aligned.reduce((sum, p, i) => sum + p[j]![t]!.x * weights[i]!, 0) / total, y: model.aligned.reduce((sum, p, i) => sum + p[j]![t]!.y * weights[i]!, 0) / total })));
  return paths.some((stroke, j) => intersectionCount(stroke) > model.maxIntersections[j]!)
    ? undefined : { paths, weights: weights.map(weight => weight / total) };
}
function randomVariation(model: MeanModel, rng: () => number, dominant: number): Variation {
  // One convex weight set per whole character; all strokes retain their relationships.
  const strength = .9 + .08 * rng();
  const others = Array.from({ length: 5 }, (_, i) => i === dominant ? 0 : .05 + rng());
  const othersTotal = others.reduce((a, b) => a + b, 0);
  const weights = others.map((weight, i) => i === dominant ? strength : weight / othersTotal * (1 - strength));
  return blendVariation(model, weights)
    ?? { paths: model.aligned[dominant]!, weights: Array.from({ length: 5 }, (_, i) => i === dominant ? 1 : 0) };
}
const variationCache = new WeakMap<MeanModel, Map<number, Variation[]>>();
function variedPaths(model: MeanModel, seed: number): Variation[] {
  let cache = variationCache.get(model);
  if (!cache) { cache = new Map(); variationCache.set(model, cache); }
  const cached = cache.get(seed);
  if (cached) return cached;
  const rng = random(seed);
  const variations = Array.from({ length: 10 }, (_, index) => {
    // Preserve an original example's local irregularities instead of averaging
    // them almost equally again. Each source leads two of the ten instances.
    return randomVariation(model, rng, index % 5);
  });
  if (cache.size >= 8) cache.delete(cache.keys().next().value!);
  cache.set(seed, variations);
  return variations;
}
export const repeated = (model: MeanModel, seed: number, tolerance: number): Shape[] => variedPaths(model, seed).map(variation => fitVariation(variation.paths, tolerance));
export function repeatedBaselines(model: MeanModel, settings: GlyphSettings): number[] {
  const samples = sampleBaselines(settings);
  return variedPaths(model, settings.seed).map(variation => variation.weights.reduce((sum, weight, i) => sum + weight * samples[i]!.offset, 0));
}
/** Continuous full-range mixtures, with no chosen original or fixed dominance. */
export function occurrenceVariation(model: MeanModel, settings: GlyphSettings) {
  const rng = random(settings.seed), count = model.aligned.length;
  let variation: Variation | undefined, weights: number[] = [];
  for (let attempt = 0; attempt < 32 && !variation; attempt++) {
    // Normalized Gamma(1/2) draws give a symmetric Dirichlet(1/2) mixture:
    // the interior and extremes remain available without favoring any sample.
    weights = Array.from({ length: count }, () => -Math.log(Math.max(rng(), Number.EPSILON)) * Math.cos(2 * Math.PI * rng()) ** 2);
    const total = weights.reduce((sum, weight) => sum + weight, 0);
    weights = weights.map(weight => weight / total);
    variation = blendVariation(model, weights);
  }
  // If a model rejects broad mixtures, approach its already validated mean
  // along a fresh direction instead of repeatedly copying a captured example.
  for (let step = 1; step <= 32 && !variation; step++) {
    const amount = 2 ** -step;
    variation = blendVariation(model, weights.map(weight => amount * weight + (1 - amount) / count));
  }
  const { paths, weights: accepted } = variation ?? { paths: model.mean, weights: Array.from({ length: count }, () => 1 / count) };
  const samples = sampleBaselines(settings);
  return {
    shape: fitVariation(paths, settings.simplification),
    baseline: accepted.reduce((sum, weight, i) => sum + weight * samples[i]!.offset, 0),
  };
}
export function metrics(paths: Paths | Shape, settings: GlyphSettings, paper: Paper, baseline = meanBaseline(settings)) {
  const b = bounds(paths);
  return { advance: Math.max(0, settings.left + b.width + settings.right), dx: settings.left - b.minX, dy: paper.guides.baseline * paper.cellHeight - DISPLAY_GAP + baseline - b.maxY, bounds: b };
}
export function minimumSpacingWidth(group: CharacterGroup | undefined, model: MeanModel | undefined, settings: GlyphSettings): number {
  const widths = group?.samples.map(sample => bounds(sample.strokes.map(stroke => stroke.points)).width) ?? [];
  if (model) widths.push(bounds(simplify(model.mean, settings.simplification)).width, ...repeated(model, settings.seed, settings.simplification).map(shape => shape.bounds.width));
  return widths.length ? Math.min(...widths) : 0;
}
export function controlRanges(group: CharacterGroup | undefined, paper: Paper) {
  const boxes = group?.samples.map(sample => bounds(sample.strokes.map(stroke => stroke.points))) ?? [];
  const bearing = Math.ceil(Math.max(paper.cellWidth, ...boxes.map(b => b.width)) + 16);
  const margin = paper.cellHeight / 4;
  return { bearing, baselineMin: Math.floor(Math.min(-paper.cellHeight, (paper.guides.top - paper.guides.baseline) * paper.cellHeight + DISPLAY_GAP - margin)), baselineMax: Math.ceil(Math.max(paper.cellHeight, ...boxes.map(b => b.height + DISPLAY_GAP + margin))) };
}
export function horizontalFrame(width: number, ink: { minX: number; maxX: number }[], minimum = 0) {
  const left = Math.min(0, ...ink.map(b => Math.floor(b.minX - 3)));
  const right = Math.max(width, ...ink.map(b => Math.ceil(b.maxX + 3)), left + minimum);
  return { left, width: right - left };
}
export function verticalFrame(height: number, ink: { minY: number; maxY: number }[]) {
  const top = Math.min(0, ...ink.map(b => Math.floor(b.minY - 3)));
  const bottom = Math.max(height, ...ink.map(b => Math.ceil(b.maxY + 3)));
  return { top, height: bottom - top };
}
export const pathData = (points: XY[]) => points.map((p, i) => `${i ? 'L' : 'M'}${p.x},${p.y}`).join(' ');
