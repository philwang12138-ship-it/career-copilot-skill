#!/usr/bin/env python3
"""Save only human-reviewed job IDs; verify UI and account favorites."""
import argparse
import json
from pathlib import Path
import re
from safari_job_runner import Browser

STATE="""const e=document.querySelector('.summary-planes__collection');return {url:location.href,title:document.title,text:document.body.innerText.slice(0,14000),favorite:e?{text:e.innerText.trim(),cls:e.className}:null};"""

def read_favorites(b):
    b.goto('https://i.zhaopin.com/position/collect');b.settle()
    pages=[];signatures=set()
    for _ in range(10):
        page=b.js("return {url:location.href,page:document.querySelector('.soupager__index--active')?.innerText,rows:[...document.querySelectorAll('.joblist-box__iteminfo')].map(e=>({text:e.innerText,href:e.href})).filter(e=>e.href)};")
        signature='|'.join(row['href'] for row in page['rows'])
        if not signature or signature in signatures:
            raise RuntimeError('Favorites page unreadable or pagination did not advance')
        signatures.add(signature);pages.append(page)
        has_next=b.js("const e=[...document.querySelectorAll('.soupager__btn')].find(e=>e.textContent.trim()==='下一页');if(!e||e.disabled||e.classList.contains('disabled'))return false;e.click();return true;")
        if not has_next:break
        b.settle()
    else:
        raise RuntimeError('Favorites pagination exceeds reviewed bound')
    return {'pages':pages,'links':sorted({row['href'] for page in pages for row in page['rows']})}

def main():
    p=argparse.ArgumentParser()
    p.add_argument('approved');p.add_argument('--out',required=True)
    p.add_argument('--authorize-cookie-access',action='store_true')
    p.add_argument('--authorize-save',action='store_true')
    a=p.parse_args()
    if not a.authorize_cookie_access or not a.authorize_save:
        p.error('Obtain explicit cookie-access and save-only authorization before passing both authorization flags')
    manifest=Path(a.approved);base=manifest.parent.resolve();raw=json.loads(manifest.read_text());approved=raw if isinstance(raw,list) else raw.get('approved');result={'jobs':[],'favorites':{},'errors':[]};out=Path(a.out)
    out.parent.mkdir(parents=True,exist_ok=True)
    if not isinstance(approved,list) or not 1 <= len(approved) <= 15:
        p.error('Reviewed manifest must contain 1 to 15 jobs')
    for item in approved:
        if item.get('source'):
            source=(base/item['source']).resolve()
            if source.parent != base or source.suffix != '.json':
                p.error('Source JSON must be in the reviewed manifest directory')
        elif not all(item.get(k) for k in ('platform_id','url','expect_name','expect_company','jd')):
            p.error('Each direct entry needs platform_id, url, expect_name, expect_company and jd')
    def checkpoint():out.write_text(json.dumps(result,ensure_ascii=False,indent=2))
    b=Browser()
    try:
        b.start();b.login('zhaopin.com');b.settle()
        baseline=read_favorites(b);result['favorites_baseline']=baseline;checkpoint()
        for item in approved:
            if item.get('source'):
                job=json.loads((base/item['source']).read_text())['jobs'][item['index']]
                url=job['card']['url'];title=job['title'];company=job['text'].split('实习\n\n',1)[1].split('\n/')[0].strip();jd=job['text'];city=job['city']
                if company.startswith('招'):company=company.split('\n\n',1)[1].strip()
            else:
                url=item['url'];title=item['expect_name'];company=item['expect_company'];jd=item['jd'];city=item.get('city','')
                if item['platform_id'] not in url:raise RuntimeError('Platform ID/URL mismatch: '+url)
            b.goto(url);b.settle();state=b.js(STATE)
            if re.search(r'安全验证|访问过于频繁|请完成验证|异常访问|请拖动滑块',state['text'][:1000]):raise RuntimeError('Verification required; stopped')
            if state['url'].split('?')[0]!=url or title not in state['title'] or company not in state['text']:
                raise RuntimeError('Job identity mismatch: '+url)
            main_text=state['text'].split('相似职位')[0]
            if '职位描述' not in main_text or re.search(r'职位已下线|已停止招聘|职位已过期|职位已关闭|该职位已关闭',main_text):
                raise RuntimeError('JD unreadable or explicitly inactive: '+url)
            favorite=state['favorite']
            if not favorite:raise RuntimeError('Direct-page favorite control absent: '+url)
            if favorite['text']=='已收藏':status='already_saved'
            elif favorite['text']=='收藏':
                b.js("const e=document.querySelector('.summary-planes__collection');if(!e||e.innerText.trim()!=='收藏')throw Error('Unsafe favorite state');e.click();return true;")
                b.settle(4);after=b.js(STATE)
                if not after['favorite'] or after['favorite']['text']!='已收藏':raise RuntimeError('Save not confirmed: '+url)
                status='newly_saved'
            else:raise RuntimeError('Unknown favorite state: '+str(favorite))
            b.goto(url);b.settle();after_reload=b.js(STATE)
            persisted=bool(after_reload['favorite'] and after_reload['favorite']['text']=='已收藏')
            if not persisted:raise RuntimeError('Favorite failed reload verification: '+url)
            row={**item,'url':url,'title':title,'company':company,'city':city,'jd':jd,'save_status':status,'reload_verified':persisted}
            result['jobs'].append(row);checkpoint()
            print(json.dumps({k:row[k] for k in ['company','title','city','save_status','reload_verified']},ensure_ascii=False),flush=True)
        after=read_favorites(b);links=after['links']
        for row in result['jobs']:
            jobid=row['url'].split('/')[-1].split('.')[0]
            row['account_list_verified']=any(jobid in link for link in links)
        baseline_missing=sorted(set(baseline['links'])-set(links))
        result['favorites_after']=after
        result['original_favorites_preserved']=not baseline_missing
        result['baseline_missing']=baseline_missing
        if baseline_missing or any(not row['account_list_verified'] for row in result['jobs']):
            raise RuntimeError('Account favorites verification failed')
        checkpoint()
    except Exception as e:
        result['errors'].append(str(e));checkpoint();raise
    finally:b.close();checkpoint()
if __name__=='__main__':main()
