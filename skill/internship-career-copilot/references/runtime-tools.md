# 当前运行环境适配

当前默认使用对话原文与 Markdown；只有用户指定旧版数据库时，才启用下述查询与写入流程。数据库写入仍需查重、展示预览、明确确认和核验；后续兼容说明仅适用于该模式。

## 真实查询
- `search_jobs(query, category, limit)`：搜索本人岗位库，只返回 ID 与元数据；用 `get_job(job_id)` 获取完整 JD 后才分析。模糊公司名出现多条时先定位岗位，不能猜 ID。
- `search_experiences(query, evidence_status, limit)`：读取真实经历及证据状态，不擅自升级核实状态。
- `search_interviews(query, limit)`：查询真实面试场次和回忆。不能假定有独立 get_question、search_questions ；写入能力按下文工具发现结果判断；只在实际返回内容中匹配题号。工具不支持或结果截断时说明范围，不能将无结果解释为整个库为空。
以上是 Career Copilot Tools 插件中的工具短名，运行时发现完整名称后调用。工具错误要如实说明，不能伪造回执。

## 来源与边界
具体数据库查询优先于旧静态索引。当前安装可能包含 2026-11-06 的历史 JD、个人资料参考和空白真题索引；使用前检查对应文件是否存在，并始终把它们标为日期明确的静态快照，不代表数据库当前库存。需要个人资料时先查经历工具，再复用本次确认信息；工具不可用时才使用实际存在的本地参考，缺失才问。

2026-11-10 已上线独立写入通道：prepare_changes(kind, operation, data, item_id?, real_interview_confirmed?) 和 commit_changes(preview_id, user_confirmed)。支持 jobs、experiences、sessions、questions、occurrences；不支持删除、批量导入或参考回答写入。每次仍须检查本会话是否实际发现这两个工具。已发现时，先查重，再 prepare 展示旧值与新值，等待用户明确确认具体内容后 commit，以回执真实ID和记录为准；重复提交同一预览幂等，过期或并发修改需重新预览。真实面试相关实体必须确认亲历来源，先场次再真题。没有实际发现写入工具时仍输出网页字段草稿，不模拟调用。用户回报 ID 仅是反馈；有对应读取能力并比对关键字段才可独立确认。search_interviews 不保证覆盖全部真题和语义查重，覆盖不足时请用户网页补核对。

`search_jobs` 或 `prepare_changes` 超时时，不得解释为无结果或已生成预览。降低并发后逐条重试；同一条 `prepare_changes` 只有拿到 `preview_id` 才进入确认阶段。若 `prepare_changes` 返回“公司和岗位已存在：JD-xxx”，以该真实判重结果暂停新建并读取旧记录核对。连接持续超时时保留未完成清单，待服务恢复后续跑；不要绕过查重直接新建。

仅执行当前安装中实际存在且已按对应工作流校验的脚本；不存在的历史路径或 WorkBuddy 产物不得臆造。M12 附带的招聘平台脚本按 [三平台搜索与收藏](job-search-favorites-workflow.md) 使用。公司、竞品、法规及招聘现状按任务重新查证；静态参考中的外部事实和链接不直接当作现行事实。

三平台现有收藏的只读同步走 [专用浏览器与只读同步](browser-automation.md)：先运行 `career_copilot_chrome.mjs status`，必要时启动专用有头 Chrome 并让用户扫码，再运行 `read_all_favorites.mjs`。脚本失败、要求登录或触发验证时不得解释为收藏为空。该本地读取能力与 Career Copilot 数据库工具彼此独立。
