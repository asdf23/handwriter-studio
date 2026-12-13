import { Workspace, SVG, XLINK } from './core';
import { bounds, distance, flatten, mapTrail, parsePath, type Bounds, type Point, type Trail } from './plotter-geometry';
import type { Stroke } from './plotter-gcode';
export type PlotDocument = { strokes:Stroke[]; bounds:Bounds; scale:Point; warnings:string[] };
const transform=(e:SVGGraphicsElement)=>e.transform?.baseVal.consolidate()?.matrix || new DOMMatrix();
const asMatrix=(m:DOMMatrix|SVGMatrix)=>new DOMMatrix([m.a,m.b,m.c,m.d,m.e,m.f]);
const apply=(m:DOMMatrix,p:Point):Point=>({x:m.a*p.x+m.c*p.y+m.e,y:m.b*p.x+m.d*p.y+m.f});
function contentMatrix(w:Workspace,e:SVGGraphicsElement):DOMMatrix {
  if(e===w.svg||e.localName!=='svg')return w.matrix(e);
  // Firefox reports the parent matrix for a nested SVG itself. A child probe
  // includes that viewport's x/y, viewBox and preserveAspectRatio transforms.
  const probe=w.create<SVGGElement>('g');probe.style.setProperty('transform','none','important');e.append(probe);
  try{return w.matrix(probe);}finally{probe.remove();}
}

function expandUses(w:Workspace,warnings:Set<string>) {
  const expand=(use:SVGUseElement,ancestors:Set<string>,depth:number)=>{
    const ref=(use.getAttribute('href')||use.getAttributeNS(XLINK,'href')||'');
    const source=ref.startsWith('#')?w.svg.getElementById(ref.slice(1)):null;
    if(!source||ancestors.has(ref)||depth>16){warnings.add('Some clones could not be resolved. Unlink those clones in Inkscape before plotting.');use.remove();return;}
    const group=w.create<SVGGElement>('g');
    for(const a of [...use.attributes])if(!['href','x','y','width','height','id'].includes(a.localName))group.setAttributeNS(a.namespaceURI,a.name,a.value);
    group.setAttribute('data-plot-source',use.getAttribute('data-plot-source')||use.id||source.id);
    const css=w.css(use);
    for(const property of ['stroke','stroke-width','stroke-opacity','fill','fill-opacity','color','visibility'])group.style.setProperty(property,css.getPropertyValue(property));
    const child=w.svg.ownerDocument.importNode(source,true) as SVGGraphicsElement;
    if(['symbol','svg'].includes(source.localName)){
      const viewport=w.create<SVGSVGElement>('svg');
      for(const a of [...child.attributes])if(a.name!=='id')viewport.setAttributeNS(a.namespaceURI,a.name,a.value);
      viewport.setAttribute('width',use.getAttribute('width')||source.getAttribute('width')||'100%');viewport.setAttribute('height',use.getAttribute('height')||source.getAttribute('height')||'100%');
      viewport.append(...[...child.childNodes]);group.append(viewport);
    }else group.append(child);
    const translated=w.create<SVGGElement>('g',{transform:`translate(${use.x.baseVal.value} ${use.y.baseVal.value})`});
    translated.append(...[...group.childNodes]);group.append(translated);use.replaceWith(group);
    const next=new Set([...ancestors,ref]);for(const nested of [...group.querySelectorAll<SVGUseElement>('use')])expand(nested,next,depth+1);
  };
  for(const use of [...w.svg.querySelectorAll<SVGUseElement>('use')].filter(e=>!e.closest('defs,symbol,clipPath,mask')))if(use.isConnected)expand(use,new Set(),0);
}
function shapePath(e:SVGGeometryElement):string {
  const n=(key:string)=>(e as unknown as Record<string,SVGAnimatedLength>)[key]!.baseVal.value;
  if(e.localName==='path')return e.getAttribute('d')||'';
  if(e.localName==='line')return `M${n('x1')} ${n('y1')}L${n('x2')} ${n('y2')}`;
  if(['polygon','polyline'].includes(e.localName))return `M${e.getAttribute('points')||''}${e.localName==='polygon'?'Z':''}`;
  if(['circle','ellipse'].includes(e.localName)){
    const x=n('cx'),y=n('cy'),rx=n(e.localName==='circle'?'r':'rx'),ry=n(e.localName==='circle'?'r':'ry');
    if(rx<=0||ry<=0)return '';return `M${x-rx} ${y}A${rx} ${ry} 0 1 0 ${x+rx} ${y}A${rx} ${ry} 0 1 0 ${x-rx} ${y}`;
  }
  const x=n('x'),y=n('y'),width=n('width'),height=n('height');
  if(width<=0||height<=0)return '';
  const rx=Math.min(width/2,e.hasAttribute('rx')?n('rx'):n('ry')),ry=Math.min(height/2,e.hasAttribute('ry')?n('ry'):rx);
  return rx>0&&ry>0?`M${x+rx} ${y}H${x+width-rx}A${rx} ${ry} 0 0 1 ${x+width} ${y+ry}V${y+height-ry}A${rx} ${ry} 0 0 1 ${x+width-rx} ${y+height}H${x+rx}A${rx} ${ry} 0 0 1 ${x} ${y+height-ry}V${y+ry}A${rx} ${ry} 0 0 1 ${x+rx} ${y}Z`:`M${x} ${y}h${width}v${height}h${-width}Z`;
}
type Clip={matrix:DOMMatrix;box:Bounds};
function clips(w:Workspace,e:SVGGeometryElement):Clip[] {
  const result:Clip[]=[];
  for(let parent:Element|null=e;parent&&parent!==w.svg.parentElement;parent=parent.parentElement){
    const css=w.css(parent);
    if(parent!==w.svg&&parent.localName==='svg'&&css.overflow!=='visible'){
      const svg=parent as SVGSVGElement,vb=svg.viewBox.baseVal,par=svg.preserveAspectRatio.baseVal;
      let x=vb.x,y=vb.y,width=vb.width||svg.width.baseVal.value,height=vb.height||svg.height.baseVal.value;
      if(vb.width&&par.align!==1){
        const sx=svg.width.baseVal.value/vb.width,sy=svg.height.baseVal.value/vb.height,s=par.meetOrSlice===2?Math.max(sx,sy):Math.min(sx,sy);
        width=svg.width.baseVal.value/s;height=svg.height.baseVal.value/s;
        x-=(width-vb.width)*((par.align-2)%3)/2;y-=(height-vb.height)*Math.floor((par.align-2)/3)/2;
      }
      result.push({matrix:contentMatrix(w,svg),box:{x,y,right:x+width,bottom:y+height}});
    }
    if(css.mask!=='none'&&css.mask!==''||css.filter!=='none'&&css.filter!=='')throw new Error('Masked or filtered strokes require conversion to plain paths.');
    const value=css.clipPath;if(!value||value==='none')continue;
    const ref=value.match(/#([^"')]+)["']?\)$/)?.[1],clip=ref?w.svg.getElementById(ref):null;
    const children=clip?[...clip.children]:[];
    if(!clip||clip.localName!=='clipPath'||children.length!==1||children[0]!.localName!=='rect')throw new Error('Complex clipping is unsupported. Convert the clip to paths in Inkscape.');
    const rect=children[0] as SVGRectElement;
    if(rect.rx.baseVal.value||rect.ry.baseVal.value)throw new Error('Rounded clipping is unsupported. Convert the clip to paths in Inkscape.');
    let m=contentMatrix(w,parent as SVGGraphicsElement);
    if(clip.getAttribute('clipPathUnits')==='objectBoundingBox'){const b=(parent as SVGGraphicsElement).getBBox();m=m.translate(b.x,b.y).scale(b.width,b.height);}
    m=m.multiply(asMatrix(transform(clip as SVGGraphicsElement))).multiply(asMatrix(transform(rect)));
    result.push({matrix:m,box:{x:rect.x.baseVal.value,y:rect.y.baseVal.value,right:rect.x.baseVal.value+rect.width.baseVal.value,bottom:rect.y.baseVal.value+rect.height.baseVal.value}});
  }
  return result;
}
/** Clip each segment without ever drawing a bridge across excluded material. */
function clipTrail(trail:Trail,clip:Clip,tolerance:number):Trail[] {
  const inverse=clip.matrix.inverse(),points=flatten(trail,tolerance).map(p=>apply(inverse,p)),out:Trail[]=[];
  let active:Trail|undefined;
  for(let i=1;i<points.length;i++){
    const a=points[i-1]!,b=points[i]!,dx=b.x-a.x,dy=b.y-a.y,box=clip.box;let lo=0,hi=1,valid=true;
    for(const [p,q] of [[-dx,a.x-box.x],[dx,box.right-a.x],[-dy,a.y-box.y],[dy,box.bottom-a.y]]){
      if(Math.abs(p!)<1e-12){if(q!<0)valid=false;}else{const r=q!/p!;if(p!<0)lo=Math.max(lo,r);else hi=Math.min(hi,r);}
    }
    if(!valid||lo>hi){active=undefined;continue;}
    const start=apply(clip.matrix,{x:a.x+lo*dx,y:a.y+lo*dy}),end=apply(clip.matrix,{x:a.x+hi*dx,y:a.y+hi*dy});
    const last=active?.segments.at(-1)?.end;
    if(!active||!last||distance(last,start)>1e-7){active={start,segments:[]};out.push(active);}
    active.segments.push({kind:'L',end});if(hi<1)active=undefined;
  }
  return out;
}
export function scanPlotDocument(w:Workspace):PlotDocument {
  const warnings=new Set<string>();expandUses(w,warnings);
  const pages=w.pages(),documentBounds=bounds(pages.flatMap(p=>[{x:p.x,y:p.y},{x:p.x+p.width,y:p.y+p.height}]));
  const root=w.svg.getScreenCTM();if(!root)throw new Error('Cannot measure the SVG document.');
  const mm=(length:SVGLength)=>{
    const factors:Record<number,number>={1:25.4/96,5:25.4/96,6:10,7:1,8:25.4,9:25.4/72,10:25.4/6};
    return length.valueInSpecifiedUnits*(factors[length.unitType]||25.4/96);
  };
  // Use the declared page size, avoiding CSS pixel rounding in layout/getScreenCTM.
  const vb=w.svg.viewBox.baseVal,scale={x:vb.width?mm(w.svg.width.baseVal)/vb.width:25.4/96,y:vb.height?mm(w.svg.height.baseVal)/vb.height:25.4/96};
  if(vb.width&&w.svg.preserveAspectRatio.baseVal.align!==1){const value=w.svg.preserveAspectRatio.baseVal.meetOrSlice===2?Math.max(scale.x,scale.y):Math.min(scale.x,scale.y);scale.x=scale.y=value;}
  if(!(scale.x>0&&scale.y>0))throw new Error('The SVG needs a physical page size.');
  const tolerance=.025/Math.max(scale.x,scale.y),strokes:Stroke[]=[];
  const canvas=document.createElement('canvas');canvas.width=canvas.height=1;const ctx=canvas.getContext('2d',{willReadFrequently:true})!;
  let skipped=0;
  for(const e of [...w.svg.querySelectorAll<SVGGeometryElement>('path,line,polyline,polygon,rect,circle,ellipse')]){
    if(e.closest('defs,symbol,clipPath,mask,marker,pattern'))continue;
    const css=w.css(e);
    if(css.visibility!=='visible'||[e,...ancestors(e,w.svg)].some(p=>w.css(p).display==='none'))continue;
    if(!css.stroke||css.stroke==='none')continue;
    if(css.strokeDasharray&&css.strokeDasharray!=='none')warnings.add('Dashed strokes plot their full centerline. Convert dashes to separate paths if gaps are required.');
    if([css.markerStart,css.markerMid,css.markerEnd].some(v=>v&&v!=='none'))warnings.add('Stroke markers are previewed only. Convert them to stroked paths if they should plot.');
    if(css.stroke.includes('url(')){warnings.add('Gradient and pattern strokes are omitted. Assign each pen a flat stroke color in Inkscape.');continue;}
    try{
      ctx.clearRect(0,0,1,1);ctx.fillStyle=css.stroke;ctx.fillRect(0,0,1,1);const pixel=ctx.getImageData(0,0,1,1).data;
      // Ignore alpha when grouping pens, even when a stroke is fully transparent.
      const opaque=css.stroke.replace(/rgba?\(([^)]+)\)/,(_all,channels:string)=>`rgb(${channels.split(/[, /]+/).slice(0,3).join(',')})`).replace(/\s*\/\s*[\d.]+%?\s*\)/,')');
      ctx.fillStyle=opaque;ctx.fillRect(0,0,1,1);const rgb=ctx.getImageData(0,0,1,1).data;
      const color='#'+[rgb[0]??pixel[0],rgb[1]??pixel[1],rgb[2]??pixel[2]].map(v=>v!.toString(16).padStart(2,'0')).join('');
      const m=w.matrix(e),clip=clips(w,e),sourceId=e.closest('[data-plot-source]')?.getAttribute('data-plot-source')||e.id||`object-${strokes.length+1}`;
      let trails=parsePath(shapePath(e)).map(t=>mapTrail(t,p=>apply(m,p)));
      for(const c of clip)trails=trails.flatMap(t=>clipTrail(t,c,tolerance));
      // Objects outside the paper cannot be seen in the preview and must not be plotted.
      trails=trails.flatMap(t=>{
        const hull=[t.start,...t.segments.flatMap(s=>[s.end,...(s.c1?[s.c1]:[]),...(s.c2?[s.c2]:[])])];
        if(pages.some(page=>hull.every(p=>p.x>=page.x&&p.x<=page.x+page.width&&p.y>=page.y&&p.y<=page.y+page.height)))return [t];
        return pages.flatMap(page=>clipTrail(t,{matrix:new DOMMatrix(),box:{x:page.x,y:page.y,right:page.x+page.width,bottom:page.y+page.height}},tolerance));
      });
      for(const [i,trail] of trails.entries()){
        const points=flatten(trail,tolerance);
        if(points.some(p=>!Number.isFinite(p.x)||!Number.isFinite(p.y)))throw new Error('Invalid transformed coordinate.');
        strokes.push({id:`stroke-${strokes.length}`,sourceId:`${sourceId}:${i+1}`,color,trail,points});
        if(strokes.length>100000)throw new Error('Document exceeds 100,000 pen strokes.');
      }
    }catch(error){skipped++;warnings.add(error instanceof Error?error.message:String(error));}
  }
  if(skipped)warnings.add(`${skipped} object(s) could not be prepared and are omitted from the highlighted plot paths.`);
  if(w.svg.querySelector('text,image'))warnings.add('Text, images and fills are previewed only. Convert text to stroked paths to plot it.');
  if(!strokes.length)warnings.add('No supported flat-color strokes were found in this document.');
  return {strokes,bounds:documentBounds,scale,warnings:[...warnings]};
}
function ancestors(e:Element,root:Element){const result:Element[]=[];for(let p=e.parentElement;p;p=p.parentElement){result.push(p);if(p===root)break;}return result;}
export async function mountPlotPreview(frame:HTMLIFrameElement,w:Workspace,b:Bounds) {
  await new Promise<void>(resolve=>{frame.onload=()=>resolve();frame.srcdoc='<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; img-src data: blob:; font-src data: blob:"><style>html,body{margin:0;width:100%;height:100%;overflow:hidden}body>svg{display:block;width:100%;height:100%}</style><body></body>';});
  const svg=frame.contentDocument!.importNode(w.svg,true);
  svg.setAttribute('viewBox',`${b.x} ${b.y} ${b.right-b.x} ${b.bottom-b.y}`);svg.setAttribute('preserveAspectRatio','xMidYMid meet');
  // Scripts remain blocked by the sandbox/CSP; active links and foreign UI are removed too.
  svg.querySelectorAll('script,foreignObject,animate,animateTransform,animateMotion,set').forEach(e=>e.remove());
  svg.querySelectorAll('*').forEach(e=>{for(const a of [...e.attributes])if(a.name.startsWith('on'))e.removeAttribute(a.name);});
  frame.contentDocument!.body.replaceChildren(svg);
  return svg;
}
