// Use the installed Firefox's standard WebDriver BiDi endpoint. The temporary
// profile and loopback-only endpoint are independent of the user's browser.
import { execFileSync, spawn } from 'node:child_process';
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

export async function firefoxPage() {
  const profile=await realpath(await mkdtemp(path.join(tmpdir(),'handwriter-firefox-')));
  await writeFile(path.join(profile,'prefs.js'),'');
  const child=spawn(process.env.FIREFOX_PATH||'/Applications/Firefox.app/Contents/MacOS/firefox',['-headless','-no-remote','-profile',profile,'--remote-debugging-port','0'],{stdio:['ignore','ignore','pipe'],env:{...process.env,CFFIXED_USER_HOME:profile}});
  let socket,sequence=0,logs='';const pending=new Map();
  const close=async()=>{socket?.close();if(child.exitCode===null){child.kill();await new Promise(resolve=>{const timeout=setTimeout(()=>{child.kill('SIGKILL');resolve();},5000);child.once('exit',()=>{clearTimeout(timeout);resolve();});});}if(process.platform==='darwin'){try{execFileSync('/bin/chmod',['-RN',profile],{stdio:'ignore'});}catch{}}await rm(profile,{recursive:true,force:true});};
  try{
    const endpoint=await new Promise((resolve,reject)=>{const timeout=setTimeout(()=>reject(new Error('Firefox startup timed out: '+logs)),15000);child.on('error',e=>{clearTimeout(timeout);reject(e);});child.on('exit',code=>{clearTimeout(timeout);reject(new Error(`Firefox exited (${code}): ${logs}`));});child.stderr.on('data',data=>{logs+=data;const match=logs.match(/WebDriver BiDi listening on (ws:\/\/127\.0\.0\.1:\d+)/);if(match){clearTimeout(timeout);resolve(match[1]+'/session');}});});
    socket=new WebSocket(endpoint);
    socket.addEventListener('message',event=>{const m=JSON.parse(event.data);const request=pending.get(m.id);if(!request)return;pending.delete(m.id);clearTimeout(request.timeout);if(m.type==='error')request.reject(new Error(`${m.error}: ${m.message}`));else request.resolve(m.result);});
    await new Promise((resolve,reject)=>{socket.addEventListener('open',resolve,{once:true});socket.addEventListener('error',reject,{once:true});});
    const command=(method,params)=>new Promise((resolve,reject)=>{const id=++sequence,timeout=setTimeout(()=>{pending.delete(id);reject(new Error(method+' timed out'));},30000);pending.set(id,{resolve,reject,timeout});socket.send(JSON.stringify({id,method,params}));});
    await command('session.new',{capabilities:{}});
    const {context}=await command('browsingContext.create',{type:'tab'});
    return {close,goto:async url=>command('browsingContext.navigate',{context,url,wait:'complete'}),evaluate:async(fn,arg)=>{
      const expression=`Promise.resolve((${fn.toString()})(${JSON.stringify(arg) ?? 'undefined'})).then(value=>JSON.stringify(value))`;
      const result=await command('script.evaluate',{expression,target:{context},awaitPromise:true,resultOwnership:'none'});
      if(result.type==='exception')throw new Error(result.exceptionDetails.text);
      return result.result.value === undefined ? undefined : JSON.parse(result.result.value);
    }};
  }catch(error){await close();throw error;}
}
