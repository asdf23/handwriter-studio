import { bounds, pathLength, type Paths, type XY } from './geometry';

/** Historical forward / translated-reverse prototype, retained for reference.
 * Font export now uses the user-requested round-pen union in ink.ts instead.
 * These contours remain separate from source trajectories and plotting paths.
 */
export function twoPathContours(paths: Paths, angle: number, depth: number): { contours: Paths; errors: string[] } {
  if (!Number.isFinite(angle) || !Number.isFinite(depth) || depth <= 0) return { contours: [], errors: ['Depth must be greater than zero to create a visible outline.'] };
  const dx = depth * Math.cos(angle * Math.PI / 180), dy = depth * Math.sin(angle * Math.PI / 180);
  const contours: Paths = [], errors: string[] = [];
  paths.forEach((stroke, i) => {
    if (pathLength(stroke) < 0.01) { errors.push(`Stroke ${i + 1} is a dot. The two-path method needs an explicit dot construction.`); return; }
    const reverse = stroke.toReversed().map(p => ({ x: p.x + dx, y: p.y + dy }));
    const contour = [...stroke.map(p => ({ ...p })), ...reverse];
    const area = Math.abs(contour.reduce((sum, p, j) => { const q: XY = contour[(j + 1) % contour.length]!; return sum + p.x * q.y - q.x * p.y; }, 0)) / 2;
    if (area < 0.001 || bounds([contour]).width < 0.001) errors.push(`Stroke ${i + 1} has no visible area at this angle. Closed loops and parallel offsets need further outline handling.`);
    else contours.push([...contour, { ...contour[0]! }]);
  });
  return { contours, errors };
}
