/** Geometry in document coordinates. Subpaths remain independent pen strokes. */
export type Point = { x: number; y: number };
export type Segment = { kind: 'L' | 'Q' | 'C'; end: Point; c1?: Point; c2?: Point };
export type Trail = { start: Point; segments: Segment[] };
export type Bounds = { x: number; y: number; right: number; bottom: number };
export const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const mid = (a: Point, b: Point): Point => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
export function pointDistance(p: Point, a: Point, b: Point) {
  const dx = b.x - a.x, dy = b.y - a.y, n = dx * dx + dy * dy;
  const t = n ? Math.max(0, Math.min(1, ((p.x-a.x)*dx+(p.y-a.y)*dy)/n)) : 0;
  return distance(p, { x: a.x + t * dx, y: a.y + t * dy });
}
export function flatten(trail: Trail, tolerance: number): Point[] {
  if (!(tolerance > 0)) throw new Error('Curve tolerance must be positive.');
  const points = [trail.start];
  const split = (a: Point, s: Segment, depth: number) => {
    if (points.length > 200000) throw new Error('A stroke is too complex. Increase curve tolerance.');
    if (s.kind === 'L') { points.push(s.end); return; }
    const b = s.c1!, c = s.kind === 'C' ? s.c2! : s.end, d = s.end;
    const error = Math.max(pointDistance(b, a, d), s.kind === 'C' ? pointDistance(c, a, d) : 0);
    if (error <= tolerance) { points.push(d); return; }
    if (depth >= 24) throw new Error('Curve subdivision limit exceeded.');
    const ab = mid(a,b), bc = mid(b,c);
    if (s.kind === 'Q') {
      const center = mid(ab,bc);
      split(a,{kind:'Q',c1:ab,end:center},depth+1); split(center,{kind:'Q',c1:bc,end:d},depth+1);
    } else {
      const cd=mid(c,d), abc=mid(ab,bc), bcd=mid(bc,cd), center=mid(abc,bcd);
      split(a,{kind:'C',c1:ab,c2:abc,end:center},depth+1); split(center,{kind:'C',c1:bcd,c2:cd,end:d},depth+1);
    }
  };
  let start = trail.start;
  for (const s of trail.segments) { split(start,s,0); start=s.end; }
  return points;
}
/** Reduce sampled line moves in physical units, retaining endpoints and significant retracing. */
export function simplifyPolyline(points:Point[],tolerance:number):Point[] {
  if(!(tolerance>0))throw new Error('Polyline tolerance must be positive.');
  if(points.length<3)return points.slice();
  const keep=new Uint8Array(points.length),pending:[number,number][]=[[0,points.length-1]];
  keep[0]=keep[points.length-1]=1;
  while(pending.length){
    const [first,last]=pending.pop()!,a=points[first]!,b=points[last]!;
    let error=tolerance,split=-1;
    for(let i=first+1;i<last;i++){
      const d=pointDistance(points[i]!,a,b);
      if(d>error){error=d;split=i;}
    }
    if(split<0){
      // Distance alone would erase a collinear stroke that intentionally doubles back.
      const length=distance(a,b);
      if(length){
        let furthest=0,peak=first;
        for(let i=first+1;i<last;i++){
          const p=points[i]!,along=((p.x-a.x)*(b.x-a.x)+(p.y-a.y)*(b.y-a.y))/length;
          if(furthest-along>tolerance&&peak>first){split=peak;break;}
          if(along>furthest){furthest=along;peak=i;}
        }
      }
    }
    if(split>=0){keep[split]=1;pending.push([first,split],[split,last]);}
  }
  return points.filter((_p,i)=>keep[i]);
}
export function mapTrail(trail: Trail, map: (p: Point) => Point): Trail {
  return { start: map(trail.start), segments: trail.segments.map(s => ({ kind:s.kind,end:map(s.end),...(s.c1?{c1:map(s.c1)}:{}),...(s.c2?{c2:map(s.c2)}:{}) })) };
}
export function bounds(points: Point[]): Bounds {
  if (!points.length) throw new Error('Select at least one stroke.');
  let x=Infinity,y=Infinity,right=-Infinity,bottom=-Infinity;
  for(const p of points){x=Math.min(x,p.x);y=Math.min(y,p.y);right=Math.max(right,p.x);bottom=Math.max(bottom,p.y);}
  return {x,y,right,bottom};
}
const inside = (p:Point,b:Bounds) => p.x>=b.x && p.x<=b.right && p.y>=b.y && p.y<=b.bottom;
function cross(a:Point,b:Point,c:Point){return (b.x-a.x)*(c.y-a.y)-(b.y-a.y)*(c.x-a.x);}
export function intersects(a:Point,b:Point,c:Point,d:Point) {
  const epsilon=1e-9;
  if(Math.max(a.x,b.x)+epsilon<Math.min(c.x,d.x)||Math.max(c.x,d.x)+epsilon<Math.min(a.x,b.x)||Math.max(a.y,b.y)+epsilon<Math.min(c.y,d.y)||Math.max(c.y,d.y)+epsilon<Math.min(a.y,b.y))return false;
  return cross(a,b,c)*cross(a,b,d)<=epsilon && cross(c,d,a)*cross(c,d,b)<=epsilon;
}
export function boxHits(points:Point[],b:Bounds) {
  if(points.some(p=>inside(p,b)))return true;
  const corners=[{x:b.x,y:b.y},{x:b.right,y:b.y},{x:b.right,y:b.bottom},{x:b.x,y:b.bottom}];
  return points.slice(1).some((p,i)=>corners.some((c,j)=>intersects(points[i]!,p,c,corners[(j+1)%4]!)));
}
export function penHits(points:Point[],pen:Point[],radius:number) {
  if(points.length===1&&pen.slice(1).some((p,i)=>pointDistance(points[0]!,pen[i]!,p)<=radius))return true;
  for(const p of pen)if(points.length===1?distance(p,points[0]!)<=radius:points.slice(1).some((q,i)=>pointDistance(p,points[i]!,q)<=radius))return true;
  for(let i=1;i<points.length;i++)for(let j=1;j<pen.length;j++){
    const a=points[i-1]!,b=points[i]!,c=pen[j-1]!,d=pen[j]!;
    if(intersects(a,b,c,d)||Math.min(pointDistance(a,c,d),pointDistance(b,c,d),pointDistance(c,a,b),pointDistance(d,a,b))<=radius)return true;
  }
  return false;
}

/** SVG endpoint arcs, subdivided to cubic pieces before bounded flattening. */
function arc(start:Point,end:Point,rx:number,ry:number,rotation:number,large:number,sweep:number):Segment[] {
  rx=Math.abs(rx);ry=Math.abs(ry);
  if(!rx||!ry)return [{kind:'L',end}];
  if(distance(start,end)<1e-12)return [];
  const phi=rotation*Math.PI/180,cs=Math.cos(phi),sn=Math.sin(phi),dx=(start.x-end.x)/2,dy=(start.y-end.y)/2;
  const xp=cs*dx+sn*dy,yp=-sn*dx+cs*dy,scale=xp*xp/(rx*rx)+yp*yp/(ry*ry);
  if(scale>1){rx*=Math.sqrt(scale);ry*=Math.sqrt(scale);}
  const f=(large===sweep?-1:1)*Math.sqrt(Math.max(0,(rx*rx*ry*ry-rx*rx*yp*yp-ry*ry*xp*xp)/(rx*rx*yp*yp+ry*ry*xp*xp)));
  const cxp=f*rx*yp/ry,cyp=-f*ry*xp/rx,cx=cs*cxp-sn*cyp+(start.x+end.x)/2,cy=sn*cxp+cs*cyp+(start.y+end.y)/2;
  let theta=Math.atan2((yp-cyp)/ry,(xp-cxp)/rx),delta=Math.atan2((-yp-cyp)/ry,(-xp-cxp)/rx)-theta;
  if(sweep&&delta<0)delta+=2*Math.PI;if(!sweep&&delta>0)delta-=2*Math.PI;
  // Small angular pieces keep the cubic approximation far below typical pen tolerances.
  const count=Math.ceil(Math.abs(delta)/(Math.PI/16)),step=delta/count,result:Segment[]=[];
  const at=(t:number):Point=>({x:cx+rx*cs*Math.cos(t)-ry*sn*Math.sin(t),y:cy+rx*sn*Math.cos(t)+ry*cs*Math.sin(t)});
  const derivative=(t:number):Point=>({x:-rx*cs*Math.sin(t)-ry*sn*Math.cos(t),y:-rx*sn*Math.sin(t)+ry*cs*Math.cos(t)});
  for(let i=0;i<count;i++){const next=theta+step,k=4/3*Math.tan(step/4),a=at(theta),b=at(next),da=derivative(theta),db=derivative(next);result.push({kind:'C',c1:{x:a.x+k*da.x,y:a.y+k*da.y},c2:{x:b.x-k*db.x,y:b.y-k*db.y},end:i===count-1?end:b});theta=next;}
  return result;
}
export function parsePath(d:string):Trail[] {
  // Arc flags are single characters in SVG, including compact forms such as 0110.
  let index=0,command='',previous='',p:Point={x:0,y:0},origin=p,control:Point|undefined,trail:Trail|undefined;
  const trails:Trail[]=[];
  const skip=()=>{while(/[\s,]/.test(d[index]||'~'))index++;};
  const number=(flag=false):number=>{skip();const m=d.slice(index).match(flag?/^[01]/:/^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/);if(!m)throw new Error('Malformed SVG path data.');index+=m[0].length;const n=Number(m[0]);if(!Number.isFinite(n))throw new Error('Non-finite SVG coordinate.');return n;};
  const append=(s:Segment)=>{if(!trail)throw new Error('SVG path must begin with a move.');trail.segments.push(s);p=s.end;};
  while(true){
    skip();if(index>=d.length)break;
    if(/[a-zA-Z]/.test(d[index]!)){command=d[index++]!;}else if(!command)throw new Error('Missing SVG path command.');
    const c=command.toUpperCase(),relative=command!==c,base=p;
    const point=():Point=>{const x=number(),y=number();return {x:x+(relative?base.x:0),y:y+(relative?base.y:0)};};
    let nextControl:Point|undefined;
    if(c==='M'){p=point();origin=p;trail={start:p,segments:[]};trails.push(trail);command=relative?'l':'L';}
    else if(c==='L')append({kind:'L',end:point()});
    else if(c==='H')append({kind:'L',end:{x:number()+(relative?base.x:0),y:p.y}});
    else if(c==='V')append({kind:'L',end:{x:p.x,y:number()+(relative?base.y:0)}});
    else if(c==='C'){const c1=point(),c2=point(),end=point();append({kind:'C',c1,c2,end});nextControl=c2;}
    else if(c==='S'){const c1=control&&['C','S'].includes(previous)?{x:2*p.x-control.x,y:2*p.y-control.y}:p,c2=point(),end=point();append({kind:'C',c1,c2,end});nextControl=c2;}
    else if(c==='Q'){const c1=point(),end=point();append({kind:'Q',c1,end});nextControl=c1;}
    else if(c==='T'){const c1=control&&['Q','T'].includes(previous)?{x:2*p.x-control.x,y:2*p.y-control.y}:p,end=point();append({kind:'Q',c1,end});nextControl=c1;}
    else if(c==='A'){const rx=number(),ry=number(),angle=number(),large=number(true),sweep=number(true),end=point();for(const s of arc(p,end,rx,ry,angle,large,sweep))append(s);p=end;}
    else if(c==='Z'){append({kind:'L',end:origin});command='';}
    else throw new Error(`Unsupported SVG path command ${command}.`);
    control=nextControl;previous=c;
    if(trails.length>100000||index>20000000)throw new Error('SVG path complexity limit exceeded.');
  }
  return trails.filter(t=>t.segments.length>0);
}
