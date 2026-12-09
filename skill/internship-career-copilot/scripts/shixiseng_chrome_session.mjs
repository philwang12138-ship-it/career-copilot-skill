// Authorized existing dedicated Chrome (user-started, CDP 9222). shixiseng.com read-only recon.
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const OUTPUT_DIR=process.cwd();
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
export class Chrome {
  constructor(){this.next=0;this.pending=new Map();}
  async connect(host='www.shixiseng.com'){
    const tabs=await (await fetch('http://127.0.0.1:9222/json/list')).json();
    const pages=tabs.filter(t=>t.type==='page');
    let tab=pages.find(t=>{try{return new URL(t.url).hostname===host;}catch{return false;}});
    if(!tab){
      const r=await fetch('http://127.0.0.1:9222/json/new?https://'+host+'/',{method:'PUT'});
      tab=await r.json();
      await delay(1200);
    }
    this.target=tab.id;
    this.ws=new WebSocket(tab.webSocketDebuggerUrl);
    await new Promise((resolve,reject)=>{const timer=setTimeout(()=>{this.ws.close();reject(Error('Connection deadline exceeded'));},8000);this.ws.addEventListener('open',()=>{clearTimeout(timer);resolve();},{once:true});this.ws.addEventListener('error',()=>{clearTimeout(timer);reject(Error('Connection failed'));},{once:true});});
    this.ws.addEventListener('message',e=>{const m=JSON.parse(e.data);if(m.id){const p=this.pending.get(m.id);if(p){clearTimeout(p.timer);this.pending.delete(m.id);m.error?p.reject(Error(m.error.message)):p.resolve(m.result);}}});
    this.ws.addEventListener('close',()=>{for(const [id,p] of this.pending.entries()){clearTimeout(p.timer);this.pending.delete(id);p.reject(Error('Target connection closed'));}this.pending.clear();});
  }
  send(method,params={}){const id=++this.next;return new Promise((resolve,reject)=>{const timer=setTimeout(()=>{this.pending.delete(id);reject(Error('Timed out: '+method));},30000);this.pending.set(id,{resolve,reject,timer});this.ws.send(JSON.stringify({id,method,params}));});}
  async connectTab(tab){
    this.target=tab.id;
    this.ws=new WebSocket(tab.webSocketDebuggerUrl);
    await new Promise((resolve,reject)=>{const timer=setTimeout(()=>{this.ws.close();reject(Error('Connection deadline exceeded'));},8000);this.ws.addEventListener('open',()=>{clearTimeout(timer);resolve();},{once:true});this.ws.addEventListener('error',()=>{clearTimeout(timer);reject(Error('Connection failed'));},{once:true});});
    this.ws.addEventListener('message',e=>{const m=JSON.parse(e.data);if(m.id){const p=this.pending.get(m.id);if(p){clearTimeout(p.timer);this.pending.delete(m.id);m.error?p.reject(Error(m.error.message)):p.resolve(m.result);}}});
    this.ws.addEventListener('close',()=>{for(const [id,p] of this.pending.entries()){clearTimeout(p.timer);this.pending.delete(id);p.reject(Error('Target connection closed'));}this.pending.clear();});
  }
  async evaluate(expression){const r=await this.send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error('Page evaluation failed: '+(r.exceptionDetails.exception?.description||''));return r.result.value;}
  async wait(test,seconds=20){const end=Date.now()+seconds*1000;while(Date.now()<end){const value=await test();if(value)return value;await delay(600);}throw Error('Condition not met within deadline');}
  async goto(url,host='www.shixiseng.com'){
    const p=new URL(url);
    if(p.protocol!=='https:'||p.hostname!==host)throw Error('Unapproved navigation: '+p.hostname);
    await this.send('Page.navigate',{url});
    await this.wait(async()=>{const s=await this.evaluate(`({origin:location.origin,href:location.href,ready:document.readyState,text:(document.body?.innerText||'').slice(0,1000),title:document.title})`);if(s.origin!==`https://${host}`&&(/登录|扫码/.test(s.text)||/login|passport/.test(s.href)))throw Error('Shixiseng login required; ask the user to finish QR login');return s.origin===`https://${host}`&&s.ready==='complete';},25);
    await delay(1500);
  }
  // JS-triggered click: proven reliable on shixiseng (WebDriver native click hangs the driver).
  async jsclick(selector,expectedText=null){
    return this.evaluate(`(()=>{const es=[...document.querySelectorAll(${JSON.stringify(selector)})].filter(e=>e.getBoundingClientRect().width&&e.getBoundingClientRect().height);if(es.length!==1)throw Error('Ambiguous/multiple elements for '+${JSON.stringify(selector)});const e=es[0];const expected=${JSON.stringify(expectedText)};if(expected!==null&&!e.innerText.trim().includes(expected))throw Error('State changed: '+(e.innerText||''));e.scrollIntoView({block:'center'});e.click();return true;})()`);
  }
  close(){if(this.ws)this.ws.close();}
}
// Close the ad mask that blocks the page (proven: JS click on img.closeOpen removes .openmask).
export async function dismissAd(c){
  return c.evaluate(`(()=>{const m=document.querySelector('.openmask');if(!m)return 'none';const x=m.querySelector('img.closeOpen')||m.querySelector('[class*=close]');if(x){x.click();return 'closed';}return 'mask-no-close';})()`);
}
export function write(name,value){fs.mkdirSync(OUTPUT_DIR,{recursive:true});fs.writeFileSync(path.join(OUTPUT_DIR,name),JSON.stringify(value,null,2));}

// ---------- main ----------
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
const mode=process.argv[2]||'login-check';
const c=new Chrome();
try{
  await c.connect();
  if(mode==='login-check'){
    await c.goto('https://www.shixiseng.com/');
    const ad=await dismissAd(c);
    await delay(800);
    const state=await c.evaluate(`(()=>{
      const header=document.querySelector('.header')||document.body;
      const loginLinks=[...document.querySelectorAll('a,button,div,span')].filter(e=>e.innerText.trim().startsWith('登录')&&e.innerText.trim().length<8).map(e=>e.innerText.trim());
      const nick=document.querySelector('.user-name,.username,[class*=avatar],[class*=user]');
      const mask=document.querySelector('.openmask')?'mask-present':'no-mask';
      return {url:location.href,title:document.title,loginLinks:[...new Set(loginLinks)].slice(0,8),nick:nick?nick.innerText.slice(0,40):null,mask,
        headerSample:header.innerText.slice(0,300)};
    })()`);
    console.log(JSON.stringify({ad,state},null,2));
    write('shixiseng-login-check.json',{ad,state});
  }else if(mode==='ad-close'){
    const ad=await dismissAd(c);
    console.log(JSON.stringify({ad}));
  }else throw Error('Unknown mode: '+mode);
}catch(e){console.error('ERROR:',e.message);process.exitCode=1;}
finally{c.close();}
}
