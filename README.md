# pm-workflow — 产品经理工作流工具包（C 端）

一个把「产品经理的工作方式」写成可执行工具的技能：**10 本方法与模板手册 + 13 份模板 + 4 份清单 + 零依赖工具链（统一 CLI + 20 个脚本/模块）+ 集中配置**。
所有数字类结论（评分、实验、漏斗、留存、优先级）都能由脚本复算；正文类结论（洞察、PRD、评审、复盘）有结构校验兜底。
不依赖任何特定平台账号、目录或模型，任何 Node.js ≥ 22.13 的本机目录都能跑。

## 一、这套技能解决什么问题

产品经理的日常工作有一个确定性的骨架：**定位阶段 → 读上下文 → 按手册产出 → 过质量门 → 回写与沉淀**。
散落的提示词只能给「建议」，而建议不可验证、不可复现、下次还得重来。这套技能把其中**可判定的部分做成代码**：

| 痛点 | 之前的做法 | 这里的做法 |
| --- | --- | --- |
| PRD 缺章节、缺验收、待定项没 owner | 评审会上人肉挑 | `pm lint` 出错误码 + 行号（PRD_SECTION / PRD_NO_AC / ACTION_NO_OWNER …） |
| 优先级靠感觉 | 口头争论 RICE 分数 | `pm backlog rank` 用 RICE/ICE/WSJF 打分并写回 `priority`，带敏感性分析 |
| 「评分/综合分」各算各的 | 表格里手算、口径漂移 | `product-score.mjs` 单一实现 + 可插拔记分卡 + 配置集中 + 单测钉死公式 |
| 实验结论靠拍 | 「看着差不多显著」 | `experiment.mjs` 样本量、z 检验、95% CI、SRM 卡方、护栏指标、综合判定 |
| 周报靠人写 | 每周手动抄 backlog | `pm report weekly/reminder` 确定性规则生成 Markdown |
| 口径写不清 | 「转化率提升」 | PRD lint 强制出现「口径」「数据源」；模板把指标成组（口径/数据源/基线/目标） |

## 二、架构

```mermaid
flowchart TD
  CLI["scripts/pm.mjs 统一入口<br/>init / lint / backlog / report / score / eval / cost / experiment / metrics / rank / demo"]
  CLI --> LINT["lib/lint.mjs<br/>文档结构 + 需求池校验"]
  CLI --> REP["lib/report.mjs<br/>确定性周检 / 预警"]
  CLI --> BACK["lib/backlog.mjs<br/>需求池 CRUD + 打分写回"]
  CLI --> SCORE["product-score.mjs<br/>Q/R/F/T/S 通用评分引擎（四套记分卡预设）"]
  CLI --> EVAL["eval.mjs<br/>AI 评测：通过率 / McNemar / 回归门禁"]
  CLI --> COST["cost.mjs<br/>token 成本模型"]
  CLI --> EXP["experiment.mjs<br/>A/B 实验统计"]
  CLI --> MET["metrics.mjs<br/>漏斗 / 留存 / 对比"]
  CLI --> RICE["rice.mjs<br/>RICE / ICE / WSJF / Kano"]
  LINT --> FM["lib/frontmatter.mjs<br/>YAML 子集解析与序列化"]
  LINT --> CFG["lib/config.mjs<br/>默认值 + pm.config.json + 校验"]
  REP --> CFG
  SCORE --> CFG
  BACK --> RICE
  CLI --> DEMO["lib/demo.mjs<br/>临时目录端到端演示"]
  LINT --> OUT["pm/_reports/lint.json + index.json"]
  REP --> OUT2["pm/_reports/YYYY-MM-DD-weekly|reminder.md"]
```

### 目录

```text
pm-workflow/
  SKILL.md                     # 阶段路由 + 核心原则 + 质量门（给模型看）
  README.md                    # 本文（给人看：为什么这么设计）
  references/                  # 6 本阶段手册 + 4 本横向手册（按阶段加载，省上下文）
    discovery / competitive / prd / review / delivery / retro
    scoring / experiment / metrics / prioritization
    ai.md                      # AI 产品专题（评测 / 成本 / AI PRD）
    cli.md                     # 命令行与配置参考
    integration.md             # 接入 VanorOS 环境（钩子、定时任务、看板）的配方
  templates/                   # brief / insight / competitor-matrix / prd / prd-ai / review / delivery-plan / retro / experiment / model-selection
  checklists/                  # prd-quality / launch / c-end / ai
  examples/reading-streak/     # 自包含示例项目（可直接 lint 通过）
  scripts/
    pm.mjs                     # 统一入口
    lib/                       # frontmatter / config / util / lint / report / backlog / init / score-run / cli / demo
    product-score.mjs          # 通用产品/资产评分引擎（Q/R/F/T/S + 异常检测 + 4 套记分卡预设）
    asset-score.mjs            # 兼容薄壳（re-export product-score，保留旧导出）
    eval.mjs                   # AI 评测统计（Wilson CI / McNemar / 回归门禁）
    cost.mjs                   # AI token 成本模型（单次/会话/月度/敏感性）
    experiment.mjs             # A/B 统计
    metrics.mjs                # 漏斗 / 留存 / 对比 / 分群
    rice.mjs                   # 需求打分 + 敏感性分析
    pm-lint.mjs                # 兼容薄壳（转发 pm.mjs lint）
    tests/                     # node --test 套件（106 例）
```

## 三、快速开始

```bash
# 0. 在任意空目录跑一遍完整演示（不写你的工作区）
node scripts/pm.mjs demo

# 1. 初始化项目骨架（可选生成 pm.config.json）
node scripts/pm.mjs init shop --title 示例商城 --with-config

# 2. 需求池
node scripts/pm.mjs backlog add shop --title "一键下单" --rice '{"reach":5000,"impact":"high","confidence":0.8,"effort":4}'
node scripts/pm.mjs backlog rank shop --model RICE        # 写回 priority
node scripts/pm.mjs backlog list shop

# 3. 质量门
node scripts/pm.mjs lint                                  # 结构校验 + 生成看板索引

# 4. 确定性周报 / 预警
node scripts/pm.mjs report weekly
node scripts/pm.mjs report reminder

# 5. 数据工具
node scripts/pm.mjs score presets   # 四套记分卡预设：general / ai / devtool / marketplace
node scripts/pm.mjs score demo
node scripts/pm.mjs eval demo       # AI 评测
node scripts/pm.mjs cost demo       # token 成本
node scripts/pm.mjs experiment sample --baseline 0.1 --mde 0.01
node scripts/pm.mjs experiment test --nA 2000 --cA 200 --nB 2000 --cB 240
node scripts/pm.mjs rank items.json --model RICE --sensitivity
```

完整命令：`node scripts/pm.mjs help`；配置字段：见 [`references/cli.md`](references/cli.md)。

## 四、设计决策（为什么这样做）

1. **脚本零依赖、只用 `node:` 内置模块**：技能会被复制到任意机器（Windows/macOS/Linux）和任意 Node ≥ 22.13；装依赖是一个会失败的步骤。没有依赖 = 更长的存活期。
2. **同一套公式只写一次**：`product-score.mjs` 导出 `computeQ/computeR/computeF/computeT/computeS/scoreApp/detectAnomalies`，CLI 与看板共用同一实现；参数集中在 `pm.config.json`。**记分卡可插拔**：四套预设（general 通用软件 / ai AI 产品 / devtool 开发者工具 / marketplace 应用市场）任选，或在 `score.checks` 整表自定义任意行业维度；R/F/T/S 与分档、异常逻辑不变。
3. **配置有校验**：`validateConfig` 检查权重合计 = 100、S 权重合计 = 1、分档 `min` 单调递减、正则可编译等；错误配置在加载时就失败，而不是算出错数。
4. **「三档评分」只为消除边界争议**：质量分只用 5/3/0（100%/60%/0%），不设 1、2、4 档，介于两档之间按较低档——这是可评审、可复现的前提。
5. **Lint 只做确定性校验**：不评价文档质量，只抓结构性错误（缺字段、非法枚举、坏日期、缺章节、行动项缺 owner/截止、占位符残留）。所以它可以在 `turn.end` 钩子里自动跑，0 token。
6. **报告是纯规则不是 LLM**：同样的数据永远得到同样的周报，可以在测试里断言；LLM 只用来写洞察/PRD 正文。
7. **示例数据自包含**：`examples/reading-streak/` 是虚构示例，可以直接复制进任何 `pm/` 目录通过 lint；教程不依赖任何私人项目。
8. **向后兼容**：`pm-lint.mjs` 转发 `pm.mjs lint`、`asset-score.mjs` 转发 `product-score.mjs`（保留旧导出与算例）；`pm/_reports/index.json` 字段不变，看板应用无需改动。

## 五、实测数据（可直接复跑）

| 项 | 结果 | 复现命令 |
| --- | --- | --- |
| 测试套件 | **106 通过 / 0 失败**（~0.7s） | `node --test scripts/tests/` |
| 评分模型算例 | Q=87（应用市场记分卡）、R=80（5 条 5 星）、S=87.8/70.0/55.3/61.3、新上线 67.5 | `node scripts/pm.mjs score demo` |
| 四套记分卡预设 | 每套权重合计 100：general 10 项 / ai 12 项 / devtool 9 项 / marketplace 13 项 | `node scripts/pm.mjs score presets` |
| 样本量（基线 10% → +1pp，α=.05，效能 .8） | 每组 **14,751** 人 | `node scripts/pm.mjs experiment sample --baseline 0.1 --mde 0.01` |
| z 检验（10%→12%，各 2000） | z=2.021，p=0.0432，显著；95% CI 不含 0 | `node scripts/pm.mjs experiment test --nA 2000 --cA 200 --nB 2000 --cB 240` |
| SRM（1000 vs 1300） | χ²=39.13，p<0.001，未通过 | `node scripts/pm.mjs experiment srm --observed 1000,1300` |
| AI 评测 | 通过率 + Wilson CI + 维度通过率；McNemar 配对检验；回归门禁（退化/维度下降/新增失败） | `node scripts/pm.mjs eval run --cases cases.json --preds preds.json` |
| token 成本 | 单次/单会话/月度、缓存折扣、重试放大、多模型对比、敏感性 | `node scripts/pm.mjs cost calc --model mid-class --in 900 --out 300 --calls 6 --sessions 20000` |
| demo 端到端 | lint 0 error/0 warning；周检 5 条异常；评分 92 推荐 / 67.5 新上线；RICE P0/P1 | `node scripts/pm.mjs demo` |

**已知的文档勘误**：原方案算例 `S=55.25`（Q62/R55/F15/T60）按四舍五入应为 **55.3**（原表写作 55.2）；引擎与测试按 55.3，并在测试注释注明。

## 六、边界与不做的事

- **不调模型**：脚本全部是确定性算法。需要写洞察、PRD、评审结论时，模型按 `SKILL.md` 加载对应 `references/` 再写文档，再接 `pm lint`。
- **不替代判断**：打分模型给的是「按规则算出来的分」，最终是否上线/是否立项仍由人决定；脚本给建议与理由，不替人拍板。
- **校验是结构性的**：`pm lint` 不能判断一段 PRD 写得「好不好」，只能判断「要素齐不齐、能不能测」。内容质量靠评审清单（`checklists/prd-quality.md`）。
- **评分模型的边界**：覆盖公式与规则（权重、衰减、平滑、阈值、异常检测），不包含服务端存储、反作弊系统与前端展示。
- **示例为虚构**：`examples/reading-streak/` 与 `pm demo` 的数据都是虚构示例，用于演示结构，不代表任何真实业务数据。
- **平台适配另配**：钩子、定时任务、看板应用属于具体运行环境的接入，写在 [`references/integration.md`](references/integration.md)，技能本体不硬编码这些配置。

## 七、配置（`pm.config.json` 全部字段）

```json
{
  "schemaVersion": 1,
  "root": "pm",
  "docs": {
    "requiredFrontmatter": ["type","title","project","status","owner","created","updated"],
    "statuses": ["draft","review","approved","done","active","archived"],
    "experimentStatuses": ["draft","running","inconclusive","shipped","rolled-back","archived","done"],
    "prdSections": ["背景与目标","用户故事","流程","需求清单","规则与边界","验收标准","风险"],
    "types": { "insights": "insight", "competitors": "competitor", "prd": "prd", "reviews": "review", "retros": "retro", "delivery": "delivery-plan" },
    "allowInsightTypes": ["insight","experiment"],
    "placeholderPattern": "\\{\\{[^}]*\\}\\}"
  },
  "backlog": {
    "statuses": ["待评估","已立项","PRD中","评审中","开发中","已上线","搁置"],
    "priorities": ["P0","P1","P2","P3"],
    "requiredFields": ["id","title","source","persona","problem","value","priority","status","owner","createdAt","updatedAt"],
    "valueFields": ["user","business","cost","confidence"],
    "idPattern": "^REQ-\\d{3,}$",
    "needsPrdStatuses": ["评审中","开发中","已上线"],
    "shelfStatus": "搁置"
  },
  "report": { "staleDays": 14, "dueSoonDays": 7, "milestoneSoonDays": 3 },
  "score": {
    "preset": "general",
    "checks": null,
    "R": { "halfLifeDays": 90, "C": 10, "priorM": 3.8, "minValid": 5, "fallback": 70 },
    "F": { "windowDays": 90, "perShare": 2, "max": 100 },
    "T": { "halfLifeDays": 90 },
    "S": { "weights": { "Q": 0.5, "R": 0.25, "F": 0.1, "T": 0.15 } },
    "tiers": [ { "min": 85, "status": "推荐", "label": "…" }, { "min": 70, "status": "正常", "label": "…" }, { "min": 55, "status": "观察", "label": "…" }, { "min": null, "status": "下架建议", "label": "…" } ],
    "anomalies": { "sameAccount24h": 10, "sameDevice24h": 20, "sameHourWindow": 5, "identicalComments": 3, "appAnomalous24h": 10, "delayHours": 24 }
  }
}
```

只需在项目根放一个**局部覆盖**的 `pm.config.json`（未写的键取默认值）。`score.preset` 选领域记分卡（`general` / `ai` / `devtool` / `marketplace`，默认 `general`）；`score.checks` 为 `null` 时按 preset 解析，写数组则整表自定义。`score.tiers` 从高到低写，最低档的 `min` 写 `null` 表示 `-Infinity`。
命令行加 `--config <file>` 或环境变量 `PM_CONFIG` 可指定其他配置文件。

### 换一套记分卡（任意行业）

`score.checks` 整表替换成你自己的检查项即可（每项 `{ id, name, group?, groupLabel?, weight }`，权重合计必须 100）：

```json
{
  "score": {
    "checks": [
      { "id": "content", "name": "内容质量", "group": "CN", "groupLabel": "内容", "weight": 40 },
      { "id": "service", "name": "服务态度", "group": "SV", "groupLabel": "服务", "weight": 30 },
      { "id": "timeliness", "name": "发货时效", "group": "SV", "groupLabel": "服务", "weight": 30 }
    ]
  }
}
```

给资产打分时 `checks` 的键就用这些 `id`：`{"checks":{"content":5,"service":3,"timeliness":0}}` → `Q = 40×1 + 30×0.6 + 30×0 = 58`。
R/F/T/S、分档、异常阈值仍是同一套引擎，无需改代码。`score.preset` 四选一或 `score.checks` 整表自定义；`asset-score.mjs`（旧入口）的 `weight` / `old weights object` 仍兼容。

## 八、复现与验证

```bash
node --test scripts/tests/          # 106 条测试
node scripts/pm.mjs demo            # 自包含端到端
node scripts/pm.mjs lint            # 工作区内校验
```

## 九、跨平台使用

技能只依赖 **Node.js ≥ 22.13**（零 npm 依赖）。详见 [`references/platforms.md`](references/platforms.md)，摘要：

| 平台 | 放置位置 | 说明 |
| --- | --- | --- |
| VanorOS | `~/.vanor/.../skills/pm-workflow/` | 放进去即自动发现；钩子/定时任务/看板接法见 `references/integration.md` |
| Claude Code | `~/.claude/skills/pm-workflow/` 或项目 `.claude/skills/` | 按 `SKILL.md` 的 name+description 识别 |
| Codex CLI | `~/.codex/skills/pm-workflow/` | 与 Claude 目录不共用，各装一份 |
| Cursor / Windsurf / Copilot | 项目内 `pm-workflow/` + 规则文件加一行「先读 `pm-workflow/SKILL.md`」 | Cursor 新版可用 `.cursor/skills/<name>/SKILL.md` |
| Web 对话（无本地执行） | 把 `SKILL.md` 贴进系统提示词/项目指令 | 纯文档能力可用；脚本需平台有 Node 执行环境 |

通用接入：`node scripts/pm.mjs demo` 自检 → 在项目根 `node <技能目录>/scripts/pm.mjs init <project> --with-config` → 把 `SKILL.md` 交给模型。
自动化用平台自己的调度/CI 替代即可：`pm lint`、`pm eval gate`（失败退出码 1）、`pm report weekly|reminder`。

### 从 GitHub 安装

```bash
git clone https://github.com/<you>/pm-workflow.git
cd pm-workflow
node scripts/pm.mjs demo          # 自检
node --test scripts/tests/        # 106 条测试
npm i -g .                        # 可选：安装 `pm` 命令
```
