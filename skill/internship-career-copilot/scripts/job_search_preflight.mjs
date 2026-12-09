#!/usr/bin/env node
import {execFileSync} from 'node:child_process';

const arg=(name,fallback)=>{const i=process.argv.indexOf(name);return i>=0?process.argv[i+1]:fallback;};
const port=Number(arg('--cdp-port','9222'));
const result={node:process.version,cdp:{port,ready:false,tabs:[]},safari:{driver:false},recommendation:[]};
try{
  const controller=new AbortController();const timer=setTimeout(()=>controller.abort(),1500);
  const [version,tabs]=await Promise.all([fetch(`http://127.0.0.1:${port}/json/version`,{signal:controller.signal}).then(r=>r.json()),fetch(`http://127.0.0.1:${port}/json/list`,{signal:controller.signal}).then(r=>r.json())]);clearTimeout(timer);
  result.cdp={port,ready:true,browser:version.Browser,tabs:tabs.filter(t=>t.type==='page').map(t=>{try{return {id:t.id,host:new URL(t.url).hostname};}catch{return {id:t.id,host:''};}})};
}catch(error){result.cdp.error=error.name==='AbortError'?'timeout':error.message;}
try{result.safari={driver:true,version:execFileSync('/usr/bin/safaridriver',['--version'],{encoding:'utf8'}).trim()};}catch(error){result.safari.error=error.message;}
if(result.cdp.ready)result.recommendation.push('Use headed Chrome CDP for read-only discovery.');
else result.recommendation.push('Start the dedicated headed Chrome with CDP, or use Safari only for the audited Zhaopin fallback.');
if(result.safari.driver)result.recommendation.push('Safari fallback is available; Cookie access still requires explicit per-run authorization.');
console.log(JSON.stringify(result,null,2));
