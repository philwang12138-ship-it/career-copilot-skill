// UI-only authorized save workflow. No applications, messages, private APIs or storage access.
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {Chrome,detail,write} from './boss_chrome_cdp.mjs';
const local=n=>path.join(process.cwd(),n);
export async function favorites(c){
 const pages=[];const paths=new Set();let maximum=1;
 for(let n=1;n<=maximum;n++){
  if(n>10)throw Error('Favorites pagination exceeds reviewed bound');
  await c.goto('https://www.zhipin.com/web/geek/recommend?tab=4&sub=1&page='+n+'&tag=4');
  await c.guard();
  const gate=await c.evaluate(`({path:location.pathname,title:document.title,text:(document.body?.innerText||'').slice(0,1800),rows:document.querySelectorAll('ul.user-jobs-ul li').length})`);
  if(!gate.rows&&(/登录|注册/.test(gate.title)||/扫码登录|验证码登录|登录BOSS直聘|注册登录/.test((gate.text||'').replace(/\s+/g,''))))throw Error('BOSS login required; ask the user to finish QR login');
  await c.wait(async()=>{const s=await c.evaluate(`({ready:document.querySelector('.options-pages a.selected')?.innerText.trim()===${JSON.stringify(String(n))}&&document.querySelectorAll('ul.user-jobs-ul li').length>0,title:document.title,text:(document.body?.innerText||'').slice(0,1800),path:location.pathname})`);if(!s.ready&&(/登录|注册/.test(s.title)||/扫码登录|验证码登录|登录BOSS直聘|注册登录/.test((s.text||'').replace(/\s+/g,''))||/passport|\/web\/user/.test(s.path)))throw Error('BOSS login required; ask the user to finish QR login');return s.ready;});
  await c.guard();
  const p=await c.evaluate(`({page:Number(document.querySelector('.options-pages a.selected').innerText),nextPresent:!!document.querySelector('.options-pages .ui-icon-arrow-right'),nextDisabled:document.querySelector('.options-pages .ui-icon-arrow-right')?.parentElement.classList.contains('disabled'),numbers:[...document.querySelectorAll('.options-pages a')].map(e=>Number(e.innerText)).filter(Number.isFinite),rows:[...document.querySelectorAll('ul.user-jobs-ul li')].map(e=>({title:e.querySelector('.job-name-text')?.innerText,company:e.querySelector('.company-info b')?.innerText,path:e.querySelector('a[href*="/job_detail/"]')?.pathname}))})`);
  if(p.rows.some(r=>!r.path||!r.title||!r.company))throw Error('Favorites identity unreadable');
  const sig=p.rows.map(r=>r.path).join('|');if(pages.some(q=>q.signature===sig))throw Error('Repeated/stale favorites page');
  pages.push({...p,signature:sig});maximum=Math.max(maximum,...p.numbers,p.nextPresent&&!p.nextDisabled?n+1:n);for(const r of p.rows)paths.add(r.path);
 }
 return {pages,paths:[...paths]};
}
export function checkIdentity(job,d,company){
 const expected=job.company.replace(/\.\.\.$/,'').trim();
 if(d.path!==new URL(job.url).pathname||d.title.trim()!==job.title.trim()||!(company===expected||(job.company.endsWith('...')&&company.startsWith(expected))))throw Error('Job title/company/path mismatch: '+job.title+' / '+company);
 if(d.jd!==job.jd)throw Error('JD changed since manual approval; review again');
}
export async function favoriteState(c){
 const states=await c.evaluate(`(()=>{const es=[...document.querySelectorAll('.btn-interest')].filter(e=>e.getBoundingClientRect().width&&e.getBoundingClientRect().height);return es.map(e=>({text:e.innerText.trim(),active:e.classList.contains('active'),ka:e.getAttribute('ka')}));})()`);
 if(states.length!==1)throw Error('Expected exactly one visible favorite control');
 const s=states[0];if(s.text==='感兴趣'&&!s.active)return {saved:false,selector:'.btn-interest[ka="'+s.ka+'"]'};
 if(s.text==='取消感兴趣'&&s.active)return {saved:true};throw Error('Unrecognized favorite control state');
}
async function main(){
 const mode=process.argv[2];const c=new Chrome();let result={jobs:[],errors:[]};
 try{
  await c.connect();
  if(mode==='baseline'){const r=await favorites(c);write('boss-favorites-baseline.json',r);console.log(JSON.stringify({pages:r.pages.length,count:r.paths.length}));return;}
  if(mode==='verify-only'){
   result=JSON.parse(fs.readFileSync(local('boss-save-verification.json'),'utf8'));result.errors=[];
   const baseline=JSON.parse(fs.readFileSync(local('boss-favorites-baseline.json'),'utf8'));
   for(const j of result.jobs){const d=await detail(c,j.url);const company=await c.evaluate(`document.querySelector('.sider-company .company-info')?.innerText.trim()||''`);checkIdentity(j,d,company);j.reload_verified=(await favoriteState(c)).saved;if(!j.reload_verified)throw Error('Read-only verification: saved state missing');}
   const after=await favorites(c);write('boss-favorites-after.json',after);
   for(const j of result.jobs)j.account_list_verified=after.paths.includes(new URL(j.url).pathname);
   result.original_favorites_preserved=baseline.paths.every(p=>after.paths.includes(p));result.favorites_pages=after.pages.length;result.read_only_reverification=true;result.pagination_end_verified=!!after.pages.at(-1)?.nextDisabled;
   if(!result.original_favorites_preserved||!result.pagination_end_verified||result.jobs.some(j=>!j.account_list_verified))throw Error('Read-only account verification failed');
   console.log(JSON.stringify({verified:result.jobs.length,pages:after.pages.length,total_favorites:after.paths.length,original_preserved:true,pagination_end_verified:true}));return;
  }
  if(mode!=='save-approved'||!process.argv.includes('--authorize-save'))throw Error('Explicit approved save mode required');
  if(fs.existsSync(local('boss-save-verification.json'))&&JSON.parse(fs.readFileSync(local('boss-save-verification.json'),'utf8')).jobs?.length)throw Error('Existing operation journal: use verify-only; never overwrite save provenance');
  const manifest=JSON.parse(fs.readFileSync(local('boss-approved.json'),'utf8'));
  const approved=(Array.isArray(manifest)?manifest:manifest.approved).map(j=>({...j,title:j.title||j.expect_name,company:j.company||j.expect_company}));
  if(approved.length<1||approved.length>15)throw Error('Approved batch outside 1..15');
  const baseline=JSON.parse(fs.readFileSync(local('boss-favorites-baseline.json'),'utf8'));
  for(const j of approved){
   const d=await detail(c,j.url);const company=await c.evaluate(`document.querySelector('.sider-company .company-info')?.innerText.trim()||''`);
   checkIdentity(j,d,company);await c.guard();const s=await favoriteState(c);
   const item={...j,company,baseline_saved:s.saved,save_status:s.saved?'already_saved':'not_saved',reload_verified:false,account_list_verified:false};
   if(s.saved!==baseline.paths.includes(d.path))throw Error('Baseline/detail disagree: '+j.title);
   result.jobs.push(item);write('boss-save-verification.json',result);
   if(!s.saved){
    // Recheck directly before one UI click; never click an already-saved state.
    const again=await favoriteState(c);if(again.saved||again.selector!==s.selector)throw Error('State changed before click');
    await c.click(s.selector,'感兴趣');
    await c.wait(async()=>{await c.guard();return (await favoriteState(c)).saved;});item.save_status='newly_saved';write('boss-save-verification.json',result);
   }
   const refreshed=await detail(c,j.url);const refreshedCompany=await c.evaluate(`document.querySelector('.sider-company .company-info')?.innerText.trim()||''`);
   checkIdentity(j,refreshed,refreshedCompany);item.reload_verified=(await favoriteState(c)).saved;
   if(!item.reload_verified)throw Error('Saved state did not persist');write('boss-save-verification.json',result);
   console.log(JSON.stringify({company,title:j.title,status:item.save_status,reload_verified:true}));
  }
  const after=await favorites(c);write('boss-favorites-after.json',after);
  for(const j of result.jobs){j.account_list_verified=after.paths.includes(new URL(j.url).pathname);}
  result.original_favorites_preserved=baseline.paths.every(p=>after.paths.includes(p));result.favorites_pages=after.pages.length;
  if(!result.original_favorites_preserved||result.jobs.some(j=>!j.account_list_verified))throw Error('Account list verification failed');
 }catch(e){result.errors.push(e.message);console.error(e.message);process.exitCode=1;}
 finally{c.close();if(mode!=='baseline')write('boss-save-verification.json',result);}
}
if(process.argv[1]===fileURLToPath(import.meta.url))await main();
