import { Handwriting, type HandwritingFile } from '../../character-modder/src/core/handwriting';

export const SVG = 'http://www.w3.org/2000/svg';
export const INK = 'http://www.inkscape.org/namespaces/inkscape';
export const SOD = 'http://sodipodi.sourceforge.net/DTD/sodipodi-0.dtd';
export const XLINK = 'http://www.w3.org/1999/xlink';
export const HW = 'https://handwriter.app/ns/1';
const XML = 'http://www.w3.org/XML/1998/namespace';
export type FlowGroup = { id: string; number: number; text: string; paths: string[]; family: string; size: number; texts: Record<string, string>; helpers: Record<string, string>; overflow: string; ranges: [number, number][] };
type DocumentState = { version: 1; groups: FlowGroup[] };
type Placement = { character: string; x: number; y: number; angle: number; size: number; seed: number; color: string; alpha: number };
type Conversion = { version: 1; fontId: string; processingVersion: string; seed: number; variation: boolean; original: string; layout: Placement[] };
export type Page = { id: string; label: string; x: number; y: number; width: number; height: number };
export type TextFix = 'remove-text-outline' | 'match-handwriting-font';
const styleKeys = ['font-family', 'font-size', 'font-style', 'font-weight', 'font-stretch', 'font-variant', 'font-feature-settings', 'font-kerning', 'letter-spacing', 'word-spacing', 'fill', 'fill-opacity', 'stroke', 'stroke-width', 'opacity', 'text-anchor', 'dominant-baseline', 'baseline-shift', 'direction', 'writing-mode', 'white-space'];
const id = (prefix: string) => `hw-${prefix}-${crypto.randomUUID()}`;
const finite = (n: number) => { if (!Number.isFinite(n)) throw new Error('Invalid geometry.'); return n; };
const num = (n: number) => String(Math.round(finite(n) * 1e8) / 1e8);
const matrixString = (m: DOMMatrix) => `matrix(${[m.a,m.b,m.c,m.d,m.e,m.f].map(num).join(' ')})`;
const matrixValues = (m: DOMMatrix) => [m.a,m.b,m.c,m.d,m.e,m.f];
const href = (e: Element) => e.getAttribute('href') ?? e.getAttributeNS(XLINK, 'href') ?? '';
const familyName = (s: string) => s.split(',')[0]!.trim().replace(/^['"]|['"]$/g, '');
const seedFor = (text: string) => { let h = 2166136261; for (const c of text) { h ^= c.codePointAt(0)!; h = Math.imul(h, 16777619); } return h >>> 0; };

/** Mounted in a sandboxed, network-disabled iframe: SVG scripts never execute. */
export class Workspace {
  svg!: SVGSVGElement;
  state!: DocumentState;
  handwriting?: Handwriting;
  frame: HTMLIFrameElement;
  selected: string[];
  private sourceXML: string;
  private fontFace?: FontFace;
  constructor(frame: HTMLIFrameElement, xml: string, selected: string[] = []) { this.frame = frame; this.sourceXML = xml; this.selected = selected; }
  async mount() {
    if (!this.frame.contentDocument?.body) {
      await new Promise<void>(resolve => { this.frame.onload = () => resolve(); this.frame.srcdoc = '<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; img-src data: blob:; font-src data: blob:"><style>body{margin:0}svg{overflow:visible}</style><body></body>'; });
    }
    const parsed = new DOMParser().parseFromString(this.sourceXML, 'image/svg+xml');
    if (parsed.querySelector('parsererror') || parsed.documentElement.localName !== 'svg') throw new Error('The current document is not a valid SVG.');
    this.svg = this.frame.contentDocument!.importNode(parsed.documentElement, true) as unknown as SVGSVGElement;
    this.svg.setAttributeNS('http://www.w3.org/2000/xmlns/', 'xmlns:hw', HW);
    this.frame.contentDocument!.body.replaceChildren(this.svg);
    this.svg.querySelectorAll('text,path').forEach(e => { if (!e.id) e.id = id(e.localName); });
    const meta = this.svg.getElementsByTagNameNS(HW, 'document')[0];
    this.state = meta ? JSON.parse(meta.textContent || '{}') : { version: 1, groups: [] };
    if (this.state.version !== 1 || !Array.isArray(this.state.groups)) throw new Error('Unsupported Handwriter document metadata.');
    const ids = [...this.svg.querySelectorAll('[id]')].map(e => e.id);
    if (new Set(ids).size !== ids.length) throw new Error('This document contains duplicate object identifiers. Resolve them before using Handwriter.');
    await this.frame.contentDocument!.fonts.ready;
    return this;
  }
  el<T extends Element = Element>(objectId: string): T { const e = this.svg.getElementById(objectId); if (!e) throw new Error(`Object “${objectId}” is missing. Reopen the dialog after editing the document.`); return e as T; }
  create<T extends Element = Element>(tag: string, attrs: Record<string, string> = {}, ns = SVG): T { const e = this.svg.ownerDocument.createElementNS(ns, tag); Object.entries(attrs).forEach(([k, v]) => e.setAttribute(k, v)); return e as T; }
  css(e: Element) { return this.frame.contentWindow!.getComputedStyle(e); }
  matrix(e: SVGGraphicsElement): DOMMatrix {
    // Firefox's getCTM() omits the outer SVG's viewBox scale on the root,
    // while including it on descendants. Compare both in screen coordinates.
    const root = this.svg.getScreenCTM(), m = e.getScreenCTM();
    if (!root || !m) throw new Error('Cannot measure a hidden or detached object.');
    // Use double precision when cancelling the offscreen iframe's translation.
    return new DOMMatrix(matrixValues(root)).inverse().multiply(new DOMMatrix(matrixValues(m)));
  }
  bounds(e: SVGGraphicsElement) { const b = e.getBBox(), m = this.matrix(e); const ps = [[b.x,b.y],[b.x+b.width,b.y],[b.x,b.y+b.height],[b.x+b.width,b.y+b.height]].map(([x,y]) => new DOMPoint(x,y).matrixTransform(m)); return { x: Math.min(...ps.map(p=>p.x)), y: Math.min(...ps.map(p=>p.y)), right: Math.max(...ps.map(p=>p.x)), bottom: Math.max(...ps.map(p=>p.y)) }; }
  pages(): Page[] {
    const nodes = [...this.svg.getElementsByTagNameNS(INK, 'page')];
    if (nodes.length) return nodes.map((p, i) => { if (!p.id) p.id = id('page'); return { id: p.id, label: p.getAttributeNS(INK, 'label') || p.getAttribute('label') || `Page ${i+1}`, ...Object.fromEntries(['x','y','width','height'].map(k => [k, finite(Number(p.getAttribute(k) || 0))])) } as Page; });
    const b = this.svg.viewBox.baseVal;
    return [{ id: 'single-page', label: 'Page 1', x: b.x, y: b.y, width: b.width || this.svg.width.baseVal.value, height: b.height || this.svg.height.baseVal.value }];
  }
  onPage(e: SVGGraphicsElement, page: Page) { const b = this.bounds(e); return b.right >= page.x && b.x <= page.x + page.width && b.bottom >= page.y && b.y <= page.y + page.height; }
  private metadata(): Element { let m = [...this.svg.children].find(e => e.localName === 'metadata'); if (!m) { m = this.create('metadata'); this.svg.prepend(m); } return m; }
  sync() { let m = this.svg.getElementsByTagNameNS(HW, 'document')[0]; if (!m) { m = this.create('hw:document', {}, HW); this.metadata().append(m); } m.textContent = JSON.stringify(this.state); }
  serialize() { this.sync(); return new XMLSerializer().serializeToString(this.svg); }
  async transaction<T>(operation: () => Promise<T> | T): Promise<T> {
    this.sync();
    const before = this.svg.cloneNode(true) as SVGSVGElement, state = structuredClone(this.state);
    try { return await operation(); } catch (error) { this.svg.replaceWith(before); this.svg = before; this.state = state; throw error; }
  }
  async loadHandwriting(value: unknown) {
    const h = await Handwriting.load(value);
    const face = new FontFace(h.file.font.family, `url(data:font/ttf;base64,${h.file.font.ttf})`);
    await face.load();
    if (this.fontFace) this.frame.contentDocument!.fonts.delete(this.fontFace);
    this.frame.contentDocument!.fonts.add(face); this.fontFace = face; this.handwriting = h;
    await this.frame.contentDocument!.fonts.ready;
    return h;
  }
  newGroup(): FlowGroup {
    const paths = this.selected.map(s => this.el(s)).filter(e => e.localName === 'path' && !e.closest('defs'));
    if (!paths.length) throw new Error('Select one or more paths in Inkscape, then reopen Path Flow.');
    for (const p of paths) if (p.getAttributeNS(HW, 'group')) throw new Error(`“${p.id}” already belongs to a Handwriter group.`);
    const g: FlowGroup = { id: id('group'), number: Math.max(0,...this.state.groups.map(g=>g.number))+1, text: '', paths: paths.map(p=>p.id), family: this.handwriting?.file.font.family || 'sans-serif', size: 12, texts: {}, helpers: {}, overflow: '', ranges: [] };
    paths.forEach(p => p.setAttributeNS(HW, 'hw:group', g.id));
    this.state.groups.push(g); this.sync(); return g;
  }
  arrange(g: FlowGroup) { g.paths.sort((a,b) => { const x=this.bounds(this.el(a)), y=this.bounds(this.el(b)); return Math.abs(x.y-y.y)>0.5 ? x.y-y.y : x.x-y.x; }); }
  private associated(g: FlowGroup, pathId: string): SVGTextElement | undefined {
    const ids = new Set([pathId, g.helpers[pathId]].filter(Boolean));
    const candidates = [...this.svg.querySelectorAll('text')].filter(t => [...t.querySelectorAll('textPath')].some(p => ids.has(href(p).slice(1))));
    if (g.texts[pathId]) { const e = this.el<SVGTextElement>(g.texts[pathId]!); if (e.localName !== 'text') throw new Error(`“${pathId}” was converted to strokes. Use the original page for text layout.`); if (!candidates.includes(e)) candidates.push(e); }
    if (candidates.length>1) throw new Error(`“${pathId}” has multiple associated text objects. Resolve the ambiguous association in Inkscape.`);
    const text = candidates[0];
    if (text && (text.querySelector('tspan') || text.querySelectorAll('textPath').length !== 1)) throw new Error(`“${text.id}” has mixed formatting. Use one uniformly styled textPath per flow path.`);
    if(text && ['method','side'].some(k=>{const v=text.querySelector('textPath')!.getAttribute(k);return v && v!==({method:'align',side:'left'} as Record<string,string>)[k];}))throw new Error('Stretched or reversed text paths are unsupported.');
    return text;
  }
  private flowPath(pathId: string): SVGPathElement {
    const path = this.el<SVGPathElement>(pathId);
    if (path.localName !== 'path' || !path.getTotalLength) throw new Error(`“${pathId}” is not a path.`);
    if ((path.getAttribute('d')?.match(/[mM]/g) || []).length !== 1) throw new Error(`“${pathId}” must have one continuous subpath.`);
    if (!(path.getTotalLength()>0)) throw new Error(`“${pathId}” has zero length.`);
    return path;
  }
  /** Measure in the path parent's units without replacing the live SVG path. */
  private flowLength(path: SVGPathElement): number {
    const length = path.getTotalLength(), matrix = this.matrix(path.parentElement as unknown as SVGGraphicsElement).inverse().multiply(this.matrix(path));
    const at = (s: number) => { const p=path.getPointAtLength(s); return new DOMPoint(p.x,p.y).matrixTransform(matrix); };
    const points = [at(0)];
    const split = (a: number,b: number,depth: number) => {
      const p=at(a),q=at(b),mid=at((a+b)/2),u=at((3*a+b)/4),v=at((a+3*b)/4);
      const chord=Math.hypot(q.x-p.x,q.y-p.y), polygon=[p,u,mid,v,q].slice(1).reduce((sum,cur,i)=>{ const prev=[p,u,mid,v][i]!; return sum+Math.hypot(cur.x-prev.x,cur.y-prev.y); },0);
      if(depth<16 && (polygon-chord>0.0005 || b-a>length/32)) { split(a,(a+b)/2,depth+1); split((a+b)/2,b,depth+1); } else points.push(q);
    };
    split(0,length,0);
    return points.slice(1).reduce((sum,p,i)=>sum+Math.hypot(p.x-points[i]!.x,p.y-points[i]!.y),0);
  }
  private retireBaseline(g: FlowGroup, pathId: string) {
    const oldId=g.helpers[pathId];
    if(!oldId)return;
    delete g.helpers[pathId];
    const helper=this.svg.getElementById(oldId);
    if(helper?.getAttributeNS(HW,'role')!=='baseline-reference')return;
    const referenced=[...this.svg.querySelectorAll('*')].some(e=>[...e.attributes].some(a=>a.value.includes(`#${oldId}`)));
    if(!referenced)helper.remove();
  }
  async distribute(g: FlowGroup) {
    return this.transaction(async () => {
      if (!g.paths.length || new Set(g.paths).size !== g.paths.length || !(g.size>0 && g.size<=1000) || !g.family.trim()) throw new Error('Choose paths, a font, and a size from 0 to 1000 points.');
      // Validate EVERY association before changing any text.
      const associations = g.paths.map(p=>this.associated(g,p)), paths=g.paths.map(p=>this.flowPath(p));
      const root = this.svg.viewBox.baseVal, unitsPerPx = (root.width || this.svg.width.baseVal.value) / this.svg.width.baseVal.value;
      let cursor=0; g.ranges=[];
      for (const [index,pathId] of g.paths.entries()) {
        const previous=associations[index], path=paths[index]!, length=this.flowLength(path), startOffset=previous?.querySelector('textPath')?.getAttribute('startOffset') || '0';
        const style=previous ? Object.fromEntries(styleKeys.map(k=>[k,this.css(previous.querySelector('textPath') || previous).getPropertyValue(k)])) : {'font-family':g.family,'font-size':`${g.size*96/72*unitsPerPx}px`,fill:'#111',stroke:'none'};
        // Text lives beside the original path, so native path edits and moves
        // update it immediately. Keep its physical font size when reparenting.
        const parent=this.matrix(path.parentElement as unknown as SVGGraphicsElement), prior=previous ? this.matrix(previous) : new DOMMatrix();
        const parentScale=Math.hypot(parent.c,parent.d), priorScale=Math.hypot(prior.c,prior.d);
        if(!(parentScale>0 && priorScale>0))throw new Error('A text or path parent has a collapsed transform.');
        style['font-size']=`${num(parseFloat(style['font-size']!)*priorScale/parentScale)}px`;
        const text=previous || this.create<SVGTextElement>('text',{id:id('text')});
        for (const a of ['x','y','dx','dy','rotate','transform','textLength','lengthAdjust']) text.removeAttribute(a);
        text.setAttribute('style',Object.entries({...style,'white-space':'pre'}).map(([k,v])=>`${k}:${v}`).join(';'));
        text.setAttributeNS(XML,'xml:space','preserve');
        const tp=this.create<SVGTextPathElement>('textPath',{startOffset});tp.setAttributeNS(XLINK,'xlink:href',`#${pathId}`);text.replaceChildren(tp);path.after(text);
        path.setAttributeNS(HW,'hw:role',path.getAttributeNS(HW,'role') || 'baseline-guide');
        this.retireBaseline(g,pathId);
        const offset=startOffset.endsWith('%')?parseFloat(startOffset)*length/100:tp.startOffset.baseVal.value,anchor=this.css(text).textAnchor;
        const capacity=Math.max(0,anchor==='middle'?2*Math.min(offset,length-offset):anchor==='end'?offset:length-offset);
        const rest=g.text.slice(cursor), newline=rest.search(/[\r\n]/), line=newline<0?rest:rest.slice(0,newline), chars=Array.from(line);
        const measure=(s:string)=>{tp.textContent=s;return text.getComputedTextLength();};
        let lo=0,hi=chars.length;
        while(lo<hi){const mid=Math.ceil((lo+hi)/2);if(measure(chars.slice(0,mid).join(''))<=capacity+1e-6)lo=mid;else hi=mid-1;}
        let take=lo;
        if(take<chars.length && take>0){
          // English words stay whole; Japanese can break between characters, with kinsoku punctuation.
          const prefix=chars.slice(0,take).join('');
          if(/[\p{L}\p{N}]/u.test(chars[take-1]!) && /[\p{L}\p{N}]/u.test(chars[take]!) && !/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(chars[take-1]!+chars[take]!)) { const boundaries=[...prefix.matchAll(/[\s\-]/gu)];take=boundaries.length?Array.from(prefix.slice(0,boundaries.at(-1)!.index!+1)).length:0; }
          while(take>0 && (/[（「『【(\[]/u.test(chars[take-1]!) || /[、。，．！？）」』】)\]]/u.test(chars[take]!)))take--;
        }
        const placed=chars.slice(0,take).join(''),start=cursor;tp.textContent=placed;cursor+=placed.length;
        if(take===chars.length && newline>=0)cursor+=rest.startsWith('\r\n',newline)?2:1;
        g.ranges.push([start,cursor]);g.texts[pathId]=text.id;text.setAttributeNS(HW,'hw:group',g.id);text.setAttributeNS(HW,'hw:path',pathId);
      }
      g.overflow=g.text.slice(cursor);this.sync();return {overflow:g.overflow,placed:cursor};
    });
  }
  private characters(text: SVGTextElement): {character:string;element:Element;index:number}[] {
    const entries: {character:string;element:Element;index:number}[]=[];
    const pre=/pre|break-spaces/.test(this.css(text).whiteSpace) || text.getAttributeNS(XML,'space')==='preserve';
    const walk=(n:Node)=>{if(n.nodeType===Node.TEXT_NODE){ for(const c of Array.from(n.textContent||'')) entries.push({character:c,element:n.parentElement!,index:0}); }else for(const child of n.childNodes)walk(child);};walk(text);
    let result=entries;
    if(!pre){result=[];for(const e of entries){const character=/[\t\r\n ]/.test(e.character)?' ':e.character;if(character===' ' && (!result.length || result.at(-1)!.character===' '))continue;result.push({...e,character});}if(result.at(-1)?.character===' ')result.pop();}
    let index=0;for(const e of result){e.index=index;index+=e.character.length;}
    if(index!==text.getNumberOfChars())throw new Error('Whitespace or character shaping is unsupported. Use compact text with explicit line tspans.');
    return result;
  }
  private repairTextStyle(objectId:string,declaration:string) {
    const text=this.el<SVGTextElement>(objectId);
    if(text.namespaceURI!==SVG||text.localName!=='text')throw new Error('Choose a text object to repair.');
    for(const e of [text,...text.querySelectorAll<SVGElement>('textPath,tspan,a')]){
      if(e.namespaceURI!==SVG)continue;
      const style=e.getAttribute('style')||'';
      if(!style.trimEnd().endsWith(declaration))e.setAttribute('style',style+(style?';':'')+declaration);
    }
  }
  removeTextOutline(objectId:string) {this.repairTextStyle(objectId,'stroke:none!important');}
  matchTextFont(objectId:string) {
    if(!this.handwriting)throw new Error('Load a .handwriting.json file before repairing the font.');
    const family=JSON.stringify(this.handwriting.file.font.family);
    this.repairTextStyle(objectId,`font-family:${family}!important;-inkscape-font-specification:${family}!important`);
  }
  inspect(text: SVGTextElement): {problems:string[];layout:Placement[];fixes:TextFix[]} {
    const problems:string[]=[],layout:Placement[]=[],fixes:TextFix[]=[];
    if(!this.handwriting)return {problems:['Load a .handwriting.json file to check this object.'],layout,fixes};
    const h=this.handwriting, expected=h.file.font.family;
    if([text,...text.querySelectorAll('textPath,tspan,a')].some(e=>familyName(this.css(e).fontFamily)!==expected))fixes.push('match-handwriting-font');
    try{
      if(text.closest('defs,symbol,clipPath,mask'))throw new Error('Definition text cannot be converted directly.');
      if(this.css(text).display==='none' || this.css(text).visibility==='hidden')throw new Error('Hidden text cannot be measured.');
      if(text.querySelector('a,textPath textPath') || text.querySelectorAll('textPath').length>1)throw new Error('Linked text or multiple text paths are unsupported.');
      for(const e of [text,...text.querySelectorAll('*')]){
        const s=this.css(e);
        if(s.direction!=='ltr' || !['horizontal-tb','lr','lr-tb'].includes(s.writingMode))throw new Error('Only left-to-right horizontal English and Japanese are supported.');
        if(s.fontStyle!=='normal' || Number(s.fontWeight)!==400 || !['normal','100%'].includes(s.fontStretch))throw new Error('Use the regular, upright handwriting font.');
        if(s.textTransform!=='none'||s.textDecorationLine!=='none')throw new Error('Text transforms and decorations are unsupported.');
        if(s.getPropertyValue('shape-inside')!=='none' && s.getPropertyValue('shape-inside'))throw new Error('Flowed frame text is unsupported. Convert it to ordinary text first.');
        if(e!==text && e.hasAttribute('transform'))throw new Error('Transforms on individual text spans are unsupported.');
        if(e.getAttributeNS(SOD,'role')==='line' && !e.hasAttribute('y') && !e.hasAttribute('dy'))throw new Error('Line spans need explicit y or dy positions.');
        if(e.hasAttribute('textLength') || e.hasAttribute('lengthAdjust') || s.getPropertyValue('font-variant')!=='normal')throw new Error('Stretched text and font variants are unsupported.');
        if(e.localName==='textPath' && ((e.getAttribute('method')||'align')!=='align'||(e.getAttribute('side')||'left')!=='left'))throw new Error('Stretched or reversed text paths are unsupported.');
      }
      const chars=this.characters(text);
      const runs=[...new Set(chars.filter(c=>!['\n','\r'].includes(c.character)).map(c=>c.element))];
      if(runs.some(e=>this.css(e).stroke!=='none'))fixes.push('remove-text-outline');
      // Inkscape can leave the old family on a container after changing every
      // text run. Check the computed family that actually owns each character.
      for(const e of runs){
        const family=familyName(this.css(e).fontFamily);
        if(family!==expected)throw new Error(`Font mismatch on “${e.id||text.id}”: “${family}”; expected “${expected}”.`);
      }
      const missing=[...new Set(chars.filter(e=>!['\n','\r'].includes(e.character)&&!h.file.glyphs[e.character]).map(e=>e.character))];
      if(missing.length)throw new Error(`Missing characters: ${missing.map(c=>JSON.stringify(c)).join(', ')}.`);
      for(const e of chars){
        if(/[\r\n]/.test(e.character))continue;
        // A container's paint may be completely overridden by its text runs.
        // Validate the computed paint on the element that owns each character.
        const s=this.css(e.element),name=e.element.id || text.id;
        if(s.fill==='none')throw new Error(`“${name}” has no fill. Choose a flat fill color in Inkscape’s Fill and Stroke panel.`);
        if(s.fill.includes('url('))throw new Error(`“${name}” uses a gradient or pattern fill. Choose a flat fill color in Inkscape’s Fill and Stroke panel.`);
        if(s.stroke!=='none')throw new Error(`“${name}” has a text outline. Set Stroke paint to No paint (X) in Inkscape’s Fill and Stroke panel.`);
        const start=text.getStartPositionOfChar(e.index),size=parseFloat(s.fontSize),angle=text.getRotationOfChar(e.index);
        if(!(size>0))throw new Error('The font size must be positive.');
        if(e.character!==' ' && text.querySelector('textPath') && text.getExtentOfChar(e.index).width===0)throw new Error('Some text overflows its path. Resolve overflow before conversion.');
        layout.push({character:e.character,x:finite(start.x),y:finite(start.y),angle:finite(angle),size,seed:0,color:s.fill,alpha:finite(parseFloat(s.fillOpacity))});
      }
    }catch(error){problems.push(error instanceof Error?error.message:String(error));}
    return {problems,layout,fixes};
  }
  scan() {
    return [...this.svg.querySelectorAll<SVGTextElement>('text')].filter(t=>!t.closest('defs,symbol,clipPath,mask')).map(t=>{
      const runs=[t,...t.querySelectorAll('*')].filter(e=>[...e.childNodes].some(n=>n.nodeType===Node.TEXT_NODE&&/[^\r\n]/.test(n.textContent||'')));
      const fonts=[...new Set(runs.map(e=>this.css(e).fontFamily))];
      return {id:t.id,label:t.getAttributeNS(INK,'label')||t.id,font:fonts.join(', ')||this.css(t).fontFamily,content:t.textContent||'',...this.inspect(t)};
    });
  }
  private render(output: SVGGElement, data: Conversion, usedShapes: Map<string, Set<string>>) {
    const h=this.handwriting!;
    if(data.fontId!==h.file.fontId || data.processingVersion!==h.file.processingVersion)throw new Error('Load the same handwriting file used to create these strokes.');
    [...output.children].filter(e=>e.namespaceURI===SVG).forEach(e=>e.remove());
    const scale=2048/h.file.alphabet.project.profile.paper.cellHeight;
    data.layout.forEach((p,i)=>{
      p.seed=seedFor(`${data.seed}/${output.id}/${i}`);
      if(p.character===' ')return;
      const used=usedShapes.get(p.character) ?? new Set<string>();usedShapes.set(p.character,used);
      const origin=h.file.glyphs[p.character]!.origin;
      let paths:string[]=[];
      // Compare the finished, rounded SVG geometry across every converted text
      // object on this page. Redraw collisions without moving the character.
      // Identical captures or collapsed fitted shapes can have no alternatives.
      for(let attempt=0;attempt<64;attempt++){
        p.seed=seedFor(`${data.seed}/${output.id}/${i}${attempt?`/${attempt}`:''}`);
        const {shape,baseline}=h.shape(p.character,p.seed,data.variation);
        const point=(v:{x:number;y:number})=>`${num(v.x*scale+origin.x)},${num(v.y*scale+origin.y+baseline)}`;
        paths=shape.strokes.map(stroke=>stroke.curves?.length ? `M${point(stroke.curves[0]![0])} `+stroke.curves.map(c=>`C${point(c[1])} ${point(c[2])} ${point(c[3])}`).join(' ') : stroke.points.map((v,k)=>`${k?'L':'M'}${point(v)}`).join(' ')+(stroke.points.length===1?` L${point(stroke.points[0]!)}`:''));
        const signature=paths.join('\n');
        if(!data.variation || !used.has(signature) || attempt===63){used.add(signature);break;}
      }
      const g=this.create('g',{id:id('character'),transform:`translate(${num(p.x)},${num(p.y)}) rotate(${num(p.angle)}) scale(${num(p.size/2048)})`,fill:'none',stroke:p.color,'stroke-opacity':num(p.alpha??1),'stroke-width':num(h.file.font.thickness),'stroke-linecap':'round','stroke-linejoin':'round'});
      g.setAttributeNS(HW,'hw:character',p.character);g.setAttributeNS(HW,'hw:seed',String(p.seed));g.setAttributeNS(HW,'hw:order',String(i));
      paths.forEach((d,j)=>{
        const path=this.create('path',{id:id('stroke'),d,style:`fill:none;stroke:${p.color};stroke-width:${num(h.file.font.thickness)};stroke-linecap:round;stroke-linejoin:round`});path.setAttributeNS(HW,'hw:order',String(j));g.append(path);
      });output.append(g);
    });
    let metadata=output.getElementsByTagNameNS(HW,'conversion')[0];if(!metadata){metadata=this.create('hw:conversion',{},HW);output.prepend(metadata);}metadata.textContent=JSON.stringify(data);
    output.setAttributeNS(HW,'hw:role','directed-strokes');output.setAttributeNS(INK,'inkscape:label','Handwriter strokes');
  }
  private copyPage(page: Page) {
    if(!(page.width>0 && page.height>0))throw new Error('The source page has invalid dimensions.');
    const pages=this.pages(),newPage={...page,id:id('page'),label:`${page.label} — strokes`,x:Math.max(...pages.map(p=>p.x+p.width))+page.width*0.05};
    let nv=this.svg.getElementsByTagNameNS(SOD,'namedview')[0];if(!nv){nv=this.create('sodipodi:namedview',{},SOD);this.svg.prepend(nv);}
    if(page.id==='single-page')nv.append(this.create('inkscape:page',{id:id('page'),x:num(page.x),y:num(page.y),width:num(page.width),height:num(page.height)},INK));
    nv.append(this.create('inkscape:page',{id:newPage.id,x:num(newPage.x),y:num(newPage.y),width:num(newPage.width),height:num(newPage.height),'label':newPage.label},INK));
    const wrapper=this.create<SVGGElement>('g',{id:id('page-copy'),transform:`translate(${num(newPage.x-page.x)},0)`});wrapper.setAttributeNS(INK,'inkscape:label',newPage.label);wrapper.setAttributeNS(HW,'hw:page',newPage.id);
    const copy=(source:Element):Element|null=>{
      if(source.namespaceURI!==SVG || ['metadata','title','desc','script','foreignObject'].includes(source.localName))return null;
      if(['defs','style'].includes(source.localName))return source.cloneNode(true) as Element;
      if(['g','a','svg'].includes(source.localName)) {const out=source.cloneNode(false) as Element;for(const child of source.children){const c=copy(child);if(c)out.append(c);}return out.children.length?out:null;}
      if(typeof (source as SVGGraphicsElement).getBBox !== 'function')return null;
      return this.onPage(source as SVGGraphicsElement,page)?source.cloneNode(true) as Element:null;
    };
    for(const e of [...this.svg.children]){const c=copy(e);if(c)wrapper.append(c);}
    // Copy every referenced object which lies outside the page, including dependency chains.
    const inCopy=new Set([...wrapper.querySelectorAll('[id]')].map(e=>e.id));
    const refs=(e:Element)=>[...e.attributes].flatMap(a=>[...(a.value.matchAll(/url\(["']?#([^)'"\s]+)["']?\)/g))].map(m=>m[1]!).concat((a.localName==='href'&&a.value.startsWith('#'))?[a.value.slice(1)]:[]));
    let defs=wrapper.querySelector('defs');if(!defs){defs=this.create('defs');wrapper.prepend(defs);}
    for(let round=0;round<100;round++){
      const missing=[...new Set([wrapper,...wrapper.querySelectorAll('*')].flatMap(refs))].filter(r=>!inCopy.has(r));
      if(!missing.length)break;
      for(const ref of missing){if(inCopy.has(ref))continue;const original=this.el<SVGGraphicsElement>(ref),c=original.cloneNode(true) as SVGGraphicsElement;if(typeof original.getBBox==='function' && !original.closest('defs'))c.setAttribute('transform',matrixString(this.matrix(original)));defs.append(c);[c,...c.querySelectorAll('[id]')].forEach(e=>{if(e.id)inCopy.add(e.id);});}
      if(round===99)throw new Error('Too many nested SVG references.');
    }
    const mapping=new Map<string,string>();wrapper.querySelectorAll('[id]').forEach(e=>mapping.set(e.id,id('copy')));
    const rewrite=(value:string)=>value.replace(/url\((["']?)#([^)'"\s]+)\1\)/g,(all,q,ref)=>mapping.has(ref)?`url(${q}#${mapping.get(ref)}${q})`:all);
    for(const e of [wrapper,...wrapper.querySelectorAll('*')]){
      for(const a of [...e.attributes]){
        let value=rewrite(a.value);
        if(a.localName==='id'&&mapping.has(value))value=mapping.get(value)!;
        if(a.localName==='href'&&value.startsWith('#')&&mapping.has(value.slice(1)))value=`#${mapping.get(value.slice(1))}`;
        if(a.namespaceURI===HW && ['path','page'].includes(a.localName)&&mapping.has(value))value=mapping.get(value)!;
        if(['aria-labelledby','aria-describedby'].includes(a.localName))value=value.split(/\s+/).map(v=>mapping.get(v)||v).join(' ');
        e.setAttributeNS(a.namespaceURI,a.name,value);
      }
      if(e.localName==='style') {let css=rewrite(e.textContent||'');for(const [a,b] of mapping)css=css.replace(new RegExp(`#${a.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')}(?![\\w-])`,'g'),`#${b}`);e.textContent=css;}
      if(e.localName==='image')e.setAttributeNS(HW,'hw:role',e.getAttributeNS(HW,'role')||'scanned-background');
    }
    const groups=[...this.state.groups];
    for(const group of groups){const paths=group.paths.filter(p=>mapping.has(p));if(!paths.length)continue;const gid=id('group'),g={...structuredClone(group),id:gid,number:Math.max(0,...this.state.groups.map(g=>g.number))+1,paths:paths.map(p=>mapping.get(p)!),texts:Object.fromEntries(paths.filter(p=>mapping.has(group.texts[p]!)).map(p=>[mapping.get(p)!,mapping.get(group.texts[p]!)!])),helpers:Object.fromEntries(paths.filter(p=>mapping.has(group.helpers[p]!)).map(p=>[mapping.get(p)!,mapping.get(group.helpers[p]!)!]))};this.state.groups.push(g);for(const e of wrapper.querySelectorAll('*'))if(e.getAttributeNS(HW,'group')===group.id)e.setAttributeNS(HW,'hw:group',gid);}
    const clipId=id('page-clip'),clip=this.create('clipPath',{id:clipId,clipPathUnits:'userSpaceOnUse'});clip.append(this.create('rect',{x:num(page.x),y:num(page.y),width:num(page.width),height:num(page.height)}));defs.append(clip);wrapper.setAttribute('clip-path',`url(#${clipId})`);
    this.svg.append(wrapper);return {wrapper,mapping,page:newPage};
  }
  async convert(pageId:string, chosen:string[], variation:boolean, seed:number) {
    return this.transaction(async()=>{
      if(!this.handwriting)throw new Error('Load a handwriting file first.');
      if(!chosen.length || new Set(chosen).size!==chosen.length)throw new Error('Check at least one text object to replace.');
      const page=this.pages().find(p=>p.id===pageId);if(!page)throw new Error('Choose a source page.');
      const prepared=chosen.map(objectId=>{const text=this.el<SVGTextElement>(objectId);if(text.localName!=='text'||!this.onPage(text,page))throw new Error(`“${objectId}” is not text on the selected page.`);const analysis=this.inspect(text);if(analysis.problems.length)throw new Error(`${objectId}: ${analysis.problems.join(' ')}`);return {objectId,text,layout:analysis.layout};});
      // Match regeneration's document order so collision retries are repeatable.
      prepared.sort((a,b)=>a.text.compareDocumentPosition(b.text)&Node.DOCUMENT_POSITION_PRECEDING?1:-1);
      const result=this.copyPage(page);
      const usedShapes=new Map<string,Set<string>>();
      for(const item of prepared){const copy=this.el<SVGTextElement>(result.mapping.get(item.objectId)!),output=this.create<SVGGElement>('g',{id:copy.id});for(const a of [...copy.attributes])if(a.namespaceURI===HW)output.setAttributeNS(a.namespaceURI,a.name,a.value);
        const local=this.matrix(item.text.parentElement as unknown as SVGGraphicsElement).inverse().multiply(this.matrix(item.text));output.setAttribute('transform',matrixString(local));
        // Presentation effects apply to the complete result, while inherited font/fill styles do not.
        const css=this.css(copy);for(const k of ['opacity','filter','clip-path','mask','display','visibility']){let v=css.getPropertyValue(k);v=v.replace(/url\(["']?[^)"']*#([^)"']+)["']?\)/g,(all,ref)=>this.svg.getElementById(ref)?`url(#${ref})`:all);if(v && !['none','1','visible','inline'].includes(v))output.style.setProperty(k,v);}
        copy.replaceWith(output);this.render(output,{version:1,fontId:this.handwriting.file.fontId,processingVersion:this.handwriting.file.processingVersion,seed:seed>>>0,variation,original:new XMLSerializer().serializeToString(item.text),layout:item.layout},usedShapes);
      }
      let saved=[...this.svg.getElementsByTagNameNS(HW,'source')].find(e=>e.getAttribute('font-id')===this.handwriting!.file.fontId);if(!saved){saved=this.create('hw:source',{'font-id':this.handwriting.file.fontId},HW);saved.textContent=JSON.stringify(this.handwriting.file);this.metadata().append(saved);}
      this.sync();return result.page;
    });
  }
  async regenerate(pageId:string,seed:number) {return this.transaction(async()=>{const page=this.pages().find(p=>p.id===pageId);if(!page)throw new Error('Choose a page.');const outputs=[...this.svg.querySelectorAll<SVGGElement>('g')].filter(e=>e.getAttributeNS(HW,'role')==='directed-strokes'&&this.onPage(e,page));if(!outputs.length)throw new Error('This page has no Handwriter strokes.');const usedShapes=new Map<string,Set<string>>();for(const output of outputs){const meta=output.getElementsByTagNameNS(HW,'conversion')[0];if(!meta)throw new Error('The saved stroke layout is missing.');const data=JSON.parse(meta.textContent!) as Conversion;if(data.version!==1)throw new Error('Unsupported saved stroke version.');this.render(output,{...data,seed:seed>>>0,variation:true},usedShapes);}return outputs.length;});}
}
