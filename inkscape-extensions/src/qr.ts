import qrcode from 'qrcode-generator';
import ClipperLib from 'clipper-lib';
import { scribbleRegions } from './qr-sweep';
export { scribbleRegions as hatchRegions } from './qr-sweep';

export type Point = { x: number; y: number };
export type QROptions = { url: string; size: number; pen: number; density: number; irregularity: number; seed: number; preferVertical: boolean };
export type QRDesign = {
  options: QROptions; modules: number; moduleSize: number; grid: boolean[][];
  trails: Point[][]; path: string; length: number; hatchSegments: number;
};
export const QR_DEFAULTS: QROptions = { url: '', size: 50, pen: .3, density: 85, irregularity: 35, seed: 72417, preferVertical: false };
const SCALE = 100000;
export const coordinate = (n: number) => String(Math.round(n * 1e6) / 1e6);
const distance = (a: Point, b: Point) => Math.hypot(b.x - a.x, b.y - a.y);

export function normalizeURL(value: string): string {
  const input = value.trim();
  if (!input) throw new Error('Enter the URL to encode.');
  let url: URL;
  try { url = new URL(/^[a-z][a-z\d+.-]*:/i.test(input) ? input : `https://${input}`); }
  catch { throw new Error('Enter a valid http:// or https:// URL.'); }
  if (!['http:', 'https:'].includes(url.protocol) || !url.hostname) throw new Error('Use an http:// or https:// URL.');
  if (url.href.length > 2000) throw new Error('Use a shorter URL (at most 2,000 characters).');
  return url.href;
}

function checkedOptions(options: QROptions): QROptions {
  const result = { ...options, url: normalizeURL(options.url), preferVertical: options.preferVertical ?? false };
  if (typeof result.preferVertical !== 'boolean') throw new Error('The vertical line preference must be a checkbox value.');
  for (const [key, min, max] of [['size', 10, 500], ['pen', .05, 5], ['density', 20, 160], ['irregularity', 0, 100], ['seed', 0, 4294967295]] as const) {
    if (!Number.isFinite(result[key]) || result[key] < min || result[key] > max) throw new Error(`${key === 'pen' ? 'Pen width' : key.charAt(0).toUpperCase() + key.slice(1)} must be between ${min} and ${max}.`);
  }
  if (!Number.isInteger(result.seed)) throw new Error('The variation seed must be a whole number.');
  return result;
}

/** Union cells first, then inset the union by the complete pen footprint. */
function contours(grid: boolean[][], module: number, inset: number): Point[][] {
  const cells: ClipperLib.Paths = [];
  grid.forEach((row, y) => row.forEach((dark, x) => {
    if (!dark) return;
    const left = Math.round((x + 4) * module * SCALE), top = Math.round((y + 4) * module * SCALE);
    const right = Math.round((x + 5) * module * SCALE), bottom = Math.round((y + 5) * module * SCALE);
    cells.push([{ X: left, Y: top }, { X: right, Y: top }, { X: right, Y: bottom }, { X: left, Y: bottom }]);
  }));
  const clipper = new ClipperLib.Clipper(); clipper.StrictlySimple = true;
  clipper.AddPaths(cells, ClipperLib.PolyType.ptSubject, true);
  const union: ClipperLib.Paths = [];
  if (!clipper.Execute(ClipperLib.ClipType.ctUnion, union, ClipperLib.PolyFillType.pftNonZero, ClipperLib.PolyFillType.pftNonZero)) throw new Error('Unable to merge the QR cells.');
  const offset = new ClipperLib.ClipperOffset(2, .01 * SCALE);
  offset.AddPaths(union, ClipperLib.JoinType.jtMiter, ClipperLib.EndType.etClosedPolygon);
  const safe: ClipperLib.Paths = []; offset.Execute(safe, -inset * SCALE);
  if (!safe.length) throw new Error('The pen is too wide for this code. Increase the size or use a narrower pen.');
  return safe.map(ring => ring.map(p => ({ x: p.X / SCALE, y: p.Y / SCALE })));
}

export function generateQR(input: QROptions): QRDesign {
  const options = checkedOptions(input);
  qrcode.stringToBytes = value => Array.from(new TextEncoder().encode(value));
  let code: ReturnType<typeof qrcode>;
  try { code = qrcode(0, 'H'); code.addData(options.url, 'Byte'); code.make(); }
  catch { throw new Error('This URL is too long for a QR code. Use a shorter link.'); }
  const modules = code.getModuleCount(), moduleSize = options.size / (modules + 8);
  if (options.pen > moduleSize * .65) throw new Error(`The pen is too wide for ${modules} cells at this size. Increase the QR size to at least ${Math.ceil(options.pen / .65 * (modules + 8))} mm, or use a narrower pen.`);
  const grid = Array.from({ length: modules }, (_, y) => Array.from({ length: modules }, (_, x) => code.isDark(y, x)));
  const spacing = options.pen / (options.density / 100) * .8;
  const amplitude = spacing * (.25 + options.irregularity / 100);
  const rings = contours(grid, moduleSize, options.pen / 2 + moduleSize * .003);
  const { trails, hatchSegments } = scribbleRegions(rings, spacing, amplitude, options.seed, options.preferVertical);
  const path = trails.map(points => points.map((p, i) => `${i ? 'L' : 'M'}${coordinate(p.x)},${coordinate(p.y)}`).join(' ')).join(' ');
  const length = trails.reduce((sum, points) => sum + points.slice(1).reduce((n, p, i) => n + distance(points[i]!, p), 0), 0);
  return { options, modules, moduleSize, grid, trails, path, length, hatchSegments };
}
