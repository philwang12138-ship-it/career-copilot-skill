// Authorized existing dedicated Chrome only. No cookies/storage, messages or applications.
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const OUTPUT_DIR=process.cwd();
const arg=(name,fallback)=>{const i=process.argv.indexOf(name);return i>=0?process.argv[i+1]:fallback;};
const CDP_PORT=Number(arg('--cdp-port','9222'));
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
export class Chrome {
  constructor(){this.next=0;this.pending=new Map();}
  async connect(){
    const tabs=await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`)).json();
    const approved=tabs.filter(t=>t.type==='page'&&new URL(t.url).hostname==='www.zhipin.com');
    if(approved.length!==1)throw Error('Expected exactly one authorized BOSS tab');
    this.target=approved[0].id;
    this.ws=new WebSocket(approved[0].webSocketDebuggerUrl);
    await new Promise((resolve,reject)=>{const timer=setTimeout(()=>{this.ws.close();reject(Error('Local Chrome connection deadline exceeded'));},8000);this.ws.addEventListener('open',()=>{clearTimeout(timer);resolve();},{once:true});this.ws.addEventListener('error',()=>{clearTimeout(timer);reject(Error('Local Chrome connection failed'));},{once:true});});
    this.ws.addEventListener('message',e=>{const m=JSON.parse(e.data);if(m.id){const p=this.pending.get(m.id);if(p){clearTimeout(p.timer);this.pending.delete(m.id);m.error?p.reject(Error(m.error.message)):p.resolve(m.result);}}});
    this.ws.addEventListener('close',()=>{for(const p of this.pending.values()){clearTimeout(p.timer);p.reject(Error('Original target connection closed'));}this.pending.clear();});
  }
  send(method,params={}){const id=++this.next;return new Promise((resolve,reject)=>{const timer=setTimeout(()=>{this.pending.delete(id);reject(Error('Timed out: '+method));},25000);this.pending.set(id,{resolve,reject,timer});this.ws.send(JSON.stringify({id,method,params}));});}
  async evaluate(expression){const r=await this.send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error('Page evaluation failed');return r.result.value;}
  async wait(test,seconds=16){const end=Date.now()+seconds*1000;while(Date.now()<end){const value=await test();if(value)return value;await delay(600);}throw Error('Expected page identity/content did not become ready');}
  async goto(url){const p=new URL(url);if(p.protocol!=='https:'||p.hostname!=='www.zhipin.com'||!(/^\/job_detail\//.test(p.pathname)||/^\/web\/geek\/(jobs|recommend)/.test(p.pathname)))throw Error('Unapproved navigation');await this.send('Page.navigate',{url:p.href});await this.wait(async()=>{const s=await this.evaluate(`({href:location.href,path:location.pathname,ready:document.readyState,text:(document.body?.innerText||'').slice(0,1200)})`);if(/passport|security|captcha|\/web\/user/.test(s.path)||/扫码登录|验证码登录|安全验证|访问异常/.test(s.text))throw Error('BOSS login or verification required; ask the user to finish it');return s.href===p.href&&s.ready==='complete';});}
  async guard(){const s=await this.evaluate(`({path:location.pathname,title:document.title,login:/登录查看完整内容|扫码登录|验证码登录|手机扫码登录|登录BOSS直聘|登录 BOSS直聘/.test((document.body?.innerText||'').replace(/\\s+/g,''))||/注册登录|登录/.test(document.title),blocked:/访问异常|访问过于频繁|请完成验证|安全验证|滑动验证/.test(document.body?.innerText||'')})`);if(s.login||s.blocked||/passport|security|captcha|\/web\/user/.test(s.path))throw Error('BOSS login or verification required; ask the user to finish it');return s;}
  async click(selector,expectedText=null){
    // Real input at an observed, exact single element. Never invoke handlers or private APIs.
    const point=await this.evaluate(`(()=>{const es=[...document.querySelectorAll(${JSON.stringify(selector)})].filter(e=>e.getBoundingClientRect().width&&e.getBoundingClientRect().height);if(es.length!==1)throw Error('Ambiguous element');const e=es[0];const expected=${JSON.stringify(expectedText)};if(expected!==null&&(e.innerText.trim()!==expected||e.classList.contains('active')))throw Error('Action state changed');e.scrollIntoView({block:'center'});const r=e.getBoundingClientRect();const x=r.left+r.width/2,y=r.top+r.height/2;const top=document.elementFromPoint(x,y);if(!top||!(top===e||e.contains(top)))throw Error('Action target obscured');return {x,y,text:e.innerText.trim()};})()`);
    await this.send('Input.dispatchMouseEvent',{type:'mousePressed',x:point.x,y:point.y,button:'left',clickCount:1});
    await this.send('Input.dispatchMouseEvent',{type:'mouseReleased',x:point.x,y:point.y,button:'left',clickCount:1});return point;
  }
  close(){if(this.ws)this.ws.close();}
}
const DETAIL=`(()=>{const desc=document.querySelector('.job-sec-text')||document.querySelector('.job-detail-body .desc');return {path:location.pathname,title:document.querySelector('h1')?.innerText||'',body:document.body.innerText.slice(0,16000),jd:desc?.innerText||'',header:document.querySelector('.job-banner')?.innerText||'',favorite:[...document.querySelectorAll('a,button')].filter(e=>/^(感兴趣|取消感兴趣|收藏|已收藏)$/.test(e.innerText.trim())).map(e=>({text:e.innerText.trim(),cls:e.className})),related:[...document.querySelectorAll('a[href*="/job_detail/"]')].map(e=>({title:e.innerText,url:new URL(e.href).origin+new URL(e.href).pathname})).filter(e=>e.title).slice(0,10)};})()`;
export async function detail(c,url){await c.goto(url);await c.wait(async()=>{const v=await c.evaluate(DETAIL);return v.jd.length>100&&v.title?v:null;});await c.guard();const d=await c.evaluate(DETAIL);if(d.path!==new URL(url).pathname||/登录查看完整内容/.test(d.body))throw Error('Wrong/truncated JD');return d;}
export function write(name,value){fs.mkdirSync(OUTPUT_DIR,{recursive:true});fs.writeFileSync(path.join(OUTPUT_DIR,name),JSON.stringify(value,null,2));}
async function main(){
  const mode=process.argv[2]||'probe';const c=new Chrome();const data={target:null,searches:[],jobs:[],errors:[]};
  try{
    await c.connect();data.target=c.target;
    if(mode==='probe'){
      await c.wait(async()=>await c.evaluate(`!!document.body`),5);const state=await c.guard();data.probe=state;console.log(JSON.stringify({connected:true,target:c.target,path:state.path,login:state.login}));
    }else if(mode==='discover'){
      const cityCodes={北京:'101010100',杭州:'101210100'};
      const cities=arg('--cities','北京,杭州').split(',').map(s=>s.trim()).filter(Boolean);
      const queries=arg('--queries','AI产品实习').split(',').map(s=>s.trim()).filter(Boolean);
      const limit=Number(arg('--limit','5'));
      if(!Number.isInteger(limit)||limit<1||limit>10)throw Error('--limit must be 1..10 per search');
      const searches=cities.flatMap(city=>queries.map(query=>({city,code:cityCodes[city],query,limit})));
      if(searches.some(s=>!s.code))throw Error('Unsupported city; add a verified BOSS city code before running');
      const seen=new Set();
      for(const search of searches){
        const url='https://www.zhipin.com/web/geek/jobs?'+new URLSearchParams({query:search.query,city:search.code}).toString();
        await c.goto(url);
        await c.wait(async()=>await c.evaluate(`document.querySelectorAll('.job-card-box').length>0`),22);
        await c.guard();
        const state=await c.evaluate(`({path:location.pathname,keyword:document.querySelector('input[placeholder="搜索职位、公司"]')?.value,cityLabels:[...document.querySelectorAll('[class*=city]')].filter(e=>e.innerText.trim()===${JSON.stringify(search.city)}).map(e=>({cls:e.className,text:e.innerText})).slice(0,10),cards:[...document.querySelectorAll('.job-card-box')].map(e=>({title:e.querySelector('a.job-name')?.innerText,url:e.querySelector('a.job-name')?.href,text:e.innerText}))})`);
        if(state.keyword!==search.query||!state.cityLabels.length)throw Error('City/keyword not verified');
        data.searches.push({...search,state});write('boss-chrome-discovery.json',data);
        for(const card of state.cards.slice(0,search.limit)){
          if(!card.url||seen.has(card.url))continue;seen.add(card.url);
          const d=await detail(c,card.url);data.jobs.push({...card,city:search.city,query:search.query,...d});
          write('boss-chrome-discovery.json',data);console.log(JSON.stringify({read:data.jobs.length,city:search.city,title:card.title,jd_chars:d.jd.length,favorite:d.favorite}));
        }
      }
    }else throw Error('Unknown read-only mode');
  }catch(e){data.errors.push(e.message);console.error(e.message);process.exitCode=1;}
  finally{c.close();write(mode==='probe'?'boss-chrome-probe.json':'boss-chrome-discovery.json',data);}
}
if(process.argv[1]===fileURLToPath(import.meta.url))await main();
