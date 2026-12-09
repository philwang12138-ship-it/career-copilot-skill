#!/usr/bin/env python3
"""只读猎聘收藏读取适配器。

通过 Safari AppleScript `do JavaScript` 在已登录的猎聘收藏页执行只读 JS，
把"我的收藏"内容解析为结构化 JSON。严格只读：不点击、不提交、不读 Cookie/Storage。
遇到登录/验证页输出 status=blocked，不重试。

用法:  python3 <skill-dir>/scripts/liepin_favorites.py
输出:  <skill-dir>/data/liepin/favorites.json
退出码: 0=ok/ok_empty  2=blocked  1=error

注意（2026-11-30 实测 DOM）:
  - tab 实例号会变（rc-tabs-0 / rc-tabs-1 ...），不能硬编码；用 role=tab 找 *-tab-favorite。
  - rc-tabs-N-panel-favorite 只是空壳，真实列表渲染在同级兄弟 .record-list-box 内。
"""

import json
import os
import subprocess
import sys
import tempfile
from datetime import datetime

SKILL_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT_PATH = os.path.join(SKILL_DIR, "data", "liepin", "favorites.json")
SOURCE_URL = "https://c.liepin.com/job/record/favorite"
EMPTY_TEXT = "暂无收藏记录"

# 在页面内执行的只读 JS。只读取 DOM 文本与属性，不做任何点击/写入。
PAGE_JS = r"""
(function () {
  function norm(s) { return (s || "").replace(/\s+/g, " ").trim(); }
  function textOf(root, sel) {
    if (!root) return null;
    var n = root.querySelector(sel);
    return n ? norm(n.textContent) : null;
  }
  function isJobHref(href) {
    if (!href) return false;
    // 排除 /job/record/* 等功能页链接，只保留岗位详情链接（/job/123456.shtml 或 /job/123456?securityId=...）
    return /\/job\/(?!record)[^/?#]+(\.shtml)?(\?|#|$)/.test(href);
  }
  function absUrl(href) {
    if (!href) return null;
    if (href.indexOf("//") === 0) return "https:" + href;
    if (href.indexOf("/") === 0) return "https://www.liepin.com" + href;
    if (/^https?:\/\//.test(href)) return href;
    return null;
  }

  var url = window.location.href;
  var title = document.title;
  var bodyText = norm(document.body ? document.body.innerText : "");

  // ---- 登录 / 安全验证拦截检测（只读检测，不操作） ----
  var blockedBy = null;
  var hints = ["请先登录", "扫码登录", "短信登录", "密码登录", "账号登录", "安全验证", "拖动滑块", "滑动验证", "请完成验证", "操作频繁"];
  for (var i = 0; i < hints.length; i++) {
    if (bodyText.indexOf(hints[i]) !== -1) { blockedBy = "页面文本含「" + hints[i] + "」"; break; }
  }
  if (!blockedBy && document.querySelector('input[type="password"]')) blockedBy = "存在密码输入框";
  if (!blockedBy && document.querySelector('[class*="qrcode" i], [class*="captcha" i], [class*="verify-code" i], img[src*="qrcode" i], img[src*="captcha" i]')) blockedBy = "存在二维码/验证码元素";
  if (!blockedBy && /login|passport|captcha|verify|security/i.test(url)) blockedBy = "URL 命中登录/验证模式";
  if (blockedBy) {
    return JSON.stringify({ _blocked: blockedBy, url: url, title: title, body_sample: bodyText.slice(0, 300) });
  }

  // ---- 定位"我的收藏" tab（只读取，不点击） ----
  var favTab = null;
  var tabs = document.querySelectorAll('[role="tab"]');
  for (var j = 0; j < tabs.length; j++) {
    var t = tabs[j];
    var tid = t.id || "";
    var ttext = norm(t.textContent);
    if (/-tab-favorite$/.test(tid) || ttext === "我的收藏") { favTab = t; break; }
  }
  if (!favTab) {
    return JSON.stringify({ _error: "未找到「我的收藏」tab (role=tab, id *-tab-favorite)", url: url, title: title, body_sample: bodyText.slice(0, 300) });
  }
  var isActive = favTab.getAttribute("aria-selected") === "true" || favTab.classList.contains("ant-c-tabs-tab-active");
  var tabsRoot = favTab.closest(".ant-c-tabs");

  // ---- 定位内容区域：panel(aria-controls) -> .record-list-box -> .record-container ----
  var region = null, regionDesc = null;
  var panelId = favTab.getAttribute("aria-controls") || "";
  var panel = panelId ? document.getElementById(panelId) : null;
  if (panel && norm(panel.innerText)) { region = panel; regionDesc = "tabpanel#" + panelId; }
  if (!region) {
    var container = document.querySelector('[class*="record-container"]') || (tabsRoot ? tabsRoot.parentElement : null);
    var listBox = container ? container.querySelector('[class*="record-list-box"]') : null;
    if (listBox) { region = listBox; regionDesc = "record-list-box"; }
    else if (container) { region = container; regionDesc = "record-container"; }
  }
  if (!region) {
    return JSON.stringify({ _error: "未找到收藏内容区域", url: url, panel_id: panelId, title: title });
  }

  var regionText = norm(region.innerText);

  // ---- 空收藏判定 ----
  var isEmpty = regionText.indexOf("暂无收藏记录") !== -1 || !!region.querySelector('[class*="empty"]');
  var anchors = region.querySelectorAll('a[href]');
  var jobAnchors = [];
  for (var k = 0; k < anchors.length; k++) {
    if (isJobHref(anchors[k].getAttribute("href") || "")) jobAnchors.push(anchors[k]);
  }
  if (isEmpty && jobAnchors.length === 0) {
    var userM = bodyText.match(/你好[，,]\s*([^\s]{1,20})/);
    return JSON.stringify({
      _empty: true, url: url, title: title,
      tab_id: favTab.id, tab_active: isActive, region: regionDesc,
      region_text: regionText.slice(0, 300),
      user_text: userM ? userM[1] : null
    });
  }

  // ---- 有数据：从岗位链接向上找卡片容器并提取字段 ----
  var jobs = [], seen = {};
  for (var m = 0; m < jobAnchors.length; m++) {
    var a = jobAnchors[m];
    var rawHref = a.getAttribute("href") || "";
    // 去掉查询串与锚点：securityId、pgRef 等属于会话凭据，不导出。
    var link = absUrl(rawHref);
    if (link) link = link.split("?")[0].split("#")[0];

    // 卡片容器：向上找带 job/card/item 语义 class 的祖先，最多 6 层；找不到则 li 或链接本身
    var card = a, depth = 0;
    while (card && card !== region && depth < 6) {
      var cls = String(card.getAttribute("class") || "");
      if (/job|card|item|list/i.test(cls) && norm(card.innerText).length > 10) break;
      card = card.parentElement; depth++;
    }
    if (!card || card === region) card = a.closest("li") || a.closest("[class*='job']") || a;

    var cardText = norm(card.innerText);
    var jobTitle = norm(a.textContent) || textOf(card, "[class*='title'], [class*='job-name'], [class*='job-title'], h3, h4");
    if (!jobTitle || jobTitle.length < 2) jobTitle = null;
    var company = textOf(card, "[class*='company'], [class*='comp-name'], [class*='employer'], [class*='corp']");
    var salary = textOf(card, "[class*='salary'], [class*='pay']");
    var loc = textOf(card, "[class*='area'], [class*='city'], [class*='location'], [class*='district']");
    if (!salary) {
      var salaryM = cardText.match(/\d{1,3}k?\s*[-~至]\s*\d{1,3}k?\s*(\/\s*[月年])?|\d+-\d+万\s*\/?\s*[年月]?|\d+\s*元\s*\/\s*[天日月]/i);
      if (salaryM) salary = salaryM[0];
    }
    if (!loc) {
      var cityM = cardText.match(/(北京|上海|广州|深圳|杭州|南京|苏州|成都|武汉|西安|重庆|天津|长沙|郑州|青岛|合肥|宁波|无锡|常州|温州|珠海|中山|惠州|东莞|佛山|福州|厦门|济南|烟台|大连|沈阳|哈尔滨|长春|石家庄|太原|昆明|南宁|贵阳|南昌|嘉兴|绍兴|金华|泉州|海口|兰州|乌鲁木齐|呼和浩特|银川|西宁|拉萨|香港|澳门|台北)(市)?([·\s][\u4e00-\u9fa5]{1,8}[区县市])?/);
      if (cityM) loc = cityM[0];
    }

    var key = (link || rawHref) + "|" + (jobTitle || "");
    if (seen[key]) continue;
    seen[key] = true;
    jobs.push({
      title: jobTitle,
      company: company || null,
      salary: salary || null,
      location: loc || null,
      link: link || null
    });
  }

  // ---- 总数 / 分页（只读文本，找不到就 null） ----
  var pageTotal = null;
  var totalM = regionText.match(/共\s*(\d+)\s*(条|个|位)?/) || bodyText.match(/共\s*(\d+)\s*个?\s*职\s*位/);
  if (totalM) pageTotal = parseInt(totalM[1], 10);
  var pageNum = null;
  var pageM = regionText.match(/第?\s*(\d+)\s*页/);
  if (pageM) pageNum = parseInt(pageM[1], 10);
  if (pageNum === null) {
    var act = region.querySelector('.ant-pagination-item-active, [class*="pagination"] [class*="active"], [class*="pagination"] [class*="current"]');
    if (act && /^\d+$/.test(norm(act.textContent))) pageNum = parseInt(norm(act.textContent), 10);
  }
  var pageSize = null;
  var sizeM = regionText.match(/(\d+)\s*条\s*\/\s*页/);
  if (sizeM) pageSize = parseInt(sizeM[1], 10);
  var pagEl = region.querySelector(".ant-pagination, [class*='pagination']");
  var paginationText = pagEl ? norm(pagEl.innerText) : null;

  return JSON.stringify({
    _ok: true, url: url, title: title,
    tab_id: favTab.id, tab_active: isActive, region: regionDesc,
    region_text_sample: regionText.slice(0, 500),
    anchor_total: anchors.length, job_anchor_total: jobAnchors.length,
    page_total: pageTotal, page_num: pageNum, page_size: pageSize, pagination_text: paginationText,
    jobs: jobs
  });
})();
"""

APPLESCRIPT = r'''
on run argv
  set jsPath to item 1 of argv
  set jsText to read POSIX file jsPath as «class utf8»
  tell application "Safari"
    set targetTab to missing value
    repeat with w in windows
      repeat with t in tabs of w
        if (URL of t) contains "c.liepin.com/job/record/favorite" then
          set targetTab to t
          exit repeat
        end if
      end repeat
      if targetTab is not missing value then exit repeat
    end repeat
    if targetTab is missing value then
      return "__NO_TAB__"
    end if
    set pageUrl to URL of targetTab
    set jsResult to do JavaScript jsText in targetTab
    return pageUrl & linefeed & jsResult
  end tell
end run
'''


def run_applescript(js: str):
    """把 JS 写到临时文件，用 AppleScript 读取后在目标标签页执行。返回 (page_url, result, err)。"""
    with tempfile.NamedTemporaryFile("w", suffix=".js", delete=False, encoding="utf-8") as f:
        f.write(js)
        js_path = f.name
    as_path = None
    try:
        with tempfile.NamedTemporaryFile("w", suffix=".applescript", delete=False, encoding="utf-8") as af:
            af.write(APPLESCRIPT)
            as_path = af.name
        proc = subprocess.run(["osascript", as_path, js_path], capture_output=True, text=True, timeout=60)
        if proc.returncode != 0:
            err = (proc.stderr or "").strip()
            # Safari 在页面 JS 抛错时会误报成 "The variable jsResult is not defined"，这里纠正提示
            if "jsResult" in err and "not defined" in err:
                err = "页面内 JS 执行抛错（Safari 误报为变量未定义）: " + err
            return None, None, err
        out = proc.stdout.strip()
        if out == "__NO_TAB__":
            return None, None, "__NO_TAB__"
        if "\n" not in out:
            return None, None, "unexpected output: " + out[:300]
        page_url, _, result = out.partition("\n")
        return page_url, result, None
    finally:
        os.unlink(js_path)
        if as_path and os.path.exists(as_path):
            os.unlink(as_path)


def write_result(obj):
    os.makedirs(os.path.dirname(OUT_PATH), exist_ok=True)
    with open(OUT_PATH, "w", encoding="utf-8") as f:
        json.dump(obj, f, ensure_ascii=False, indent=2)


def finish(out, code):
    write_result(out)
    print(json.dumps(out, ensure_ascii=False, indent=2))
    return code


def main():
    base = {
        "status": "error",
        "platform": "liepin",
        "source_url": SOURCE_URL,
        "count": 0,
        "page_total": None,
        "jobs": [],
        "fetched_at": datetime.now().isoformat(timespec="seconds"),
        "note": "",
    }

    page_url, result, err = run_applescript(PAGE_JS)
    if err == "__NO_TAB__":
        base["note"] = "Safari 中未找到 URL 含 c.liepin.com/job/record/favorite 的标签页"
        return finish(base, 1)
    if err:
        base["note"] = "AppleScript/do JavaScript 失败: " + err
        return finish(base, 1)

    try:
        data = json.loads(result)
    except Exception as e:
        base["note"] = f"页面返回非 JSON ({e}): {str(result)[:200]}"
        return finish(base, 1)

    out = dict(base)
    out["source_url"] = data.get("url") or page_url

    if data.get("_blocked"):
        out["status"] = "blocked"
        out["note"] = (f"疑似登录/安全验证页，已停止且未做任何操作。原因: {data['_blocked']}；"
                       f"页面标题: {data.get('title')}；页面文本样本: {data.get('body_sample')}")
        return finish(out, 2)

    if data.get("_error"):
        out["note"] = f"{data['_error']}；url={data.get('url')}；标题={data.get('title')}"
        return finish(out, 1)

    debug = {
        "tab_id": data.get("tab_id"),
        "tab_active": data.get("tab_active"),
        "content_region": data.get("region"),
        "region_text": data.get("region_text"),
        "observed_user_text": data.get("user_text"),
    }
    if data.get("_empty"):
        out.update(status="ok_empty", count=0, jobs=[], page_total=None,
                   debug=debug,
                   note=f"内容区域文本为「{EMPTY_TEXT}」，且无岗位链接；当前账号无收藏记录")
        return finish(out, 0)

    if data.get("_ok"):
        jobs = data.get("jobs") or []
        out.update(
            status="ok", count=len(jobs), jobs=jobs,
            page_total=data.get("page_total"),
            page_num=data.get("page_num"),
            page_size=data.get("page_size"),
            pagination_text=data.get("pagination_text"),
            debug={**debug,
                   "region_text_sample": data.get("region_text_sample"),
                   "job_anchor_total": data.get("job_anchor_total")},
            note="从内容区域内 /job/ 岗位链接向上取卡片容器提取；字段缺失为 null。"
                 "卡片选择器基于通用结构（class 含 job/card/item、title/salary/company/area），有真实数据后需校准。",
        )
        return finish(out, 0)

    out["note"] = "未知返回结构"
    return finish(out, 1)


if __name__ == "__main__":
    sys.exit(main())
