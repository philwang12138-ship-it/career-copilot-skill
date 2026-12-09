#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';

const value=(name,fallback)=>{const i=process.argv.indexOf(name);return i>=0?process.argv[i+1]:fallback;};
const port=Number(value('--cdp-port','9222'));
const out=path.resolve(value('--out',path.join(process.cwd(),'zhaopin-favorites.json')));
const allowedHosts=new Set(['www.zhaopin.com','i.zhaopin.com']);
const delay=ms=>new Promise(r=>setTimeout(r,ms));

class Chrome{
  constructor(){this.next=0;this.pending=new Map();}
  async connect(){
    const tabs=await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    let tab=tabs.find(t=>{try{return t.type==='page'&&allowedHosts.has(new URL(t.url).hostname);}catch{return false;}});
    if(!tab){const r=await fetch(`http://127.0.0.1:${port}/json/new?${encodeURIComponent('https://i.zhaopin.com/position/collect')}`,{method:'PUT'});tab=await r.json();}
    this.ws=new WebSocket(tab.webSocketDebuggerUrl);
    await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('Zhaopin CDP connection timeout')),8000);this.ws.addEventListener('open',()=>{clearTimeout(timer);resolve();},{once:true});this.ws.addEventListener('error',()=>{clearTimeout(timer);reject(Error('Zhaopin CDP connection failed'));},{once:true});});
    this.ws.addEventListener('message',event=>{const m=JSON.parse(event.data);if(!m.id)return;const p=this.pending.get(m.id);if(!p)return;clearTimeout(p.timer);this.pending.delete(m.id);m.error?p.reject(Error(m.error.message)):p.resolve(m.result);});
  }
  send(method,params={}){const id=++this.next;return new Promise((resolve,reject)=>{const timer=setTimeout(()=>{this.pending.delete(id);reject(Error('CDP timeout: '+method));},30000);this.pending.set(id,{resolve,reject,timer});this.ws.send(JSON.stringify({id,method,params}));});}
  async eval(expression,label='page'){const r=await this.send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error(`Page evaluation failed (${label}): `+(r.exceptionDetails.exception?.description||r.exceptionDetails.text||'unknown exception'));return r.result.value;}
  async goto(url){const p=new URL(url);if(p.protocol!=='https:'||!allowedHosts.has(p.hostname)||p.pathname!=='/position/collect')throw Error('Unapproved Zhaopin navigation');await this.send('Page.navigate',{url:p.href});const deadline=Date.now()+30000;while(Date.now()<deadline){const s=await this.eval(`({ready:document.readyState,url:location.href,text:(document.body?.innerText||'').slice(0,1400)})`,'readiness');if(/安全验证|访问过于频繁|请完成验证|异常访问|拖动滑块/.test(s.text))throw Error('Zhaopin security verification required; user handoff needed');if(/登录|扫码/.test(s.text)&&!documentHasFavorites(s.text))throw Error('Zhaopin login required; user handoff needed');if(s.ready==='complete'&&new URL(s.url).hostname==='i.zhaopin.com')return;await delay(600);}throw Error('Zhaopin favorites page did not become ready');}
  close(){if(this.ws)this.ws.close();}
}
function documentHasFavorites(text){return /我的收藏|收藏职位|职位收藏/.test(text);}

const result={platform:'zhaopin',read_only:true,pages:[],jobs:[],errors:[]};
const c=new Chrome();
try{
  await c.connect();await c.goto('https://i.zhaopin.com/position/collect');
  const signatures=new Set();
  for(let pageNo=1;pageNo<=10;pageNo++){
    await delay(900);
    const page=await c.eval(`(()=>{const text=document.body?.innerText||'';const rows=[...document.querySelectorAll('.joblist-box__iteminfo')].map(e=>{const href=e.href||e.querySelector('a[href*="/jobdetail/"]')?.href||'';const raw=e.innerText.trim();let platform_id='';try{platform_id=new URL(href).pathname.split('/').filter(Boolean).at(-1)?.replace(/\\.htm$/i,'')||'';}catch{}return {platform_id,title:raw.split('\\n')[0]||'',company:raw.split('\\n')[1]||'',url:href,text:raw.slice(0,1200)};}).filter(x=>x.url);return {url:location.href,title:document.title,active:document.querySelector('.soupager__index--active')?.innerText||'',text:text.slice(0,1800),rows};})()`,'favorites-rows');
    if(/安全验证|访问过于频繁|请完成验证|异常访问|拖动滑块/.test(page.text))throw Error('Zhaopin security verification required; user handoff needed');
    if(!page.rows.length){if(/登录|扫码/.test(page.text))throw Error('Zhaopin login required; user handoff needed');throw Error('Zhaopin favorites list is empty or unreadable');}
    const signature=page.rows.map(x=>x.url).join('|');if(signatures.has(signature))throw Error('Zhaopin favorites pagination did not advance');signatures.add(signature);
    result.pages.push({page:page.active||String(pageNo),count:page.rows.length});result.jobs.push(...page.rows);
    const advanced=await c.eval(`(()=>{const e=[...document.querySelectorAll('.soupager__btn')].find(e=>e.textContent.trim()==='下一页');if(!e||e.disabled||e.classList.contains('disabled'))return false;e.click();return true;})()`,'pagination');
    if(!advanced)break;
  }
  result.jobs=[...new Map(result.jobs.map(x=>[x.url,x])).values()];
}catch(error){result.errors.push(error.message);process.exitCode=1;}
finally{c.close();fs.mkdirSync(path.dirname(out),{recursive:true});fs.writeFileSync(out,JSON.stringify(result,null,2));console.log(JSON.stringify({platform:result.platform,count:result.jobs.length,errors:result.errors}));}
