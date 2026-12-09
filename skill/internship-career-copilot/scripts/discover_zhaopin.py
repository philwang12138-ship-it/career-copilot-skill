#!/usr/bin/env python3
"""Read-only job discovery. Does not save, apply, or message anyone."""
import argparse
import json
from pathlib import Path
import re
import time
from urllib.parse import urlencode
from safari_job_runner import Browser

LIST = """return {url:location.href,city:document.querySelector('.filter-region-box .filter-select-box__label')?.innerText,keyword:document.querySelector('.query-sug__input')?.value,filters:[...document.querySelectorAll('.filter-select-box__label')].map(e=>e.innerText),cards:[...document.querySelectorAll('.job-card')].map(e=>({text:e.innerText,title:e.__vue__?.$props?.job?.name||e.querySelector('.job-card__title-clamp')?.textContent||'',url:e.__vue__?.$props?.job?.positionURL||null}))};"""
FILTER = """const e=[...document.querySelectorAll('.filter-select-box')].find(e=>e.querySelector('.filter-select-box__label')?.textContent.trim()==='工作性质');if(!e)throw Error('Work-type filter absent');const item=[...e.querySelectorAll('li')].find(x=>x.querySelector('span')?.textContent.trim()==='实习');if(!item)throw Error('Internship option absent');item.click();return true;"""
DETAIL = """const e=document.querySelector('.job-detail-panel');return {text:e?.innerText,title:e?.querySelector('.job-detail-summary__title-text')?.innerText,favorite:e?.querySelector('.job-detail-summary__collection')?.innerText,links:[...e?.querySelectorAll('a[href]')||[]].filter(a=>a.href.includes('/jobdetail/')).map(a=>a.href)};"""

def check(b):
    state=b.js("return {url:location.href,text:document.body.innerText.slice(0,1000)};")
    if re.search(r'安全验证|访问过于频繁|请完成验证|异常访问|请拖动滑块',state['text']) or 'passport.' in state['url']:
        raise RuntimeError('Verification or login required; stop and ask user')


def main():
    p=argparse.ArgumentParser()
    p.add_argument('--out',required=True)
    p.add_argument('--limit',type=int,default=8)
    p.add_argument('--cities',default='北京,杭州')
    p.add_argument('--queries',default='AI产品 实习,AI运营 实习,用户研究 实习')
    p.add_argument('--existing')
    p.add_argument('--authorize-cookie-access',action='store_true')
    a=p.parse_args()
    if not a.authorize_cookie_access:
        p.error('Obtain explicit consent to read Safari Zhaopin login cookies, then pass --authorize-cookie-access')
    if not 1 <= a.limit <= 15:
        p.error('--limit must be between 1 and 15')
    out=Path(a.out)
    out.parent.mkdir(parents=True,exist_ok=True)
    result={'searches':[],'jobs':[],'errors':[]}
    seen=set()
    if a.existing:
        seen={j['card']['url'] for j in json.loads(Path(a.existing).read_text())['jobs']}
    b=Browser()
    def checkpoint():out.write_text(json.dumps(result,ensure_ascii=False,indent=2))
    try:
        b.start();b.login('zhaopin.com');b.settle()
        for city in a.cities.split(','):
            code={'北京':'530','杭州':'653'}[city]
            for keyword in a.queries.split(','):
                search='https://www.zhaopin.com/jobs/?'+urlencode({'jl':code,'kw':keyword})
                b.goto(search);b.settle();check(b)
                b.js(FILTER);b.settle();check(b)
                listing=b.js(LIST)
                if listing['city']!=city or listing['keyword']!=keyword or '实习' not in listing['filters']:
                    raise RuntimeError('Search filters not verified: '+str({k:v for k,v in listing.items() if k!='cards'}))
                result['searches'].append({'city':city,'keyword':keyword,**listing});checkpoint()
                print(json.dumps({'search':city+' '+keyword,'cards':len(listing['cards'])},ensure_ascii=False),flush=True)
                taken=0
                for card in listing['cards']:
                    if not card['url'] or card['url'] in seen:continue
                    if not re.search(r'产品|评测|测评|用户研究|用研|AI应用|AI技术运营|AI部署|数据运营',card['title'] or '',re.I):continue
                    if re.search(r'算法|程序员|开发工程|分拣|销售|摄影',card['title'] or ''):continue
                    seen.add(card['url'])
                    script="const u="+json.dumps(card['url'])+";const e=[...document.querySelectorAll('.job-card')].find(e=>e.__vue__?.$props?.job?.positionURL===u);if(!e)throw Error('Job disappeared');e.click();return e.innerText;"
                    b.js(script);b.settle(4);check(b)
                    detail=b.js(DETAIL)
                    jobid=card['url'].split('/')[-1].split('.')[0]
                    if not detail['text'] or not any(jobid in link for link in detail['links']):
                        result['errors'].append({'url':card['url'],'reason':'Detail identity mismatch'});checkpoint();continue
                    result['jobs'].append({'city':city,'keyword':keyword,'search_url':search,'card':card,**detail});checkpoint()
                    print(json.dumps({'read':len(result['jobs']),'city':city,'title':detail['title'],'url':card['url']},ensure_ascii=False),flush=True)
                    taken+=1
                    if taken>=a.limit:break
    except Exception as e:
        result['errors'].append({'fatal':str(e)});checkpoint();raise
    finally:
        b.close();checkpoint()

if __name__=='__main__':main()
