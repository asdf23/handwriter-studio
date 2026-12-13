import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtemp,readFile,writeFile,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { firefoxPage } from './firefox.mjs';
const require=createRequire(new URL('../../character-modder/package.json',import.meta.url));
const {chromium}=require('playwright');
const root=fileURLToPath(new URL('..',import.meta.url));
const temp=await mkdtemp(path.join(tmpdir(),'handwriter-coordinates-'));
let browser,page,server;
try{
 await writeFile(path.join(temp,'source.svg'),'<svg xmlns="http://www.w3.org/2000/svg" width="210mm" height="297mm" viewBox="0 0 210 297"/>');
 const urlFile=path.join(temp,'url');server=spawn('python3',[path.join(root,'handwriter_flow.py'),path.join(temp,'source.svg'),'--no-browser',`--url-file=${urlFile}`],{stdio:['ignore','ignore','pipe']});
 let url;for(let i=0;i<100;i++){try{url=await readFile(urlFile,'utf8');break;}catch{await new Promise(r=>setTimeout(r,50));}}
 assert.ok(url,'The dialog server did not start.');
 if(process.env.TEST_BROWSER==='firefox')page=await firefoxPage();else{browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});page=await browser.newPage();}
 await page.goto(url);
 const cases=[{name:'millimetre viewBox',viewBox:'0 0 210 297'},{name:'pixel viewBox',viewBox:'0 0 793.7007874 1122.519685'},{name:'shifted viewBox',viewBox:'-10 -20 210 297'}];
 const results=await page.evaluate(async cases=>{
  for(let i=0;i<100 && !window.handwriter;i++)await new Promise(r=>setTimeout(r,50));
  const initial=window.handwriter.workspace,Workspace=initial.constructor,results=[];
  if(document.getElementById('file').getClientRects().length)throw new Error('Path Flow shows a handwriting upload control.');
  if(initial.handwriting)throw new Error('Path Flow loaded a handwriting source.');
  const HW='https://handwriter.app/ns/1',XLINK='http://www.w3.org/1999/xlink';
  for(const test of cases){
   const xml=`<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="210mm" height="297mm" viewBox="${test.viewBox}">
    <path id="line" d="M20 30H170"/>
    <g id="curve-parent" transform="translate(5 40) rotate(4) scale(1.2)"><path id="curve" d="M10 15Q80 -10 140 20"/></g>
    <svg id="nested-parent" x="10" y="90" width="180" height="50" viewBox="0 0 90 50"><path id="nested" d="M10 20H80"/></svg>
    <path id="styled" d="M20 160H170"/>
    <g transform="translate(3 4) scale(1.1)"><text id="authored" transform="translate(2 1)" style="font-size:5px;fill:black;stroke:none"><textPath xlink:href="#styled">Existing style</textPath></text></g>
   </svg>`;
   let w=await new Workspace(initial.frame,xml,['line','curve','nested','styled']).mount(),g=w.newGroup();g.text='Words on the line\nWords on a curve\nWords in a nested viewport\nKeep the existing style';
   const size=()=>{const text=w.el('authored'),matrix=w.matrix(text);return parseFloat(w.css(text).fontSize)*Math.hypot(matrix.c,matrix.d);},expectedSize=size();
   const check=()=>{
    const transforms=[],links=[],parents=[];
    for(const pathId of g.paths){const text=w.el(g.texts[pathId]),source=w.el(pathId);transforms.push(text.getAttribute('transform'));links.push(text.querySelector('textPath').getAttributeNS(XLINK,'href')===`#${pathId}`);parents.push(text.parentElement===source.parentElement);}
    const text=w.el(g.texts.line),path=w.el('line'),start=text.getStartPositionOfChar(0),screen=new DOMPoint(start.x,start.y).matrixTransform(text.getScreenCTM()),p=path.getPointAtLength(0),expected=new DOMPoint(p.x,p.y).matrixTransform(path.getScreenCTM());
    return {error:Math.hypot(screen.x-expected.x,screen.y-expected.y),transforms,links,parents,size:size(),helpers:Object.keys(g.helpers).length};
   };
   const passes=[];for(let i=0;i<3;i++){await w.distribute(g);passes.push(check());}
   // The SVG renderer must follow original-path geometry edits without layout.
   w.el('line').setAttribute('d','M27 41H177');await new Promise(r=>setTimeout(r,50));passes.push(check());
   w.el('line').setAttribute('d','M32 48L175 95');await new Promise(r=>setTimeout(r,50));passes.push(check());
   const changedAngle=Math.abs(w.el(g.texts.line).getRotationOfChar(0));
   // Curved text must update its direction when the source curve changes.
   const curveText=w.el(g.texts.curve),beforeCurve=curveText.getRotationOfChar(0);
   w.el('curve').setAttribute('d','M10 15Q50 85 140 20');await new Promise(r=>setTimeout(r,50));
   const curveAngleChange=Math.abs(curveText.getRotationOfChar(0)-beforeCurve);
   w.el('line').setAttribute('transform','translate(7 11)');await new Promise(r=>setTimeout(r,50));
   // Firefox invalidates textPath on transform-only DOM changes. Chromium
   // currently refreshes it on geometry changes or document reload instead.
   if(navigator.userAgent.includes('Firefox'))passes.push(check());
   w=await new Workspace(initial.frame,w.serialize()).mount();g=w.state.groups[0];passes.push(check());
   // Reconnect an older helper-backed group without replacing its text IDs.
   const textId=g.texts.line,old=w.create('path',{id:'legacy-baseline',d:'M2 3H100'});old.setAttributeNS(HW,'hw:role','baseline-reference');const defs=w.create('defs');defs.append(old);w.svg.prepend(defs);g.helpers.line=old.id;w.el(textId).querySelector('textPath').setAttributeNS(XLINK,'xlink:href','#legacy-baseline');
   await w.distribute(g);passes.push(check());
   results.push({name:test.name,expectedSize,passes,changedAngle,curveAngleChange,migrated:g.texts.line===textId&&!w.svg.getElementById('legacy-baseline')});
  }
  return results;
 },cases);
 for(const result of results){for(const pass of result.passes){assert.ok(pass.error<0.05,`${result.name}: baseline drift ${pass.error}px`);assert.deepEqual(pass.transforms,[null,null,null,null],`${result.name}: added a text transform`);assert.ok(pass.links.every(Boolean),`${result.name}: text references a copied path`);assert.ok(pass.parents.every(Boolean),`${result.name}: text/path have different coordinate parents`);assert.ok(Math.abs(pass.size-result.expectedSize)<0.001,`${result.name}: changed the physical font size`);assert.equal(pass.helpers,0);}assert.ok(result.changedAngle>1,'Reshaping a path did not update text rotation.');assert.ok(result.curveAngleChange>1,'Reshaping a curve did not update curved text.');assert.ok(result.migrated,'An older helper-backed group was not reconnected.');}
 console.log(`PASS (${process.env.TEST_BROWSER||'chrome'}): no handwriting upload; native live path links follow moves/reshaping, preserve physical font size and survive repeat layout/reopen; old groups migrate in all three unit configurations.`);
}finally{if(page?.close)await page.close();if(browser)await browser.close();if(server)server.kill();await rm(temp,{recursive:true,force:true});}
