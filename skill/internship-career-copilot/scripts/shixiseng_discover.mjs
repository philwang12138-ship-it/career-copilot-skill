// Read-only discovery on shixiseng: UI-proven URL pattern, detail capture via Vue msg.
import {Chrome,dismissAd,write} from './shixiseng_chrome_session.mjs';
const arg=(name,fallback)=>{const i=process.argv.indexOf(name);return i>=0?process.argv[i+1]:fallback;};
const cities=arg('--cities','北京,杭州').split(',').map(s=>s.trim()).filter(Boolean);
const queries=arg('--queries','AI产品实习').split(',').map(s=>s.trim()).filter(Boolean);
const pages=Number(arg('--pages','1'));
const limit=Number(arg('--limit','5'));
if(!Number.isInteger(pages)||pages<1||pages>3||!Number.isInteger(limit)||limit<1||limit>10)throw Error('--pages must be 1..3 and --limit 1..10');
const baselineIds=new Set();

const QUERIES=cities.flatMap(city=>queries.map(keyword=>({city,keyword,pages})));
const c=new Chrome();
const data={baselineIds:[...baselineIds],searches:[],jobs:[],errors:[]};
try{
  const tabs=await (await fetch('http://127.0.0.1:9222/json/list')).json();
  const shx=tabs.filter(t=>t.type==='page'&&t.url.includes('shixiseng'));
  if(!shx.length)throw Error('no shixiseng tab');
  await c.connectTab(shx[0]);
  const seen=new Set();
  for(const q of QUERIES){
    for(let page=1;page<=q.pages;page++){
      const url=`https://www.shixiseng.com/interns?page=${page}&type=intern&keyword=${encodeURIComponent(q.keyword)}&city=${encodeURIComponent(q.city)}&internExtend=`;
      await c.goto(url);
      await c.wait(async()=>await c.evaluate(`document.querySelectorAll('.intern-wrap.intern-item a[href*="/intern/inn_"]').length>0`),20);
      await dismissAd(c);
      const cards=await c.evaluate(`(()=>{
        return [...document.querySelectorAll('.intern-wrap.intern-item')].map(e=>{
          const a=e.querySelector('a[href*="/intern/inn_"]');
          return a?{uuid:(a.href.split('/intern/')[1]||'').split('?')[0],href:a.href.split('?')[0],title:a.innerText.trim(),box:e.innerText.slice(0,200)}:null;
        }).filter(Boolean);
      })()`);
      data.searches.push({city:q.city,keyword:q.keyword,page,found:cards.length});
      console.log(`[search] ${q.city} p${page}: ${cards.length} cards`);
      for(const card of cards.slice(0,limit)){
        if(!card.uuid||seen.has(card.uuid))continue;
        seen.add(card.uuid);
        await c.goto(card.href);
        await c.wait(async()=>await c.evaluate(`!!document.querySelector('.btn-box.job_collect')&&document.body.innerText.length>500`),18);
        await dismissAd(c);
        const d=await c.evaluate(`(()=>{
          const collect=document.querySelector('.btn-box.job_collect');
          let node=collect,vueInst=null;
          while(node&&!vueInst){if(node.__vue__)vueInst=node.__vue__;node=node.parentElement;}
          let msg=null;
          if(vueInst){const src=vueInst.msg||vueInst.$data&&vueInst.$data.msg;if(src&&src.iname)msg={iname:src.iname,cname:src.cname,chance:src.chance,city:src.city,day:src.day,degree:src.degree,info:src.info,endtime:src.endtime,collected:src.collected,delivered:src.delivered,delivered_num:src.delivered_num,ftype:src.ftype,cuuid:src.cuuid,industry:src.industry};}
          const star=document.querySelector('.job_star_status');
          return {msg,starClass:star?star.className:null,title:document.title,body:document.body.innerText.slice(0,200)};
        })()`);
        const job={uuid:card.uuid,href:card.href,listTitle:card.title,listBox:card.box,search:{city:q.city,keyword:q.keyword,page},...d};
        data.jobs.push(job);
        write('shixiseng-discovery.json',data);
        console.log(`[job ${data.jobs.length}] ${q.city} ${card.title} collected=${d.msg?d.msg.collected:'?'} baseline=${baselineIds.has(card.uuid)}`);
      }
    }
  }
  console.log('DONE jobs:',data.jobs.length);
}catch(e){data.errors.push(e.message);console.error('ERROR:',e.message);process.exitCode=1;}
finally{c.close();write('shixiseng-discovery.json',data);}
