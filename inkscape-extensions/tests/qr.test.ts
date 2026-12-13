import assert from 'node:assert/strict';
import { test } from 'node:test';
import { generateQR, hatchRegions, normalizeURL, QR_DEFAULTS, type Point } from '../src/qr';
const options = { ...QR_DEFAULTS, url: 'https://example.com' };

function components(grid: boolean[][]): number {
  const seen=new Set<string>();let count=0;
  for(let y=0;y<grid.length;y++)for(let x=0;x<grid.length;x++){
    if(!grid[y]![x]||seen.has(`${x},${y}`))continue;
    count++;const pending=[[x,y]];seen.add(`${x},${y}`);
    while(pending.length){const [x,y]=pending.pop()!;for(const [dx,dy] of [[1,0],[-1,0],[0,1],[0,-1]]){
      const nx=x!+dx!,ny=y!+dy!,key=`${nx},${ny}`;
      if(grid[ny]?.[nx]&&!seen.has(key)){seen.add(key);pending.push([nx,ny]);}
    }}
  }
  return count;
}
test('QR trajectories are deterministic, connected by black region, and vary independently of encoded data',()=>{
  const a=generateQR(options),b=generateQR(options),c=generateQR({...options,seed:128});
  assert.equal(a.options.url,'https://example.com/');assert.equal(a.path,b.path);assert.notEqual(a.path,c.path);assert.deepEqual(a.grid,c.grid);
  assert.equal(a.trails.length,components(a.grid));assert.ok(a.hatchSegments>500);
  assert.match(a.path,/^M/);assert.equal((a.path.match(/M/g)||[]).length,a.trails.length);
  assert.ok(a.length>1000);
});
test('round pen footprints stay in black cells and outside white holes and the quiet zone',()=>{
  const d=generateQR({...options,irregularity:100}),m=d.moduleSize,r=d.options.pen/2;
  const sample=(p:Point)=>{
    const x=Math.floor(p.x/m)-4,y=Math.floor(p.y/m)-4;
    assert.equal(d.grid[y]?.[x],true,'a centerline crossed a white cell');
    for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++){
      const cx=x+dx,cy=y+dy;if(d.grid[cy]?.[cx])continue;
      const left=(cx+4)*m,top=(cy+4)*m;
      const distance=Math.hypot(Math.max(left-p.x,0,p.x-left-m),Math.max(top-p.y,0,p.y-top-m));
      assert.ok(distance>=r-3e-5,`pen footprint crossed white at ${p.x},${p.y}`);
    }
  };
  for(const trail of d.trails)for(let i=1;i<trail.length;i++){
    const a=trail[i-1]!,b=trail[i]!,steps=Math.max(1,Math.ceil(Math.hypot(b.x-a.x,b.y-a.y)/(r/2)));
    for(let j=0;j<=steps;j++)sample({x:a.x+(b.x-a.x)*j/steps,y:a.y+(b.y-a.y)*j/steps});
  }
});
test('density and pen width determine hatch count',()=>{
  const light=generateQR({...options,density:50}),dense=generateQR({...options,density:120}),wide=generateQR({...options,pen:.6});
  assert.ok(dense.hatchSegments>light.hatchSegments*1.8);assert.ok(wide.hatchSegments<generateQR(options).hatchSegments*.7);
  assert.ok(generateQR({...options,density:20}).hatchSegments<light.hatchSegments,'the density range must allow open, visible scribbles');
});
test('hatching connects a ring around a white hole and keeps separate islands separate',()=>{
  const outer=[{x:0,y:0},{x:10,y:0},{x:10,y:10},{x:0,y:10}];
  const hole=[{x:2,y:2},{x:2,y:8},{x:8,y:8},{x:8,y:2}];
  const island=[{x:4,y:4},{x:6,y:4},{x:6,y:6},{x:4,y:6}];
  const result=hatchRegions([outer,hole,island],.3,0,0);
  assert.equal(result.trails.length,2);
});
test('wide and tall regions use long reversing strokes along their major axis',()=>{
  for(const vertical of [false,true]){
    const width=vertical?1:12,height=vertical?12:1;
    const result=hatchRegions([[{x:0,y:0},{x:width,y:0},{x:width,y:height},{x:0,y:height}]],.2,.15,72417);
    assert.equal(result.trails.length,1);
    let total=0,long=0;const directions:number[]=[],slopes:number[]=[];
    for(const trail of result.trails)for(let i=1;i<trail.length;i++){
      const a=trail[i-1]!,b=trail[i]!,length=Math.hypot(b.x-a.x,b.y-a.y);total+=length;
      assert.ok(a.x>0&&a.x<width&&a.y>0&&a.y<height,'a perimeter vertex was traced');
      const major=vertical?b.y-a.y:b.x-a.x,minor=vertical?b.x-a.x:b.y-a.y;
      if(Math.abs(major)>10){long+=length;directions.push(Math.sign(major));slopes.push(minor/major);}
    }
    assert.ok(long>total*.8,'most of the drawing should span the whole region');
    assert.ok(directions.length>=3);
    assert.ok(directions.slice(1).every((value,i)=>value===-directions[i]!),'long passes should reverse direction');
    assert.ok(Math.max(...slopes)-Math.min(...slopes)>.001,'return passes need slight angle variation');
  }
});
test('vertical preference changes the fill direction while preserving long horizontal corridors',()=>{
  assert.equal(QR_DEFAULTS.preferVertical,false);
  const rectangle=(width:number,height:number)=>[[{x:0,y:0},{x:width,y:0},{x:width,y:height},{x:0,y:height}]];
  const square=rectangle(3,3);
  assert.deepEqual(hatchRegions(square,.2,.15,42),hatchRegions(square,.2,.15,42,false));
  for(const preferVertical of [false,true]){
    const trail=hatchRegions(square,.2,.15,42,preferVertical).trails[0]!;
    for(let i=1;i<trail.length;i++){
      const a=trail[i-1]!,b=trail[i]!;
      assert.ok(Math.abs(preferVertical?b.y-a.y:b.x-a.x)>2.5,'the square should fill along the requested axis');
    }
  }
  const corridor=hatchRegions(rectangle(12,1),.2,.15,42,true).trails[0]!;
  assert.ok(corridor.slice(1).every((p,i)=>Math.abs(p.x-corridor[i]!.x)>10),'a vertical preference must keep long strokes in a narrow horizontal corridor');
  const original=generateQR(options),vertical=generateQR({...options,preferVertical:true});
  assert.notEqual(original.path,vertical.path);assert.deepEqual(original.grid,vertical.grid);
  assert.equal(vertical.path,generateQR({...options,preferVertical:true}).path);
  const verticalLength=(trails:Point[][])=>trails.reduce((total,trail)=>total+trail.slice(1).reduce((sum,p,i)=>{
    const a=trail[i]!;return sum+(Math.abs(p.y-a.y)>Math.abs(p.x-a.x)?Math.hypot(p.x-a.x,p.y-a.y):0);
  },0),0);
  assert.ok(verticalLength(vertical.trails)/vertical.length>verticalLength(original.trails)/original.length+.05,'the preference should visibly increase the proportion of vertical drawing in a complete QR');
});
test('returns are direct angled zigzags, without a short perpendicular link or a parallel return',()=>{
  for(const vertical of [false,true]){
    const width=vertical?1:12,height=vertical?12:1;
    const result=hatchRegions([[{x:0,y:0},{x:width,y:0},{x:width,y:height},{x:0,y:height}]],.2,.15,72417);
    const points=result.trails[0]!,ends:number[]=[],advances:number[]=[];
    for(let i=1;i<points.length;i++){
      const a=points[i-1]!,b=points[i]!;
      const major=vertical?b.y-a.y:b.x-a.x,minor=vertical?b.x-a.x:b.y-a.y;
      assert.ok(Math.abs(major)>10.2,'a short side-step still separates the long passes');
      assert.ok(Math.abs(minor)>1e-5,'a return is parallel to the band axis');
      advances.push(Math.abs(minor));
      const end=vertical?b.y:b.x;if(end<6)ends.push(end);
      if(i>1){
        const previous=points[i-2]!,ux=a.x-previous.x,uy=a.y-previous.y,vx=b.x-a.x,vy=b.y-a.y;
        const scale=Math.hypot(ux,uy)*Math.hypot(vx,vy);
        assert.ok((ux*vx+uy*vy)/scale<-.97,'the pen should reverse directly at one vertex');
        assert.ok(Math.abs(ux*vy-uy*vx)/scale>1e-5,'consecutive return strokes should not be parallel');
      }
    }
    assert.ok(Math.max(...ends)-Math.min(...ends)>.02,'turning points should have visible variation');
    assert.ok(Math.max(...advances)-Math.min(...advances)>.03,'turn spacing should vary');
  }
});
test('a finder-shaped region uses full-width top/bottom and full-height side strokes',()=>{
  const result=hatchRegions([
    [{x:0,y:0},{x:9,y:0},{x:9,y:9},{x:0,y:9}],
    [{x:1,y:1},{x:1,y:8},{x:8,y:8},{x:8,y:1}],
    [{x:3,y:3},{x:6,y:3},{x:6,y:6},{x:3,y:6}],
  ],.2,.12,42);
  assert.equal(result.trails.length,2);
  let horizontal=0,vertical=0,centre=0;
  for(const trail of result.trails)for(let i=1;i<trail.length;i++){
    const a=trail[i-1]!,b=trail[i]!;
    if(Math.abs(b.x-a.x)>7.5&&Math.abs(b.y-a.y)<1)horizontal++;
    if(Math.abs(b.y-a.y)>7.5&&Math.abs(b.x-a.x)<1)vertical++;
    if(a.x>3&&a.x<6&&b.x>3&&b.x<6&&a.y>3&&a.y<6&&b.y>3&&b.y<6&&Math.abs(b.x-a.x)>2.5)centre++;
  }
  assert.ok(horizontal>=4,'top/bottom runs must cross the full nine-module span');
  assert.ok(vertical>=4,'side runs must cross the full nine-module span');
  assert.ok(centre>=3,'the centre must be filled as a whole three-module-wide region');
});
test('URL and physical limits fail clearly without generating invalid geometry',()=>{
  assert.equal(normalizeURL('example.com/a?q=hello world'),'https://example.com/a?q=hello%20world');
  assert.match(normalizeURL('https://example.com/日本'),/%E6/);
  for(const url of ['', 'ftp://example.com', 'mailto:me@example.com', 'javascript:alert(1)', 'https://', 'https://example.com/'+ 'a'.repeat(2000)])assert.throws(()=>generateQR({...options,url}));
  for(const patch of [{pen:5},{size:0},{density:NaN},{irregularity:101},{seed:1.2}])assert.throws(()=>generateQR({...options,...patch}));
  assert.throws(()=>generateQR({...options,size:500,pen:.05,density:160}),/Too many|Too detailed|too detailed/i);
});
