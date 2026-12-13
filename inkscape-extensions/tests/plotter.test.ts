import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {bounds,boxHits,distance,flatten,mapTrail,parsePath,penHits,simplifyPolyline,type Trail} from '../src/plotter-geometry';
import {compileHome,compileJob,compilePenTest,drawingSize,plotPoint,PLOTTER_DEFAULTS,type Stroke} from '../src/plotter-gcode';
const doc={x:0,y:0,right:100,bottom:80},scale={x:1,y:1};
const SETTINGS={...PLOTTER_DEFAULTS,protocol:'grbl' as const,penUp:'M5',penDown:'M3 S1000',bedWidth:300,bedHeight:300};
const stroke=(d:string,color='#123456'):Stroke=>{const trail=parsePath(d)[0]!;return {id:'a',sourceId:'a',color,trail,points:flatten(trail,.01)};};
test('SVG parser retains moves, closures, repeated coordinates, relative and reflected curves',()=>{
 const trails=parsePath('M1 2 3 4h2v3l1-1z m10 0 q2 4 4 0t4 0c1 2 3 4 5 6s3 4 5 0');
 assert.equal(trails.length,2);assert.deepEqual(trails[0]!.segments.map(s=>s.end),[{x:3,y:4},{x:5,y:4},{x:5,y:7},{x:6,y:6},{x:1,y:2}]);
 assert.deepEqual(trails[1]!.segments[1]!.c1,{x:17,y:-2});assert.deepEqual(trails[1]!.segments[3]!.c1,{x:26,y:10});
 assert.equal(parsePath('M0 0A10 10 0 0110 10')[0]!.segments.at(-1)!.end.x,10);
 for(const d of ['L0 0','M0','M0 0R1 2','M0 0A1 1 0 2 0 0 1','M0 0L1e999 2'])assert.throws(()=>parsePath(d));
});
test('flattening bounds curve error including loops and collinear overshoots',()=>{
 const t=parsePath('M0 0C0 40 40 40 40 0')[0]!,ps=flatten(t,.01);
 for(let i=0;i<=1000;i++){const u=i/1000,v=1-u,p={x:120*v*u*u+40*u*u*u,y:120*v*v*u+120*v*u*u};assert.ok(penHits(ps,[p],.011));}
 assert.ok(flatten(parsePath('M0 0C40 0-40 0 0 0')[0]!,.01).some(p=>p.x>1));
 const loop=flatten(parsePath('M0 0C30 40-30 40 0 0')[0]!,.01);assert.ok(loop.length>30);assert.ok(bounds(loop).bottom>20);
});
test('box and drawn-line hit tests include crossings, endpoints and dots without selecting nearby strokes',()=>{
 const ps=[{x:0,y:5},{x:20,y:5}];assert.ok(boxHits(ps,{x:9,y:4,right:11,bottom:6}));
 assert.ok(penHits(ps,[{x:10,y:0},{x:10,y:10}],0));assert.ok(penHits([{x:10,y:5}],[{x:0,y:5},{x:20,y:5}],.1));
 assert.equal(penHits(ps,[{x:0,y:6},{x:20,y:6}],.1),false);assert.equal(boxHits(ps,{x:21,y:0,right:22,bottom:10}),false);
});
test('one-color jobs preserve drawing position, order, pen lifts and physical units',()=>{
 const a=stroke('M10 20L30 40'),b={...stroke('M60 20L70 30'),id:'b'};
 const job=compileJob([a,b],doc,scale,SETTINGS);
 assert.deepEqual(job.lines.slice(0,4),['G21','G90','G17','G94']);assert.ok(job.lines.includes('G1 X10 Y60 F3000'));assert.ok(job.lines.includes('G1 X30 Y40'));
 assert.equal(job.lines.filter(s=>s==='M3 S1000').length,2);assert.equal(job.lines.filter(s=>s==='M5').length,4);
 const other=compileJob([b],doc,scale,SETTINGS);assert.ok(other.lines.includes('G1 X60 Y60 F3000'));
 assert.throws(()=>compileJob([a,{...b,color:'#000000'}],doc,scale,SETTINGS),/one pen color/);
 assert.throws(()=>compileJob([],doc,scale,SETTINGS),/Select/);
 const shifted=compileJob([a],{x:-10,y:-20,right:90,bottom:60},{x:2,y:2},{...SETTINGS,offsetX:5,offsetY:7});assert.ok(shifted.lines.includes('G1 X45 Y87 F3000'));
});
test('test box stays pen-up at travel speed and goes clockwise with either Y orientation',()=>{
 for(const origin of ['top-left','bottom-left'] as const){
  const job=compileJob([stroke('M10 20L30 40')],doc,scale,{...SETTINGS,origin,startup:'M3 S1000',finish:'M3 S1000'},'box');
  const moves=job.lines.filter(s=>s.startsWith('G1 X'));
  assert.deepEqual(moves,origin==='top-left'?['G1 X10 Y20 F3000','G1 X30 Y20','G1 X30 Y40','G1 X10 Y40','G1 X10 Y20']:['G1 X10 Y60 F3000','G1 X30 Y60','G1 X30 Y40','G1 X10 Y40','G1 X10 Y60']);
  assert.equal(job.lines.includes(SETTINGS.penDown),false);assert.equal(job.lines.includes(`G1 F${SETTINGS.drawSpeed}`),false);
  assert.ok(job.lines.indexOf('M5')<job.lines.indexOf('$H'));assert.ok(job.lines.indexOf('$H')<job.lines.indexOf(moves[0]!));
 }
});
test('every plot physically homes after pen-up, including consecutive jobs and before custom startup motion',()=>{
 for(const protocol of ['marlin','grbl'] as const){
  const settings={...PLOTTER_DEFAULTS,protocol,startup:'G1 X0 Y0 F3000'},home=protocol==='marlin'?'G28 X Y':'$H';
  for(let run=0;run<2;run++){
   const lines=compileJob([stroke('M10 20L30 40')],doc,scale,settings).lines,homed=lines.indexOf(home);
   assert.equal(lines.filter(l=>l===home).length,2);
   assert.ok(lines.indexOf(settings.penUp)<homed);assert.ok(lines.indexOf('G4 P'+(protocol==='marlin'?50:.05))<homed);
   assert.ok(homed<lines.indexOf(settings.penDown));assert.ok(homed<lines.findIndex(l=>l.startsWith('G1 ')));
   if(protocol==='marlin')assert.equal(lines[homed+1],'M400');
  }
 }
});
test('plots raise the pen and physically home after custom finish commands; test boxes stay at their corner',()=>{
 for(const protocol of ['marlin','grbl'] as const){
  const settings={...PLOTTER_DEFAULTS,protocol,finish:'M280 P0 S0'},home=protocol==='marlin'?'G28 X Y':'$H';
  const lines=compileJob([stroke('M10 20L30 40')],doc,scale,settings).lines;
  assert.deepEqual(lines.slice(-compileHome(settings).lines.length),compileHome(settings).lines);
  assert.ok(lines.lastIndexOf(settings.penUp)>lines.lastIndexOf(settings.penDown));
  assert.ok(lines.lastIndexOf(home)>lines.lastIndexOf(settings.penUp));
  assert.equal(compileJob([stroke('M10 20L30 40')],doc,scale,settings,'box').lines.filter(l=>l===home).length,1);
 }
});
test('dense rendered u loses redundant moves within tolerance, preserving its endpoints and pen lifts',()=>{
 const fixture=JSON.parse(readFileSync(new URL('fixtures/plotter-dense-u.json',import.meta.url),'utf8'));
 const [a,b,c,d,e,f]=fixture.matrix;
 const trail=mapTrail(parsePath(fixture.d)[0]!,p=>({x:a*p.x+c*p.y+e,y:b*p.x+d*p.y+f})),points=flatten(trail,.05);
 const settings={...PLOTTER_DEFAULTS,origin:'top-left' as const},s:Stroke={id:'dense-u',sourceId:'dense-u',color:'#000000',trail,points};
 const lines=compileJob([s],{x:0,y:0,right:210,bottom:300},scale,settings).lines;
 const down=lines.indexOf(settings.penDown),up=lines.indexOf(settings.penUp,down);
 const moves=lines.slice(down+1,up).flatMap(line=>{const m=line.match(/^G1 X([\d.-]+) Y([\d.-]+)/);return m?[{x:Number(m[1]),y:Number(m[2])}]:[];});
 assert.equal(points.length-1,730);assert.equal(moves.length,13);
 const plotted=[trail.start,...moves];
 for(const p of points)assert.ok(penHits(plotted,[p],settings.tolerance+.0001),'Simplification changed the letter beyond the configured tolerance');
 assert.ok(distance(plotted.at(-1)!,points.at(-1)!)<.0001);
 assert.equal(lines.filter(line=>line===settings.penDown).length,1);
});
test('polyline reduction retains corners, closed loops and significant collinear retracing',()=>{
 for(const path of ['M0 0L5 0L2 0L10 0','M0 0L5 0L5 5L0 5Z']){
  const points=flatten(parsePath(path)[0]!,.01);assert.deepEqual(simplifyPolyline(points,.025),points);
 }
 const points=Array.from({length:10001},(_,i)=>({x:i/1000,y:0}));assert.deepEqual(simplifyPolyline(points,.025),[points[0],points.at(-1)]);
});
test('flattening and reduction share the curve error budget and retain lines around native curves',()=>{
 const t=stroke('M10 10C10 50 50 50 50 10'),lines=compileJob([t],doc,scale,{...SETTINGS,origin:'top-left'}).lines;
 const down=lines.indexOf(SETTINGS.penDown),up=lines.indexOf(SETTINGS.penUp,down);
 const plotted=[t.trail.start,...lines.slice(down+1,up).flatMap(line=>{const m=line.match(/^G1 X([\d.-]+) Y([\d.-]+)/);return m?[{x:Number(m[1]),y:Number(m[2])}]:[];})];
 for(let i=0;i<=1000;i++){const u=i/1000,v=1-u;assert.ok(penHits(plotted,[{x:10+120*v*u*u+40*u*u*u,y:10+120*v*v*u+120*v*u*u}],SETTINGS.tolerance+.0001));}
 const native=compileJob([stroke('M10 10L11 10L12 10C20 30 30 30 40 10L41 10L42 10')],doc,scale,{...SETTINGS,cubic:true}).lines;
 const curve=native.findIndex(l=>l.startsWith('G5 '));assert.equal(native[curve-1],'G1 X12 Y70');assert.equal(native[curve+1],'G1 X42 Y70');
});
test('native cubic, quadratic and NURBS flags change emitted commands; disabled curves flatten',()=>{
 const cubic=stroke('M10 10C20 30 30 30 40 10'),quadratic=stroke('M10 10Q20 30 40 10');
 const lines=(t:Stroke,patch={})=>compileJob([t],doc,scale,{...SETTINGS,...patch}).lines;
 assert.ok(!lines(cubic).some(l=>l.startsWith('G5')));assert.ok(lines(cubic).filter(l=>l.startsWith('G1 X')).length>10);
 assert.ok(lines(cubic,{cubic:true}).includes('G5 X40 Y70 I10 J-20 P-10 Q-20'));
 assert.ok(lines(quadratic,{quadratic:true}).includes('G5.1 X40 Y70 I10 J-20'));
 const nurbs=lines(cubic,{nurbs:true});assert.ok(nurbs.includes('G5.2 P1 L4'));assert.ok(nurbs.includes('X20 Y50 P1'));assert.ok(nurbs.includes('G5.3'));
 const marlin=lines(cubic,{protocol:'marlin',penUp:'M280 P0 S45',penDown:'M280 P0 S0'});assert.ok(marlin.includes('G4 P50'));assert.equal(marlin.at(-1),'M400');assert.ok(!marlin.includes('G94'));
});
test('invalid geometry, settings and out-of-bed motion fail before sending',()=>{
 const a=stroke('M10 20L30 40');
 for(const patch of [{drawSpeed:0},{tolerance:NaN},{bedWidth:20},{offsetX:-50},{penUp:''},{penDown:'M3\x18'},{protocol:'unknown'}])assert.throws(()=>compileJob([a],doc,scale,{...SETTINGS,...patch} as never));
 const t:Trail={start:{x:0,y:0},segments:[{kind:'L',end:{x:Infinity,y:0}}]};assert.throws(()=>compileJob([{...a,trail:t}],doc,scale,SETTINGS));
});
test('SO-1 defaults retain the previous project calibration and synchronize servo changes',()=>{
 assert.equal(PLOTTER_DEFAULTS.baud,115200);assert.equal(PLOTTER_DEFAULTS.penUp,'M280 P0 S30');assert.equal(PLOTTER_DEFAULTS.penDown,'M280 P0 S0');
 const lines=compileJob([stroke('M10 20L30 40')],doc,scale,PLOTTER_DEFAULTS).lines;
 for(let i=0;i<lines.length;i++)if(lines[i]!.startsWith('M280'))assert.equal(lines[i-1],'M400');
 assert.ok(lines.includes('G1 F800'));assert.ok(lines.includes('G4 P50'));
});

test('manual pen tests use the calibrated command and wait without XY motion',()=>{
 assert.deepEqual(compilePenTest(PLOTTER_DEFAULTS,false).lines,['M400','M280 P0 S30','G4 P50','M400']);
 assert.deepEqual(compilePenTest(PLOTTER_DEFAULTS,true).lines,['M400','M280 P0 S0','G4 P50','M400']);
});
test('manual auto home raises the pen before homing and waits, without drawing or offsets',()=>{
 assert.deepEqual(compileHome({...PLOTTER_DEFAULTS,rotation:90,offsetX:10,offsetY:20}).lines,['G21','G90','M400','M280 P0 S30','G4 P50','G28 X Y','M400']);
 assert.deepEqual(compileHome(SETTINGS).lines,['G21','G90','G17','G94','G4 P0','M5','G4 P0.05','$H']);
 assert.equal(compileHome(PLOTTER_DEFAULTS).kind,'home');
});
test('page rotation uses physical millimetres and keeps the bottom-left X-right/Y-up machine axes',()=>{
 const point={x:70,y:55},expected={0:{x:70,y:25},90:{x:25,y:30},180:{x:30,y:55},270:{x:55,y:70}};
 for(const rotation of [0,90,180,270] as const){
  assert.deepEqual(plotPoint(point,doc,scale,{...PLOTTER_DEFAULTS,rotation}),expected[rotation]);
  assert.deepEqual(drawingSize(doc,scale,rotation),rotation===90||rotation===270?{x:80,y:100}:{x:100,y:80});
  assert.deepEqual(plotPoint({x:60,y:35},{x:-10,y:-20,right:90,bottom:60},scale,{...PLOTTER_DEFAULTS,rotation}),expected[rotation]);
 }
 assert.deepEqual(plotPoint(point,doc,{x:2,y:1},{...PLOTTER_DEFAULTS,rotation:90}),{x:25,y:60});
 assert.deepEqual(plotPoint(point,doc,scale,{...PLOTTER_DEFAULTS,rotation:90,offsetX:7,offsetY:9}),{x:32,y:39});
 assert.deepEqual(plotPoint(point,doc,scale,{...PLOTTER_DEFAULTS,rotation:90,origin:'top-left'}),{x:25,y:70});
 assert.throws(()=>compileJob([stroke('M10 10L20 20')],doc,scale,{...PLOTTER_DEFAULTS,rotation:45 as never}),/rotation/);
});
test('rotation swaps the test-box dimensions and preserves clockwise movement after either Y-axis conversion',()=>{
 const trail=stroke('M70 55L90 70');
 for(const origin of ['bottom-left','top-left'] as const)for(const rotation of [0,90,180,270] as const){
  const settings={...PLOTTER_DEFAULTS,origin,rotation},job=compileJob([trail],doc,scale,settings,'box'),b=job.bounds;
  const moves=job.lines.filter(l=>l.startsWith('G1 X')).map(l=>{const m=l.match(/X([\d.-]+) Y([\d.-]+)/);return {x:Number(m[1]),y:Number(m[2])};});
  const top=origin==='bottom-left'?b.bottom:b.y,bottom=origin==='bottom-left'?b.y:b.bottom;
  assert.deepEqual(moves,[{x:b.x,y:top},{x:b.right,y:top},{x:b.right,y:bottom},{x:b.x,y:bottom},{x:b.x,y:top}]);
  assert.equal(b.right-b.x,rotation===90||rotation===270?15:20);
  assert.equal(b.bottom-b.y,rotation===90||rotation===270?20:15);
 }
});
test('a quarter-turned bed-size page is not silently scaled or re-centred on the selected strokes',()=>{
 const page={x:0,y:0,right:215,bottom:300},settings={...PLOTTER_DEFAULTS,rotation:90 as const};
 assert.deepEqual(drawingSize(page,scale,90),{x:300,y:215});
 const green=stroke('M141.548 184.3758L184.8923 244.6194','#478b4a'),job=compileJob([green],page,scale,settings,'box');
 for(const [key,value] of Object.entries({x:55.3806,y:30.1077,right:115.6242,bottom:73.452}))assert.ok(Math.abs(job.bounds[key as keyof typeof job.bounds]-value)<.00001);
 assert.throws(()=>compileJob([stroke('M10 10L20 20')],page,scale,settings),/drawing limits/);
 assert.equal(settings.bedWidth,210);assert.equal(settings.bedHeight,300);
});
