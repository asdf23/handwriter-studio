import { bounds, flatten, mapTrail, simplifyPolyline, type Bounds, type Point, type Segment, type Trail } from './plotter-geometry';
export type Stroke = { id:string; sourceId:string; color:string; trail:Trail; points:Point[] };
export type PlotterSettings = {
  baud:number; protocol:'grbl'|'marlin'; drawSpeed:number; travelSpeed:number; penUp:string; penDown:string;
  penDelay:number; tolerance:number; origin:'top-left'|'bottom-left'; rotation:0|90|180|270; offsetX:number; offsetY:number;
  bedWidth:number; bedHeight:number; cubic:boolean; quadratic:boolean; nurbs:boolean; startup:string; finish:string;
  ackTimeout:number; connectDelay:number;
};
export const PLOTTER_DEFAULTS:PlotterSettings = {
  baud:115200,protocol:'marlin',drawSpeed:800,travelSpeed:3000,penUp:'M280 P0 S30',penDown:'M280 P0 S0',penDelay:.05,
  tolerance:.05,origin:'bottom-left',rotation:0,offsetX:0,offsetY:0,bedWidth:210,bedHeight:300,
  cubic:false,quadratic:false,nurbs:false,startup:'',finish:'',ackTimeout:120,connectDelay:2,
};
export function validateSettings(s:PlotterSettings) {
  const ranges:Partial<Record<keyof PlotterSettings,[number,number]>>={baud:[1200,1000000],drawSpeed:[1,100000],travelSpeed:[1,100000],penDelay:[0,10],tolerance:[.001,1],offsetX:[-10000,10000],offsetY:[-10000,10000],bedWidth:[1,10000],bedHeight:[1,10000],ackTimeout:[1,600],connectDelay:[0,10]};
  for(const [key,range] of Object.entries(ranges)){const v=s[key as keyof PlotterSettings];if(typeof v!=='number'||!Number.isFinite(v)||v<range[0]!||v>range[1]!)throw new Error(`Invalid ${key}: expected ${range[0]}–${range[1]}.`);}
  if(!['grbl','marlin'].includes(s.protocol)||!['top-left','bottom-left'].includes(s.origin))throw new Error('Choose a supported protocol and origin.');
  if(![0,90,180,270].includes(s.rotation))throw new Error('Choose a drawing rotation of 0°, 90°, 180° or 270°.');
  for(const key of ['cubic','quadratic','nurbs'] as const)if(typeof s[key]!=='boolean')throw new Error('Invalid curve setting.');
  for(const key of ['penUp','penDown','startup','finish'] as const){if(typeof s[key]!=='string'||s[key].length>4000||/[^\x20-\x7e\r\n\t]/.test(s[key]))throw new Error('Commands must contain printable ASCII G-code.');}
  if(!s.penUp.trim()||!s.penDown.trim())throw new Error('Enter both pen up and pen down commands.');
  return s;
}
export type PlotJob = { lines:string[]; bounds:Bounds; strokes:number; color:string; kind:'plot'|'box' };
export function drawingSize(documentBounds:Bounds,scale:Point,rotation:PlotterSettings['rotation']):Point {
  const width=(documentBounds.right-documentBounds.x)*scale.x,height=(documentBounds.bottom-documentBounds.y)*scale.y;
  return rotation===90||rotation===270?{x:height,y:width}:{x:width,y:height};
}
/** Rotation is clockwise on the SVG page, before converting its downward Y to machine Y. */
export function plotPoint(p:Point,documentBounds:Bounds,scale:Point,s:PlotterSettings):Point {
  const x=(p.x-documentBounds.x)*scale.x,y=(p.y-documentBounds.y)*scale.y;
  const width=(documentBounds.right-documentBounds.x)*scale.x,height=(documentBounds.bottom-documentBounds.y)*scale.y;
  const rotated=s.rotation===90?{x:height-y,y:x}:s.rotation===180?{x:width-x,y:height-y}:s.rotation===270?{x:y,y:width-x}:{x,y};
  const size=drawingSize(documentBounds,scale,s.rotation);
  return {x:rotated.x+s.offsetX,y:(s.origin==='bottom-left'?size.y-rotated.y:rotated.y)+s.offsetY};
}
function penCommands(s:PlotterSettings,down:boolean):string[] {
  const delay=Math.round((s.protocol==='marlin'?s.penDelay*1000:s.penDelay)*10000)/10000;
  return [s.protocol==='marlin'?'M400':'G4 P0',...(down?s.penDown:s.penUp).split(/\r?\n/).map(l=>l.trim()).filter(Boolean),...(delay?[`G4 P${delay}`]:[])];
}
export function compilePenTest(settings:PlotterSettings,down:boolean){
  const s=validateSettings(settings);
  return {lines:[...penCommands(s,down),...(s.protocol==='marlin'?['M400']:[])],kind:down?'pen-down':'pen-up',color:'#000000'};
}
export function compileHome(settings:PlotterSettings){
  const s=validateSettings(settings);
  // Always physically home: a reported zero is not evidence of the carriage's position.
  return {lines:['G21','G90',...(s.protocol==='grbl'?['G17','G94']:[]),...penCommands(s,false),s.protocol==='marlin'?'G28 X Y':'$H',...(s.protocol==='marlin'?['M400']:[])],kind:'home',color:'#000000'};
}
export function compileJob(strokes:Stroke[],documentBounds:Bounds,scale:Point,settings:PlotterSettings,kind:'plot'|'box'='plot'):PlotJob {
  const s=validateSettings(settings);
  if(!strokes.length)throw new Error('Select at least one stroke.');
  if(new Set(strokes.map(p=>p.color)).size!==1)throw new Error('Only one pen color may be plotted at a time.');
  const map=(p:Point):Point=>plotPoint(p,documentBounds,scale,s);
  const trails=strokes.map(p=>mapTrail(p.trail,map));
  const points=trails.flatMap(t=>flatten(t,s.tolerance));
  const b=bounds(points);
  // The control hull also bounds native spline motion; conservatively reject an out-of-bed hull.
  const motionBounds=bounds(trails.flatMap(t=>[t.start,...t.segments.flatMap(v=>[v.end,...(v.c1?[v.c1]:[]),...(v.c2?[v.c2]:[])])]));
  if(motionBounds.x<-.0001||motionBounds.y<-.0001||motionBounds.right>s.bedWidth+.0001||motionBounds.bottom>s.bedHeight+.0001)throw new Error(`Selection exceeds the ${s.bedWidth} × ${s.bedHeight} mm drawing limits. Adjust origin, offsets or bed size.`);
  const n=(v:number)=>{if(!Number.isFinite(v))throw new Error('Non-finite plot coordinate.');return String(Math.round(v*10000)/10000);};
  const xy=(p:Point)=>`X${n(p.x)} Y${n(p.y)}`;
  const lines:string[]=[];
  const emit=(text:string)=>{for(const line of text.split(/\r?\n/)){const value=line.trim();if(value)lines.push(value);}};
  const pen=(down:boolean)=>{for(const line of penCommands(s,down))emit(line);};
  for(const line of compileHome(s).lines)emit(line);
  // Custom drawing commands do not run during the pen-up alignment test.
  if(kind==='plot')emit(s.startup);
  const run=(t:Trail)=>{
    emit(`G1 ${xy(t.start)} F${n(s.travelSpeed)}`);pen(true);emit(`G1 F${n(s.drawSpeed)}`);
    let start=t.start,lineStart=t.start;
    let lineSegments:Segment[]=[];
    const flushLines=()=>{
      if(!lineSegments.length)return;
      // Share the error budget between flattening and simplifying across SVG segment boundaries.
      const points=simplifyPolyline(flatten({start:lineStart,segments:lineSegments},s.tolerance/2),s.tolerance/2);
      let previous=xy(lineStart);
      for(const p of points.slice(1)){const target=xy(p);if(target!==previous)emit(`G1 ${target}`);previous=target;}
      lineSegments=[];
    };
    for(const segment of t.segments){
      const end=segment.end;
      const cubic=segment.kind==='C'&&s.cubic,quadratic=segment.kind==='Q'&&s.quadratic&&(Math.abs(segment.c1!.x-start.x)>1e-8||Math.abs(segment.c1!.y-start.y)>1e-8),nurbs=segment.kind!=='L'&&s.nurbs;
      if(cubic||quadratic||nurbs)flushLines();
      if(cubic){emit(`G5 ${xy(end)} I${n(segment.c1!.x-start.x)} J${n(segment.c1!.y-start.y)} P${n(segment.c2!.x-end.x)} Q${n(segment.c2!.y-end.y)}`);}
      else if(quadratic){emit(`G5.1 ${xy(end)} I${n(segment.c1!.x-start.x)} J${n(segment.c1!.y-start.y)}`);}
      else if(nurbs){
        // A degree-2/3 Bézier is exactly a single-span NURBS with unit weights.
        emit(`G5.2 P1 L${segment.kind==='C'?4:3}`);emit(`${xy(segment.c1!)} P1`);
        if(segment.c2)emit(`${xy(segment.c2)} P1`);emit(`${xy(end)} P1`);emit('G5.3');
      } else {if(!lineSegments.length)lineStart=start;lineSegments.push(segment);}
      start=end;
    }
    flushLines();
    pen(false);
  };
  if(kind==='box'){
    // Clockwise as seen on the paper, regardless of the machine's Y direction.
    const top=s.origin==='bottom-left'?b.bottom:b.y,bottom=s.origin==='bottom-left'?b.y:b.bottom;
    const corners=[{x:b.x,y:top},{x:b.right,y:top},{x:b.right,y:bottom},{x:b.x,y:bottom},{x:b.x,y:top}];
    corners.forEach((p,i)=>emit(`G1 ${xy(p)}${i===0?` F${n(s.travelSpeed)}`:''}`));
  } else for(const t of trails)run(t);
  if(kind==='plot'){
    emit(s.finish);
    // Raise again after custom finish commands, then home before reporting completion.
    for(const line of compileHome(s).lines)emit(line);
  }
  // M400 waits for queued Marlin motion; Grbl completion is checked using ?/Idle by the transport.
  if(s.protocol==='marlin'&&kind==='box')emit('M400');
  if(lines.length>500000)throw new Error('The job exceeds 500,000 commands. Increase curve tolerance or select fewer strokes.');
  return {lines,bounds:b,strokes:strokes.length,color:strokes[0]!.color,kind};
}
