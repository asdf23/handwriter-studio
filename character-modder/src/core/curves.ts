import fitCurve from 'fit-curve';
import type { Bounds, Paths, XY } from './geometry';

export type Cubic = [XY, XY, XY, XY];
export type FittedStroke = {
  points: XY[]; curves: Cubic[] | null; bounds: Bounds;
  nodes: number; guarded: boolean;
};
export type Shape = {
  strokes: FittedStroke[]; paths: Paths; bounds: Bounds;
  nodeCount: number; sourcePointCount: number;
};
export const FLATTENING_ERROR = 0.03;
const distance = (a: XY, b: XY) => Math.hypot(a.x - b.x, a.y - b.y);
const midpoint = (a: XY, b: XY): XY => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

export function pointBounds(points: XY[]): Bounds {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of points) { minX = Math.min(minX, p.x); minY = Math.min(minY, p.y); maxX = Math.max(maxX, p.x); maxY = Math.max(maxY, p.y); }
  if (!points.length) return { minX: 0, minY: 0, maxX: 0, maxY: 0, width: 0, height: 0 };
  return { minX, minY, maxX, maxY, width: maxX - minX, height: maxY - minY };
}
export function cubicPoint(curve: Cubic, t: number): XY {
  const u = 1 - t, [a, b, c, d] = curve;
  return { x: u ** 3 * a.x + 3 * u * u * t * b.x + 3 * u * t * t * c.x + t ** 3 * d.x,
    y: u ** 3 * a.y + 3 * u * u * t * b.y + 3 * u * t * t * c.y + t ** 3 * d.y };
}
function extrema(a: number, b: number, c: number, d: number): number[] {
  const A = -a + 3 * b - 3 * c + d, B = 2 * (a - 2 * b + c), C = b - a;
  if (Math.abs(A) < 1e-12) return Math.abs(B) < 1e-12 ? [] : [-C / B];
  const discriminant = B * B - 4 * A * C;
  return discriminant < 0 ? [] : [(-B + Math.sqrt(discriminant)) / (2 * A), (-B - Math.sqrt(discriminant)) / (2 * A)];
}
/** Actual curve extrema, rather than the control polygon or a display raster. */
export function cubicBounds(curves: Cubic[]): Bounds {
  return pointBounds(curves.flatMap(curve => {
    const ts = new Set([0, 1, ...extrema(...curve.map(p => p.x) as [number, number, number, number]), ...extrema(...curve.map(p => p.y) as [number, number, number, number])]);
    return [...ts].filter(t => t >= 0 && t <= 1).map(t => cubicPoint(curve, t));
  }));
}
export function segmentDistance(p: XY, a: XY, b: XY): number {
  const length2 = (b.x - a.x) ** 2 + (b.y - a.y) ** 2;
  const t = length2 ? Math.max(0, Math.min(1, ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / length2)) : 0;
  return distance(p, { x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y) });
}
/** Adaptive copies are for diagnostics only. SVG renders the actual cubic commands. */
export function flattenCurves(curves: Cubic[], error = FLATTENING_ERROR): XY[] {
  const output: XY[] = curves.length ? [curves[0]![0]] : [];
  function split(curve: Cubic, depth: number) {
    const [a, b, c, d] = curve;
    if (depth >= 14 || Math.max(segmentDistance(b, a, d), segmentDistance(c, a, d)) <= error) { output.push(d); return; }
    const ab = midpoint(a, b), bc = midpoint(b, c), cd = midpoint(c, d), abc = midpoint(ab, bc), bcd = midpoint(bc, cd), mid = midpoint(abc, bcd);
    split([a, ab, abc, mid], depth + 1); split([mid, bcd, cd, d], depth + 1);
  }
  curves.forEach(curve => split(curve, 0));
  return output;
}
function deviation(from: XY[], to: XY[]): number {
  let max = 0;
  for (const point of from) {
    let nearest = Infinity;
    for (let i = 1; i < to.length; i++) nearest = Math.min(nearest, segmentDistance(point, to[i - 1]!, to[i]!));
    max = Math.max(max, nearest);
  }
  return max;
}
export function fitStroke(points: XY[], tolerance: number, safe: (candidate: XY[]) => boolean): FittedStroke {
  const raw = (guarded = false): FittedStroke => ({ points, curves: null, bounds: pointBounds(points), nodes: points.length, guarded });
  if (tolerance <= 0) return raw();
  const unique = points.filter((p, i) => !i || distance(p, points[i - 1]!) > 1e-8);
  if (unique.length < 3) return { points: unique, curves: null, bounds: pointBounds(unique), nodes: unique.length, guarded: false };
  // The library's error argument is squared. Retry more faithfully if a fit overshoots
  // between source vertices or adds a crossing, retaining the source as a last resort.
  for (let attempt = 0; attempt < 5; attempt++) {
    const error = tolerance / 2 ** attempt;
    const fitted = fitCurve(unique.map(p => [p.x, p.y] as [number, number]), error ** 2)
      .map(curve => curve.map(([x, y]) => ({ x, y })) as Cubic);
    if (!fitted.length || fitted.some(curve => curve.some(p => !Number.isFinite(p.x) || !Number.isFinite(p.y)))) continue;
    // Short fitted spans can interpolate their vertices exactly yet bulge between
    // them. Retain only those spans as straight cubics instead of rejecting the
    // smooth fit of the whole stroke. Every replacement uses original vertices.
    let start = 0;
    const curves = fitted.flatMap(curve => {
      let end = start + 1;
      while (end < unique.length - 1 && distance(unique[end]!, curve[3]) > 1e-8) end++;
      const span = unique.slice(start, end + 1);
      start = end;
      if (deviation(flattenCurves([curve]), span) <= tolerance + FLATTENING_ERROR) return [curve];
      return span.slice(1).map((b, i): Cubic => {
        const a = span[i]!;
        return [a, { x: a.x + (b.x - a.x) / 3, y: a.y + (b.y - a.y) / 3 }, { x: a.x + (b.x - a.x) * 2 / 3, y: a.y + (b.y - a.y) * 2 / 3 }, b];
      });
    });
    const flattened = flattenCurves(curves);
    if (deviation(unique, flattened) > tolerance + FLATTENING_ERROR || deviation(flattened, unique) > tolerance + FLATTENING_ERROR || !safe(flattened)) continue;
    return { curves, points: flattened, bounds: cubicBounds(curves), nodes: curves.length + 1, guarded: false };
  }
  return raw(true);
}
export function shapeFrom(strokes: FittedStroke[], source: Paths): Shape {
  const b = pointBounds(strokes.flatMap(stroke => [{ x: stroke.bounds.minX, y: stroke.bounds.minY }, { x: stroke.bounds.maxX, y: stroke.bounds.maxY }]));
  return { strokes, paths: strokes.map(stroke => stroke.points), bounds: b, nodeCount: strokes.reduce((sum, stroke) => sum + stroke.nodes, 0), sourcePointCount: source.reduce((sum, points) => sum + points.length, 0) };
}
export const curveData = (curves: Cubic[]) => curves.map((c, i) => `${i ? '' : `M${c[0].x},${c[0].y} `}C${c[1].x},${c[1].y} ${c[2].x},${c[2].y} ${c[3].x},${c[3].y}`).join(' ');
