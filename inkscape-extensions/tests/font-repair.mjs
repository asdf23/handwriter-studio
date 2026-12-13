import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { firefoxPage } from './firefox.mjs';

const require=createRequire(new URL('../../character-modder/package.json',import.meta.url)),{chromium}=require('playwright');
const root=fileURLToPath(new URL('..',import.meta.url)),temp=await mkdtemp(path.join(tmpdir(),'handwriter-font-'));
const fixture=JSON.parse(await readFile(process.argv[2]||'/private/tmp/handwriter-fixture.json','utf8'));
const escape=text=>text.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
const source=`<svg xmlns="http://www.w3.org/2000/svg" xmlns:hw="https://handwriter.app/ns/1" width="100mm" height="100mm" viewBox="0 0 100 100">
<!-- Keep all text, paths and unrelated document formatting. -->
<metadata><hw:source>${escape(JSON.stringify(fixture))}</hw:source></metadata>
<style>#wrong-run{font-family:'Drew left hand v40'!important}</style>
<path id="baseline" d="M10 40L90 40" fill="none" stroke="#336699"/>
<g font-size="7" fill="#123456" stroke="none">
<text id="nested" xml:space="preserve" style="font-family:'Drew left hand v40';-inkscape-font-specification:'Drew left hand v40'"><tspan x="10" y="20"><tspan id="nested-run" style="font-family:'${fixture.font.family}'">+o</tspan></tspan></text>
<text id="on-path" style="font-family:'Drew left hand v40'"><textPath id="path-run" href="#baseline" style="font-family:'${fixture.font.family}'">+o<tspan style="font-size:4px">あ</tspan></textPath></text>
<text id="mixed" x="10" y="60" style="font-family:'${fixture.font.family}';stroke:red"><tspan>+</tspan><tspan id="wrong-run">o</tspan></text>
<text id="combined" x="10" y="75" style="font-family:'Drew left hand v40';stroke:red"><tspan style="font-family:'${fixture.font.family}'">あ</tspan></text>
<text id="clean" x="10" y="90" style="font-family:'${fixture.font.family}'">+o</text>
</g></svg>`;
let browser,page,server,serverErrors='';
async function launch(label){
 const input=path.join(temp,`${label}.svg`),urlFile=path.join(temp,`${label}.url`),output=path.join(temp,`${label}-result.svg`);
 await writeFile(input,source);serverErrors='';
 server=spawn(process.env.PYTHON||'python3',[path.join(root,'handwriter_convert.py'),input,'--no-browser',`--url-file=${urlFile}`,`--output=${output}`],{stdio:['ignore','ignore','pipe']});server.stderr.on('data',data=>serverErrors+=data);
 let url;for(let i=0;i<100;i++){try{url=await readFile(urlFile,'utf8');break;}catch{await new Promise(r=>setTimeout(r,50));}}
 assert.ok(url,serverErrors||'The conversion dialog did not start.');
 page=process.env.TEST_BROWSER==='firefox'?await firefoxPage():await browser.newPage({viewport:{width:1360,height:1000}});
 await page.goto(url);
 await page.evaluate(async()=>{for(let i=0;i<200&&document.getElementById('status').textContent!=='Document loaded.';i++)await new Promise(r=>setTimeout(r,25));if(document.getElementById('status').textContent!=='Document loaded.')throw new Error(document.getElementById('font-status').textContent+' / '+document.getElementById('status').textContent);});
 return output;
}
async function finish(){
 if(server.exitCode===null)await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(new Error('The extension did not release Inkscape.')),5000);server.once('exit',code=>{clearTimeout(timer);code===0?resolve():reject(new Error(serverErrors));});});
 server=null;await page.close();page=null;
}
async function fix(id){return page.evaluate(async id=>{
 const w=window.handwriter.workspace,t=w.el(id),before={text:t.textContent,layout:w.inspect(t).layout,sizes:[t,...t.querySelectorAll('*')].map(e=>w.css(e).fontSize)};
 const button=document.querySelector(`tr[data-id="${id}"] .fix-font`);if(!button||button.disabled)throw new Error('No font repair for '+id);button.click();
 for(let i=0;i<200&&document.body.classList.contains('busy');i++)await new Promise(r=>setTimeout(r,20));
 if(document.getElementById('status').classList.contains('error'))throw new Error(document.getElementById('status').textContent);
 return {before,text:t.textContent,layout:w.inspect(t).layout,problems:w.inspect(t).problems,sizes:[t,...t.querySelectorAll('*')].map(e=>w.css(e).fontSize),families:[t,...t.querySelectorAll('*')].map(e=>w.css(e).fontFamily),specifications:[t,...t.querySelectorAll('*')].map(e=>e.getAttribute('style').includes('-inkscape-font-specification:')),remaining:!!document.querySelector(`tr[data-id="${id}"] .fix-text`),selectedClean:document.querySelector('tr[data-id="clean"] input').checked};
 },id);}
try{
 if(process.env.TEST_BROWSER!=='firefox')browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});
 const cancelled=await launch('cancel');
 const initial=await page.evaluate(()=>window.handwriter.workspace.scan());
 for(const id of ['nested','on-path']){
  const row=initial.find(r=>r.id===id);assert.deepEqual(row.problems,[]);assert.deepEqual(row.fixes,['match-handwriting-font']);assert.ok(row.font.includes(fixture.font.family));assert.ok(!row.font.includes('v40'));
 }
 assert.match(initial.find(r=>r.id==='mixed').problems.join(' '),/Font mismatch on “wrong-run”/);
 assert.deepEqual(initial.find(r=>r.id==='mixed').fixes,['match-handwriting-font','remove-text-outline']);
 assert.deepEqual(initial.find(r=>r.id==='combined').fixes,['match-handwriting-font','remove-text-outline']);
 // Repairs must commit only to the original document, even after conversion.
 await page.evaluate(async()=>{
  document.querySelector('tr[data-id="clean"] input').click();document.getElementById('convert').click();
  for(let i=0;i<200&&document.body.classList.contains('busy');i++)await new Promise(r=>setTimeout(r,20));
  if(window.handwriter.workspace.pages().length!==2)throw new Error(document.getElementById('status').textContent);
  const pages=document.getElementById('pages');pages.selectedIndex=0;pages.dispatchEvent(new Event('change'));document.querySelector('tr[data-id="clean"] input').click();
 });
 for(const id of ['nested','on-path','mixed','combined']){
  const result=await fix(id);assert.deepEqual(result.problems,[]);assert.equal(result.remaining,false);assert.equal(result.selectedClean,true);assert.equal(result.text,result.before.text);assert.deepEqual(result.sizes,result.before.sizes);assert.ok(result.families.every(f=>f.includes(fixture.font.family)));assert.ok(result.specifications.every(Boolean));
  if(id==='nested'||id==='on-path')assert.deepEqual(result.layout,result.before.layout,'Repairing an overridden parent changed the visible layout.');
 }
 const baseline=await page.evaluate(async()=>{
  const response=await fetch('/api/document',{headers:{'X-Handwriter-Token':location.hash.slice(1)}}),data=await response.json(),parsed=new DOMParser().parseFromString(data.svg,'image/svg+xml');
  return {svg:data.svg,fixedCount:data.fixedCount,conversions:parsed.getElementsByTagNameNS('https://handwriter.app/ns/1','conversion').length,pages:parsed.getElementsByTagNameNS('http://www.inkscape.org/namespaces/inkscape','page').length,path:parsed.getElementById('baseline').outerHTML};
 });
 assert.equal(baseline.fixedCount,4);assert.equal(baseline.conversions,0);assert.equal(baseline.pages,0);assert.match(baseline.path,/stroke="#336699"/);
 if(process.env.HANDWRITER_FONT_SCREENSHOT&&page.screenshot)await page.screenshot({path:process.env.HANDWRITER_FONT_SCREENSHOT,fullPage:true});
 await page.evaluate(()=>document.getElementById('cancel').click());await finish();assert.equal(await readFile(cancelled,'utf8'),baseline.svg);
 const saved=await launch('save');await fix('mixed');await page.evaluate(()=>document.getElementById('save').click());await finish();assert.match(await readFile(saved,'utf8'),/-inkscape-font-specification:/);
 console.log(`PASS (${process.env.TEST_BROWSER||'chrome'}): overridden parent fonts, nested spans/textPath, real run mismatch, computed Font column, CSS overrides, font/specification Fix it, combined outline repair, unchanged text/sizes/valid layout, selection retention, repaired Cancel without draft leakage, and Save.`);
}finally{if(page)await page.close();if(server&&server.exitCode===null)server.kill();if(browser)await browser.close();await rm(temp,{recursive:true,force:true});}
