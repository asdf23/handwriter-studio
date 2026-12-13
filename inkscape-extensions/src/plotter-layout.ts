import {bounds,type Bounds,type Point} from './plotter-geometry';
import {drawingSize,plotPoint,type PlotterSettings,type Stroke} from './plotter-gcode';
const SVG='http://www.w3.org/2000/svg';
export const rotationLabel=(rotation:PlotterSettings['rotation'])=>rotation===0?'No rotation':rotation===90?'90° clockwise':rotation===180?'180°':'90° counterclockwise';
export function bedLayout(svg:SVGSVGElement,documentBounds:Bounds,scale:Point,s:PlotterSettings,strokes:Stroke[]){
  const size=drawingSize(documentBounds,scale,s.rotation),map=(p:Point)=>plotPoint(p,documentBounds,scale,s);
  const page=[{x:documentBounds.x,y:documentBounds.y},{x:documentBounds.right,y:documentBounds.y},{x:documentBounds.right,y:documentBounds.bottom},{x:documentBounds.x,y:documentBounds.bottom}].map(map);
  const paths=strokes.map(stroke=>({color:stroke.color,points:stroke.points.map(map)})),points=paths.flatMap(p=>p.points);
  const selected=points.length?bounds(points):undefined;
  const pageBounds=bounds(page),pageFits=pageBounds.x>=-.0001&&pageBounds.y>=-.0001&&pageBounds.right<=s.bedWidth+.0001&&pageBounds.bottom<=s.bedHeight+.0001;
  const physical=(p:Point):Point=>({x:p.x,y:s.origin==='bottom-left'?s.bedHeight-p.y:p.y});
  const extent=bounds([{x:0,y:0},{x:s.bedWidth,y:s.bedHeight},...page.map(physical)]);
  const unit=Math.min(200/Math.max(1,extent.right-extent.x),155/Math.max(1,extent.bottom-extent.y));
  const left=40+(200-(extent.right-extent.x)*unit)/2,top=20+(155-(extent.bottom-extent.y)*unit)/2;
  const at=(p:Point):Point=>({x:left+(p.x-extent.x)*unit,y:top+(p.y-extent.y)*unit});
  const machine=(p:Point)=>at(physical(p));
  svg.setAttribute('viewBox','0 0 280 215');svg.replaceChildren();
  const create=(tag:string,attrs:Record<string,string|number>,label?:string)=>{
    const e=svg.ownerDocument.createElementNS(SVG,tag);for(const [k,v] of Object.entries(attrs))e.setAttribute(k,String(v));if(label)e.textContent=label;svg.append(e);return e;
  };
  const bed=at({x:0,y:0});
  create('rect',{x:bed.x,y:bed.y,width:s.bedWidth*unit,height:s.bedHeight*unit,fill:'#eff3ee',stroke:'#8d9f94','stroke-width':1});
  const pb=bounds(page.map(machine));
  create('rect',{x:pb.x,y:pb.y,width:pb.right-pb.x,height:pb.bottom-pb.y,fill:'none',stroke:'#687b74','stroke-width':1,'stroke-dasharray':'4 3'});
  const fits=!selected||(selected.x>=-.0001&&selected.y>=-.0001&&selected.right<=s.bedWidth+.0001&&selected.bottom<=s.bedHeight+.0001);
  if(selected){
    const a=machine({x:selected.x,y:selected.y}),b=machine({x:selected.right,y:selected.bottom});
    create('rect',{x:Math.min(a.x,b.x),y:Math.min(a.y,b.y),width:Math.abs(a.x-b.x),height:Math.abs(a.y-b.y),fill:fits?'#05b7dc18':'#b8413122',stroke:fits?'#078da9':'#b84131','stroke-width':1.5});
  }
  for(const path of paths)create('path',{d:path.points.map((p,i)=>{const q=machine(p);return `${i?'L':'M'}${q.x} ${q.y}`;}).join(' '),fill:'none',stroke:path.color,'stroke-width':1.4,'stroke-linecap':'round','stroke-linejoin':'round'});
  const zero=machine({x:0,y:0}),dy=s.origin==='bottom-left'?-1:1;
  create('circle',{cx:zero.x,cy:zero.y,r:2.8,fill:'#173e34'});
  create('path',{d:`M${zero.x+4} ${zero.y}h28m-5 -3 5 3-5 3 M${zero.x} ${zero.y+4*dy}v${28*dy}m-3 ${-5*dy} 3 ${5*dy} 3 ${-5*dy}`,fill:'none',stroke:'#173e34','stroke-width':1.6});
  create('text',{x:zero.x-6,y:zero.y+5,'text-anchor':'end',fill:'#173e34','font-size':20},'0,0');
  create('text',{x:zero.x+36,y:zero.y+5,fill:'#173e34','font-size':20},'+X');
  create('text',{x:zero.x+6,y:zero.y+38*dy,fill:'#173e34','font-size':20},'+Y');
  return {size,selected,fits,pageFits};
}
