import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdtemp,readFile,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawn} from 'node:child_process';
import {firefoxPage} from './firefox.mjs';
const require=createRequire(new URL('../../character-modder/package.json',import.meta.url)),{chromium}=require('playwright');
const root=fileURLToPath(new URL('..',import.meta.url)),temp=await mkdtemp(path.join(tmpdir(),'handwriter-outline-'));
const fixture=JSON.parse(await readFile(process.argv[2]||'/private/tmp/handwriter-fixture.json','utf8'));
const escape=text=>text.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
const source=`<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" xmlns:hw="https://handwriter.app/ns/1" width="100mm" height="100mm" viewBox="0 0 100 100">
<!-- Keep this document formatting and the unrelated objects. -->
<metadata><hw:source>${escape(JSON.stringify(fixture))}</hw:source></metadata>
<style>#nested-run {stroke:red!important}</style>
<path id="path77" d="M10 15L90 15" stroke="#336699" fill="none"/>
<text id="text79" xml:space="preserve" style="font-family:'${fixture.font.family}';font-size:7px;fill:#123456;stroke:#000000;stroke-width:0.038"><textPath id="textPath79" href="#path77">+o<tspan id="tspan79" style="font-size:4px;stroke:none">あ</tspan></textPath></text>
<text id="nested" x="10" y="35" style="font-family:'${fixture.font.family}';font-size:7px;fill:#654321;stroke:none"><tspan id="nested-run" style="stroke:blue!important">o</tspan></text>
<text id="clean" x="10" y="55" style="font-family:'${fixture.font.family}';font-size:7px;fill:black;stroke:none">+o</text>
<text x="10" y="75" style="font-family:'${fixture.font.family}';font-size:7px;fill:black;stroke:red">あ</text></svg>`;
let reported=await readFile(path.join(root,'../docs/design.svg'),'utf8').catch(error=>{if(error.code==='ENOENT')return source;throw error;});
if(!/\bid=["']text79["']/.test(reported))reported=source;
let browser,page,server,serverErrors='';
async function launch(label){
 const input=path.join(temp,`${label}.svg`),urlFile=path.join(temp,`${label}.url`),output=path.join(temp,`${label}-result.svg`);
 await writeFile(input,source);serverErrors='';
 server=spawn(process.env.PYTHON||'python3',[path.join(root,'handwriter_convert.py'),input,'--no-browser',`--url-file=${urlFile}`,`--output=${output}`],{stdio:['ignore','ignore','pipe']});server.stderr.on('data',data=>serverErrors+=data);
 let url;for(let i=0;i<100;i++){try{url=await readFile(urlFile,'utf8');break;}catch{await new Promise(r=>setTimeout(r,50));}}
 assert.ok(url,serverErrors||'The conversion dialog did not start.');
 page=process.env.TEST_BROWSER==='firefox'?await firefoxPage():await browser.newPage({viewport:{width:1360,height:950}});
 await page.goto(url);
 await page.evaluate(async()=>{for(let i=0;i<200&&!document.querySelector('tr[data-id="text79"] .fix-outline');i++)await new Promise(r=>setTimeout(r,25));if(!document.querySelector('tr[data-id="text79"] .fix-outline'))throw new Error(document.getElementById('font-status').textContent+' / '+document.getElementById('status').textContent);});
 return output;
}
async function finish(){
 if(server.exitCode===null)await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(new Error('The extension did not release Inkscape.')),5000);server.once('exit',code=>{clearTimeout(timer);code===0?resolve():reject(new Error(serverErrors));});});
 server=null;await page.close();page=null;
}
async function fix(id){return page.evaluate(async id=>{
 const row=document.querySelector(`tr[data-id="${id}"]`),button=row?.querySelector('.fix-outline');if(!button||button.disabled)throw new Error(`No repair button for ${id}: ${row?.textContent}`);
 button.click();for(let i=0;i<200&&document.body.classList.contains('busy');i++)await new Promise(r=>setTimeout(r,20));
 if(document.getElementById('status').classList.contains('error'))throw new Error(document.getElementById('status').textContent);
 const a=window.handwriter,w=a.workspace,t=w.el(id);
 return {problem:w.inspect(t).problems,stroke:[t,...t.querySelectorAll('textPath,tspan')].map(e=>w.css(e).stroke),text:t.textContent,fill:w.css(t).fill,buttonStillShown:!!document.querySelector(`tr[data-id="${id}"] .fix-outline`),selectedClean:document.querySelector('tr[data-id="clean"] input')?.checked,pathStroke:w.el('path77').getAttribute('stroke')};
},id);}
try{
 if(process.env.TEST_BROWSER!=='firefox')browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});
 const cancelled=await launch('cancel');
 const diagnostic=await page.evaluate(async xml=>{
  const frame=document.createElement('iframe');frame.setAttribute('sandbox','allow-same-origin');frame.style.cssText='position:fixed;left:-100000px;width:1600px;height:1200px';document.body.append(frame);
  const Workspace=window.handwriter.workspace.constructor,w=await new Workspace(frame,xml).mount(),text=w.el('text79'),other=w.svg.getElementById('text80')||w.el('path77'),before={parent:w.css(text).stroke,path:w.css(w.el('textPath79')).stroke,span:w.css(w.el('tspan79')).stroke,contents:text.textContent,size:w.css(w.el('tspan79')).fontSize,other:w.css(other).stroke};
  w.removeTextOutline('text79');const after={parent:w.css(text).stroke,path:w.css(w.el('textPath79')).stroke,span:w.css(w.el('tspan79')).stroke,contents:text.textContent,size:w.css(w.el('tspan79')).fontSize,other:w.css(other).stroke};frame.remove();return {before,after};
 },reported);
 assert.notEqual(diagnostic.before.parent,'none');assert.equal(diagnostic.before.parent,diagnostic.before.path);assert.equal(diagnostic.before.span,'none');
 assert.equal(diagnostic.after.parent,'none');assert.equal(diagnostic.after.path,'none');assert.equal(diagnostic.after.span,'none');assert.equal(diagnostic.after.contents,diagnostic.before.contents);assert.equal(diagnostic.after.size,diagnostic.before.size);assert.equal(diagnostic.after.other,diagnostic.before.other);
 // A conversion draft must not leak into the document when a later repair is kept on Cancel.
 await page.evaluate(async()=>{
  document.querySelector('tr[data-id="clean"] input').checked=true;document.getElementById('convert').click();
  for(let i=0;i<200&&document.body.classList.contains('busy');i++)await new Promise(r=>setTimeout(r,20));
  if(window.handwriter.workspace.pages().length!==2)throw new Error(document.getElementById('status').textContent);
  const pages=document.getElementById('pages');pages.selectedIndex=0;pages.dispatchEvent(new Event('change'));document.querySelector('tr[data-id="clean"] input').checked=true;
 });
 const repaired=await fix('text79');assert.deepEqual(repaired.problem,[]);assert.ok(repaired.stroke.every(s=>s==='none'));assert.equal(repaired.text,'+oあ');assert.equal(repaired.fill,'rgb(18, 52, 86)');assert.equal(repaired.buttonStillShown,false);assert.equal(repaired.selectedClean,true);assert.equal(repaired.pathStroke,'#336699');
 await fix('nested');
 const anonymous=await page.evaluate(()=>[...window.handwriter.workspace.svg.getElementsByTagNameNS('http://www.w3.org/2000/svg','text')][3].id);await fix(anonymous);
 const baseline=await page.evaluate(async()=>{
  const r=await fetch('/api/document',{headers:{'X-Handwriter-Token':location.hash.slice(1)}}),d=await r.json(),parsed=new DOMParser().parseFromString(d.svg,'image/svg+xml');
  return {svg:d.svg,fixedCount:d.fixedCount,pages:parsed.getElementsByTagNameNS('http://www.inkscape.org/namespaces/inkscape','page').length,conversions:parsed.getElementsByTagNameNS('https://handwriter.app/ns/1','conversion').length,anonymousId:[...parsed.getElementsByTagNameNS('http://www.w3.org/2000/svg','text')][3].id};
 });
 assert.equal(baseline.fixedCount,3);assert.equal(baseline.pages,0);assert.equal(baseline.conversions,0);assert.equal(baseline.anonymousId,'');
 if(process.env.HANDWRITER_OUTLINE_SCREENSHOT&&page.screenshot)await page.screenshot({path:process.env.HANDWRITER_OUTLINE_SCREENSHOT,fullPage:true});
 await page.evaluate(()=>document.getElementById('cancel').click());await finish();assert.equal(await readFile(cancelled,'utf8'),baseline.svg);
 const saved=await launch('save');await fix('text79');
 const converted=await page.evaluate(async()=>{
  document.querySelector('tr[data-id="text79"] input').checked=true;document.getElementById('convert').click();
  for(let i=0;i<200&&document.body.classList.contains('busy');i++)await new Promise(r=>setTimeout(r,20));
  if(document.getElementById('status').classList.contains('error'))throw new Error(document.getElementById('status').textContent);
  return window.handwriter.workspace.svg.getElementsByTagNameNS('https://handwriter.app/ns/1','conversion').length;
 });assert.equal(converted,1);
 await page.evaluate(()=>document.getElementById('save').click());await finish();assert.match(await readFile(saved,'utf8'),/directed-strokes/);
 console.log(`PASS (${process.env.TEST_BROWSER||'chrome'}): reported textPath/tspan diagnosis, inline Fix it, inherited/explicit/important strokes, anonymous text, preserved layout/fill/path, repairs retained on Cancel while conversion drafts are discarded, and fixed-text conversion/save.`);
}finally{if(page)await page.close();if(server&&server.exitCode===null)server.kill();if(browser)await browser.close();await rm(temp,{recursive:true,force:true});}
