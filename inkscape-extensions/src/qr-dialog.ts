import { SVG, Workspace } from './core';
import { generateQR, QR_DEFAULTS, type QROptions, type QRDesign } from './qr';
import { checkQR, insertQR, selectedQR, type ScanResult } from './qr-document';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id)! as T;
const input = (id: string) => $<HTMLInputElement>(`qr-${id}`);
const token = location.hash.slice(1), headers = { 'Content-Type': 'application/json', 'X-Handwriter-Token': token };
const api = async (path: string, data?: unknown) => {
  const response = await fetch(path, { method: data === undefined ? 'GET' : 'POST', headers, ...(data === undefined ? {} : { body: JSON.stringify(data) }) });
  if (!response.ok) throw new Error(await response.text()); return response.json();
};
let workspace: Workspace, candidate: QRDesign | undefined, scan: ScanResult | undefined;
let groupId: string | undefined, insertedKey = '', dirty = false, revision = 0, timer: ReturnType<typeof setTimeout> | undefined;
const key = () => JSON.stringify([options(), $<HTMLSelectElement>('qr-page').value]);
const options = (): QROptions => ({ url: input('url').value, size: Number(input('size').value), pen: Number(input('pen').value), density: Number(input('density').value), irregularity: Number(input('irregularity').value), seed: Number(input('seed').value), preferVertical: input('preferVertical').checked });
function setOptions(value: Partial<QROptions>) {
  const settings = { ...QR_DEFAULTS, ...value };
  for (const name of Object.keys(QR_DEFAULTS) as (keyof QROptions)[]) {
    if (name === 'preferVertical') input(name).checked = settings[name];
    else input(name).value = String(settings[name]);
  }
  outputs();
}
function outputs() { for (const name of ['density', 'irregularity']) $(`qr-${name}-value`).textContent = `${input(name).value}%`; }
function message(text: string, error = false) { $('status').textContent = text; $('status').className = error ? 'error' : ''; }
function saveButtons() { const ready = dirty && insertedKey === key(); $<HTMLButtonElement>('save').disabled = $<HTMLButtonElement>('download').disabled = !ready; }
function changed() {
  outputs(); revision++; candidate = undefined; scan = undefined;
  $<HTMLButtonElement>('qr-insert').disabled = true;
  $('qr-scan').textContent = ''; saveButtons();
  clearTimeout(timer);
  if (input('url').value.trim()) timer = setTimeout(() => { void preview(); }, 400);
  else { $('qr-preview-image').replaceChildren(document.createTextNode('Enter a URL to create a QR code.')); message('Enter a URL.'); }
}
async function preview(): Promise<QRDesign | undefined> {
  clearTimeout(timer); const current = ++revision;
  candidate = undefined; scan = undefined; $<HTMLButtonElement>('qr-insert').disabled = true;
  message('Generating pen paths and checking the preview…');
  try {
    // Yield before the geometry work so the browser can display the progress.
    await new Promise<void>(resolve => setTimeout(resolve, 0));
    if (current !== revision) return;
    const design = generateQR(options());
    const svg = document.createElementNS(SVG, 'svg'); svg.setAttribute('viewBox', `0 0 ${design.options.size} ${design.options.size}`); svg.setAttribute('role', 'img'); svg.setAttribute('aria-label', 'QR code filled with long reversing pen strokes');
    const path = document.createElementNS(SVG, 'path');
    for (const [name, value] of Object.entries({ d: design.path, fill: 'none', stroke: '#000', 'stroke-width': String(design.options.pen), 'stroke-linecap': 'round', 'stroke-linejoin': 'round' })) path.setAttribute(name, value);
    svg.append(path); $('qr-preview-image').replaceChildren(svg);
    $('qr-statistics').textContent = `${design.modules} × ${design.modules} cells · ${design.hatchSegments.toLocaleString()} long passes · ${design.trails.length} pen strokes · ${(design.length / 1000).toFixed(1)} m of drawing`;
    const result = await checkQR(design);
    if (current !== revision) return;
    candidate = design; scan = result;
    $('qr-scan').textContent = result.decoded ? 'Preview scan: readable.' : 'Preview scan: not decoded. You can keep this drawing or add another pass.';
    $('qr-scan').className = result.decoded ? 'good' : 'hint';
    $<HTMLButtonElement>('qr-insert').disabled = false;
    message('Preview ready. Add the paths, then save to Inkscape.');
    saveButtons(); return design;
  } catch (error) {
    if (current === revision) { $('qr-scan').textContent = ''; message(error instanceof Error ? error.message : String(error), true); }
  }
}
function insert() {
  if (!candidate) throw new Error('Generate the preview first.');
  const group = insertQR(workspace, candidate, $<HTMLSelectElement>('qr-page').value, groupId);
  groupId = group.id; dirty = true; insertedKey = key();
  $<HTMLButtonElement>('qr-insert').textContent = 'Update paths in document'; saveButtons();
  message('Paths are ready. Save to apply them in Inkscape.'); return group;
}
declare global {
  interface Window { handwriterQR: { workspace: Workspace; preview: typeof preview; insert: typeof insert; insertQR: typeof insertQR; setOptions: typeof setOptions; generateQR: typeof generateQR; checkQR: typeof checkQR; design: () => QRDesign | undefined; scan: () => ScanResult | undefined } }
}
async function start() {
  const initial = await api('/api/document');
  workspace = await new Workspace($<HTMLIFrameElement>('renderer'), initial.svg, initial.selected).mount();
  window.handwriterQR = { workspace, preview, insert, insertQR, setOptions, generateQR, checkQR, design: () => candidate, scan: () => scan };
  $('document-name').textContent = initial.name;
  const pages = $<HTMLSelectElement>('qr-page');
  for (const page of workspace.pages()) pages.add(new Option(page.label, page.id));
  const previous = selectedQR(workspace);
  if (previous) {
    setOptions(previous.data.options); groupId = previous.group.id;
    const page = workspace.pages().find(p => workspace.onPage(previous.group, p)); if (page) pages.value = page.id;
    $<HTMLButtonElement>('qr-insert').textContent = 'Update paths in document';
  } else setOptions(QR_DEFAULTS);
  for (const name of Object.keys(QR_DEFAULTS)) input(name).oninput = changed;
  pages.onchange = () => { saveButtons(); };
  $('qr-preview').onclick = () => { void preview(); };
  $('qr-insert').onclick = () => { try { insert(); } catch (error) { message(error instanceof Error ? error.message : String(error), true); } };
  $('qr-redraw').onclick = () => { input('seed').value = String(crypto.getRandomValues(new Uint32Array(1))[0]); changed(); };
  $('cancel').onclick = () => { void api('/api/cancel', {}).then(() => { dirty = false; document.body.innerHTML = '<main><h1>Dialog closed.</h1><p>No changes were applied. Return to Inkscape.</p></main>'; window.close(); }).catch(error => message(String(error), true)); };
  $('save').onclick = async () => {
    if (!dirty || insertedKey !== key()) return message('Add or update the paths before saving.', true);
    $<HTMLButtonElement>('save').disabled = true;
    try { await api('/api/save', { svg: workspace.serialize() }); dirty = false; document.body.innerHTML = '<main><h1>Saved to Inkscape.</h1><p>You can close this tab and return to your document.</p></main>'; window.close(); }
    catch (error) { message(String(error), true); saveButtons(); }
  };
  $('download').onclick = () => {
    if (!dirty || insertedKey !== key()) return;
    const url = URL.createObjectURL(new Blob([workspace.serialize()], { type: 'image/svg+xml' })), a = document.createElement('a');
    a.href = url; a.download = 'handwriter-qr.svg'; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  setInterval(() => { void api('/api/heartbeat', {}).catch(() => {}); }, 5000);
  window.addEventListener('pagehide', () => { navigator.sendBeacon(`/api/close?token=${encodeURIComponent(token)}`, new Blob(['{}'], { type: 'application/json' })); });
  window.addEventListener('beforeunload', event => { if (dirty) { event.preventDefault(); event.returnValue = ''; } });
  $<HTMLButtonElement>('qr-preview').disabled = false; message('Enter a URL, or select an existing Handwriter QR code before opening this tool to edit it.');
  if (previous) void preview();
}
start().catch(error => message(String(error), true));
