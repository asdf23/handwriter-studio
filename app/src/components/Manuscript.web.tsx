import React, { useRef } from 'react';
import type { Point } from '../core/types';
import type { ManuscriptProps } from './manuscript-types';

// Browser preview accepts real stylus pointer events only. Finger and mouse
// contacts select areas for review, and never create handwriting.
export default function Manuscript({ scene,onStroke,onSelect,onActivity }: ManuscriptProps) {
  const current=useRef<{pointerId: number; area: typeof scene.areas[number]; points: Point[]; revision: number; scene: typeof scene} | null>(null);
  const review=useRef<{pointerId: number; areaId: string; x: number; y: number; time: number}|null>(null);
  const svg=useRef<SVGSVGElement>(null);
  function areaAt(event: React.PointerEvent<SVGSVGElement>) {
    const r=svg.current!.getBoundingClientRect(),x=event.clientX-r.left,y=event.clientY-r.top;
    return scene.areas.find(a=>x>=a.x&&x<a.x+a.width&&y>=a.y&&y<a.y+a.height);
  }
  function point(event: React.PointerEvent<SVGSVGElement>, area: typeof scene.areas[number], scale: number): Point {
    const r=svg.current!.getBoundingClientRect();
    return {x:(event.clientX-r.left-area.x)/scale,y:(event.clientY-r.top-area.y)/scale,pressure:event.pressure,time:event.timeStamp};
  }
  function cancel() { current.current=null; onActivity(false); }
  return <svg ref={svg} width="100%" height="100%" style={{display:'block',background:'#fff',touchAction:'none'}}
    aria-label="Manuscript paper. Use a stylus to write; click a sample to review it."
    onPointerDown={event=>{
      const area=areaAt(event);
      if (event.pointerType!=='pen') {
        if(review.current) {review.current=null;return;}
        if(area&&!current.current&&!scene.blocked) review.current={pointerId:event.pointerId,areaId:area.id,x:event.clientX,y:event.clientY,time:event.timeStamp};
        return;
      }
      review.current=null;
      if (!area?.eligible || scene.blocked || current.current) return;
      event.currentTarget.setPointerCapture(event.pointerId);
      current.current={pointerId:event.pointerId,area,points:[point(event,area,scene.scale)],revision:scene.revision,scene};onActivity(true);
    }}
    onPointerMove={event=>{
      const r=review.current;if(r&&r.pointerId===event.pointerId&&Math.hypot(event.clientX-r.x,event.clientY-r.y)>8) review.current=null;
      const c=current.current;if(c?.pointerId===event.pointerId) c.points.push(point(event,c.area,c.scene.scale));
    }}
    onPointerCancel={event=>{review.current=null;if(current.current?.pointerId===event.pointerId) cancel();}}
    onLostPointerCapture={event=>{if(current.current?.pointerId===event.pointerId) cancel();}}
    onPointerUp={event=>{
      if(event.pointerType!=='pen') {
        const r=review.current;review.current=null;
        if(r&&r.pointerId===event.pointerId&&!current.current&&!scene.blocked&&event.timeStamp-r.time<=500&&areaAt(event)?.id===r.areaId) onSelect(r.areaId);
        return;
      }
      const c=current.current;if(!c||c.pointerId!==event.pointerId) return;
      c.points.push(point(event,c.area,c.scene.scale));current.current=null;onActivity(false);
      onStroke({id:crypto.randomUUID(),projectId:c.scene.projectId,areaId:c.area.id,revision:c.revision,inputEpoch:c.scene.inputEpoch,tool:'pen',points:c.points});
    }}>
    {scene.areas.map(a=><g key={a.id}>
      <rect x={a.x} y={a.y} width={a.width} height={a.height} fill="white" stroke="#555" strokeWidth="0.7" />
      {scene.paper.arrangement==='row' ? (['top','middle','baseline'] as const).map(guide=><line key={guide}
        x1={a.x} x2={a.x+a.width} y1={a.y+a.height*scene.paper.guides[guide]} y2={a.y+a.height*scene.paper.guides[guide]}
        stroke="#666" strokeWidth={guide==='baseline'?1.2:0.7} strokeDasharray={guide==='middle'?'4 4':undefined} />) : <>
        <line x1={a.x+a.width/2} x2={a.x+a.width/2} y1={a.y} y2={a.y+a.height} stroke="#888" strokeDasharray="3 5"/>
        <line x1={a.x} x2={a.x+a.width} y1={a.y+a.height/2} y2={a.y+a.height/2} stroke="#888" strokeDasharray="3 5"/>
      </>}
      {a.highlight&&<rect x={a.x+2} y={a.y+2} width={a.width-4} height={a.height-4} fill="none" stroke="black"
        strokeWidth={a.highlight==='invalid'?3:2}/>}
      <text x={a.x+5} y={a.y+12} fontSize="10" fill="#444">{a.statusLabel}</text>
      {a.strokes.map(stroke=><g key={stroke.id}>
        <polyline points={stroke.points.map(p=>`${a.x+p.x*scene.scale},${a.y+p.y*scene.scale}`).join(' ')} fill="none" stroke="black" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
        {stroke.points.every(p=>p.x===stroke.points[0]!.x&&p.y===stroke.points[0]!.y)&&<circle cx={a.x+stroke.points[0]!.x*scene.scale} cy={a.y+stroke.points[0]!.y*scene.scale} r="1.3"/>}
      </g>)}
    </g>)}
    {scene.prompts.map((p,i)=><g key={i} textAnchor="middle" fill="black">
      <text x={p.x} y={p.y} fontSize={26*Math.min(1.2,scene.scale)} fontFamily="serif">{p.character}</text>
      <text x={p.x} y={p.y+Math.max(10,17*scene.scale)} fontSize="10">{p.accepted}/5</text>
    </g>)}
  </svg>;
}
