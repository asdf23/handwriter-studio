import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFile, mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
const require=createRequire(new URL('../../character-modder/package.json',import.meta.url));
const {chromium}=require('playwright');
const root=fileURLToPath(new URL('..',import.meta.url));
const temp=await mkdtemp(path.join(tmpdir(),'handwriter-test-'));
const fixture=JSON.parse(await readFile(process.argv[2]||'/tmp/handwriter-fixture.json','utf8'));
let browser,server;
try{
 const urlFile=path.join(temp,'url');
 server=spawn('python3',[path.join(root,'handwriter_flow.py'),path.join(root,'examples/workflow.svg'),'--no-browser','--id=path-a','--id=path-b',`--url-file=${urlFile}`,`--output=${path.join(temp,'saved.svg')}`]);
 let errors='';server.stderr.on('data',s=>errors+=s);
 let url;
 for(let i=0;i<100;i++){try{url=await readFile(urlFile,'utf8');break;}catch{await new Promise(r=>setTimeout(r,50));}}
 assert.ok(url,errors);
 browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});
 const page=await browser.newPage({viewport:{width:1280,height:1000}});
 const browserErrors=[];page.on('console',m=>{if(m.type()==='error')browserErrors.push(m.text());});page.on('pageerror',e=>browserErrors.push(e.message));
 await page.goto(url);await page.waitForFunction(()=>window.handwriter);
 const versionCheck=await page.evaluate(async f=>{const w=window.handwriter.workspace;try{await w.loadHandwriting({...f,processingVersion:`incompatible-${f.processingVersion}`});return {error:''};}catch(e){return {error:e.message,loaded:!!w.handwriting};}},fixture);
 assert.ok(versionCheck.error.includes(fixture.processingVersion));assert.match(versionCheck.error,/incompatible-/);assert.match(versionCheck.error,/Update the extension/);assert.equal(versionCheck.loaded,false);
 await page.evaluate(async f=>{await window.handwriter.workspace.loadHandwriting(f);},fixture);
 const metricError=await page.evaluate(()=>{const w=window.handwriter.workspace,layout=w.inspect(w.el('straight')).layout;return Math.max(...layout.slice(1).map((p,i)=>Math.abs(p.x-layout[i].x-w.handwriting.file.glyphs[layout[i].character].advance*layout[i].size/2048)));});assert.ok(metricError<0.02,`TTF advance mismatch: ${metricError}`);
 const scan=await page.evaluate(()=>window.handwriter.workspace.scan().map(r=>({id:r.id,problems:r.problems,n:r.layout.length})));
 console.log('Scanned document:',scan);assert.equal(scan.filter(r=>r.id!=='unchecked').flatMap(r=>r.problems).length,0);
 await page.getByRole('button',{name:'Create group from selection'}).click();
 await page.locator('#text').fill('+ oあ𠮷\n+ oあ');
 await page.locator('#family').fill(fixture.font.family);
 await page.getByRole('button',{name:'Distribute text',exact:true}).click();
 await page.waitForFunction(()=>!document.body.classList.contains('busy'));
 assert.equal(await page.locator('#status').getAttribute('class'),'');assert.equal(await page.locator('#file').isVisible(),false);if(process.env.HANDWRITER_DIALOG_SCREENSHOT)await page.screenshot({path:process.env.HANDWRITER_DIALOG_SCREENSHOT,fullPage:true});
 const flow=await page.evaluate(async()=>{const w=window.handwriter.workspace,g=w.state.groups[0],before=[...w.svg.querySelectorAll('text')].map(t=>t.id);await w.distribute(g);return {paths:g.paths,text:g.text,overflow:g.overflow,before,after:[...w.svg.querySelectorAll('text')].map(t=>t.id),parents:g.paths.map(p=>w.el(p).parentElement.id),xml:w.serialize()};});
 assert.equal(flow.overflow,'');assert.deepEqual(flow.before,flow.after);assert.deepEqual(flow.parents,['baselines','baselines']);
 const edge=await page.evaluate(async()=>{const w=window.handwriter.workspace;let g=w.state.groups[0];const text=g.text;g.text='+ '.repeat(2000);const overflow=await w.distribute(g),complete=g.text===('+ '.repeat(2000))&&g.overflow.length>0;g.text=text;await w.distribute(g);const target=w.el(g.texts[g.paths[0]]),copy=target.cloneNode(true);copy.id='ambiguous-test';w.svg.append(copy);let ambiguous=false;try{await w.distribute(g);}catch(e){ambiguous=String(e).includes('multiple associated');}w.el('ambiguous-test').remove();g=w.state.groups[0];w.selected=['curve'];const second=w.newGroup();second.text='+oあ';const prior=w.css(w.el('curved')).fontSize;await w.distribute(second);const retained=prior===w.css(w.el('curved')).fontSize && w.css(w.el('curved')).textAnchor==='middle';const missing=w.el('straight').cloneNode(true);missing.id='missing-test';missing.setAttribute('font-family',w.handwriting.file.font.family);missing.textContent='+Z';w.svg.append(missing);const issue=w.inspect(missing).problems.join('');missing.remove();return {complete,overflow:overflow.overflow.length,ambiguous,retained,issue};});
 assert.ok(edge.complete);assert.ok(edge.overflow>0);assert.ok(edge.ambiguous);assert.ok(edge.retained);assert.match(edge.issue,/Missing characters/);
 await writeFile(path.join(temp,'flow.svg'),flow.xml);
 const copied=await page.evaluate(async()=>{const w=window.handwriter.workspace,original=new XMLSerializer().serializeToString(w.el('straight')),p=await w.convert('single-page',['straight','lines','curved'],false,1234);const wrapper=[...w.svg.querySelectorAll('g')].find(e=>e.getAttributeNS('https://handwriter.app/ns/1','page')===p.id);const metadata=[...wrapper.getElementsByTagNameNS('https://handwriter.app/ns/1','conversion')].map(e=>JSON.parse(e.textContent));const links=[...wrapper.querySelectorAll('*')].flatMap(e=>[...e.attributes].filter(a=>a.localName==='href'&&a.value.startsWith('#')).map(a=>a.value.slice(1)));let placementError=0;for(const output of wrapper.querySelectorAll('g')){const meta=[...output.children].find(e=>e.localName==='conversion');if(!meta)continue;const data=JSON.parse(meta.textContent),sourceId=new DOMParser().parseFromString(data.original,'image/svg+xml').documentElement.id,source=w.el(sourceId),m=w.matrix(source);for(const char of [...output.children].filter(e=>e.localName==='g')){const at=data.layout[Number(char.getAttributeNS('https://handwriter.app/ns/1','order'))],expected=new DOMPoint(at.x,at.y).matrixTransform(m),actual=w.matrix(char);placementError=Math.max(placementError,Math.abs(actual.e-expected.x-p.x),Math.abs(actual.f-expected.y));}}return {page:p,placementError,originalUnchanged:original===new XMLSerializer().serializeToString(w.el('straight')),metadata,links,copyIds:[...wrapper.querySelectorAll('[id]')].map(e=>e.id),originalIds:[...w.svg.querySelectorAll('[id]')].filter(e=>!wrapper.contains(e)).map(e=>e.id),unchecked:[...wrapper.querySelectorAll('text')].some(t=>t.textContent==='Keep this editable'),xml:w.serialize()};});
 assert.ok(copied.originalUnchanged);assert.ok(copied.placementError<0.0001,`Copied placement drift: ${copied.placementError}`);assert.ok(!copied.xml.includes('[object SVGMatrix]'));assert.ok(copied.unchecked);assert.equal(copied.metadata.length,3);assert.equal(copied.page.width,210);assert.equal(copied.page.height,148);
 assert.ok(copied.links.every(ref=>copied.copyIds.includes(ref)));assert.ok(!copied.copyIds.some(ref=>copied.originalIds.includes(ref)));
 assert.ok(copied.metadata.some(m=>m.layout.some(p=>Math.abs(p.angle)>1)));assert.ok(copied.metadata.flatMap(m=>m.layout).some(p=>p.character==='𠮷'));
 const regen=await page.evaluate(async pageId=>{const w=window.handwriter.workspace;const snapshot=()=>[...w.svg.getElementsByTagNameNS('https://handwriter.app/ns/1','conversion')].map(e=>JSON.parse(e.textContent));await w.regenerate(pageId,9);const first=[...w.svg.querySelectorAll('path')].map(p=>p.getAttribute('d')),one=snapshot();await w.regenerate(pageId,9);const second=[...w.svg.querySelectorAll('path')].map(p=>p.getAttribute('d'));await w.regenerate(pageId,10);return {same:JSON.stringify(first)===JSON.stringify(second),one,two:snapshot()};},copied.page.id);
 assert.ok(regen.same);assert.deepEqual(regen.one.map(m=>m.layout.map(({seed,...p})=>p)),regen.two.map(m=>m.layout.map(({seed,...p})=>p)));assert.notDeepEqual(regen.one.map(m=>m.layout.map(p=>p.seed)),regen.two.map(m=>m.layout.map(p=>p.seed)));
 // Failure rolls back completely, including page creation.
 const failure=await page.evaluate(async()=>{const w=window.handwriter.workspace,before=w.serialize();try{await w.convert(w.pages()[0].id,['unchecked'],true,1);return {same:false,error:'no error'};}catch(e){const after=w.serialize();let first=0;while(first<before.length&&before[first]===after[first])first++;return {same:before===after,error:String(e),before:before.slice(first,first+300),after:after.slice(first,first+300)};}});console.log('Rollback:',failure);assert.ok(failure.same);
 await page.getByRole('button',{name:'Save to Inkscape & close'}).click();
 await new Promise((resolve,reject)=>{server.on('exit',c=>c===0?resolve():reject(new Error(errors)));if(server.exitCode!==null)resolve();});server=null;
 const saved=await readFile(path.join(temp,'saved.svg'),'utf8');if(process.env.HANDWRITER_SAMPLE)await writeFile(process.env.HANDWRITER_SAMPLE,saved);assert.match(saved,/directed-strokes/);assert.match(saved,/handwriter-strokes/);
 // Reopen a new document session and verify persistent metadata without the editor.
 const url2=path.join(temp,'url2');server=spawn('python3',[path.join(root,'handwriter_convert.py'),path.join(temp,'saved.svg'),'--no-browser',`--url-file=${url2}`],{stdio:['ignore','ignore','pipe']});
 for(let i=0;i<100;i++){try{url=await readFile(url2,'utf8');break;}catch{await new Promise(r=>setTimeout(r,50));}}
 const reopened=await browser.newPage();await reopened.goto(url);await reopened.waitForFunction(()=>window.handwriter);await reopened.locator('#file').waitFor({state:'visible'});const info=await reopened.evaluate(()=>({groups:window.handwriter.workspace.state.groups.length,pages:window.handwriter.workspace.pages().length}));assert.equal(info.groups,4);assert.equal(info.pages,2);await reopened.getByRole('button',{name:'Cancel',exact:true}).click();
 assert.deepEqual(browserErrors,[]);console.log('PASS: custom dialog, mixed sizes, Unicode, transformed/curved text, persistent groups, stable updates, independent page copy, deterministic regeneration, rollback, save/reopen.');
}finally{if(server)server.kill();if(browser)await browser.close();await rm(temp,{recursive:true,force:true});}
