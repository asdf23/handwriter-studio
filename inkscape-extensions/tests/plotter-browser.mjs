import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdtemp,readFile,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawn} from 'node:child_process';
import {firefoxPage} from './firefox.mjs';
const require=createRequire(new URL('../../character-modder/package.json',import.meta.url)),{chromium}=require('playwright');
const root=fileURLToPath(new URL('..',import.meta.url)),temp=await mkdtemp(path.join(tmpdir(),'handwriter-plotter-'));
let browser,page,server,errors='';
try{
 const source=`<svg xmlns="http://www.w3.org/2000/svg" width="100mm" height="80mm" viewBox="-10 -20 100 80">
 <defs><path id="template" d="M0 0L5 0"/><clipPath id="clip"><rect x="0" y="0" width="10" height="10"/></clipPath></defs>
 <g stroke="#3d813e" fill="none" transform="translate(5 5)"><path id="green" d="M0 0L20 0M0 10C5 20 15 20 20 10"/><path id="faint" d="M0 25L20 25" stroke="rgba(61,129,62,0.2)" opacity="0.1" stroke-width="3"/><path id="transparent" d="M0 30L20 30" stroke-opacity="0" stroke-width="0"/></g>
 <rect id="red" x="35" y="5" width="10" height="10" stroke="#702323" fill="#f5eeee"/>
 <circle id="black" cx="70" cy="35" r="8" stroke="black" fill="none"/>
 <use xmlns:xlink="http://www.w3.org/1999/xlink" id="clone" xlink:href="#template" x="50" y="30" stroke="#967b50"/>
 <g transform="translate(30 30)" clip-path="url(#clip)"><path id="clipped" stroke="#702323" d="M-5 5L15 5"/></g>
 <path display="none" stroke="purple" d="M0 0L10 10"/>
 <path id="gradient" stroke="url(#missing)" d="M0 0L10 10"/>
 <text x="10" y="50">Preview only</text><script>window.top.plotterScriptRan=true;</script></svg>`;
 const input=path.join(temp,'input.svg'),urlFile=path.join(temp,'url'),output=path.join(temp,'output.svg'),serialFile=path.join(temp,'serial.json');await writeFile(input,source);
 server=spawn(process.env.PYTHON||'python3',[path.join(root,'tests/plotter-server.py'),input,urlFile,output,serialFile],{env:{...process.env,XDG_CONFIG_HOME:temp},stdio:['ignore','ignore','pipe']});server.stderr.on('data',s=>errors+=s);
 let url;for(let i=0;i<100;i++){try{url=await readFile(urlFile,'utf8');break;}catch{await new Promise(r=>setTimeout(r,50));}}if(!url)throw new Error(errors||'Plotter fixture did not start.');
 if(process.env.TEST_BROWSER==='firefox')page=await firefoxPage();else{browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});page=await browser.newPage({viewport:{width:1440,height:1024}});page.on('pageerror',e=>errors+=e.message);}
 await page.goto(url);
 const info=await page.evaluate(async()=>{
  for(let i=0;i<100&&!window.handwriterPlotter;i++)await new Promise(r=>setTimeout(r,50));
  const a=window.handwriterPlotter;if(!a)throw new Error(document.getElementById('status').textContent);
  const strokes=a.document.strokes,colors=[...new Set(strokes.map(s=>s.color))];
  const initial=a.selected();a.selectColor('#3d813e');const all=a.selected();
  a.setMode('remove','box');a.editSelection([{x:4,y:4},{x:26,y:6}],0);const removed=a.selected();
  a.setMode('add','box');a.editSelection([{x:4,y:4},{x:26,y:6}],0);const restored=a.selected();
  a.setMode('remove','pen');a.editSelection([{x:10,y:0},{x:10,y:40}],.2);const crossed=a.selected();
  a.setMode('add','pen');a.editSelection([{x:10,y:0},{x:10,y:40}],.2);const readded=a.selected();
  // Drawing a box around the red rectangle must never add it to green.
  a.setMode('add','box');a.editSelection([{x:30,y:0},{x:50,y:20}],0);const confined=a.selected().every(id=>strokes.find(s=>s.id===id).color==='#3d813e');
  a.selectColor('#702323');const red=a.selected(),clipped=strokes.find(s=>s.sourceId.startsWith('clipped'));
  const box=a.job('box');a.setSettings({...a.settings(),connectDelay:0});
  return {colors,count:strokes.length,initial,all,removed,restored,crossed,readded,confined,red,clipped,box,scale:a.document.scale,bounds:a.document.bounds,scriptRan:!!window.plotterScriptRan,warnings:a.document.warnings,clone:strokes.find(s=>s.sourceId.startsWith('clone'))};
 });
 assert.deepEqual(info.colors,['#3d813e','#702323','#000000','#967b50']);assert.equal(info.count,8);assert.equal(info.all.length,4);assert.equal(info.removed.length,3);assert.deepEqual([...info.restored].sort(),[...info.all].sort());assert.equal(info.crossed.length,0);assert.deepEqual([...info.readded].sort(),[...info.all].sort());assert.ok(info.confined);assert.equal(info.red.length,2);assert.equal(info.scriptRan,false);
 assert.ok(Math.abs(info.scale.x-1)<.0001&&Math.abs(info.scale.y-1)<.0001,JSON.stringify(info.scale));assert.deepEqual(info.bounds,{x:-10,y:-20,right:90,bottom:60});
 assert.deepEqual(info.clipped.points.map(p=>({x:Math.round(p.x*1e4)/1e4,y:Math.round(p.y*1e4)/1e4})),[{x:30,y:35},{x:40,y:35}]);assert.ok(Math.abs(info.clone.trail.start.x-50)<.0001);assert.ok(Math.abs(info.clone.trail.start.y-30)<.0001);
 assert.ok(info.warnings.some(s=>s.includes('Gradient')));assert.ok(info.box.lines.includes('G1 X40 Y55 F3000'));
 // Exercise actual pointer capture and screen-to-document coordinates in Chromium.
 if(page.mouse){
  const rect=await page.evaluate(()=>{const a=window.handwriterPlotter;a.selectColor('#3d813e');a.setMode('remove','box');const m=document.getElementById('selection-overlay').getScreenCTM();const p=(x,y)=>new DOMPoint(x,y).matrixTransform(m);return {a:p(4,4).toJSON(),b:p(26,6).toJSON()};});
  await page.mouse.move(rect.a.x,rect.a.y);await page.mouse.down();await page.mouse.move(rect.b.x,rect.b.y,{steps:8});await page.mouse.up();assert.equal(await page.evaluate(()=>window.handwriterPlotter.selected().length),3);
  await page.locator('#undo').click();assert.equal(await page.evaluate(()=>window.handwriterPlotter.selected().length),4);
 }
 await page.evaluate(()=>document.getElementById('settings').click());
 const settingsCheck=await page.evaluate(async()=>{
  const initial=window.handwriterPlotter.settings();
  for(const [key,value] of Object.entries({protocol:'grbl',baud:'9600',drawSpeed:'1800',travelSpeed:'6000',penUp:'M280 P0 S45',penDown:'M5',penDelay:'0.5',bedWidth:'999',bedHeight:'999',origin:'top-left',rotation:'180',offsetX:'7',offsetY:'8',startup:'G28 X Y',finish:'G1 X0 Y0'}))document.getElementById(`s-${key}`).value=value;
  for(const key of ['cubic','quadratic','nurbs'])document.getElementById(`s-${key}`).checked=true;
  document.getElementById('settings-sovol').click();
  document.getElementById('s-connectDelay').value='0';document.getElementById('settings-form').requestSubmit();
  for(let i=0;i<100&&document.getElementById('settings-dialog').open;i++)await new Promise(r=>setTimeout(r,20));
  const saved=await fetch('/api/plotter/settings',{headers:{'X-Handwriter-Token':location.hash.slice(1)}}).then(r=>r.json());
  return {initial,applied:window.handwriterPlotter.settings(),saved};
 });
 assert.equal(settingsCheck.initial.drawSpeed,800);assert.equal(settingsCheck.initial.penUp,'M280 P0 S30');
 for(const [key,value] of Object.entries({protocol:'marlin',baud:115200,drawSpeed:800,travelSpeed:3000,penUp:'M280 P0 S30',penDown:'M280 P0 S0',penDelay:.05,bedWidth:210,bedHeight:300,origin:'bottom-left',rotation:0,offsetX:0,offsetY:0,cubic:false,quadratic:false,nurbs:false,startup:'',finish:''})){assert.equal(settingsCheck.applied[key],value,`Sovol preset did not restore ${key}`);assert.equal(settingsCheck.saved[key],value,`Sovol preset did not persist ${key}`);}
 const rotationCheck=await page.evaluate(async()=>{
  const a=window.handwriterPlotter,original=a.job('box').bounds;
  document.getElementById('settings').click();const field=document.getElementById('s-rotation');field.value='90';field.dispatchEvent(new Event('input'));
  const preview=document.getElementById('settings-coordinate-summary').textContent,axes=document.getElementById('s-origin').value;
  document.getElementById('settings-form').requestSubmit();for(let i=0;i<100&&document.getElementById('settings-dialog').open;i++)await new Promise(r=>setTimeout(r,20));
  const rotated=a.job('box').bounds,saved=await fetch('/api/plotter/settings',{headers:{'X-Handwriter-Token':location.hash.slice(1)}}).then(r=>r.json());
  const summary=document.getElementById('coordinate-summary').textContent;
  document.getElementById('settings').click();document.getElementById('s-rotation').value='0';document.getElementById('settings-form').requestSubmit();for(let i=0;i<100&&document.getElementById('settings-dialog').open;i++)await new Promise(r=>setTimeout(r,20));
  return {original,rotated,preview,summary,saved,axes};
 });
 assert.equal(rotationCheck.saved.rotation,90);assert.equal(rotationCheck.axes,'bottom-left');assert.match(rotationCheck.preview,/90° clockwise/);assert.match(rotationCheck.preview,/80 × 100 mm after rotation/);assert.match(rotationCheck.summary,/X → right.*Y ↑ up/);
 for(const [key,value] of Object.entries({x:rotationCheck.original.y,right:rotationCheck.original.bottom,y:100-rotationCheck.original.right,bottom:100-rotationCheck.original.x}))assert.ok(Math.abs(rotationCheck.rotated[key]-value)<.001,`Rotated ${key} did not match the page transform`);
 await page.evaluate(()=>document.getElementById('connect').click());
 const plotted=await page.evaluate(async()=>{
  for(let i=0;i<100&&document.getElementById('connection').textContent!=='Connected';i++)await new Promise(r=>setTimeout(r,20));
  if(document.getElementById('plot').disabled)throw new Error(document.getElementById('status').textContent);
  const completed=[];
  for(let run=0;run<2;run++){
   document.getElementById('plot').click();await new Promise(r=>setTimeout(r,100));
   for(let i=0;i<200&&(document.getElementById('plot').disabled||!document.getElementById('status').textContent.startsWith('Finished.'));i++)await new Promise(r=>setTimeout(r,30));
   completed.push(document.getElementById('status').textContent);
  }
  document.getElementById('test-box').click();
  for(let i=0;i<200&&!document.getElementById('status').textContent.includes('Test box complete with the pen raised');i++)await new Promise(r=>setTimeout(r,30));
  for(let i=0;i<100&&!document.getElementById('serial-log').textContent.includes('ok');i++)await new Promise(r=>setTimeout(r,30));
  return {completed,status:document.getElementById('status').textContent,log:document.getElementById('serial-log').textContent};
 });
 for(const completed of plotted.completed)assert.match(completed,/Finished/);assert.match(plotted.status,/Test box complete with the pen raised/);assert.match(plotted.log,/ok/);
 const manual=await page.evaluate(async()=>{
  document.getElementById('clear').click();
  const emptySelection=window.handwriterPlotter.selected().length===0,plotDisabled=document.getElementById('plot').disabled,result=[];
  const order=[...document.querySelectorAll('.plot-controls button')].map(b=>b.textContent);
  for(const [id,expected] of [['manual-pen-down','Pen down command finished'],['manual-pen-up','Pen up command finished'],['auto-home','Auto home finished']]){
   if(document.getElementById(id).disabled)throw new Error(`${id} must work without selected strokes`);
   document.getElementById(id).click();
   for(let i=0;i<100&&!document.getElementById('status').textContent.includes(expected);i++)await new Promise(r=>setTimeout(r,30));
   result.push(document.getElementById('status').textContent);
  }
  window.handwriterPlotter.selectColor('#3d813e');return {emptySelection,plotDisabled,result,order};
 });
 assert.ok(manual.emptySelection);assert.ok(manual.plotDisabled);assert.deepEqual(manual.order.slice(manual.order.indexOf('Test box'),manual.order.indexOf('Plot')+1),['Test box','Pen down','Pen up','Auto home','Plot']);
 assert.match(manual.result[0],/Pen down command finished/);assert.match(manual.result[1],/Pen up command finished/);assert.match(manual.result[2],/Auto home finished/);
 const penTests=await page.evaluate(async()=>{
  document.getElementById('settings').click();const result=[];
  for(const id of ['pen-up','pen-down']){
   document.getElementById(id).click();
   for(let i=0;i<100&&!document.getElementById('pen-test-status').textContent.includes(id==='pen-up'?'Pen up command finished':'Pen down command finished');i++)await new Promise(r=>setTimeout(r,30));
   result.push(document.getElementById('pen-test-status').textContent);
   await new Promise(r=>setTimeout(r,700));
  }
  document.getElementById('settings-close').click();return result;
 });
 assert.match(penTests[0],/Pen up command finished/);assert.match(penTests[1],/Pen down command finished/);
 // Verify mm conversion across pixel and shifted/nonuniform viewBoxes in the real SVG renderer.
 const cases=await page.evaluate(async()=>{
  const a=window.handwriterPlotter,result=[],frame=document.createElement('iframe');frame.style.cssText='position:fixed;left:-100000px;width:1600px;height:1200px';frame.setAttribute('sandbox','allow-same-origin');document.body.append(frame);
  for(const box of ['0 0 100 80','-10 -20 100 80','0 0 377.9527559 302.3622047']){
    const [x,y,width]=box.split(' ').map(Number),s=width/100;
    const w=await new a.workspace.constructor(frame,`<svg xmlns="http://www.w3.org/2000/svg" width="100mm" height="80mm" viewBox="${box}"><path stroke="red" transform="translate(${x} ${y}) scale(${s})" d="M10 20L30 40"/></svg>`).mount();const d=a.scanPlotDocument(w),job=a.compileJob(d.strokes,d.bounds,d.scale,a.settings());result.push(job.bounds);
  }frame.remove();return result;
 });
 for(const b of cases)for(const [key,value] of Object.entries({x:10,y:40,right:30,bottom:60}))assert.ok(Math.abs(b[key]-value)<.001,`${key} physical scale drifted`);
 const nested=await page.evaluate(async()=>{
  const a=window.handwriterPlotter,frame=document.createElement('iframe');frame.style.cssText='position:fixed;left:-100000px;width:1600px;height:1200px';frame.setAttribute('sandbox','allow-same-origin');document.body.append(frame);
  const w=await new a.workspace.constructor(frame,'<svg xmlns="http://www.w3.org/2000/svg" width="100mm" height="80mm" viewBox="0 0 100 80"><svg x="10" y="10" width="20" height="20" viewBox="0 0 10 10" overflow="hidden"><path stroke="red" d="M-5 5L15 5"/></svg><path id="off-paper" stroke="blue" d="M110 10L120 10"/></svg>').mount();
  const matrix=e=>{const m=w.matrix(e);return [m.a,m.b,m.c,m.d,m.e,m.f];};const debug={path:matrix(w.svg.querySelector("path")),viewport:matrix(w.svg.querySelector("svg")),vb:[w.svg.querySelector("svg").viewBox.baseVal.x,w.svg.querySelector("svg").viewBox.baseVal.y,w.svg.querySelector("svg").viewBox.baseVal.width,w.svg.querySelector("svg").viewBox.baseVal.height]};const d=a.scanPlotDocument(w);frame.remove();return {strokes:d.strokes,warnings:d.warnings,debug};
 });
 assert.equal(nested.strokes.length,1,JSON.stringify(nested));assert.ok(Math.abs(nested.strokes[0].points[0].x-10)<.0001);assert.ok(Math.abs(nested.strokes[0].points.at(-1).x-30)<.0001);
 if(process.env.HANDWRITER_PLOTTER_SCREENSHOT&&page.screenshot)await page.screenshot({path:process.env.HANDWRITER_PLOTTER_SCREENSHOT,fullPage:true});
 await page.evaluate(()=>document.getElementById('return').click());
 if(server.exitCode===null)await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(new Error('Return did not release Inkscape. '+errors)),5000);server.once('exit',code=>{clearTimeout(timer);code===0?resolve():reject(new Error(errors));});});
 assert.equal(await readFile(output,'utf8'),source);
 const writes=JSON.parse(await readFile(serialFile,'utf8')).map(line=>line.trim());
 assert.equal(writes.filter(line=>line==='G28 X Y').length,6,'Both consecutive plots must home before and after drawing; Test box and Auto home each home once');
 for(let i=0;i<writes.length;i++)if(writes[i]==='G28 X Y')assert.deepEqual(writes.slice(i-3,i),['M400','M280 P0 S30','G4 P50']);
 const homes=writes.flatMap((line,i)=>line==='G28 X Y'?[i]:[]),box=writes.slice(homes[4],homes[5]);
 assert.equal(box.filter(line=>line.startsWith('G1 X')).length,5);assert.equal(box.filter(line=>line==='M280 P0 S0').length,1,'Only the subsequent manual Pen down lowers the pen');
 assert.ok(box.indexOf('M280 P0 S0')>box.findLastIndex(line=>line.startsWith('G1 X')),'Test box must finish its complete pen-up outline before manual Pen down');
 console.log(`PASS (${process.env.TEST_BROWSER||'chrome'}): plotter colors, opacity/width grouping, subpaths, add/remove box and pen, color confinement, clipped strokes, clones, sandboxed preview, physical scale, saved settings, repeated plots with fresh homing, pen-up test box, manual pen/home controls and unchanged Return.`);
}finally{if(page?.close)await page.close();if(browser)await browser.close();if(server&&server.exitCode===null)server.kill();await rm(temp,{recursive:true,force:true});}
