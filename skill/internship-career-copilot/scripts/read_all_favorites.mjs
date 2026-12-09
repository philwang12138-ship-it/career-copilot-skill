#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const value=(name,fallback)=>{const i=process.argv.indexOf(name);return i>=0?process.argv[i+1]:fallback;};
const scriptDir=path.dirname(fileURLToPath(import.meta.url));
const output=path.resolve(value('--out-dir',path.join(process.cwd(),'career-copilot-favorites')));
const port=value('--cdp-port','9222');
fs.mkdirSync(output,{recursive:true});

function run(platform,script,args,filename){
  const target=path.join(output,filename);
  if(fs.existsSync(target))fs.unlinkSync(target);
  const r=spawnSync(process.execPath,[path.join(scriptDir,script),...args,'--cdp-port',port],{cwd:output,encoding:'utf8',timeout:180000});
  let data=null;
  try{data=JSON.parse(fs.readFileSync(target,'utf8'));}catch{}
  return {platform,ok:r.status===0&&!!data,status:r.status,signal:r.signal||null,spawn_error:r.error?.message||null,stdout:(r.stdout||'').trim().slice(-1200),stderr:(r.stderr||'').trim().slice(-1200),data};
}

const runs=[
  run('boss','boss_favorites_workflow.mjs',['baseline'],'boss-favorites-baseline.json'),
  run('shixiseng','shixiseng_favorites_workflow.mjs',['baseline'],'shixiseng-favorites-result.json'),
  run('zhaopin','zhaopin_chrome_favorites.mjs',['--out',path.join(output,'zhaopin-favorites.json')],'zhaopin-favorites.json')
];

const normalized=[];
for(const r of runs){
  if(r.platform==='boss'&&r.data?.pages)for(const p of r.data.pages)for(const row of p.rows||[])normalized.push({platform:'boss',platform_id:(row.path?.match(/\/job_detail\/([^./?]+)/)||[])[1]||'',title:row.title||'',company:row.company||'',url:row.path?'https://www.zhipin.com'+row.path:'',text:''});
  if(r.platform==='shixiseng')for(const row of r.data?.favList?.pageData?.flatMap(p=>p.rows||[])||[])normalized.push({platform:'shixiseng',...row});
  if(r.platform==='zhaopin')for(const row of r.data?.jobs||[])normalized.push({platform:'zhaopin',...row});
}
const combined={generated_at:new Date().toISOString(),read_only:true,cdp_port:Number(port),platforms:runs.map(r=>({platform:r.platform,ok:r.ok,count:normalized.filter(x=>x.platform===r.platform).length,error:r.ok?null:(r.data?.errors?.join('; ')||r.spawn_error||r.stderr||r.stdout||'reader failed')})),jobs:normalized};
fs.writeFileSync(path.join(output,'combined-favorites.json'),JSON.stringify(combined,null,2));
console.log(JSON.stringify({output:path.join(output,'combined-favorites.json'),platforms:combined.platforms,total:combined.jobs.length},null,2));
if(runs.every(r=>!r.ok))process.exitCode=1;
