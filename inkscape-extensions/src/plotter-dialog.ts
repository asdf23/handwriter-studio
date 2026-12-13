import { Workspace, SVG } from './core';
import { mountPlotPreview, scanPlotDocument, type PlotDocument } from './plotter-document';
import { bounds, boxHits, penHits, type Bounds, type Point } from './plotter-geometry';
import { compileHome, compileJob, compilePenTest, PLOTTER_DEFAULTS, validateSettings, type PlotterSettings, type Stroke } from './plotter-gcode';
import {bedLayout,rotationLabel} from './plotter-layout';
const $=<T extends HTMLElement=HTMLElement>(id:string)=>document.getElementById(id)! as T;
const button=(id:string)=>$<HTMLButtonElement>(id);
const token=location.hash.slice(1),headers={'Content-Type':'application/json','X-Handwriter-Token':token};
async function api(path:string,data?:unknown){const r=await fetch(path,{method:data===undefined?'GET':'POST',headers,...(data===undefined?{}:{body:JSON.stringify(data)})});if(!r.ok)throw new Error(await r.text());return r.json();}
type SerialState={connected:boolean;busy:boolean;phase:string;sent:number;total:number;message:string;log:string[];device:string};
let workspace:Workspace,doc:PlotDocument,settings={...PLOTTER_DEFAULTS},activeColor='',selection=new Set<string>();
let action:'add'|'remove'='add',tool:'box'|'pen'='box',viewBounds:Bounds,history:Set<string>[]=[];
let state:SerialState={connected:false,busy:false,phase:'disconnected',sent:0,total:0,message:'',log:[],device:''},pending=false,closed=false,connectionLost=false;
const overlay=document.getElementById('selection-overlay')! as unknown as SVGSVGElement;
const currentStrokes=()=>doc.strokes.filter(s=>selection.has(s.id)&&s.color===activeColor&&onPage(s));
function message(value:string,error=false){$('status').textContent=value;$('status').className=error?'error':'';}
function coordinatePreview(id:string,s:PlotterSettings){
  const result=bedLayout(document.getElementById(id)! as unknown as SVGSVGElement,viewBounds,doc.scale,s,currentStrokes());
  const mm=(v:number)=>String(Math.round(v*10)/10);
  const original={x:(viewBounds.right-viewBounds.x)*doc.scale.x,y:(viewBounds.bottom-viewBounds.y)*doc.scale.y};
  const axes=s.origin==='bottom-left'?'(0,0) bottom left · X → right · Y ↑ up':'(0,0) top left · X → right · Y ↓ down';
  const dimensions=`SVG ${mm(original.x)} × ${mm(original.y)} mm${s.rotation?` → ${mm(result.size.x)} × ${mm(result.size.y)} mm after rotation`:''} · Bed ${mm(s.bedWidth)} × ${mm(s.bedHeight)} mm`;
  const b=result.selected;
  const target=b?`Selected paths: X ${mm(b.x)}–${mm(b.right)} mm · Y ${mm(b.y)}–${mm(b.bottom)} mm.`:'Select strokes to see their machine coordinates.';
  return {axes,dimensions,target,result};
}
function renderCoordinates(){
  const p=coordinatePreview('bed-preview',settings);
  $('bed-dimensions').textContent=p.dimensions+(p.result.pageFits?'':' · Full page extends beyond bed.');$('coordinate-summary').textContent=`${p.axes} · ${rotationLabel(settings.rotation)}. ${p.target}`;
  $('coordinate-summary').className=p.result.fits?'hint':'hint error';
}
function renderSettingsCoordinates(){
  try{
    const s=readSettings(),p=coordinatePreview('settings-bed-preview',s);
    $('settings-coordinate-summary').textContent=`${p.axes} · ${rotationLabel(s.rotation)}. ${p.dimensions}. ${p.target}${p.result.pageFits?'':' The full page extends beyond the bed; selected paths must still fit.'}${p.result.fits?'':' Selected paths exceed the bed limits.'}`;
    $('settings-coordinate-summary').className=p.result.fits?'hint':'hint error';
  }catch(error){$('settings-coordinate-summary').textContent=error instanceof Error?error.message:String(error);}
}
function onPage(stroke:Stroke){return viewBounds===doc.bounds||boxHits(stroke.points,viewBounds);}
function selectedColor(color:string){if(state.busy||pending)return;activeColor=color;history=[];selection=new Set(doc.strokes.filter(s=>s.color===color&&onPage(s)).map(s=>s.id));renderSelection();message(`Selected ${selection.size} strokes for pen ${color}.`);}
function remember(){history.push(new Set(selection));if(history.length>50)history.shift();}
function updateControls(){
  const busy=state.busy||pending,has=Boolean(selection.size);
  for(const id of ['plot','test-box'])button(id).disabled=busy||!has||!state.connected||connectionLost;
  button('download').disabled=busy||!has;button('stop').disabled=!state.busy;button('connect').disabled=busy||!$<HTMLSelectElement>('device').value||connectionLost;
  for(const id of ['settings','refresh','select-all','clear','add','remove','box','pen'])button(id).disabled=busy;
  button('undo').disabled=busy||!history.length;$<HTMLSelectElement>('device').disabled=busy||state.connected;$<HTMLSelectElement>('page').disabled=busy;
  for(const id of ['pen-up','pen-down','manual-pen-up','manual-pen-down','auto-home'])button(id).disabled=busy||!state.connected||connectionLost;
  button('settings-save').disabled=busy;button('settings-stop').disabled=!state.busy;
  $('settings-form').querySelectorAll<HTMLInputElement|HTMLSelectElement|HTMLTextAreaElement>('input,select,textarea').forEach(e=>e.disabled=busy);
  $('colors').querySelectorAll<HTMLButtonElement>('button').forEach(b=>b.disabled=busy);
  button('connect').textContent=state.connected?'Disconnect':'Connect';
  $('connection').textContent=connectionLost?'Connection lost':state.busy?'Plotting':state.connected?'Connected':'Disconnected';$('connection').className=`connection${state.connected?' online':''}`;
  button('return').textContent=state.busy?'Stop & return':'Return';
}
function renderSelection(){
  const group=$('highlights'),fragment=document.createDocumentFragment();
  for(const stroke of currentStrokes()){
    const p=document.createElementNS(SVG,'path');p.setAttribute('d',stroke.points.map((v,i)=>`${i?'L':'M'}${v.x} ${v.y}`).join(' '));p.dataset.stroke=stroke.id;fragment.append(p);
  }
  group.replaceChildren(fragment);
  $('selection-count').textContent=`${selection.size.toLocaleString()} / ${doc.strokes.filter(s=>s.color===activeColor&&onPage(s)).length.toLocaleString()} strokes selected${activeColor?` · ${activeColor}`:''}`;
  for(const b of $('colors').querySelectorAll<HTMLButtonElement>('button'))b.setAttribute('aria-pressed',String(b.dataset.color===activeColor));
  renderCoordinates();
  updateControls();
}
function renderColors(){
  const colors=new Map<string,number>();for(const s of doc.strokes.filter(onPage))colors.set(s.color,(colors.get(s.color)||0)+1);
  $('color-count').textContent=String(colors.size);$('colors').replaceChildren();
  for(const [color,count] of colors){
    const b=document.createElement('button');b.className='color-button';b.dataset.color=color;b.setAttribute('aria-label',`${color}, ${count} strokes`);b.setAttribute('aria-pressed','false');
    const chip=document.createElement('span');chip.className='color-chip';chip.style.background=color;const info=document.createElement('span');info.className='color-info';
    const title=document.createElement('strong');title.textContent=color;info.append(title,`${count.toLocaleString()} strokes`);b.append(chip,info);b.onclick=()=>selectedColor(color);$('colors').append(b);
  }
  const first=colors.has(activeColor)?activeColor:[...colors.keys()][0]||'';selectedColor(first);
}
function editSelection(points:Point[],radius:number){
  if(state.busy||pending||!points.length||!activeColor)return;
  remember();const box=bounds(points);
  for(const s of doc.strokes.filter(s=>s.color===activeColor&&onPage(s))){
    const hit=tool==='box'?boxHits(s.points,box):penHits(s.points,points,radius);
    if(hit){if(action==='add')selection.add(s.id);else selection.delete(s.id);}
  }
  renderSelection();
}
function mode(){for(const id of ['add','remove','box','pen'])button(id).setAttribute('aria-pressed',String(id===action||id===tool));$('selection-help').textContent=`${tool==='box'?'Drag a box':'Draw a line'} to ${action==='add'?'add':'remove'} strokes of the active pen color. ${tool==='box'?'Touching the box is enough.':'Any stroke touched by the line is affected.'}`;}
function gestures(){
  let points:Point[]=[],pointer:number|undefined;
  const point=(e:PointerEvent)=>{const matrix=overlay.getScreenCTM();if(!matrix)throw new Error('Cannot measure the preview.');const p=new DOMPoint(e.clientX,e.clientY).matrixTransform(matrix.inverse());return {x:p.x,y:p.y};};
  const draw=()=>{const g=$('gesture');g.replaceChildren();if(!points.length)return;const b=bounds(points),e=document.createElementNS(SVG,tool==='box'?'rect':'path');
    if(tool==='box')for(const [k,v] of Object.entries({x:b.x,y:b.y,width:b.right-b.x,height:b.bottom-b.y}))e.setAttribute(k,String(v));
    else e.setAttribute('d',points.map((p,i)=>`${i?'L':'M'}${p.x} ${p.y}`).join(' '));g.append(e);};
  overlay.onpointerdown=e=>{if(state.busy||pending||e.button!==0)return;pointer=e.pointerId;overlay.setPointerCapture(pointer);points=[point(e)];draw();};
  overlay.onpointermove=e=>{if(pointer!==e.pointerId)return;const p=point(e);if(tool==='box')points=[points[0]!,p];else points.push(p);draw();};
  overlay.onpointerup=e=>{if(pointer!==e.pointerId)return;const end=point(e);if(tool==='box')points=[points[0]!,end];else points.push(end);const m=overlay.getScreenCTM()!;editSelection(points,4/Math.hypot(m.a,m.b));overlay.releasePointerCapture(pointer);pointer=undefined;points=[];$('gesture').replaceChildren();};
  overlay.onpointercancel=()=>{pointer=undefined;points=[];$('gesture').replaceChildren();};
}
function setSettingsForm(value:PlotterSettings){
  for(const key of Object.keys(PLOTTER_DEFAULTS) as (keyof PlotterSettings)[]){const e=$<HTMLInputElement>(`s-${key}`);if(typeof value[key]==='boolean')e.checked=value[key] as boolean;else e.value=String(value[key]);}
  renderSettingsCoordinates();
}
function showSettings(){
  setSettingsForm(settings);
  $('settings-error').textContent='';$('pen-test-status').textContent=state.connected?'Pen tests use the command values currently shown below.':'Connect your plotter before testing the pen.';$<HTMLDialogElement>('settings-dialog').showModal();
}
function readSettings(){
  const value={...settings};for(const key of Object.keys(PLOTTER_DEFAULTS) as (keyof PlotterSettings)[]){const e=$<HTMLInputElement>(`s-${key}`),initial=PLOTTER_DEFAULTS[key];Object.assign(value,{[key]:typeof initial==='boolean'?e.checked:typeof initial==='number'?Number(e.value):e.value});}
  return validateSettings(value);
}
async function refresh(){
  const devices=await api('/api/plotter/ports') as {device:string;label:string}[],select=$<HTMLSelectElement>('device'),old=select.value;
  select.replaceChildren(new Option(devices.length?'Select a serial device':'No serial devices found',''));
  for(const p of devices)select.add(new Option(`${p.device}${p.label!==p.device?` · ${p.label}`:''}`,p.device));
  if(devices.some(p=>p.device===old))select.value=old;else if(devices.length===1)select.value=devices[0]!.device;updateControls();
}
async function connect(){
  pending=true;updateControls();try{
    state=state.connected?await api('/api/plotter/disconnect',{}):await api('/api/plotter/connect',{device:$<HTMLSelectElement>('device').value,baud:settings.baud,connectDelay:settings.connectDelay});message(state.message);
  }finally{pending=false;updateControls();}
}
function job(kind:'plot'|'box'){return compileJob(currentStrokes(),viewBounds,doc.scale,settings,kind);}
async function sendProgram(program:{lines:string[];kind:string;color:string},next=settings){
  if(state.busy||pending)return;pending=true;updateControls();
  try{state=await api('/api/plotter/start',{...program,protocol:next.protocol,ackTimeout:next.ackTimeout});message(state.message);$('pen-test-status').textContent=state.message;}finally{pending=false;updateControls();}
}
async function run(kind:'plot'|'box'){
  if(state.busy||pending)return;await sendProgram(job(kind));
}
async function testPen(down:boolean){
  if(state.busy||pending)return;const next=readSettings();if(next.baud!==settings.baud)throw new Error('Save the new baud rate and reconnect before testing the pen.');await sendProgram(compilePenTest(next,down),next);
}
async function poll(){
  if(closed||connectionLost)return;
  try{const next=await api('/api/plotter/status') as SerialState;if(next.message!==state.message)message(next.message,next.phase==='error');state=next;
    $('serial-log').textContent=state.log.join('\n')||'No serial activity.';if($<HTMLDialogElement>('settings-dialog').open)$('pen-test-status').textContent=state.message;const p=$<HTMLProgressElement>('progress');p.hidden=!state.busy&&state.phase!=='complete';p.max=state.total||1;p.value=state.sent;updateControls();
  }catch(error){connectionLost=true;message(`The Inkscape connection closed. ${String(error)}`,true);updateControls();}
  if(!closed&&!connectionLost)setTimeout(()=>void poll(),600);
}
async function close(){
  button('return').disabled=true;
  try{await api('/api/cancel',{});closed=true;document.body.innerHTML='<main><h1>Returned to Inkscape.</h1><p>The original document is unchanged. You can close this tab.</p></main>';window.close();}
  catch(error){button('return').disabled=false;message(String(error),true);}
}
function handle(fn:()=>Promise<unknown>|unknown){return ()=>{void Promise.resolve().then(fn).catch(e=>message(e instanceof Error?e.message:String(e),true));};}
declare global {interface Window {handwriterPlotter:{workspace:Workspace;document:PlotDocument;selectColor:typeof selectedColor;selected:()=>string[];setMode:(a:'add'|'remove',t:'box'|'pen')=>void;editSelection:typeof editSelection;job:typeof job;settings:()=>PlotterSettings;setSettings:(s:PlotterSettings)=>void;compileJob:typeof compileJob;scanPlotDocument:typeof scanPlotDocument}}}
async function start(){
  const initial=await api('/api/document');
  workspace=await new Workspace($<HTMLIFrameElement>('renderer'),initial.svg,initial.selected).mount();doc=scanPlotDocument(workspace);viewBounds=doc.bounds;
  await mountPlotPreview($<HTMLIFrameElement>('preview-frame'),workspace,viewBounds);overlay.setAttribute('viewBox',`${viewBounds.x} ${viewBounds.y} ${viewBounds.right-viewBounds.x} ${viewBounds.bottom-viewBounds.y}`);
  try{settings=validateSettings({...PLOTTER_DEFAULTS,...await api('/api/plotter/settings')});}catch{settings={...PLOTTER_DEFAULTS};}
  $('document-name').textContent=initial.name;
  if(doc.warnings.length){$('warnings').hidden=false;$('warnings-title').textContent=`Document notes (${doc.warnings.length})`;for(const note of doc.warnings){const li=document.createElement('li');li.textContent=note;$('warning-list').append(li);}}
  const pages=workspace.pages();if(pages.length>1){$('page-label').hidden=false;const select=$<HTMLSelectElement>('page');select.add(new Option('All pages',''));for(const p of pages)select.add(new Option(p.label,p.id));
    select.onchange=handle(async()=>{const p=pages.find(p=>p.id===select.value);viewBounds=p?{x:p.x,y:p.y,right:p.x+p.width,bottom:p.y+p.height}:doc.bounds;overlay.setAttribute('viewBox',`${viewBounds.x} ${viewBounds.y} ${viewBounds.right-viewBounds.x} ${viewBounds.bottom-viewBounds.y}`);await mountPlotPreview($<HTMLIFrameElement>('preview-frame'),workspace,viewBounds);renderColors();});
  }
  button('add').onclick=()=>{action='add';mode();};button('remove').onclick=()=>{action='remove';mode();};button('box').onclick=()=>{tool='box';mode();};button('pen').onclick=()=>{tool='pen';mode();};
  button('select-all').onclick=()=>{remember();selection=new Set(doc.strokes.filter(s=>s.color===activeColor&&onPage(s)).map(s=>s.id));renderSelection();};button('clear').onclick=()=>{remember();selection.clear();renderSelection();};button('undo').onclick=()=>{selection=history.pop()||selection;renderSelection();};
  button('settings').onclick=showSettings;button('settings-close').onclick=()=>$<HTMLDialogElement>('settings-dialog').close();
  const restoreDefaults=()=>{setSettingsForm(PLOTTER_DEFAULTS);$('settings-error').textContent='';$('pen-test-status').textContent='Sovol SO-1 defaults loaded. Save settings to apply them.';};
  button('settings-reset').onclick=restoreDefaults;
  button('settings-sovol').onclick=restoreDefaults;
  for(const [id,down] of [['pen-up',false],['pen-down',true]] as const)button(id).onclick=()=>void testPen(down).catch(error=>{$('pen-test-status').textContent=String(error);});
  button('settings-stop').onclick=handle(async()=>{state=await api('/api/plotter/stop',{});$('pen-test-status').textContent='Stopping…';updateControls();});
  for(const key of ['origin','rotation','offsetX','offsetY','bedWidth','bedHeight'])$(`s-${key}`).oninput=renderSettingsCoordinates;
  $<HTMLFormElement>('settings-form').onsubmit=event=>{event.preventDefault();if(state.busy||pending)return;void(async()=>{try{const next=readSettings();if(state.connected&&(next.baud!==settings.baud||next.protocol!==settings.protocol))state=await api('/api/plotter/disconnect',{});await api('/api/plotter/settings',next);settings=next;$<HTMLDialogElement>('settings-dialog').close();renderCoordinates();message('Plotter settings saved.');updateControls();}catch(error){$('settings-error').textContent=String(error);}})();};
  button('refresh').onclick=handle(refresh);$<HTMLSelectElement>('device').onchange=updateControls;button('connect').onclick=handle(connect);button('plot').onclick=handle(()=>run('plot'));button('test-box').onclick=handle(()=>run('box'));button('stop').onclick=handle(async()=>{state=await api('/api/plotter/stop',{});message('Stopping the plotter…');updateControls();});button('return').onclick=()=>void close();
  button('manual-pen-down').onclick=handle(()=>sendProgram(compilePenTest(settings,true)));button('manual-pen-up').onclick=handle(()=>sendProgram(compilePenTest(settings,false)));button('auto-home').onclick=handle(()=>sendProgram(compileHome(settings)));
  button('download').onclick=handle(()=>{const program=job('plot'),url=URL.createObjectURL(new Blob([program.lines.join('\n')+'\n'],{type:'text/plain'})),a=document.createElement('a');a.href=url;a.download=`handwriter-${activeColor.slice(1)}.gcode`;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);message(`Downloaded ${program.lines.length.toLocaleString()} commands for pen ${activeColor}.`);});
  window.handwriterPlotter={workspace,document:doc,selectColor:selectedColor,selected:()=>[...selection],setMode:(a,t)=>{action=a;tool=t;mode();},editSelection,job,settings:()=>({...settings}),setSettings:s=>{settings=validateSettings(s);renderCoordinates();},compileJob,scanPlotDocument};
  mode();gestures();renderColors();await refresh();
  setInterval(()=>{if(!closed)void api('/api/heartbeat',{}).catch(()=>{});},5000);
  window.addEventListener('pagehide',()=>{navigator.sendBeacon(`/api/close?token=${encodeURIComponent(token)}`,new Blob(['{}'],{type:'application/json'}));});
  window.addEventListener('beforeunload',event=>{if(state.busy&&!closed){event.preventDefault();event.returnValue='';}});
  message(doc.strokes.length?`Ready. ${doc.strokes.length.toLocaleString()} pen strokes found. Connect your plotter, then test the selection box.`:'No supported strokes found. See the document notes.');void poll();
}
start().catch(error=>message(error instanceof Error?error.message:String(error),true));
