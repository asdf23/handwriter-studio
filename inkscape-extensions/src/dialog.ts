import { HW, SVG, Workspace, type FlowGroup, type TextFix } from './core';
declare global { interface Window { handwriter: { workspace: Workspace; run: typeof action } } }
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id)! as T;
let workspace: Workspace, group: FlowGroup | undefined, dirty=false, fixedCount=0;
const repairTargets=new Map<string,{textId?:string;textIndex:number}>();
const token=location.hash.slice(1);
const headers={'Content-Type':'application/json','X-Handwriter-Token':token};
const api=async(path:string,body?:unknown)=>{const r=await fetch(path,{method:body===undefined?'GET':'POST',headers,...(body===undefined?{}:{body:JSON.stringify(body)})});if(!r.ok)throw new Error(await r.text());return r.json();};
async function cancel(){await api('/api/cancel',{});dirty=false;document.body.innerHTML=`<main><h1>Dialog closed.</h1><p>${fixedCount?'Your text repairs were kept. Other unsaved changes were discarded. Use Inkscape Undo to revert the repairs.':'No changes were applied.'} You can return to Inkscape.</p></main>`;window.close();}
$('cancel').onclick=()=>void cancel();
function message(text:string,error=false){$('status').textContent=text;$('status').className=error?'error':'';}
async function action(fn:()=>unknown|Promise<unknown>){document.body.classList.add('busy');try{await fn();message('Changes are ready. Save to apply them in Inkscape.');dirty=true;}catch(e){message(e instanceof Error?e.message:String(e),true);group=workspace.state.groups.find(g=>g.id===group?.id);renderGroup();}finally{document.body.classList.remove('busy');}}
function saveDraft(){if(!group)return;group.text=$<HTMLTextAreaElement>('text').value;group.family=$<HTMLInputElement>('family').value;group.size=Number($<HTMLInputElement>('size').value);workspace.sync();}
function renderGroups(active=group?.id){const select=$<HTMLSelectElement>('groups');select.replaceChildren();for(const g of workspace.state.groups){const o=new Option(`Group ${g.number} · ${g.paths.length} paths`,g.id);select.add(o);}group=workspace.state.groups.find(g=>g.id===active)||workspace.state.groups[0];if(group)select.value=group.id;renderGroup();}
function renderGroup(){$('group-editor').hidden=!group;if(!group)return;$<HTMLTextAreaElement>('text').value=group.text;$<HTMLInputElement>('family').value=group.family;$<HTMLInputElement>('size').value=String(group.size);$('paths').replaceChildren();group.paths.forEach((path,i)=>{const li=document.createElement('li'),span=document.createElement('span');span.textContent=path;span.title=path;li.append(span);for(const [label,delta] of [['↑',-1],['↓',1]] as const){const b=document.createElement('button');b.textContent=label;b.setAttribute('aria-label',`${delta<0?'Move up':'Move down'} ${path}`);b.disabled=i+delta<0||i+delta>=group!.paths.length;b.onclick=()=>{saveDraft();const paths=group!.paths;[paths[i],paths[i+delta]]=[paths[i+delta]!,paths[i]!];dirty=true;renderGroup();};li.append(b);}$('paths').append(li);});$('overflow').textContent=group.overflow?`${Array.from(group.overflow).length} characters overflow. Complete text is saved.`:'';}
function renderPages(active?:string){const select=$<HTMLSelectElement>('pages');const previous=active||select.value;select.replaceChildren();for(const p of workspace.pages())select.add(new Option(p.label,p.id));if([...select.options].some(o=>o.value===previous))select.value=previous;}
async function fixText(objectId:string,fixes:TextFix[]){
 const target=repairTargets.get(objectId);if(!target)return message('Save this new page to Inkscape and reopen the extension before repairing its text.',true);
 document.body.classList.add('busy');
 try{
  const result=await api('/api/fix',{kind:'repair-text',fixes,fontFamily:workspace.handwriting?.file.font.family,...target});
  fixedCount=result.fixedCount;
  if(fixes.includes('remove-text-outline'))workspace.removeTextOutline(objectId);
  if(fixes.includes('match-handwriting-font'))workspace.matchTextFont(objectId);
  renderRows();
  message(`${fixes.includes('match-handwriting-font')?`Font updated to “${workspace.handwriting!.file.font.family}”. `:''}${fixes.includes('remove-text-outline')?'Text outline removed. ':''}This repair is kept even if you Cancel. Use Inkscape Undo after closing to revert it.`);
 }catch(error){message(error instanceof Error?error.message:String(error),true);}
 finally{document.body.classList.remove('busy');}
}
function updateSelectAll(){
 const rows=[...$('rows').querySelectorAll<HTMLInputElement>('input:not(:disabled)')],checked=rows.filter(c=>c.checked).length;
 const selectAll=$<HTMLInputElement>('select-all');selectAll.disabled=rows.length===0;selectAll.checked=rows.length>0&&checked===rows.length;selectAll.indeterminate=checked>0&&checked<rows.length;
}
function selectAllRows(checked:boolean){$('rows').querySelectorAll<HTMLInputElement>('input:not(:disabled)').forEach(c=>c.checked=checked);updateSelectAll();}
function renderRows(){
 const checked=new Set([...$('rows').querySelectorAll<HTMLInputElement>('input:checked')].map(c=>c.dataset.id));
 const tbody=$('rows');tbody.replaceChildren();const p=workspace.pages().find(p=>p.id===$<HTMLSelectElement>('pages').value);
 for(const row of workspace.scan()){
  const tr=document.createElement('tr'),td=document.createElement('td'),checkbox=document.createElement('input');tr.dataset.id=row.id;
  checkbox.type='checkbox';checkbox.dataset.id=row.id;checkbox.setAttribute('aria-label',`Replace ${row.label}`);checkbox.disabled=row.problems.length>0||!p||!workspace.onPage(workspace.el(row.id),p);checkbox.checked=!checkbox.disabled&&checked.has(row.id);td.append(checkbox);tr.append(td);
  for(const value of [row.label,row.font,row.content]){const cell=document.createElement('td');cell.textContent=value;cell.title=value;tr.append(cell);}
  const cell=document.createElement('td'),issue=document.createElement('div'),text=document.createElement('span');cell.className=row.problems.length?'bad':'good';issue.className='compatibility-issue';text.textContent=row.problems.join(' ')||(row.fixes.includes('match-handwriting-font')?'Compatible. Older font declarations can be updated.':'Compatible');text.title=text.textContent;issue.append(text);
  if(row.fixes.length){
   const descriptions=[...row.fixes.includes('match-handwriting-font')?[`Set this text and all nested runs to “${workspace.handwriting!.file.font.family}”`]:[],...row.fixes.includes('remove-text-outline')?['Remove the text outline']:[]];
   const fix=document.createElement('button');fix.textContent='Fix it';fix.className='fix-text';if(row.fixes.includes('remove-text-outline'))fix.classList.add('fix-outline');if(row.fixes.includes('match-handwriting-font'))fix.classList.add('fix-font');fix.setAttribute('aria-label',`Fix ${row.fixes.includes('match-handwriting-font')?'font':'text outline'} on ${row.label}`);fix.disabled=!repairTargets.has(row.id);fix.title=fix.disabled?'Save this new page and reopen the extension first.':`${descriptions.join('. ')}. This repair is kept even if you Cancel.`;fix.onclick=()=>void fixText(row.id,row.fixes);issue.append(fix);
  }
  cell.append(issue);tr.append(cell);tbody.append(tr);
 }
 updateSelectAll();
}
function seed(){const v=Number($<HTMLInputElement>('seed').value);if(!Number.isInteger(v)||v<0||v>0xffffffff)throw new Error('Choose a seed from 0 to 4294967295.');return v;}
async function start(){
 const initial=await api('/api/document');workspace=await new Workspace($<HTMLIFrameElement>('renderer'),initial.svg,initial.selected).mount();window.handwriter={workspace,run:action};fixedCount=initial.fixedCount||0;
 const originalTexts=[...new DOMParser().parseFromString(initial.svg,'image/svg+xml').getElementsByTagNameNS(SVG,'text')];
 [...workspace.svg.getElementsByTagNameNS(SVG,'text')].forEach((text,textIndex)=>{const textId=originalTexts[textIndex]?.getAttribute('id')||undefined;repairTargets.set(text.id,{textId,textIndex});});
 $('title').textContent=initial.mode==='flow'?'Path Flow':'Stroke Conversion';$('flow').hidden=initial.mode!=='flow';$('conversion').hidden=initial.mode!=='convert';$('document-name').textContent=initial.name;
 const embedded=initial.mode==='convert' ? [...workspace.svg.getElementsByTagNameNS(HW,'source')] : [];
 if(embedded.length===1){try{const h=await workspace.loadHandwriting(JSON.parse(embedded[0]!.textContent!));$('font-status').textContent=`Using saved handwriting: ${h.file.font.family}`;}catch{$('font-status').textContent='The saved handwriting needs attention. Load a compatible handwriting file.';}}
 renderGroups();if(initial.mode==='convert'){renderPages();renderRows();}
 $<HTMLInputElement>('file').onchange=()=>void action(async()=>{const file=$<HTMLInputElement>('file').files?.[0];if(!file)return;if(file.size>100*1024*1024)throw new Error('Choose a handwriting file smaller than 100 MiB.');const h=await workspace.loadHandwriting(JSON.parse(await file.text()));$('font-status').textContent=`${h.file.font.family} · ${Object.keys(h.file.glyphs).length} characters · processing ${h.file.processingVersion}`;renderRows();});
 $('groups').onchange=()=>{saveDraft();group=workspace.state.groups.find(g=>g.id===$<HTMLSelectElement>('groups').value);renderGroup();};
 $('new-group').onclick=()=>void action(()=>{saveDraft();group=workspace.newGroup();renderGroups(group.id);});
 $('arrange').onclick=()=>void action(()=>{saveDraft();if(group)workspace.arrange(group);renderGroup();});
 $('distribute').onclick=()=>void action(async()=>{saveDraft();if(!group)throw new Error('Create a group first.');await workspace.distribute(group);renderGroup();});
 $('pages').onchange=renderRows;
 $('rows').onchange=updateSelectAll;
 $('select-all').onchange=()=>selectAllRows($<HTMLInputElement>('select-all').checked);
 $('check-compatible').onclick=()=>selectAllRows(true);
 $('convert').onclick=()=>void action(async()=>{const ids=[...$('rows').querySelectorAll<HTMLInputElement>('input:checked')].map(c=>c.dataset.id!);const page=await workspace.convert($<HTMLSelectElement>('pages').value,ids,$<HTMLInputElement>('variation').checked,seed());renderGroups();renderPages(page.id);renderRows();});
 $('regenerate').onclick=()=>void action(async()=>{await workspace.regenerate($<HTMLSelectElement>('pages').value,seed());renderRows();});
 for(const field of ['text','family','size'])$(field).oninput=()=>{dirty=true;};
 $('save').onclick=async()=>{document.body.classList.add('busy');try{saveDraft();await api('/api/save',{svg:workspace.serialize()});dirty=false;document.body.innerHTML='<main><h1>Saved to Inkscape.</h1><p>You can close this tab and return to your document.</p></main>';window.close();}catch(e){message(String(e),true);document.body.classList.remove('busy');}};
 $('download').onclick=()=>{saveDraft();const url=URL.createObjectURL(new Blob([workspace.serialize()],{type:'image/svg+xml'})),a=document.createElement('a');a.href=url;a.download='handwriter.svg';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);};
 $<HTMLButtonElement>('save').disabled=false;$<HTMLButtonElement>('download').disabled=false;
 // A short lease also releases Inkscape if the tab/browser is closed or crashes.
 setInterval(()=>{void api('/api/heartbeat',{}).catch(()=>{});},5000);
 window.addEventListener('pagehide',()=>{navigator.sendBeacon(`/api/close?token=${encodeURIComponent(token)}`,new Blob(['{}'],{type:'application/json'}));});
 window.addEventListener('beforeunload',e=>{if(dirty){e.preventDefault();e.returnValue='';}});
 message('Document loaded.');
}
start().catch(e=>{message(String(e),true);$('title').textContent='Unable to open document';});
