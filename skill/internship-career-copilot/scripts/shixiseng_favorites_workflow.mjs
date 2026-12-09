// shixiseng favorites workflow: save-approved --authorize-save / verify-only / baseline
// Safety: identity checks, single unambiguous control, page-level + list-level verification.
import {Chrome,dismissAd,write} from './shixiseng_chrome_session.mjs';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const ROOT=process.cwd();

function loadPlan(){
  const p=JSON.parse(fs.readFileSync(ROOT+'/shixiseng-approved.json','utf8'));
  p.approved=(p.approved||[]).map(a=>({...a,uuid:a.uuid||a.platform_id}));
  const errs=[];
  p.approved.forEach((a,i)=>{
    if(!/^inn_\w+$/.test(a.uuid))errs.push(`entry ${i}: bad uuid`);
    if(!a.url.startsWith('https://www.shixiseng.com/intern/'))errs.push(`entry ${i}: bad url`);
    if(!a.expect_name||!a.expect_company)errs.push(`entry ${i}: missing identity`);
  });
  if(new Set(p.approved.map(a=>a.uuid)).size!==p.approved.length)errs.push('duplicate uuid');
  if(errs.length)throw Error('Invalid plan: '+errs.join('; '));
  return p;
}

const c=new Chrome();
async function findShxTab(){const tabs=await (await fetch('http://127.0.0.1:9222/json/list')).json();const shx=tabs.filter(t=>t.type==='page'&&t.url.includes('shixiseng'));if(!shx.length)throw Error('no shixiseng tab');return shx[0];}

async function openDetail(a){
  await c.goto(a.url);
  await c.wait(async()=>await c.evaluate(`!!document.querySelector('.btn-box.job_collect')&&document.body.innerText.length>500`),18);
  await dismissAd(c);
  const v=await c.evaluate(`(()=>{
    const collect=document.querySelector('.btn-box.job_collect');
    let node=collect,vueInst=null;
    while(node&&!vueInst){if(node.__vue__)vueInst=node.__vue__;node=node.parentElement;}
    const msg=vueInst?(vueInst.msg||vueInst.$data&&vueInst.$data.msg):null;
    const star=document.querySelector('.job_star_status');
    return {uuid:(location.href.split('/intern/')[1]||'').split('?')[0],
      iname:msg?msg.iname:null,cname:msg?msg.cname:null,collected:msg?String(msg.collected):null,
      starClass:star?star.className:null,collectBtns:document.querySelectorAll('.btn-box.job_collect').length};
  })()`);
  return v;
}

async function saveOne(a){
  // 1) identity + state check
  const v=await openDetail(a);
  if(v.uuid!==a.uuid)throw Error(`identity uuid mismatch: page=${v.uuid} plan=${a.uuid}`);
  if(!v.iname||!v.iname.includes(a.expect_name))throw Error(`identity name mismatch: page=${v.iname} expect~${a.expect_name}`);
  if(!v.cname||!v.cname.includes(a.expect_company))throw Error(`identity company mismatch: page=${v.cname} expect~${a.expect_company}`);
  if(v.collected==='1'){return {uuid:a.uuid,skipped:true,already:true,reload_verified:true};}
  if(v.collected!=='0')throw Error(`unknown collection state: ${v.collected}`);
  const visibleControls=await c.evaluate(`[...document.querySelectorAll('.btn-box.job_collect')].filter(e=>e.getBoundingClientRect().width&&e.getBoundingClientRect().height).length`);
  if(visibleControls!==1)throw Error(`ambiguous visible collect controls: ${visibleControls}`);
  // 2) single unambiguous click via JS (proven reliable on shixiseng)
  const clicked=await c.evaluate(`(()=>{const b=document.querySelector('.btn-box.job_collect');b.scrollIntoView({block:'center'});b.click();return true;})()`);
  await new Promise(r=>setTimeout(r,2500));
  // 3) page-level verify (state class flips without reload)
  const v2=await c.evaluate(`(()=>{const star=document.querySelector('.job_star_status');let node=document.querySelector('.btn-box.job_collect'),vueInst=null;while(node&&!vueInst){if(node.__vue__)vueInst=node.__vue__;node=node.parentElement;}const msg=vueInst?(vueInst.msg||vueInst.$data&&vueInst.$data.msg):null;return {starClass:star?star.className:null,collected:msg?String(msg.collected):null};})()`);
  const flipped=v2.collected==='1'||/star_icon(?!_alredy)/.test(v2.starClass||'')&&!v2.starClass.includes('star_icon_alredy');
  if(!flipped)throw Error(`collection state did not flip for ${a.uuid}`);
  await c.goto(a.url);
  await c.wait(async()=>await c.evaluate(`!!document.querySelector('.btn-box.job_collect')`),15);
  const v3=await openDetail(a);
  if(v3.collected!=='1')throw Error(`collect did not persist for ${a.uuid}: star=${v2.starClass} collected=${v2.collected} reload=${v3.collected}`);
  return {uuid:a.uuid,skipped:false,starClass:v2.starClass,collected:v2.collected,reload_verified:true};
}

// favorites list verification: collect all uuids across pagination
async function readFavList(){
  const items=[];
  await c.goto('https://resume.shixiseng.com/my/collect','resume.shixiseng.com');
  await c.wait(async()=>await c.evaluate(`document.body.innerText.length>300`),15);
  const gate=await c.evaluate(`({href:location.href,title:document.title,text:(document.body?.innerText||'').slice(0,1400)})`);
  if(/登录|扫码/.test(gate.text)&&!/我的收藏/.test(gate.text))throw Error('Shixiseng login required; ask the user to finish QR login');
  for(let page=1;page<=10;page++){
    await c.wait(async()=>await c.evaluate(`(()=>{const a=[...document.querySelectorAll('.el-pager li.number')].find(e=>e.getBoundingClientRect().width>0&&Number(e.innerText.trim())===${page});return ${page}===1?!document.querySelector('.el-pager li.number.active')||document.querySelector('.el-pager li.number.active')===a:!!a&&a.classList.contains('active');})()`),15);
    await new Promise(r=>setTimeout(r,800));
    const data=await c.evaluate(`(()=>{
      const total=(document.body.innerText.match(/我的收藏\\((\\d+)\\)/)||[])[1];
      const rawRows=[...document.querySelectorAll('.intern-collect-item')].filter(e=>/取消收藏/.test(e.innerText)).map(e=>{const a=e.querySelector('a[href*="/intern/inn_"]');const url=a?.href||'';const platform_id=(url.split('/intern/')[1]||'').split('?')[0];const lines=e.innerText.split('\\n').map(x=>x.trim()).filter(Boolean);return {platform_id,url,title:lines[0]||'',company:lines[1]||'',text:e.innerText.slice(0,1200)};}).filter(x=>x.platform_id&&x.url);
      const best=new Map();for(const row of rawRows){const previous=best.get(row.platform_id);const score=(row.company?10000:0)+row.text.length;const previousScore=previous?((previous.company?10000:0)+previous.text.length):-1;if(score>previousScore)best.set(row.platform_id,row);}const rows=[...best.values()];
      const uuids=rows.map(x=>x.platform_id);
      const names=rows.map(x=>x.title);
      const numbers=[...document.querySelectorAll('.el-pager li.number')].filter(e=>e.getBoundingClientRect().width>0).map(e=>Number(e.innerText.trim())).filter(Number.isFinite);
      return {page:${page},total:total?parseInt(total):null,uuids:[...new Set(uuids)],names,rows,numbers};
    })()`);
    if(!data.uuids.length)throw Error('favorites page has no readable job ids');
    if(items.some(x=>x.uuids.join('|')===data.uuids.join('|')))throw Error('favorites pagination did not advance');
    items.push(data);
    if(!data.numbers.some(n=>n>page))break;
    const clicked=await c.evaluate(`(()=>{const es=[...document.querySelectorAll('.el-pager li.number')].filter(e=>e.getBoundingClientRect().width>0&&Number(e.innerText.trim())===${page+1});if(es.length!==1)return false;es[0].click();return true;})()`);
    if(!clicked)throw Error('cannot select next favorites page');
  }
  const all=[...new Set(items.flatMap(x=>x.uuids))];
  if(items.length===10&&items.at(-1).numbers.some(n=>n>10))throw Error('favorites pagination exceeds reviewed bound');
  return {all,total:items[0]?items[0].total:null,pages:items.length,pageData:items};
}

const mode=process.argv[2]||'verify-only';
const results={mode,results:[],favList:null,errors:[]};
try{
  await c.connectTab(await findShxTab());
  if(mode==='baseline'){
    results.favList=await readFavList();
    results.baseline=true;
    console.log('baseline favorites:',results.favList.all.length,'pages:',results.favList.pages);
  }else if(mode==='save-approved'){
    if(process.argv[3]!=='--authorize-save')throw Error('refusing to save without --authorize-save');
    const plan=loadPlan();
    // baseline favorites BEFORE any save
    const before=await readFavList();
    results.favBefore=before;
    console.log('baseline favorites:',before.all.length,'total field:',before.total);
    for(const a of plan.approved){
      try{
        const r=await saveOne(a);
        r.name=a.expect_name;r.company=a.expect_company;
        results.results.push(r);
        console.log(`[save] ${a.uuid} ${a.cname} ${a.iname} -> ${r.skipped?'ALREADY SAVED':('SAVED collected='+r.collected)}`);
      }catch(e){
        results.results.push({uuid:a.uuid,error:e.message});
        results.errors.push(a.uuid+': '+e.message);
        console.error(`[save-fail] ${a.uuid}: ${e.message}`);
      }
    }
    const after=await readFavList();
    results.favList=after;
    const missing=plan.approved.filter(a=>!after.all.includes(a.uuid));
    const baselineMissing=before.all.filter(uuid=>!after.all.includes(uuid));
    results.listVerification={expected:plan.approved.map(a=>a.uuid),missing:missing.map(a=>a.uuid),baselineMissing,allCount:after.all.length};
    console.log('favorites list now has',after.all.length,'uuids; missing:',missing.length);
    if(missing.length||baselineMissing.length||results.errors.length)throw Error('favorites verification failed');
  }else if(mode==='verify-only'){
    const plan=loadPlan();
    const after=await readFavList();
    results.favList=after;
    const missing=plan.approved.filter(a=>!after.all.includes(a.uuid));
    results.listVerification={expected:plan.approved.map(a=>a.uuid),missing:missing.map(a=>a.uuid),allCount:after.all.length};
    console.log('verify-only: list has',after.all.length,'uuids; missing of approved:',missing.length);
  }else throw Error('unknown mode '+mode);
}catch(e){results.errors.push('FATAL: '+e.message);console.error('ERROR:',e.message);process.exitCode=1;}
finally{c.close();write('shixiseng-favorites-result.json',results);}
