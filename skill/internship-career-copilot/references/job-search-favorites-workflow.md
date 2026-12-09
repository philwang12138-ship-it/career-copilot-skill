# M12：三平台实习搜索与仅收藏

用于 BOSS 直聘、智联招聘、实习僧的登录态岗位搜索与收藏。2026-11-14 的选择器和实跑结果只能作为历史验证，不代表当前页面仍相同；运行时必须读取现场状态。

## 默认范围与筛选

- 默认城市为北京、杭州，目标为通往 AI 产品经理的过渡实习；用户可覆盖。
- 优先需求调研、原型/PRD、模型评测、用户研究、指标分析、反馈迭代闭环等可迁移任务。
- 届别与学历口径以 [个人背景](personal-profile.md) 中已确认的信息为准。届别限制必须同时核对毕业年份与学历口径；明确只收特定届别或只面向本科在读、与现状不符的项目排除。
- 出勤天数与实习时长如实记录；卡片和正文冲突时并列保留。除非用户明确设为硬条件，否则不据此自动排除。
- 排除纯工程/开发、纯设计、纯市场推广，以及 SQL 为硬门槛且没有 AI/产品迁移价值的纯增长策略岗。逐条记录排除理由，不为凑数降低标准。

开始前确认用户本轮目标、城市与是否仅需只读候选清单。只有收藏时长、数量等关键范围无法从本轮消息合理判断时才追问。

## 两道授权门与禁区

1. 读取 Safari Cookie 数据库前，必须获得本轮明确的登录态/Cookie 访问授权，并向用户说明只读取对应官方域名的 Cookie。
2. 点击任何收藏控件前，必须先展示本轮审核白名单，并获得用户对该白名单或明确范围的“只收藏、不投递”授权。命令行授权标志只是技术门禁，不能代替用户同意。

始终禁止：投递或申请职位、发送消息、上传/修改简历、取消收藏、创建定时任务、导出 Cookie/Storage/profile/二维码/securityId/WebSocket 地址、关闭用户普通浏览器窗口、批量杀进程。只清理本次创建的驱动或连接。

登录失效、验证码、安全验证、风控页面、按钮状态未知、身份字段不一致时立即停止并交给用户；不绕过、不持续重试。BOSS 连续两次进入安全验证即硬停。

## 快速流程

1. **预检**：先运行 `node <skill-dir>/scripts/job_search_preflight.mjs`。没有可用浏览器时只报告一条明确的启动指令，不反复尝试。
2. **发现**：默认快速模式为每个城市×关键词最多 5 份完整 JD；先用列表结构化数据筛选，再按需进入详情，不并发访问详情。只有用户要求扩大范围才增加关键词、页数或上限。
3. **审核白名单**：输出统一 manifest 并运行 `python3 <skill-dir>/scripts/validate_job_manifest.py MANIFEST`。`gap` 只能基于真实个人证据；另存排除理由。
4. **收藏基线**：在任何点击前遍历账户收藏列表，记录所有平台 ID、分页和页面签名；不能把历史页数当永久上限。
5. **幂等收藏**：每条打开详情后重新核对平台 ID、URL、岗位名、公司与已审核 JD。已收藏则跳过；仅在唯一、可见、状态明确的收藏控件上点击一次。绝不点击相邻沟通/投递按钮。
6. **双重复核**：重新加载详情确认已收藏；再遍历账户收藏列表按平台 ID 匹配。断言本轮目标全部命中、基线全部保留、分页结束可确认。两种复核都成功才标为已验证。
7. **交付**：生成 HTML 短名单与 `combined-job-search-results.json`，区分 `newly_saved_this_run`、`already_saved`、`unverified`、`failed`；写明搜索范围、排除理由和复核方式。收藏不等于招聘方确认仍在招。
8. **到此停止**：交付筛选依据和待核实项，不接投递排序。复核实习/正式岗是否与正文一致，记录发现的误判与修正；没有对照数据，不声称准确率提升。

若用户还要求把合适 JD 写入 Career Copilot 数据库，将搜索/收藏结果先转换为 M9 待归档草稿，再按数据库 `prepare_changes → 展示差异 → 用户确认 → commit_changes` 的独立门禁执行；收藏授权不等于数据库写入授权。

统一 manifest：

```json
{"platform":"boss|zhaopin|shixiseng","approved":[{
  "platform_id":"...","url":"...","expect_name":"...","expect_company":"...",
  "jd":"完整JD","priority":"A","reason":"...","gap":"...","attendance":"..."
}]}
```

单次 1–15 条。平台脚本可以兼容旧格式，但新任务只生成这一种格式。

## 清理已停止招聘的收藏（只读识别 + 人工删除）

用户说“运营/清理收藏”时，先确认本轮范围是否只指“已不招的岗位”；不要自动扩展到届别、专业、匹配度、优先级或去重分析——那不是本轮要求，且会淹没真正要清理的少数条目。用户纠正范围时以本轮明确表述为准。

- **先查已有快照，再决定是否重新抓取。** 三平台收藏常已在 `~/WorkBuddy/**/outputs/job-search-*/` 留下 JSON/MD 快照。先定位并读取这些文件；只有快照缺失、过旧或用户明确要最新状态时才重新抓取，避免重复的登录/验证码摩擦。
- **只把真正的失效标记当作“不招了”**：`停止招聘`、`已下线`、`职位关闭`、`已招满`。`已投递` 表示用户已申请、岗位未必失效；`投个简历`、`取消收藏` 是 UI 按钮文字，不是状态。把这些误判成失效会删掉正常收藏。
- **先按平台 ID/URL 去重再判定。** 实习僧收藏快照里每个岗位常跟一条只有按钮文字的碎片（无 `/intern/` 链接）；`count` 与 `items.length` 不一致就是这种重复。无岗位链接的碎片直接丢弃。
- **多份快照交叉确认。** 相隔数日的快照若对同一岗位给出相同失效标记，可信度才够；单份快照的失效标记先标“待确认”。
- **声明覆盖度上限。** 历史快照往往只抓到收藏的一部分（`allCount` 远大于 `count`）。只能交付“已知失效”清单，并明确说明可能仍有未抓到的失效收藏；要全量核对必须重新抓取。
- **绝不代用户取消收藏。** 只输出含平台、岗位、公司、失效标记和脱敏链接的清单，由用户手动删除。链接里的 `securityId` 等是登录凭据，一律移除 query 后再写入报告。

## 浏览器选择

- **默认：专用有头 Chrome + CDP。** 按 [专用浏览器与只读同步](browser-automation.md) 使用独立持久化配置；复用页面登录态，不读取 Cookie 数据库。适合三平台只读发现、现有收藏同步，以及已验证的 BOSS/实习僧收藏流程。
- **禁止无头 Chrome。** 2026-11-20 同一智联公开查询实测进入 `Security Verification`，0 条结果。
- **Safari 回退：** 仅用于智联收藏或 Chrome 不可用时。读取 Safari Cookie 前仍需本轮明确授权；不要为了统一浏览器而降低已验证收藏链路的可靠性。
- 2026-11-20 同一智联公开搜索页冷启动冒烟：有头 Chrome/CDP 约 4.4 秒，SafariDriver 约 7.6 秒，均读到 20 张卡片。数值只用于路由判断，不作为未来性能保证。

## 平台命令

### BOSS 直聘

- 在独立输出目录运行 `node <skill-dir>/scripts/boss_chrome_cdp.mjs discover --cities 北京,杭州 --queries AI产品实习 --limit 5`。结果写入当前目录。
- 搜索卡片和详情选择器须现场复核；正文长度大于 100 不能单独证明完整。BOSS 详情串行访问，不用并发换取速度。
- 收藏顺序：`node <skill-dir>/scripts/boss_favorites_workflow.mjs baseline`，离线审核生成 `boss-approved.json`，用户授权后才运行同脚本的 `save-approved --authorize-save`；复核用 `verify-only`。
- `security.html` 或访问异常立即停。页面间适当降速，避免连续高频详情访问。

### 实习僧

- 在独立输出目录运行 `node <skill-dir>/scripts/shixiseng_discover.mjs --cities 北京,杭州 --queries AI产品实习 --pages 1 --limit 5`。只读发现不依赖收藏基线文件。
- 登录与广告遮罩处理以现场 UI 为准。搜索结果 URL 仅作已知模式，必须核对城市、关键词和实际卡片。
- 详情收藏权威状态优先读取 Vue `msg.collected`（`"0"` 未收藏、`"1"` 已收藏），不要仅凭图标 class 推断。
- 收藏列表位于 `https://resume.shixiseng.com/my/collect`。SPA 可能忽略 `?page=`；必须验证现场选中页码并通过可见分页控件翻页。若附带脚本无法证明分页真实前进，应停止并先修正脚本，不能报告列表复核成功。
- 先运行 `node <skill-dir>/scripts/shixiseng_favorites_workflow.mjs baseline` 采集基线；收藏前要求 `shixiseng-approved.json`，并仅在授权后运行同脚本的 `save-approved --authorize-save`。

### 智联招聘

- **首选只读发现：** 在独立输出目录运行 `node <skill-dir>/scripts/zhaopin_chrome_discover.mjs --cities 北京,杭州 --queries "AI产品 实习" --limit 5 --out discovery.json`。脚本直接读取列表卡片中的结构化完整 JD，避免逐条详情导航；2026-11-20 已用北京查询实跑提取 2 份完整 JD。
- **专用 Chrome 收藏：** 已有用户确认过的统一白名单、专用 Chrome 登录态和本轮收藏基线时，先运行 `zhaopin_chrome_save.mjs probe-approved`；全部身份、完整 JD 与按钮状态明确后，才以同一 manifest 运行 `save-approved --authorize-save`。脚本只接受唯一可见的“收藏/已收藏”控件，逐条刷新并用账户收藏列表复核；出现任何未知状态即停止。
- **Safari 回退/收藏：** Chrome 链路不可用时，仅在用户已启用 Safari WebDriver且明确授权读取对应官方域 Cookie 后运行。不要让用户触碰被自动控制的窗口；会话中断立即停止。
- 附带 `discover_zhaopin.py`、`save_approved_zhaopin.py`、`safari_job_runner.py` 仅用 Python 标准库。发现示例：

```bash
python3 scripts/discover_zhaopin.py --out OUTPUT/discovery.json \
  --cities "北京,杭州" --queries "AI产品 实习,AI运营 实习,用户研究 实习,产品 实习" \
  --limit 7 --authorize-cookie-access
```

- 收藏只接受经统一校验的 `approved.json`；用户授权后：

```bash
python3 scripts/save_approved_zhaopin.py OUTPUT/approved.json \
  --out OUTPUT/saved.json --authorize-cookie-access --authorize-save
```

- 新城市编码从现场生成的官方搜索 URL 读取，不猜测。收藏按钮只接受明确“收藏/已收藏”状态；正文下架、未招、跳转或不可读不计成功。

## 交付字段

合并 JSON 至少包含日期、目标、城市、各平台新增数、候选数、跨平台去重说明与 `jobs`。每个岗位包含平台、平台 ID、标题、公司、城市、薪酬、URL、筛选依据（旧 manifest 的 priority 字段仅用于格式兼容，不作为投递顺序）、原文出处、差距、出勤、`save_status`、`reload_verified`、`account_favorites_list_verified`。HTML 展示同样信息并链接到原始页面。

不要把 2026-11-14 的历史战果写成本轮结果。每个成功数必须来自本次操作日志和复核文件。
