import jsQR from 'jsqr';
import { HW, INK, SVG, Workspace } from './core';
import { coordinate, type QRDesign, type QROptions } from './qr';

export type ScanResult = { decoded: boolean; passes: number; attempts: number };
export type QRMetadata = { format: 'handwriter-qr'; version: 1; algorithm: 'crosshatch-1' | 'scribble-2' | 'long-sweep-3' | 'zigzag-4'; quietZone: 4; errorCorrection: 'H'; modules: number; options: QROptions };

/** Rasterize the actual pen trajectories. No ideal QR squares enter this test. */
export async function checkQR(design: QRDesign): Promise<ScanResult> {
  let passes = 0;
  // Sample several camera distances, keeping an integral number of pixels per
  // module. Fine white hatch gaps should resolve naturally as viewing changes.
  for (const size of [4, 8, 16].map(pixels => Math.min(1600, (design.modules + 8) * pixels))) {
    await new Promise<void>(resolve => setTimeout(resolve, 0));
    const canvas = document.createElement('canvas'); canvas.width = canvas.height = size;
    const context = canvas.getContext('2d', { willReadFrequently: true })!;
    context.fillStyle = '#fff'; context.fillRect(0, 0, size, size);
    context.scale(size / design.options.size, size / design.options.size);
    context.lineWidth = design.options.pen; context.lineCap = context.lineJoin = 'round'; context.strokeStyle = '#000';
    context.stroke(new Path2D(design.path));
    const result = jsQR(context.getImageData(0, 0, size, size).data, size, size, { inversionAttempts: 'dontInvert' });
    if (result?.data === design.options.url) passes++;
  }
  return { decoded: passes > 0, passes, attempts: 3 };
}

export function selectedQR(workspace: Workspace): { group: SVGGElement; data: QRMetadata } | undefined {
  const found = new Map<string, SVGGElement>();
  for (const id of workspace.selected) {
    let element: Element | null = workspace.el(id);
    while (element && element !== workspace.svg) {
      if (element.localName === 'g' && element.getAttributeNS(HW, 'role') === 'hand-drawn-qr') { found.set(element.id, element as SVGGElement); break; }
      element = element.parentElement;
    }
  }
  if (found.size !== 1) return;
  const group = [...found.values()][0]!, metadata = group.getElementsByTagNameNS(HW, 'qr')[0];
  if (!metadata) return;
  try {
    const data = JSON.parse(metadata.textContent || '') as QRMetadata;
    if (data.format === 'handwriter-qr' && data.version === 1 && data.options) return { group, data };
  } catch { /* An unrelated or older metadata section does not alter the document. */ }
}

/** Local path coordinates are millimetres; compensate the SVG's native units. */
export function insertQR(workspace: Workspace, design: QRDesign, pageId: string, replaceId?: string): SVGGElement {
  const page = workspace.pages().find(p => p.id === pageId);
  if (!page) throw new Error('Choose a page for the QR code.');
  const screen = workspace.svg.getScreenCTM();
  if (!screen) throw new Error('Cannot measure the document scale.');
  const scaleX = Math.hypot(screen.a, screen.b), scaleY = Math.hypot(screen.c, screen.d);
  if (!(scaleX > 0 && scaleY > 0) || Math.abs(screen.a * screen.c + screen.b * screen.d) > scaleX * scaleY * 1e-6) throw new Error('The document has skewed or collapsed coordinates. Use an ordinary SVG page for the QR code.');
  const sx = (96 / 25.4) / scaleX, sy = (96 / 25.4) / scaleY;
  const width = design.options.size * sx, height = design.options.size * sy;
  if (width > page.width + 1e-6 || height > page.height + 1e-6) throw new Error('The QR code and its blank border do not fit this page. Reduce the physical size or choose a larger page.');
  let group = replaceId ? workspace.el<SVGGElement>(replaceId) : undefined;
  if (group && group.getAttributeNS(HW, 'role') !== 'hand-drawn-qr') throw new Error('The selected object is not a generated QR code.');
  let center = new DOMPoint(page.x + page.width / 2, page.y + page.height / 2);
  if (group && workspace.onPage(group, page)) {
    const previous = group.getElementsByTagNameNS(HW, 'qr')[0];
    if (previous) {
      const data = JSON.parse(previous.textContent || '') as QRMetadata;
      center = new DOMPoint(data.options.size / 2, data.options.size / 2).matrixTransform(workspace.matrix(group));
    }
  }
  const parent = group?.parentElement as unknown as SVGGraphicsElement || workspace.svg;
  const placement = new DOMMatrix([sx, 0, 0, sy, center.x - width / 2, center.y - height / 2]);
  const matrix = workspace.matrix(parent).inverse().multiply(placement);
  const metadata: QRMetadata = { format: 'handwriter-qr', version: 1, algorithm: 'zigzag-4', quietZone: 4, errorCorrection: 'H', modules: design.modules, options: { ...design.options } };
  const section = workspace.create('metadata'), content = workspace.create('hw:qr', {}, HW);
  content.textContent = JSON.stringify(metadata); section.append(content);
  const path = workspace.create('path', {
    id: `hw-qr-path-${crypto.randomUUID()}`, d: design.path,
    style: `fill:none;stroke:#000;stroke-width:${coordinate(design.options.pen)};stroke-linecap:round;stroke-linejoin:round`,
  });
  if (!group) group = workspace.create<SVGGElement>('g', { id: `hw-qr-${crypto.randomUUID()}` }, SVG);
  group.setAttributeNS(HW, 'hw:role', 'hand-drawn-qr');
  group.setAttributeNS(INK, 'inkscape:label', 'Hand-drawn QR Code');
  group.setAttribute('transform', `matrix(${[matrix.a, matrix.b, matrix.c, matrix.d, matrix.e, matrix.f].map(coordinate).join(' ')})`);
  group.replaceChildren(section, path);
  if (!group.parentElement) workspace.svg.append(group);
  return group;
}
