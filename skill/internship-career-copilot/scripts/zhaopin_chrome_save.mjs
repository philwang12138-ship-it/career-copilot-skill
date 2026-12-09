#!/usr/bin/env node
// Save only a reviewed Zhaopin manifest through the dedicated visible Chrome.
// Never applies, messages, uploads, cancels a favorite, or reads browser storage.
import fs from 'node:fs';
import path from 'node:path';

const mode=process.argv[2]||'probe-approved';
const value=(name,fallback)=>{const i=process.argv.indexOf(name);return i>=0?process.argv[i+1]:fallback;};
const port=Number(value('--cdp-port','9222'));
const manifestPath=path.resolve(value('--manifest',path.join(process.cwd(),'zhaopin-approved.json')));
const baselinePath=path.resolve(value('--baseline',path.join(process.cwd(),'zhaopin-favorites-baseline.json')));
const out=path.resolve(value('--out',path.join(process.cwd(),'zhaopin-chrome-save-result.json')));
const delay=ms=>new Promise(r=>setTimeout(r,ms));
const allowedHosts=new Set(['www.zhaopin.com','jobs.zhaopin.com','i.zhaopin.com']);
const normalize=s=>(s||'').replace(/\s+/g,'').replace(/[，。；：、“”‘’（）()【】\[\]]/g,'').toLowerCase();

class Chrome{
  constructor(){this.next=0;this.pending=new Map();}
  async connect(){
    const tabs=await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    let tab=tabs.find(t=>{try{return t.type==='page'&&new URL(t.url).hostname==='www.zhaopin.com';}catch{return false;}})||tabs.find(t=>{try{return t.type==='page'&&allowedHosts.has(new URL(t.url).hostname);}catch{return false;}});
    if(!tab)throw Error('No authorized Zhaopin tab in dedicated Chrome');
    this.ws=new WebSocket(tab.webSocketDebuggerUrl);
    await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('Zhaopin CDP connection timeout')),8000);this.ws.addEventListener('open',()=>{clearTimeout(timer);resolve();},{once:true});this.ws.addEventListener('error',()=>{clearTimeout(timer);reject(Error('Zhaopin CDP connection failed'));},{once:true});});
    this.ws.addEventListener('message',event=>{const m=JSON.parse(event.data);if(!m.id)return;const p=this.pending.get(m.id);if(!p)return;clearTimeout(p.timer);this.pending.delete(m.id);m.error?p.reject(Error(m.error.message)):p.resolve(m.result);});
  }
  send(method,params={}){const id=++this.next;return new Promise((resolve,reject)=>{const timer=setTimeout(()=>{this.pending.delete(id);reject(Error('CDP timeout: '+method));},30000);this.pending.set(id,{resolve,reject,timer});this.ws.send(JSON.stringify({id,method,params}));});}
  async eval(expression,label='page'){const r=await this.send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error(`Page evaluation failed (${label}): `+(r.exceptionDetails.exception?.description||r.exceptionDetails.text||'unknown exception'));return r.result.value;}
  async goto(url){const p=new URL(url);if(p.protocol!=='https:'||!allowedHosts.has(p.hostname))throw Error('Unapproved Zhaopin navigation');if(p.hostname==='i.zhaopin.com'&&p.pathname!=='/position/collect')throw Error('Unapproved account navigation');if(p.hostname!=='i.zhaopin.com'&&!/^\/jobdetail\//i.test(p.pathname)&&!/^\/CC[^/]+\.htm$/i.test(p.pathname))throw Error('Unapproved job navigation');await this.send('Page.navigate',{url:p.href});const deadline=Date.now()+30000;while(Date.now()<deadline){const s=await this.eval(`({ready:document.readyState,url:location.href,title:document.title,text:(document.body?.innerText||'').slice(0,1800)})`,'readiness');if(/Security Verification|安全验证|访问过于频繁|请完成验证|异常访问|拖动滑块/i.test(s.title+' '+s.text))throw Error('Zhaopin security verification required; stopped');if(/登录|扫码/.test(s.text)&&!/我的收藏|职位描述/.test(s.text))throw Error('Zhaopin login required; stopped');if(s.ready==='complete'&&allowedHosts.has(new URL(s.url).hostname))return;await delay(500);}throw Error('Zhaopin page did not become ready');}
  async clickFavorite(expectedText){
    const point=await this.eval(`(()=>{const selectors='.summary-planes__collection,.job-detail-summary__collection';const es=[...document.querySelectorAll(selectors)].filter(e=>{const r=e.getBoundingClientRect();return r.width>0&&r.height>0;});if(es.length!==1)throw Error('Expected exactly one visible favorite control, found '+es.length);const e=es[0];if(e.innerText.trim()!==${JSON.stringify(expectedText)})throw Error('Favorite state changed: '+e.innerText.trim());e.scrollIntoView({block:'center'});const r=e.getBoundingClientRect();const x=r.left+r.width/2,y=r.top+r.height/2;const top=document.elementFromPoint(x,y);if(!top||!(top===e||e.contains(top)))throw Error('Favorite control is obscured');return {x,y,text:e.innerText.trim()};})()`,'favorite-point');
    await this.send('Input.dispatchMouseEvent',{type:'mousePressed',x:point.x,y:point.y,button:'left',clickCount:1});
    await this.send('Input.dispatchMouseEvent',{type:'mouseReleased',x:point.x,y:point.y,button:'left',clickCount:1});
  }
  close(){this.ws?.close();}
}

function loadManifest(){
  const raw=JSON.parse(fs.readFileSync(manifestPath,'utf8'));const items=raw.approved||raw;
  if(!Array.isArray(items)||items.length<1||items.length>15)throw Error('Reviewed manifest must contain 1..15 jobs');
  for(const item of items){if(!item.platform_id||!item.url||!item.expect_name||!item.expect_company||!item.jd)throw Error('Manifest entry is incomplete');if(!item.url.includes(item.platform_id))throw Error('Platform ID/URL mismatch: '+item.url);}
  return items;
}
function checkpoint(result){fs.mkdirSync(path.dirname(out),{recursive:true});fs.writeFileSync(out,JSON.stringify(result,null,2));}
async function pageState(c,item){
  await c.goto(item.url);await delay(700);
  const state=await c.eval(`(()=>{const selectors='.summary-planes__collection,.job-detail-summary__collection';const controls=[...document.querySelectorAll(selectors)].filter(e=>{const r=e.getBoundingClientRect();return r.width>0&&r.height>0;}).map(e=>({text:e.innerText.trim(),cls:e.className}));return {url:location.href,title:document.title,text:(document.body?.innerText||'').slice(0,24000),controls};})()`,'job-state');
  if(!state.url.includes(item.platform_id))throw Error('Job ID changed: '+item.platform_id);
  if(!state.title.includes(item.expect_name)&&!state.text.includes(item.expect_name))throw Error('Job title mismatch: '+item.expect_name);
  if(!state.text.includes(item.expect_company))throw Error('Company mismatch: '+item.expect_company);
  const pageNorm=normalize(state.text),jdNorm=normalize(item.jd);if(jdNorm.length<100||!pageNorm.includes(jdNorm))throw Error('JD changed or is not fully visible: '+item.expect_name);
  if(/职位已下线|已停止招聘|职位已过期|职位已关闭|该职位已关闭/.test(state.text))throw Error('Job is inactive: '+item.expect_name);
  if(state.controls.length!==1)throw Error('Expected exactly one visible favorite control: '+item.expect_name);
  const text=state.controls[0].text;if(text!=='收藏'&&text!=='已收藏')throw Error('Unknown favorite state '+JSON.stringify(state.controls[0]));
  return {url:state.url,favorite:text,saved:text==='已收藏'};
}
async function readFavorites(c){
  await c.goto('https://i.zhaopin.com/position/collect');const pages=[],seen=new Set(),jobs=[];
  for(let pageNo=1;pageNo<=10;pageNo++){
    await delay(800);
    const page=await c.eval(`(()=>{const rows=[...document.querySelectorAll('.joblist-box__iteminfo')].map(e=>{const url=e.href||e.querySelector('a[href]')?.href||'';let platform_id='';try{platform_id=new URL(url).pathname.split('/').filter(Boolean).at(-1)?.replace(/\\.htm$/i,'')||'';}catch{}return {platform_id,url,text:e.innerText.slice(0,500)};}).filter(x=>x.platform_id&&x.url);return {active:document.querySelector('.soupager__index--active')?.innerText||'',rows};})()`,'favorites-list');
    const signature=page.rows.map(x=>x.platform_id).join('|');if(!signature||seen.has(signature))throw Error('Favorites page unreadable or pagination did not advance');seen.add(signature);pages.push({page:page.active||String(pageNo),count:page.rows.length});jobs.push(...page.rows);
    const advanced=await c.eval(`(()=>{const e=[...document.querySelectorAll('.soupager__btn')].find(e=>e.textContent.trim()==='下一页');if(!e||e.disabled||e.classList.contains('disabled'))return false;e.click();return true;})()`,'favorites-pagination');if(!advanced)break;
  }
  return {pages,jobs:[...new Map(jobs.map(x=>[x.platform_id,x])).values()]};
}

const result={mode,read_only:mode==='probe-approved',jobs:[],errors:[]};
const c=new Chrome();
try{
  if(!['probe-approved','save-approved','verify-only'].includes(mode))throw Error('Mode must be probe-approved, save-approved, or verify-only');
  if(mode==='save-approved'&&!process.argv.includes('--authorize-save'))throw Error('Explicit --authorize-save flag required');
  const approved=loadManifest();const baseline=JSON.parse(fs.readFileSync(baselinePath,'utf8'));const baselineIds=(baseline.jobs||[]).map(x=>x.platform_id);
  if(!baselineIds.length)throw Error('Valid pre-save favorites baseline required');
  await c.connect();
  for(const item of approved){
    const state=await pageState(c,item);const row={...item,before_saved:state.saved,save_status:state.saved?'already_saved':'not_saved',reload_verified:false,account_list_verified:false};result.jobs.push(row);checkpoint(result);
    if(mode==='probe-approved')continue;
    if(mode==='save-approved'&&!state.saved){
      const fresh=await pageState(c,item);if(fresh.saved||fresh.favorite!=='收藏')throw Error('Favorite state changed before click: '+item.expect_name);
      await c.clickFavorite('收藏');const deadline=Date.now()+8000;let saved=false;while(Date.now()<deadline){const s=await c.eval(`(()=>{const es=[...document.querySelectorAll('.summary-planes__collection,.job-detail-summary__collection')].filter(e=>{const r=e.getBoundingClientRect();return r.width>0&&r.height>0;});return es.length===1?es[0].innerText.trim():'';})()`,'post-click-state');if(s==='已收藏'){saved=true;break;}await delay(350);}if(!saved)throw Error('Favorite did not change to saved: '+item.expect_name);row.save_status='newly_saved';checkpoint(result);
    }
    const afterReload=await pageState(c,item);row.reload_verified=afterReload.saved;if(!row.reload_verified)throw Error('Favorite failed reload verification: '+item.expect_name);checkpoint(result);
  }
  if(mode!=='probe-approved'){
    const after=await readFavorites(c);const afterIds=after.jobs.map(x=>x.platform_id);result.favorites_after=after;result.original_favorites_preserved=baselineIds.every(id=>afterIds.includes(id));result.baseline_missing=baselineIds.filter(id=>!afterIds.includes(id));
    for(const row of result.jobs)row.account_list_verified=afterIds.includes(row.platform_id);
    if(!result.original_favorites_preserved||result.jobs.some(x=>!x.reload_verified||!x.account_list_verified))throw Error('Zhaopin account favorites verification failed');
  }
}catch(error){result.errors.push(error.message);process.exitCode=1;}
finally{c.close();checkpoint(result);console.log(JSON.stringify({mode,count:result.jobs.length,newly_saved:result.jobs.filter(x=>x.save_status==='newly_saved').length,already_saved:result.jobs.filter(x=>x.save_status==='already_saved').length,errors:result.errors}));}
