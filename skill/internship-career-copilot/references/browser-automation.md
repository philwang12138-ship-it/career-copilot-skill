# 三平台专用浏览器与只读收藏同步

用于用户要求“自动读取/同步 BOSS、实习僧、智联收藏”“检查三平台登录态”或“以后尽量只扫码登录”的场景。此模式只读取账户已有收藏，不点击收藏、取消收藏、投递、沟通或上传简历。

## 默认架构

- 使用用户可见的专用 Chrome，通过本机 `127.0.0.1:9222` CDP 连接；禁止无头浏览器。
- 独立配置默认位于 `~/Library/Application Support/Career Copilot Chrome`，不得放进项目、Git、Skill 包或云同步目录。
- 复用 Chrome 自己保存的登录态；脚本不读取、打印、复制或导出 Cookie、Local Storage、二维码、securityId 或 WebSocket 地址。
- Safari 只作为智联的已审核回退。读取 Safari Cookie 数据库仍须取得本轮对智联官方域的明确授权。
- 页面要求登录、扫码、验证码、安全验证或滑块时立即停止，把可见窗口交给用户；不得绕过、代扫或连续重试。

## 命令

先做无副作用预检：

```bash
node <skill-dir>/scripts/career_copilot_chrome.mjs status
```

Chrome 未启动时，用户要求建立或启动专用浏览器后运行：

```bash
node <skill-dir>/scripts/career_copilot_chrome.mjs start
```

该命令创建/复用专用配置并打开三个官方收藏页。首次使用或登录失效时，等待用户在可见窗口完成扫码，然后重新预检。不要把“窗口已打开”报告为“已经登录”。

只读抓取三个收藏夹：

```bash
node <skill-dir>/scripts/read_all_favorites.mjs --out-dir OUTPUT
```

先读取 `OUTPUT/combined-favorites.json` 的平台状态和精简岗位卡；只有用户要求分析具体岗位时才进入详情页补完整 JD，避免把整页文本或无障碍树送入模型。

## 结果解释

- `ok: true` 只证明本次成功读完该平台当前可见收藏分页，不证明岗位仍在招。
- 某个平台要求扫码或验证时，保留其他平台已成功结果并报告单个平台待处理，不把失败解释为收藏为空。
- 当前 Chrome 主链路优先用于 BOSS、实习僧和智联只读收藏；智联页面结构变化导致 Chrome 读取失败时，按 [三平台搜索与收藏](job-search-favorites-workflow.md) 的 Safari 回退执行。
- 只读同步不等于把 JD 写入 Career Copilot 数据库。用户要求归档时，再转 M9 的查重、预览、确认、提交门禁。

## 自动化边界

可以减少日常登录，但不能保证永久免登录。运行依赖 Mac 已开机、网络可用、专用 Chrome 能启动且平台登录态未过期。除非用户另外要求创建自动化，否则只在当前任务按需运行；即使建立定时任务，扫码、验证码和安全验证仍必须由用户处理。

## 猎聘只读收藏（Safari 适配器，实验性）

猎聘不在上述三平台内，走独立的 Safari 只读适配器 `scripts/liepin_favorites.py`（2026-11-30 由 Qoder 产出并经本地核验）：

```bash
python3 <skill-dir>/scripts/liepin_favorites.py
# 输出：<skill-dir>/data/liepin/favorites.json
```

- 前提：Safari 已登录猎聘且停在 `https://c.liepin.com/job/record/favorite`；通过 AppleScript `do JavaScript` 读 DOM，不读 Cookie、不点击、不提交。
- 输出的岗位链接已去掉 `securityId`、`pgRef` 等查询参数，不导出会话凭据。
- 实测 DOM（会变，脚本按模式定位而非硬编码）：收藏 tab 为 `[role=tab]` 且 id 以 `-tab-favorite` 结尾（实例号会变）；`rc-tabs-N-panel-favorite` 是空壳，真实列表在同级 `.record-list-box` 内。
- 输出 `status`：`ok_empty`（无收藏）/ `ok`（有收藏）/ `blocked`（登录或验证）/ `error`。当前账号实测 `ok_empty`。
- **局限**：有真实收藏时的岗位卡片字段选择器（title/company/salary/location）基于通用 class 模式，尚未在有数据页面校准；账号收藏后重跑，按 `debug.region_text_sample` 和 `debug.job_anchor_total` 校准。
- 猎聘只支持读取已有收藏：不能搜索、收藏、取消收藏、投递或改简历。
- 遇到扫码/验证码/安全验证即停，输出 `blocked`，不重试、不绕过。
