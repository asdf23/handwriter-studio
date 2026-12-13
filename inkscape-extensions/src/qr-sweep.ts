import type { Point } from './qr';

const MAX_CELLS = 250000, MAX_PASSES = 50000, MAX_POINTS = 400000;
const EPSILON = 1e-9;
const distance = (a: Point, b: Point) => Math.hypot(b.x - a.x, b.y - a.y);
const random = (seed: number) => () => {
  seed += 0x6D2B79F5; let t = seed;
  t = Math.imul(t ^ t >>> 15, t | 1); t ^= t + Math.imul(t ^ t >>> 7, t | 61);
  return ((t ^ t >>> 14) >>> 0) / 4294967296;
};
type Rectangle = { x0: number; x1: number; y0: number; y1: number };
type Band = Rectangle & { cells: number[]; remaining: number; major: number; horizontal: boolean; selected: boolean };
type Priority = { band: number; score: number; version: number };

class Priorities {
  private values: Priority[] = [];
  private before(a: Priority, b: Priority) { return a.score > b.score || a.score === b.score && a.band < b.band; }
  push(value: Priority) {
    let i = this.values.length; this.values.push(value);
    while (i) { const parent = (i - 1) >> 1; if (this.before(this.values[parent]!, value)) break; this.values[i] = this.values[parent]!; i = parent; }
    this.values[i] = value;
  }
  pop(): Priority | undefined {
    if (!this.values.length) return;
    const first = this.values[0]!, last = this.values.pop()!;
    if (this.values.length) {
      let i = 0;
      while (i * 2 + 1 < this.values.length) {
        let child = i * 2 + 1;
        if (child + 1 < this.values.length && this.before(this.values[child + 1]!, this.values[child]!)) child++;
        if (this.before(last, this.values[child]!)) break;
        this.values[i] = this.values[child]!; i = child;
      }
      this.values[i] = last;
    }
    return first;
  }
}

/** Rectilinear coverage decomposition of the UNION, independent of QR modules. */
function sweepBands(rings: Point[][], preferVertical: boolean) {
  const xs = [...new Set(rings.flatMap(ring => ring.map(p => p.x)))].sort((a, b) => a - b);
  const ys = [...new Set(rings.flatMap(ring => ring.map(p => p.y)))].sort((a, b) => a - b);
  const width = xs.length - 1, height = ys.length - 1;
  if (width * height > MAX_CELLS) throw new Error('Too many region details. Shorten the URL or use a simpler code.');
  const columns = new Map(xs.map((x, i) => [x, i])), black = new Uint8Array(width * height);
  for (const ring of rings) ring.forEach((a, i) => {
    const b = ring[(i + 1) % ring.length]!;
    if (Math.abs(a.x - b.x) > EPSILON && Math.abs(a.y - b.y) > EPSILON) throw new Error('QR sweep regions must have horizontal and vertical edges.');
  });
  for (let y = 0; y < height; y++) {
    const at = (ys[y]! + ys[y + 1]!) / 2, crossings: number[] = [];
    for (const ring of rings) ring.forEach((a, i) => {
      const b = ring[(i + 1) % ring.length]!;
      if ((a.y > at) !== (b.y > at)) crossings.push(a.x);
    });
    crossings.sort((a, b) => a - b);
    for (let i = 0; i + 1 < crossings.length; i += 2) {
      const from = columns.get(crossings[i]!)!, to = columns.get(crossings[i + 1]!)!;
      black.fill(1, y * width + from, y * width + to);
    }
  }
  const rectangles: Rectangle[] = [];
  // Supply both full top/bottom runs and full-height side runs of rings.
  for (const vertical of [false, true]) {
    const rows = vertical ? width : height, cols = vertical ? height : width;
    let previous = new Map<string, Rectangle>();
    for (let row = 0; row < rows; row++) {
      const current = new Map<string, Rectangle>();
      for (let col = 0; col < cols;) {
        const occupied = (c: number) => black[vertical ? c * width + row : row * width + c];
        if (!occupied(col)) { col++; continue; }
        const from = col; while (col < cols && occupied(col)) col++;
        const key = `${from},${col}`, existing = previous.get(key);
        const rectangle = existing ?? (vertical ? { x0: row, x1: row + 1, y0: from, y1: col } : { x0: from, x1: col, y0: row, y1: row + 1 });
        if (existing) { if (vertical) existing.x1 = row + 1; else existing.y1 = row + 1; }
        else rectangles.push(rectangle);
        current.set(key, rectangle);
      }
      previous = current;
    }
  }
  const unique = new Map(rectangles.map(r => [`${r.x0},${r.x1},${r.y0},${r.y1}`, r]));
  const owners: number[][] = Array.from({ length: black.length }, () => []), areas = new Float64Array(black.length);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) areas[y * width + x] = (xs[x + 1]! - xs[x]!) * (ys[y + 1]! - ys[y]!);
  const bands: Band[] = [...unique.values()].map((r, id) => {
    const cells: number[] = []; let area = 0;
    for (let y = r.y0; y < r.y1; y++) for (let x = r.x0; x < r.x1; x++) {
      const cell = y * width + x; cells.push(cell); owners[cell]!.push(id); area += areas[cell]!;
    }
    const bandWidth = xs[r.x1]! - xs[r.x0]!, bandHeight = ys[r.y1]! - ys[r.y0]!;
    // Give vertical reach a preference, while preserving long horizontal
    // strokes in narrow horizontal corridors. With no preference, keep the
    // original longest-axis routing, including horizontal square fills.
    const verticalReach = bandHeight * (preferVertical ? 2 : 1);
    return { ...r, cells, remaining: area, major: Math.max(bandWidth, verticalReach), horizontal: preferVertical ? bandWidth > verticalReach : bandWidth >= bandHeight, selected: false };
  });
  const queue = new Priorities(), versions = new Uint32Array(bands.length), covered = new Uint8Array(black.length);
  bands.forEach((band, id) => queue.push({ band: id, score: band.remaining * band.major, version: 0 }));
  const selected: number[] = [];
  for (let item = queue.pop(); item; item = queue.pop()) {
    const band = bands[item.band]!;
    if (band.selected || item.version !== versions[item.band] || band.remaining <= EPSILON * EPSILON) continue;
    band.selected = true; selected.push(item.band); const changed = new Set<number>();
    for (const cell of band.cells) {
      if (covered[cell]) continue; covered[cell] = 1;
      for (const owner of owners[cell]!) if (!bands[owner]!.selected) {
        bands[owner]!.remaining = Math.max(0, bands[owner]!.remaining - areas[cell]!); changed.add(owner);
      }
    }
    for (const id of changed) { versions[id] = versions[id]! + 1; queue.push({ band: id, score: bands[id]!.remaining * bands[id]!.major, version: versions[id]! }); }
  }
  const chosen = selected.map(id => bands[id]!), ids = new Map(selected.map((id, i) => [id, i]));
  const adjacency: Map<number, Point>[] = chosen.map(() => new Map());
  const connect = (a: number, b: number) => {
    if (a === b || adjacency[a]!.has(b)) return;
    const left = Math.max(xs[chosen[a]!.x0]!, xs[chosen[b]!.x0]!), right = Math.min(xs[chosen[a]!.x1]!, xs[chosen[b]!.x1]!);
    const top = Math.max(ys[chosen[a]!.y0]!, ys[chosen[b]!.y0]!), bottom = Math.min(ys[chosen[a]!.y1]!, ys[chosen[b]!.y1]!);
    if (right < left - EPSILON || bottom < top - EPSILON || right - left < EPSILON && bottom - top < EPSILON) return;
    const portal = { x: (left + right) / 2, y: (top + bottom) / 2 };
    adjacency[a]!.set(b, portal); adjacency[b]!.set(a, portal);
  };
  const selectedOwners = owners.map(list => list.flatMap(id => ids.has(id) ? [ids.get(id)!] : []));
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const cell = y * width + x; if (!black[cell]) continue;
    const here = selectedOwners[cell]!;
    for (const a of here) for (const b of here) connect(a, b);
    if (x + 1 < width && black[cell + 1]) for (const a of here) for (const b of selectedOwners[cell + 1]!) connect(a, b);
    if (y + 1 < height && black[cell + width]) for (const a of here) for (const b of selectedOwners[cell + width]!) connect(a, b);
  }
  return { bands: chosen, xs, ys, adjacency };
}

/** Long reversals across sweep bands, joined through black ink without pen lifts. */
export function scribbleRegions(rings: Point[][], spacing: number, amplitude: number, seed: number, preferVertical = false): { trails: Point[][]; hatchSegments: number } {
  if (!rings.length) return { trails: [], hatchSegments: 0 };
  const { bands, xs, ys, adjacency } = sweepBands(rings, preferVertical), rng = random(seed);
  let passes = 0, pointCount = 0;
  const paths = bands.map(band => {
    const x0 = xs[band.x0]!, x1 = xs[band.x1]!, y0 = ys[band.y0]!, y1 = ys[band.y1]!;
    const horizontal = band.horizontal, major0 = horizontal ? x0 : y0, major1 = horizontal ? x1 : y1;
    const minor0 = horizontal ? y0 : x0, minor1 = horizontal ? y1 : x1, minor = minor1 - minor0;
    const margin = Math.min(spacing * .04, minor * .02), points: Point[] = [];
    const irregularity = Math.max(0, Math.min(1, amplitude / spacing - .25));
    const padding = Math.min((major1 - major0) * .07, spacing * (.5 + irregularity * .5));
    const end = minor1 - margin - rng() * margin;
    const pitch = spacing;
    let at = minor0 + margin + rng() * Math.min(spacing * .08, minor * .03);
    // One vertex per reversal: each new segment returns directly across the
    // band at a different slope. No perpendicular side-step is inserted.
    for (let i = 0; ; i++) {
      const inset = padding * (.08 + rng() * .92);
      const major = i % 2 ? major1 - inset : major0 + inset;
      points.push(horizontal ? { x: major, y: at } : { x: at, y: major });
      if (i && ++passes > MAX_PASSES) throw new Error('Too many fill passes. Reduce density or use a wider pen.');
      if (at >= end - EPSILON) break;
      const advance = pitch * (.5 + rng() * 1.2);
      // Natural spacing takes priority over closing the final uncovered strip.
      // Keep at least one full stroke, but never add a last pass just for fill.
      if (i && at + advance >= end) break;
      at = Math.min(end, at + advance);
    }
    return points;
  });
  const visited = new Uint8Array(bands.length), trails: Point[][] = [];
  const order = bands.map((_, i) => i).sort((a, b) => bands[b]!.major - bands[a]!.major || ys[bands[a]!.y0]! - ys[bands[b]!.y0]! || xs[bands[a]!.x0]! - xs[bands[b]!.x0]!);
  for (const root of order) {
    if (visited[root]) continue;
    const trail: Point[] = [], stack: { band: number; entry?: Point }[] = [];
    const append = (point: Point) => {
      if (trail.length && distance(trail[trail.length - 1]!, point) < 1e-8) return;
      if (++pointCount > MAX_POINTS) throw new Error('Too many pen strokes. Reduce density or use a wider pen.');
      trail.push(point);
    };
    const enter = (id: number, entry?: Point) => {
      visited[id] = 1; const path = paths[id]!, current = trail[trail.length - 1];
      const reverse = current ? distance(current, path[path.length - 1]!) < distance(current, path[0]!) : rng() > .5;
      for (let i = 0; i < path.length; i++) append(path[reverse ? path.length - 1 - i : i]!);
      stack.push({ band: id, entry });
    };
    enter(root);
    while (stack.length) {
      const current = stack[stack.length - 1]!, at = trail[trail.length - 1]!;
      const next = [...adjacency[current.band]!.entries()].filter(([id]) => !visited[id]).sort(([a, pa], [b, pb]) => bands[b]!.major - bands[a]!.major || distance(at, pa) - distance(at, pb))[0];
      if (next) { append(next[1]); enter(next[0], next[1]); }
      else { stack.pop(); if (current.entry) append(current.entry); }
    }
    if (trail.length > 1) trails.push(trail);
  }
  return { trails, hatchSegments: passes };
}
