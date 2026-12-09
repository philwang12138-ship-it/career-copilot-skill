#!/usr/bin/env python3
import argparse,json,re
from pathlib import Path

def main():
    p=argparse.ArgumentParser();p.add_argument('manifest');a=p.parse_args()
    raw=json.loads(Path(a.manifest).read_text());platform=raw.get('platform') if isinstance(raw,dict) else None;items=raw.get('approved') if isinstance(raw,dict) else raw
    if platform not in {'boss','zhaopin','shixiseng'}:p.error('platform must be boss, zhaopin, or shixiseng')
    if not isinstance(items,list) or not 1<=len(items)<=15:p.error('approved must contain 1..15 jobs')
    seen=set();errors=[]
    for i,item in enumerate(items):
        required=('platform_id','url','expect_name','expect_company','jd')
        missing=[key for key in required if not item.get(key)]
        if missing:errors.append(f'{i}: missing {",".join(missing)}');continue
        if item['platform_id'] in seen:errors.append(f'{i}: duplicate platform_id')
        seen.add(item['platform_id'])
        hosts={'boss':r'^https://www\.zhipin\.com/job_detail/','zhaopin':r'^https://www\.zhaopin\.com/jobdetail/','shixiseng':r'^https://www\.shixiseng\.com/intern/'}
        if not re.match(hosts[platform],item['url'],re.I):errors.append(f'{i}: URL does not match platform')
        if item['platform_id'] not in item['url']:errors.append(f'{i}: platform_id not present in URL')
    if errors:raise SystemExit('Invalid manifest:\n'+'\n'.join(errors))
    print(json.dumps({'valid':True,'platform':platform,'count':len(items)},ensure_ascii=False))
if __name__=='__main__':main()
