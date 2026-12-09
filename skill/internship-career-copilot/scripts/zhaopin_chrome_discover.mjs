#!/usr/bin/env node
// Read-only Zhaopin discovery through a user-started headed Chrome CDP session.
import fs from 'node:fs';
import path from 'node:path';

const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const arg=(name,fallback)=>{const i=process.argv.indexOf(name);return i>=0?process.argv[i+1]:fallback;};
const port=Number(arg('--cdp-port','9222'));
const out=path.resolve(arg('--out',path.join(process.cwd(),'zhaopin-chrome-discovery.json')));
const cities=arg('--cities','北京,杭州').split(',').map(s=>s.trim()).filter(Boolean);
const queries=arg('--queries','AI产品 实习').split(',').map(s=>s.trim()).filter(Boolean);
const limit=Number(arg('--limit','5'));
const cityCodes={北京:'530',杭州:'653'};
if(!Number.isInteger(port)||port<1||port>65535)throw Error('Invalid --cdp-port');
if(!Number.isInteger(limit)||limit<1||limit>10)throw Error('--limit must be 1..10 per search');
if(cities.some(city=>!cityCodes[city]))throw Error('Unsupported city; add a verified Zhaopin city code before running');

class Chrome {
  constructor(){this.next=0;this.pending=new Map();this.base=`http://127.0.0.1:${port}`;}
  async connect(){
    const tabs=await (await fetch(this.base+'/json/list')).json();
    let tab=tabs.find(t=>t.type==='page'&&(()=>{try{return new URL(t.url).hostname.endsWith('zhaopin.com');}catch{return false;}})())||tabs.find(t=>t.type==='page');
    if(!tab)tab=await (await fetch(this.base+'/json/new?https://www.zhaopin.com/',{method:'PUT'})).json();
    this.ws=new WebSocket(tab.webSocketDebuggerUrl);
    await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('Chrome CDP connection timeout')),8000);this.ws.addEventListener('open',()=>{clearTimeout(timer);resolve();},{once:true});this.ws.addEventListener('error',()=>{clearTimeout(timer);reject(Error('Chrome CDP connection failed'));},{once:true});});
    this.ws.addEventListener('message',event=>{const message=JSON.parse(event.data);const pending=this.pending.get(message.id);if(!pending)return;clearTimeout(pending.timer);this.pending.delete(message.id);message.error?pending.reject(Error(message.error.message)):pending.resolve(message.result);});
    this.ws.addEventListener('close',()=>{for(const pending of this.pending.values()){clearTimeout(pending.timer);pending.reject(Error('Chrome target closed'));}this.pending.clear();});
  }
  send(method,params={}){const id=++this.next;return new Promise((resolve,reject)=>{const timer=setTimeout(()=>{this.pending.delete(id);reject(Error('CDP timeout: '+method));},30000);this.pending.set(id,{resolve,reject,timer});this.ws.send(JSON.stringify({id,method,params}));});}
  async evaluate(expression){const result=await this.send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(result.exceptionDetails)throw Error(result.exceptionDetails.exception?.description||'Page evaluation failed');return result.result.value;}
  async wait(test,seconds=18){const deadline=Date.now()+seconds*1000;while(Date.now()<deadline){const value=await test();if(value)return value;await delay(250);}throw Error('Page did not become ready');}
  async goto(url){const parsed=new URL(url);if(parsed.protocol!=='https:'||!(parsed.hostname==='zhaopin.com'||parsed.hostname.endsWith('.zhaopin.com')))throw Error('Unapproved navigation');await this.send('Page.navigate',{url:parsed.href});await this.wait(async()=>await this.evaluate(`document.readyState==='complete'&&location.hostname.endsWith('zhaopin.com')`));}
  async guard(){const state=await this.evaluate(`({url:location.href,title:document.title,text:(document.body?.innerText||'').slice(0,1200)})`);if(/Security Verification|安全验证|访问过于频繁|异常访问|滑动验证|请完成验证/i.test(state.title+' '+state.text))throw Error('Official verification page: stop');return state;}
  close(){this.ws?.close();}
}

const result={platform:'zhaopin',searches:[],jobs:[],errors:[]};
const checkpoint=()=>{fs.mkdirSync(path.dirname(out),{recursive:true});fs.writeFileSync(out,JSON.stringify(result,null,2));};
const chrome=new Chrome();
try{
  await chrome.connect();
  const seen=new Set();
  for(const city of cities){
    for(const query of queries){
      const searchUrl='https://www.zhaopin.com/jobs/?'+new URLSearchParams({jl:cityCodes[city],kw:query});
      await chrome.goto(searchUrl);await chrome.guard();
      const cards=await chrome.wait(async()=>await chrome.evaluate(`(()=>{const cards=[...document.querySelectorAll('.job-card')];if(!cards.length)return null;const text=html=>{const d=document.createElement('div');d.innerHTML=html||'';return d.innerText.trim();};return cards.map(e=>{const job=e.__vue__?.$props?.job;const detail=job?.jobDetailData?.position;const base=detail?.base||{};const a=e.querySelector('a[href*="/jobdetail/"],a[href*="/jobDetail/"]');return {platform_id:job?.number||base.positionNumber||'',title:job?.name||base.positionName||e.querySelector('.job-card__title-clamp')?.textContent?.trim()||'',company:job?.companyName||'',url:job?.positionURL||job?.positionUrl||a?.href||'',city:job?.workCity||${JSON.stringify(city)},salary:job?.salary60||base.salary||'',education:job?.education||base.education||'',work_type:job?.workType||base.workType||'',attendance:{weekly_days:job?.weeklyInternshipDays||null,months:job?.internshipMonths||null,details:detail?.internship||[]},jd:text(detail?.desc?.description),collected:job?.collected===true,summary:e.innerText.slice(0,600)};}).filter(x=>x.platform_id&&x.title&&x.work_type==='实习'&&x.jd.length>100);})()`));
      result.searches.push({city,query,url:searchUrl,count:cards.length});checkpoint();
      for(const card of cards){
        if(result.jobs.filter(j=>j.search.city===city&&j.search.query===query).length>=limit)break;
        if(!card.url||seen.has(card.url))continue;seen.add(card.url);
        if(!card.url.includes(card.platform_id))throw Error('Job identity mismatch: '+card.url);
        result.jobs.push({...card,search:{city,query}});checkpoint();
        console.log(JSON.stringify({read:result.jobs.length,city,title:card.title,jd_chars:card.jd.length}));
      }
    }
  }
}catch(error){result.errors.push(error.message);checkpoint();console.error(error.message);process.exitCode=1;}
finally{chrome.close();checkpoint();}
