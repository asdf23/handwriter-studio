import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdtemp,readFile,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawn} from 'node:child_process';
import {firefoxPage} from './firefox.mjs';
const require=createRequire(new URL('../../character-modder/package.json',import.meta.url));
const {chromium}=require('playwright');
const root=fileURLToPath(new URL('..',import.meta.url)),temp=await mkdtemp(path.join(tmpdir(),'handwriter-qr-'));
let browser,page,server;
const launch=async(file,output,selected)=>{
  const urlFile=path.join(temp,`url-${Math.random()}`);
  server=spawn('python3',[path.join(root,'handwriter_qr.py'),file,'--no-browser',`--url-file=${urlFile}`,`--output=${output}`,...(selected?[`--id=${selected}`]:[])],{stdio:['ignore','ignore','pipe']});
  let errors='';server.stderr.on('data',s=>errors+=s);
  for(let i=0;i<100;i++){try{return await readFile(urlFile,'utf8');}catch{await new Promise(r=>setTimeout(r,50));}}
  throw new Error(errors||'The QR dialog did not start.');
};
const finished=async()=>{
  if(server.exitCode===null)await new Promise((resolve,reject)=>{const t=setTimeout(()=>reject(new Error('Dialog did not close.')),10000);server.once('exit',code=>{clearTimeout(t);code===0?resolve():reject(new Error('Dialog exit '+code));});});server=null;
};
try{
 const source='<svg xmlns="http://www.w3.org/2000/svg" width="210mm" height="297mm" viewBox="0 0 210 297"><rect id="original" x="4" y="5" width="10" height="10" fill="blue"/></svg>';
 await writeFile(path.join(temp,'source.svg'),source);
 const url=await launch(path.join(temp,'source.svg'),path.join(temp,'saved.svg'));
 if(process.env.TEST_BROWSER==='firefox')page=await firefoxPage();else{browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});page=await browser.newPage({viewport:{width:1240,height:1080}});}
 await page.goto(url);
 const info=await page.evaluate(async()=>{
  for(let i=0;i<100&&!window.handwriterQR;i++)await new Promise(r=>setTimeout(r,50));
  const a=window.handwriterQR;
  const initial={fileInputs:document.querySelectorAll('input[type=file]').length,saveDisabled:document.getElementById('save').disabled,preferVertical:document.getElementById('qr-preferVertical').checked};
  const settings={url:'https://example.com',size:50,pen:.3,density:85,irregularity:35,seed:72417};
  a.setOptions(settings);const d=await a.preview();
  const scan=a.scan();if(!d)throw new Error(document.getElementById('status').textContent);
  let advisory;
  for(const seed of [72417,11,42]){
    a.setOptions({...settings,density:20,seed});await a.preview();
    if(!a.scan().decoded){
      a.insert();advisory={addEnabled:!document.getElementById('qr-insert').disabled,saveEnabled:!document.getElementById('save').disabled,statusError:document.getElementById('status').classList.contains('error'),scanClass:document.getElementById('qr-scan').className};break;
    }
  }
  a.setOptions(settings);await a.preview();
  const checkbox=document.getElementById('qr-preferVertical');checkbox.click();
  for(let i=0;i<100&&!a.design()?.options.preferVertical;i++)await new Promise(r=>setTimeout(r,50));
  const preference={checked:checkbox.checked,updated:a.design()?.options.preferVertical,pathChanged:a.design()?.path!==d.path,saveDisabled:document.getElementById('save').disabled};
  const g=a.insert(),w=a.workspace,HW='https://handwriter.app/ns/1';
  const m=g.getScreenCTM(),p=g.querySelector('path');
  const empty=await a.checkQR({...d,path:''});
  const longRuns=d.trails.flatMap(trail=>trail.slice(1).map((p,i)=>Math.hypot(p.x-trail[i].x,p.y-trail[i].y))).filter(length=>length>d.moduleSize*4).length;
  const cases=[];
  for(const variant of [{pen:.15,size:40,density:110},{pen:.8,size:90,density:80},{pen:.3,size:50,density:50,irregularity:80},{url:'https://example.com/日本?x=hello world',pen:.3,size:60,density:160}]){
    const design=a.generateQR({...settings,...variant});cases.push({options:design.options,scan:await a.checkQR(design)});
  }
  return {initial,preference,scan,advisory,empty,cases,longRuns,groupId:g.id,pathId:p.id,physicalWidth:d.options.size*Math.hypot(m.a,m.b)*25.4/96,physicalPen:parseFloat(p.style.strokeWidth)*Math.hypot(m.a,m.b)*25.4/96,visibleChildren:[...g.children].filter(e=>e.namespaceURI==='http://www.w3.org/2000/svg'&&e.localName!=='metadata').map(e=>e.localName),pathCount:g.querySelectorAll('path').length,saveDisabled:document.getElementById('save').disabled,metadata:JSON.parse(g.getElementsByTagNameNS(HW,'qr')[0].textContent),original:new XMLSerializer().serializeToString(w.el('original'))};
 });
 console.log('QR scan checks:',info.scan,info.cases.map(c=>({pen:c.options.pen,density:c.options.density,...c.scan})));
 if(process.env.HANDWRITER_QR_SCREENSHOT&&page.screenshot)await page.screenshot({path:process.env.HANDWRITER_QR_SCREENSHOT,fullPage:true});
 if(process.env.HANDWRITER_QR_DETAIL&&page.screenshot){
   await page.evaluate(()=>{const d=window.handwriterQR.design(),m=d.moduleSize;document.querySelector('#qr-preview-image svg').setAttribute('viewBox',`${5.7*m} ${5.7*m} ${3.6*m} ${3.6*m}`);});
   await page.locator('#qr-preview-image').screenshot({path:process.env.HANDWRITER_QR_DETAIL});
   await page.evaluate(()=>{const size=window.handwriterQR.design().options.size;document.querySelector('#qr-preview-image svg').setAttribute('viewBox',`0 0 ${size} ${size}`);});
 }
 assert.equal(info.initial.fileInputs,0);assert.ok(info.initial.saveDisabled);assert.equal(info.empty.decoded,false);
 assert.equal(info.initial.preferVertical,false);assert.deepEqual(info.preference,{checked:true,updated:true,pathChanged:true,saveDisabled:true});assert.equal(info.metadata.options.preferVertical,true);
 assert.ok(info.advisory,'The loose drawing should exercise advisory scan feedback.');assert.ok(info.advisory.addEnabled);assert.ok(info.advisory.saveEnabled);assert.equal(info.advisory.statusError,false);assert.notEqual(info.advisory.scanClass,'bad');
 assert.ok(info.cases[3].scan.decoded,'The dense positive-control URL must still decode correctly.');
 assert.ok(Math.abs(info.physicalWidth-50)<.001);assert.ok(Math.abs(info.physicalPen-.3)<.00001);assert.deepEqual(info.visibleChildren,['path']);assert.equal(info.pathCount,1);assert.equal(info.metadata.quietZone,4);assert.equal(info.metadata.algorithm,'zigzag-4');assert.ok(info.longRuns>=12,'QR passes should cross several adjacent modules without stopping.');assert.equal(info.saveDisabled,false);
 if(process.env.HANDWRITER_QR_SAMPLE)await writeFile(process.env.HANDWRITER_QR_SAMPLE,await page.evaluate(()=>window.handwriterQR.workspace.serialize()));
 await page.evaluate(()=>document.getElementById('save').click());await finished();
 const saved=await readFile(path.join(temp,'saved.svg'),'utf8');assert.match(saved,/handwriter-qr/);assert.match(saved,/original/);
 // Firefox permits this tool-created tab to close itself after saving. Reopen
 // in a fresh isolated browser session, as a user would open the tool again.
 if(process.env.TEST_BROWSER==='firefox'){await page.close();page=await firefoxPage();}
 const legacy=saved.replace('"algorithm":"zigzag-4"','"algorithm":"long-sweep-3"');assert.notEqual(legacy,saved);
 await writeFile(path.join(temp,'legacy.svg'),legacy);
 const reopened=await launch(path.join(temp,'legacy.svg'),path.join(temp,'cancelled.svg'),info.pathId);
 await page.goto(reopened);
 const update=await page.evaluate(async()=>{
   for(let i=0;i<100&&!window.handwriterQR;i++)await new Promise(r=>setTimeout(r,50));
   const a=window.handwriterQR;await a.preview();const selectedURL=document.getElementById('qr-url').value;
   const restoredVertical=document.getElementById('qr-preferVertical').checked;
   const old=a.workspace.svg.querySelector('g').id;
   a.setOptions({...a.design().options,density:120,seed:13});await a.preview();const next=a.insert();
   return {selectedURL,restoredVertical,same:old===next.id,count:a.workspace.svg.querySelectorAll('g').length,algorithm:JSON.parse(next.getElementsByTagNameNS('https://handwriter.app/ns/1','qr')[0].textContent).algorithm};
 });
 assert.equal(update.selectedURL,'https://example.com/');assert.ok(update.same);assert.equal(update.count,1);assert.equal(update.algorithm,'zigzag-4');
 assert.equal(update.restoredVertical,true);
 const coordinates=await page.evaluate(async()=>{
   const a=window.handwriterQR,Workspace=a.workspace.constructor,results=[];
   const frame=document.createElement('iframe');frame.style.cssText='position:fixed;left:-100000px;width:1600px;height:1200px';document.body.append(frame);
   for(const box of ['0 0 210 297','0 0 793.7007874 1122.519685','-10 -20 210 297']){
     const w=await new Workspace(frame,`<svg xmlns="http://www.w3.org/2000/svg" width="210mm" height="297mm" viewBox="${box}"/>`).mount();
     const d=a.generateQR({url:'https://example.com',size:50,pen:.3,density:85,irregularity:35,seed:1}),g=a.insertQR(w,d,'single-page'),m=g.getScreenCTM();
     const parent=w.create('g',{transform:'translate(13 7) rotate(10) scale(.8)'});w.svg.append(parent);parent.append(g);
     const before=new DOMPoint(25,25).matrixTransform(w.matrix(g));
     const smaller=a.generateQR({...d.options,size:45}),updated=a.insertQR(w,smaller,'single-page',g.id);
     const after=new DOMPoint(22.5,22.5).matrixTransform(w.matrix(updated)),updatedMatrix=updated.getScreenCTM();
     results.push({width:50*Math.hypot(m.a,m.b)*25.4/96,height:50*Math.hypot(m.c,m.d)*25.4/96,centerDrift:Math.hypot(after.x-before.x,after.y-before.y),keptParent:updated.parentElement===parent,updatedWidth:45*Math.hypot(updatedMatrix.a,updatedMatrix.b)*25.4/96});
   }
   frame.remove();return results;
 });
 for(const c of coordinates){assert.ok(Math.abs(c.width-50)<.001);assert.ok(Math.abs(c.height-50)<.001);assert.ok(c.centerDrift<.001);assert.ok(c.keptParent);assert.ok(Math.abs(c.updatedWidth-45)<.001);}
 await page.evaluate(()=>document.getElementById('cancel').click());await finished();assert.equal(await readFile(path.join(temp,'cancelled.svg'),'utf8'),legacy);
 console.log(`PASS (${process.env.TEST_BROWSER||'chrome'}): QR UI, actual-stroke decoding, pencil/marker widths, URL encoding, path-only insertion at physical scale, selected-code update, save/reopen/cancel, millimetre/pixel/shifted SVG units.`);
}finally{if(page?.close)await page.close();if(browser)await browser.close();if(server)server.kill();await rm(temp,{recursive:true,force:true});}
