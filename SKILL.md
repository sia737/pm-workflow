---
name: pm-workflow
description: 产品经理全链路工作流（C 端 + AI 产品）：需求发现与洞察、市场竞品分析、方案设计与 PRD、评审对齐、交付推进、上线复盘与需求池维护；内置可执行工具——通用产品评分模型（多记分卡预设：通用软件/AI 产品/开发者工具/应用市场）、AI 评测统计（通过率、Wilson CI、McNemar 对比、回归门禁）、token 成本模型、AB 实验统计（样本量、显著性、SRM、护栏）、漏斗与留存队列、RICE/ICE/WSJF/Kano 需求打分、确定性周报与结构校验。用户提到写 PRD、需求分析、竞品分析、需求评审、产品规划、排期/上线、复盘、需求池、项目主页、AB 实验、漏斗/留存、评分模型、需求排序、AI 评测、prompt、模型选型、token 成本时使用。
---

# 产品经理工作流（pm-workflow · C 端 + AI 产品）

把产品经理的工作拆成六个阶段 + 横向分析工具。每个阶段有固定输入、产出物、质量门与落盘位置；阶段之间用**需求池**（`backlog.json`）和**项目主页**（`brief.md`）串联。
**能算的都交给脚本**（评分、评测、成本、实验、漏斗留存、需求打分、周报、结构校验），**能写的按模板写**（洞察、PRD、评审、复盘）；数字不手算、不估数。

## 工具（技能目录 `scripts/`，零依赖，Node ≥ 22.13）

统一入口：`node scripts/pm.mjs <命令>`（`help` 看全部）；详细参数见 [`references/cli.md`](references/cli.md)。

| 命令 | 用途 |
| --- | --- |
| `pm demo` | 在临时目录跑一遍完整链路（不写工作区），先跑这个确认环境可用 |
| `pm init <project>` | 建项目骨架 `pm/<project>/`（`--with-config` 同时生成 `pm.config.json`） |
| `pm lint` | 文档结构 + 需求池校验，写 `pm/_reports/lint.json` 与看板索引 `index.json` |
| `pm backlog <list\|add\|set\|remove\|rank>` | 需求池增删改查；`rank` 用 RICE/ICE/WSJF 排序并写回 `priority` |
| `pm report <weekly\|reminder>` | 确定性周检（停滞/超期/缺 PRD/缺 owner）与预警（里程碑/高风险/缺交付计划） |
| `pm score <project> --input <items.json> [--preset general\|ai\|devtool\|marketplace]` / `pm score presets` / `pm score demo` | 通用产品/资产评分（Q/R/F/T/S + 异常检测）；四套记分卡预设，也可在 `pm.config.json` 的 `score.checks` 自定义 |
| `pm eval <run\|compare\|gate>` | AI 评测：通过率 + Wilson 95% CI + 维度通过率；新旧版本配对 McNemar 检验；回归门禁（退化超阈退出码 1） |
| `pm cost <calc\|compare\|sensitivity\|budget>` | AI token 成本模型：单次/单会话/月度成本、缓存折扣、重试放大、多模型对比、敏感性 |
| `pm experiment <sample\|test\|srm\|evaluate>` | 样本量、两比例 z 检验 + 95% CI、SRM 卡方、护栏与综合判定 |
| `pm metrics <funnel\|retention\|compare\|segment>` | 漏斗（汇总/事件流按序）、留存队列、环比同比、分群 |
| `pm rank <items.json>` | RICE/ICE/WSJF 排序；`--sensitivity` 做工作量 ±20% 敏感性分析 |
| `node --test scripts/tests/` | 技能自带测试（106 例）；改任何脚本后必须全绿 |

规则：
1. 涉及**分数/显著性/漏斗/留存/排序**的问题，优先用脚本算，把输出作为结论依据，并在产物里写清输入数据与命令。
2. 脚本参数与阈值不要硬编码在对话里：需要改权重/门槛/阈值时写 `pm.config.json`（局部覆盖），不要改脚本。
3. 脚本改完必须跑测试；`pm demo` 必须能跑通。

## 核心原则

1. **先定位阶段再动手**：一句话映射到一个阶段（见路由表）；跨阶段按「产出被谁消费」排序，不混着写。
2. **先读上下文**：动手前读 `pm/<项目>/brief.md` 与 `pm/<项目>/backlog.json`；没有项目就用 `pm init` 建，项目名用短横线 slug。
3. **产物落盘**：写到 `pm/<项目>/` 对应子目录，不把 PRD 只留在聊天里；写完更新 `brief.md` 的 `stage`/`updated`。
4. **事实与假设分开**：没证据的写「假设」并标置信度；数据/竞品信息带来源与日期；口径、数据源必写。
5. **质量门不过不放行**：每阶段对照质量门自检；PRD 过 `checklists/prd-quality.md`，上线过 `checklists/launch.md`，数据类过 `checklists/c-end.md`，AI 功能过 `checklists/ai.md`。
6. **需求池是唯一状态源**：状态变更只改 `backlog.json`，写 `updatedAt`。
7. **交付前自检**：写完任何 `pm/` 文档后跑 `pm lint`，有 error 就补到通过。
8. **正式产物沉淀**：按运行环境把 PRD / 评审 / 复盘 / 关键洞察同步到知识库（见 `references/integration.md`）；草稿不入库。

## 阶段路由

| 用户意图 / 触发词 | 阶段 | 读取 | 模板 | 产出 |
| --- | --- | --- | --- | --- |
| 用户反馈、访谈、需求分析、机会评估、要不要做 | 1 需求发现与洞察 | `references/discovery.md` | `templates/insight.md` | `insights/YYYY-MM-DD-<slug>.md` + backlog 条目 |
| 竞品、市场、行业、对比、定价 | 2 市场与竞品分析 | `references/competitive.md` | `templates/competitor-matrix.md` | `competitors/<slug>.md` + 结论进 brief/backlog |
| 写 PRD、需求文档、方案设计、流程规则、验收标准 | 3 方案设计与 PRD | `references/prd.md` | `templates/prd.md` | `prd/v<版本>-<slug>.md` |
| 评审、挑毛病、审 PRD、对齐 | 4 评审与对齐 | `references/review.md` + `checklists/prd-quality.md` | `templates/review.md` | `reviews/YYYY-MM-DD-<slug>.md` + PRD 新版本 |
| 排期、拆分、依赖、风险、上线准备、灰度、回滚 | 5 交付推进 | `references/delivery.md` + `checklists/launch.md` | `templates/delivery-plan.md` | `delivery/plan.md`、`risks.md`、`launch-checklist.md` |
| 复盘、上线效果、数据对比、迭代计划 | 6 上线复盘与迭代 | `references/retro.md` | `templates/retro.md` | `retros/YYYY-MM-DD-<slug>.md` + backlog/brief 回写 |
| 需求池、项目主页、项目概览 | 任意（维护） | — | `templates/brief.md` | `brief.md` / `backlog.json` |
| 质量分/综合分/评分异常/新上线起步分 | 横向 | `references/scoring.md`（通用产品 + 预设记分卡） | — | `pm score` 输出回写项目文档 |
| AI 评测、通过率、新旧版本对比、回归门禁、token 成本、prompt/模型选型、AI PRD | 横向 / 阶段 3 | `references/ai.md` + `checklists/ai.md` | `templates/prd-ai.md`、`templates/model-selection.md` | `pm eval` / `pm cost` 输出 + PRD 对应章节 |
| AB 实验、显著性、样本量、SRM、护栏 | 横向 | `references/experiment.md` | `templates/experiment.md` | `insights/<实验>.md` 或 PRD 的实验节 |
| 漏斗、留存、队列、环比、分群、指标口径 | 横向 | `references/metrics.md` | — | 结论写进洞察/复盘 |
| 排优先级、RICE/ICE/WSJF/Kano | 横向 / 阶段 1 | `references/prioritization.md` | — | backlog 的 `priority` + 敏感性结论 |
| 命令参数、配置字段、数据结构 | 参考 | `references/cli.md` | — | — |
| 钩子 / 定时任务 / 看板接入 | 参考 | `references/integration.md` | — | — |

## 工作流（标准六步）

1. **读上下文**：`pm backlog list <项目>` 看需求池；读 `brief.md`。
2. **确认输入**：缺目标用户、问题、成功指标、截止时间、约束时，先向用户澄清（或列 2–3 个带推荐假设的问题让其选择）；能按默认假设推进的写清假设再推进。
3. **加载手册**：读对应 `references/<阶段>.md` 与模板；需要时读 `checklists/`。
4. **产出**：按模板填充；frontmatter 必填：`type`、`title`、`project`、`status`、`owner`、`created`、`updated`（PRD 另加 `version`）。
5. **质量门**：对照阶段质量门修；`pm lint` 清零 error；PRD 再过 `checklists/prd-quality.md`。
6. **回写**：更新 `backlog.json`（状态、`prd` 路径、`priority`、`updatedAt`）与 `brief.md`（stage、nextMilestone、updated）；正式产物入库；回复给三行：产物路径 / 结论 / 下一步。

## 落盘结构

```text
pm/
  <project-slug>/
    brief.md                    # 项目主页（背景/目标/边界/阶段/里程碑）
    backlog.json                # 需求池（唯一状态源）
    insights/YYYY-MM-DD-<slug>.md
    competitors/<slug>.md
    prd/v<版本>-<slug>.md
    reviews/YYYY-MM-DD-<slug>.md
    delivery/plan.md | risks.md | launch-checklist.md
    retros/YYYY-MM-DD-<slug>.md
    data/asset-score-input.json / asset-score-result.json
pm/_reports/                    # 自动生成：lint.json / index.json / YYYY-MM-DD-weekly|reminder.md
pm.config.json                  # 可选：局部覆盖默认配置（根目录）
```

## 产物约定

- Markdown 顶部带 frontmatter：`type`（brief / insight / competitor / prd / review / delivery-plan / retro / experiment）、`title`、`project`、`status`（draft / review / approved / done / active / archived）、`owner`、`created`、`updated`；PRD 另加 `version`。
- 待办/行动项写成勾选项：`- [ ] 行动内容 — @owner — 截止 YYYY-MM-DD`（lint 校验 owner 与截止日期；`AC-xx` 验收项豁免）。
- 决策写明：结论、依据、备选为何不选。
- 指标成组出现：`口径`（分子/分母/去重/窗口）、`数据源`、`基线`、`目标`；实验必须有主指标、护栏指标、样本量、判定规则。
- 日期统一 `YYYY-MM-DD`。

## 质量门速查

| 阶段 | 必须满足 |
| --- | --- |
| 1 洞察 | 角色 + 场景 + 证据来源；假设显式标注；优先级与「暂不做」理由 |
| 2 竞品 | 先写要回答的决策问题；来源带链接 + 日期；事实与推测分开；结论落到做什么/不做什么 |
| 3 PRD | 目标与非目标；主流程 + 异常流程；MVP；边界（空态/异常/权限/并发/限制）；埋点与指标；验收标准可测；待定项有 owner + 截止；风险/依赖/里程碑 |
| 4 评审 | 逐项过 `checklists/prd-quality.md`；每个异议与待决项有结论、owner、截止；变更进版本记录 |
| 5 交付 | 任务与验收项对应；依赖明确；风险有概率/影响/应对/owner；回滚可执行；上线检查逐项勾选 |
| 6 复盘 | 目标 vs 实际有口径与数据源；假设验证结论明确；行动项有 owner + 截止；回写 backlog/brief |
| 横向 | 脚本出数、留输入与命令；结论可复现；异常先检测再进结论 |

## 示例与测试

- `examples/reading-streak/`：最小合规项目（虚构示例），可直接复制进你的 `pm/` 跑 lint。
- `node --test scripts/tests/`：106 例单测，覆盖评分预设、eval、cost、实验、指标、RICE、config、lint 夹具、CLI、demo。

## 与用户交互

- 交付结尾三行：**产物**（路径）、**结论**（一句）、**下一步**（动作 + 是否需要用户决策）。
- 跨阶段推进时主动提示下一阶段入口。
- 不替用户拍板：优先级变动、范围裁剪、是否上线给建议与理由，由用户确认后写入。
