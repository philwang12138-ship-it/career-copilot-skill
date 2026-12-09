# Career Copilot · 对话式求职助手

这是一个对话式求职助手 Skill：读招聘原文，筛出对口岗位，分清能力要求，复盘真实面试。投不投由使用者自己决定，助手不代做投递决定，也不改写简历。

日常用法是在对话里直接问。贴一份 JD，问「哪些是硬条件，哪些只是优先？」；比较多个岗位时要求逐条引用出处；面试后贴出真实问题和自己的原回答，逐题讨论。资料沉淀用对话加 Markdown，不以网页或数据库为前提。

- 助手规则：[skill/internship-career-copilot/SKILL.md](skill/internship-career-copilot/SKILL.md)
- 项目决策：[docs/产品定位与迭代决策记录.md](docs/产品定位与迭代决策记录.md)
- 能力分级的 PRD 与评测设计：[docs/PRD-JD能力分级与评测方案.md](docs/PRD-JD能力分级与评测方案.md)

## 目录

```text
skill/internship-career-copilot/   Skill 源文件：SKILL.md 是路由，references/ 是各模块细则与资料库，
                                   scripts/ 是三平台搜索收藏与资料库校验脚本
docs/                              产品决策记录与 PRD
CHANGELOG.md                       维护记录
```

## 校验

```bash
python skill/internship-career-copilot/scripts/validate_jd_library.py
python skill/internship-career-copilot/scripts/validate_interview_bank.py
```

前者检查 JD 归档的编号唯一性与分类计数，后者检查真题库的 ID、索引与场次引用是否一致。

## 脱敏范围

这是公开版，与私有版相比做了这些处理：

- `references/personal-profile.md` 与 `references/experience-bank.md` 只保留模板与写法约束，不含任何真实个人资料。
- `references/business-jd-notes.md` 与 `jd-library/<类别>/analyses/` 下的文件只保留占位说明，不含具体公司的业务资料与个人能力结论。
- `references/interview-jargon.md` 只保留通用输出规则与跨岗位词库，针对特定公司或业务线的词库不随公开版分发。
- 验收场景里的公司名、学校与专业表述改成了通用说法。

`jd-library/` 下的 18 份 JD 原文与截图是公开招聘信息的历史快照（采集日 2026-11-06），不含个人资料，仅作为归档结构与校验脚本的示例数据。

## 使用前要做的

把 `personal-profile.md` 和 `experience-bank.md` 填成你自己的信息。这两个文件是助手判断个人事实的入口，填好之前助手只能追问，不能替你判断匹配度。填好之后，这份仓库就包含你的个人求职资料了，不要再把它公开。
