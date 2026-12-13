import type { CharacterGroup, Point, Sample, Stroke, Validation, ValidatorSettings, Paper } from './types';
import { buildMeanModel, introducesCrossing } from './averaging';

export const VALIDATOR_VERSION = 'construction-2';
export const defaultSettings: ValidatorSettings = {
  boundaryTolerance: 5, tinyLength: 6, shapeDistance: 0.28, directionCosine: 0.25,
  resampleCount: 40, minLengthRatio: 0.35, maxLengthRatio: 2.8, placementDistance: 0.18,
};
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const length = (p: Point[]) => p.slice(1).reduce((sum, q, i) => sum + distance(p[i]!, q), 0);

// Comparison copies only: original points, pressure, and timing never change.
function resample(points: Point[], count: number): Point[] {
  const total = length(points);
  if (total < 0.0001) return Array.from({ length: count }, () => ({ ...points[0]! }));
  const result: Point[] = [{ ...points[0]! }];
  let segment = 1, before = 0;
  for (let i = 1; i < count; i++) {
    const target = total * i / (count - 1);
    while (segment < points.length - 1 && before + distance(points[segment - 1]!, points[segment]!) < target) {
      before += distance(points[segment - 1]!, points[segment]!); segment++;
    }
    const a = points[segment - 1]!, b = points[segment]!;
    const fraction = Math.min(1, (target - before) / Math.max(0.0001, distance(a, b)));
    result.push({ ...a, x: a.x + (b.x - a.x) * fraction, y: a.y + (b.y - a.y) * fraction });
  }
  return result;
}

export interface ConstructionValidator {
  version: string;
  stroke(stroke: Stroke, reference: Stroke | undefined, paper: Paper, settings: ValidatorSettings): string | null;
  sample(sample: Sample, reference: Sample | undefined, paper: Paper, settings: ValidatorSettings): string | null;
  group?(group: CharacterGroup, paper: Paper, settings: ValidatorSettings): string | null;
}

export const constructionValidator: ConstructionValidator = {
  version: VALIDATOR_VERSION,
  stroke(stroke, reference, paper, settings) {
    const t = settings.boundaryTolerance;
    if (stroke.points.some(p => p.x < -t || p.y < -t || p.x > paper.cellWidth + t || p.y > paper.cellHeight + t)) return 'boundary';
    if (!reference) return null;
    const actualLength = length(stroke.points), refLength = length(reference.points);
    if (actualLength < settings.tinyLength || refLength < settings.tinyLength) {
      if (actualLength >= settings.tinyLength * 2 || refLength >= settings.tinyLength * 2) return 'shape';
      return null;
    }
    if (actualLength / refLength < settings.minLengthRatio || actualLength / refLength > settings.maxLengthRatio) return 'shape';
    const a = resample(stroke.points, settings.resampleCount), b = resample(reference.points, settings.resampleCount);
    // Translation only, using one cell coordinate system. No independent axis scaling or rotation.
    const center = (ps: Point[]) => ({ x: ps.reduce((n,p) => n+p.x,0)/ps.length, y: ps.reduce((n,p) => n+p.y,0)/ps.length });
    const ca = center(a), cb = center(b);
    const diagonal = Math.hypot(paper.cellWidth, paper.cellHeight);
    const trajectory = (reverse: boolean) => a.reduce((n,p,i) => {
      const q = b[reverse ? b.length-1-i : i]!;
      return n + Math.hypot(p.x-ca.x-q.x+cb.x, p.y-ca.y-q.y+cb.y);
    },0) / a.length / diagonal;
    const forward = trajectory(false), reversed = trajectory(true);
    // Ordered trajectories detect clockwise/counterclockwise loops as well as open strokes.
    if (reversed + 0.025 < forward && reversed < forward * 0.72) return 'direction';
    const da = { x: a.at(-1)!.x-a[0]!.x, y: a.at(-1)!.y-a[0]!.y };
    const db = { x: b.at(-1)!.x-b[0]!.x, y: b.at(-1)!.y-b[0]!.y };
    const na = Math.hypot(da.x,da.y), nb = Math.hypot(db.x,db.y);
    if (na > settings.tinyLength && nb > settings.tinyLength && (da.x*db.x+da.y*db.y)/(na*nb) < settings.directionCosine) return 'direction';
    if (forward > settings.shapeDistance) return 'shape';
    return null;
  },
  sample(sample, reference, paper, settings) {
    if (!sample.strokes.length) return 'empty';
    if (reference && sample.strokes.length !== reference.strokes.length) return sample.strokes.length < reference.strokes.length ? 'missing' : 'extra';
    for (let i = 0; i < sample.strokes.length; i++) {
      const reason = this.stroke(sample.strokes[i]!, reference?.strokes[i], paper, settings);
      if (reason) return reason;
    }
    // Relative placement distinguishes stroke roles (e.g. a dot over a stem versus beside it).
    if (reference && sample.strokes.length > 1) {
      const origin = sample.strokes[0]!.points[0]!, refOrigin = reference.strokes[0]!.points[0]!;
      for (let i=1; i<sample.strokes.length; i++) {
        const p=sample.strokes[i]!.points[0]!, q=reference.strokes[i]!.points[0]!;
        if (Math.hypot(p.x-origin.x-q.x+refOrigin.x, p.y-origin.y-q.y+refOrigin.y) > Math.hypot(paper.cellWidth,paper.cellHeight)*(settings.placementDistance??settings.shapeDistance)) return 'placement';
      }
    }
    return null;
  },
  group(group, paper) {
    const model = buildMeanModel(group.samples.map(sample => sample.strokes.map(stroke => stroke.points)), paper);
    return introducesCrossing(model) ? 'averaging-crossing' : null;
  },
};

const reasons: Record<string, string> = {
  boundary: 'This stroke goes outside its writing area.', direction: 'This stroke goes a different way.',
  shape: 'This stroke follows a different path.', missing: 'This sample has fewer strokes.',
  extra: 'This sample has an extra stroke.', empty: 'Write the character before finishing.',
  placement: 'The strokes are arranged differently from your reference.',
  'averaging-crossing': 'Averaging these five samples introduces a new crossing. Try this sample again, or reset all five if it persists.',
};
export function validationMessage(code: string): string { return reasons[code] ?? code; }
export function validationResult(code: string | null, settings: ValidatorSettings, version: string): Validation {
  return { version, settings: { ...settings }, passed: code === null, code, reason: code ? validationMessage(code) : null, checkedAt: new Date().toISOString() };
}
