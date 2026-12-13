import ClipperLib from 'clipper-lib';
import type { Paths } from './geometry';

/** A glyph is the UNION of positive pen footprints, never a compound XOR path.
 * Build disks and segment rectangles rather than offsetting a self-crossing polygon.
 * This also handles dots, closed loops, retracing and intersections BETWEEN strokes.
 * Work in final integer font units so rounding cannot reintroduce crossing contours.
 */
export function roundPenInk(paths: Paths, thickness: number): Paths {
  if (!Number.isFinite(thickness) || thickness <= 0) throw new Error('Pen thickness must be greater than zero.');
  const radius = thickness / 2;
  const count = Math.max(16, Math.ceil(Math.PI / Math.acos(Math.max(-1, 1 - Math.min(0.25, radius / 8) / radius))));
  const circle = Array.from({ length: count }, (_, i) => ({ x: radius * Math.cos(i * 2 * Math.PI / count), y: radius * Math.sin(i * 2 * Math.PI / count) }));
  const pieces: ClipperLib.Paths = [];
  const points = new Set<string>(), segments = new Set<string>();
  const add = (path: Paths[number]) => {
    const polygon = path.map(p => ({ X: Math.round(p.x), Y: Math.round(p.y) }));
    if (!ClipperLib.Clipper.Orientation(polygon)) polygon.reverse();
    if (Math.abs(ClipperLib.Clipper.Area(polygon)) >= 1) pieces.push(polygon);
  };
  for (const stroke of paths) {
    for (let i = 0; i < stroke.length; i++) {
      const p = stroke[i]!;
      if (![p.x, p.y].every(Number.isFinite) || Math.max(Math.abs(p.x), Math.abs(p.y)) > 1e7) throw new Error('A stroke has invalid coordinates.');
      const key = `${Math.round(p.x)},${Math.round(p.y)}`;
      if (!points.has(key)) { add(circle.map(c => ({ x: p.x + c.x, y: p.y + c.y }))); points.add(key); }
      if (!i) continue;
      const a = stroke[i - 1]!, length = Math.hypot(p.x - a.x, p.y - a.y);
      if (length < 1e-8) continue;
      const previous = `${Math.round(a.x)},${Math.round(a.y)}`, segment = [previous, key].sort().join('/');
      if (segments.has(segment)) continue;
      segments.add(segment);
      const nx = -(p.y - a.y) / length * radius, ny = (p.x - a.x) / length * radius;
      add([{ x: a.x + nx, y: a.y + ny }, { x: p.x + nx, y: p.y + ny }, { x: p.x - nx, y: p.y - ny }, { x: a.x - nx, y: a.y - ny }]);
    }
  }
  if (!pieces.length) throw new Error('This character has no visible ink at this thickness.');
  const clipper = new ClipperLib.Clipper();
  clipper.StrictlySimple = true;
  clipper.AddPaths(pieces, ClipperLib.PolyType.ptSubject, true);
  const result: ClipperLib.Paths = [];
  if (!clipper.Execute(ClipperLib.ClipType.ctUnion, result, ClipperLib.PolyFillType.pftNonZero, ClipperLib.PolyFillType.pftNonZero) || !result.length) throw new Error('Unable to merge this character’s ink.');
  // Clipper returns positive exterior rings and negative holes. Reverse both for
  // TrueType's clockwise exterior convention in its upward-positive coordinates.
  return result.map(ring => ring.toReversed().map(p => ({ x: p.X, y: p.Y })));
}
