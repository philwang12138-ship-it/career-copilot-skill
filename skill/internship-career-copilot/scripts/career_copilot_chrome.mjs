#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';

const args=new Set(process.argv.slice(2));
const value=(name,fallback)=>{const i=process.argv.indexOf(name);return i>=0?process.argv[i+1]:fallback;};
const mode=process.argv[2]||'status';
const port=Number(value('--cdp-port','9222'));
const profile=value('--profile-dir',path.join(os.homedir(),'Library','Application Support','Career Copilot Chrome'));
const chrome=value('--chrome-path','/Applications/Google Chrome.app/Contents/MacOS/Google Chrome');
const pages=[
  'https://www.zhipin.com/web/geek/recommend?tab=4&sub=1&tag=4',
  'https://resume.shixiseng.com/my/collect',
  'https://i.zhaopin.com/position/collect'
];

async function cdpState(){
  try{
    const controller=new AbortController();const timer=setTimeout(()=>controller.abort(),1800);
    const [version,tabs]=await Promise.all([
      fetch(`http://127.0.0.1:${port}/json/version`,{signal:controller.signal}).then(r=>{if(!r.ok)throw Error('CDP version unavailable');return r.json();}),
      fetch(`http://127.0.0.1:${port}/json/list`,{signal:controller.signal}).then(r=>{if(!r.ok)throw Error('CDP tabs unavailable');return r.json();})
    ]);clearTimeout(timer);
    return {ready:true,browser:version.Browser,tabs:tabs.filter(t=>t.type==='page').map(t=>{try{return {id:t.id,host:new URL(t.url).hostname,title:t.title||''};}catch{return {id:t.id,host:'',title:t.title||''};}})};
  }catch(error){return {ready:false,error:error.name==='AbortError'?'timeout':error.message};}
}

async function openMissing(){
  const current=await cdpState();
  if(!current.ready)throw Error('Dedicated Chrome CDP is not ready');
  const hosts=new Set(current.tabs.map(t=>t.host));
  const opened=[];
  for(const url of pages){
    const host=new URL(url).hostname;
    if(hosts.has(host)||[...hosts].some(h=>h.endsWith('.'+host)||host.endsWith('.'+h)))continue;
    const response=await fetch(`http://127.0.0.1:${port}/json/new?${encodeURIComponent(url)}`,{method:'PUT'});
    if(!response.ok)throw Error(`Could not open ${host}`);
    opened.push(host);
  }
  return opened;
}

if(!Number.isInteger(port)||port<1024||port>65535)throw Error('--cdp-port must be 1024..65535');
if(mode==='status'){
  console.log(JSON.stringify({port,profile,state:await cdpState()},null,2));
}else if(mode==='start'){
  const before=await cdpState();
  if(before.ready){
    const opened=await openMissing();
    console.log(JSON.stringify({started:false,reused:true,port,opened,state:await cdpState()},null,2));
  }else if(args.has('--dry-run')){
    console.log(JSON.stringify({dry_run:true,chrome,port,profile,pages},null,2));
  }else{
    if(process.platform!=='darwin')throw Error('This launcher currently supports macOS only');
    if(!fs.existsSync(chrome))throw Error('Google Chrome was not found at the configured path');
    const child=spawn(chrome,[
      `--remote-debugging-port=${port}`,
      '--remote-debugging-address=127.0.0.1',
      `--user-data-dir=${profile}`,
      '--no-first-run','--no-default-browser-check',...pages
    ],{detached:true,stdio:'ignore'});
    child.unref();
    const deadline=Date.now()+15000;let state;
    while(Date.now()<deadline){state=await cdpState();if(state.ready)break;await new Promise(r=>setTimeout(r,500));}
    if(!state?.ready)throw Error('Chrome launched but CDP did not become ready within 15 seconds');
    console.log(JSON.stringify({started:true,reused:false,port,profile,state},null,2));
  }
}else if(mode==='open-login-pages'){
  const opened=await openMissing();
  console.log(JSON.stringify({opened,state:await cdpState(),handoff:'Complete QR login or verification in the visible Chrome window, then rerun the read-only favorites command.'},null,2));
}else{
  throw Error('Usage: career_copilot_chrome.mjs status|start|open-login-pages [--dry-run] [--cdp-port N] [--profile-dir PATH]');
}
