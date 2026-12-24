# 命令行与配置参考（cli.md）

统一入口：`node scripts/pm.mjs <命令> [子命令] [参数]`。
通用参数：`--root <dir>`（默认当前目录）、`--config <file>`（或环境变量 `PM_CONFIG`）、`--json`、`--help`。

## 命令一览

| 命令 | 作用 | 示例 |
| --- | --- | --- |
| `init <project>` | 建项目骨架（brief.md、backlog.json、各子目录） | `pm init shop --title 示例商城 --with-config` |
| `lint` | 文档结构 + 需求池校验，写 `lint.json` 与 `index.json` | `pm lint --project shop --json` |
| `backlog list <project>` | 列出需求 | `pm backlog list shop` |
| `backlog add <project>` | 新增需求（自动分配 REQ-xxx） | `pm backlog add shop --title 一键下单 --rice '{"reach":5000,"impact":"high","confidence":0.8,"effort":4}'` |
| `backlog set <project>` | 改单条（status/priority/owner/prd/reason/...） | `pm backlog set shop --id REQ-001 --status 评审中` |
| `backlog remove <project>` | 删除单条 | `pm backlog remove shop --id REQ-003` |
| `backlog rank <project>` | 按模型排序并写回 priority（搁置/已上线跳过） | `pm backlog rank shop --model RICE` |
| `report weekly` | 确定性需求池周检 → `pm/_reports/YYYY-MM-DD-weekly.md` | `pm report weekly --today 2026-06-15 --print` |
| `report reminder` | 确定性里程碑与风险预警 → `YYYY-MM-DD-reminder.md` | `pm report reminder` |
| `score presets` | 列出四套记分卡预设（general / ai / devtool / marketplace） | `pm score presets` |
| `score <project>` | 用配置给产品/资产打分 → `pm/<project>/data/asset-score-result.json`；--preset 临时换记分卡 | `pm score shop --input items.json --preset ai` |
| `score demo` | 打印评分模型文档算例 | `pm score demo` |
| `eval run` | AI 评测：通过率 + Wilson 95% CI + 维度通过率 + 失败样本 | `pm eval run --cases c.json --preds p.json` |
| `eval compare` | 新旧版本配对对比（McNemar 精确检验） | `pm eval compare --cases c.json --a a.json --b b.json` |
| `eval gate` | 回归门禁（整体通过率下降 / 维度退化 / 新增失败 → 退出码 1） | `pm eval gate --cases c.json --baseline base.json --candidate cand.json --max-regress 0.02` |
| `cost calc` | token 成本：单次 / 单会话 / 月度 | `pm cost calc --model mid-class --in 900 --out 300 --calls 6 --sessions 20000 --cache 0.3 --retry 0.05` |
| `cost compare` | 多模型同用量成本对比 | `pm cost compare --models small-class,mid-class,large-class --in 900 --out 300 --calls 6 --sessions 20000` |
| `cost sensitivity` | 成本敏感性（会话量 / token / 调用数 / 缓存） | `pm cost sensitivity --model mid-class --in 900 --out 300 --calls 6 --sessions 20000` |
| `cost budget` | 给定月度预算反推可支撑会话数 | `pm cost budget --budget 1000 --per-session 0.0126` |
| `experiment sample` | 样本量估算 | `--baseline 0.1 --mde 0.01 --alpha 0.05 --power 0.8` |
| `experiment test` | 两比例 z 检验 + 95% CI | `--nA 2000 --cA 200 --nB 2000 --cB 240` |
| `experiment srm` | 分流比卡方检查 | `--observed 1000,1020 --expected 50,50` |
| `experiment evaluate` | 综合判定（SRM → 样本量 → 护栏 → 主指标） | `--nA 5000 --cA 500 --nB 5000 --cB 600 --observed 5000,5000` |
| `metrics funnel <file>` | 漏斗（汇总数组或事件流 + `--steps a,b,c`） | `pm metrics funnel events.json --steps view,cart,pay` |
| `metrics retention <file>` | 留存队列（`--days 1,7,30`） | `pm metrics retention users.json` |
| `metrics compare` | 环比/同比（`--yoy` 为同比） | `--current 4200 --previous 3500` |
| `metrics segment <file>` | 分群对比（`--key --metric`） | `pm metrics segment rows.json --key seg --metric v` |
| `rank <items.json>` | RICE/ICE/WSJF 排序；`--sensitivity` 做 Effort ±delta 扰动 | `pm rank items.json --model RICE --sensitivity` |
| `kano` | Kano 分类（`--functional --dysfunctional` 1–5） | `pm kano --functional 5 --dysfunctional 1` |
| `demo` | 在临时目录跑完整链路（不碰工作区） | `pm demo --json` |

> `pm-lint.mjs` 是兼容薄壳：`node scripts/pm-lint.mjs --root . --project x` 等价于 `node scripts/pm.mjs lint --root . --project x`。

## 数据结构

### 需求池 `pm/<project>/backlog.json`

```json
{
  "project": "shop",
  "updatedAt": "2026-06-15",
  "items": [{
    "id": "REQ-001", "title": "…", "source": "用户反馈|用户数据|竞品|内部", "persona": "…", "problem": "…",
    "evidence": [{ "summary": "…", "source": "…" }],
    "value": { "user": 1, "business": 1, "cost": 1, "confidence": 1 },
    "priority": "P0|P1|P2|P3", "status": "待评估|已立项|PRD中|评审中|开发中|已上线|搁置",
    "owner": "@x", "prd": "pm/shop/prd/v0.1-x.md", "reason": "搁置时必填",
    "rice": { "reach": 5000, "impact": "high", "confidence": 0.8, "effort": 4 },
    "createdAt": "YYYY-MM-DD", "updatedAt": "YYYY-MM-DD"
  }]
}
```

- `rice` 是可选的打分输入（RICE 字段；ICE 用 `impact/confidence/ease`，WSJF 用 `businessValue/timeCriticality/riskReduction/jobSize`）。
- `backlog rank` 按名次写回 `priority`：第 1 名 P0，2–3 名 P1，4–6 名 P2，其余 P3（可用 `quota` 调整）；`搁置` 与 `已上线` 条目不参与。
- `status` 到 `评审中/开发中/已上线` 但 `prd` 为空 → lint 警告 `ITEM_PRD_EMPTY`。

### 实验输入（metrics / rank 的 JSON）

- `metrics funnel` 汇总：`[{ "step": "进入", "count": 1000 }, …]`；事件流：`[{ "uid":"u1","step":"view","ts":1 }, …]`（配 `--steps`，按用户时间顺序推进，不回退）。
- `metrics retention`：`[{ "uid":"u1","cohort":"2026-06-01","active":["2026-06-02"] }]`。
- `metrics segment`：`[{ "seg":"新用户","v":1 }]`（任意行数组 + `--key`/`--metric`）。
- `rank`：`[{ "id":"REQ-001","reach":5000,"impact":"high","confidence":0.8,"effort":4 }]`。

### 评分输入 `pm/<project>/data/asset-score-input.json`

```json
{ "generatedAt": "2026-06-15", "note": "…", "apps": [{
  "id": "a1", "name": "应用名", "category": "效率",
  "checks": { "M1": 5, "M2": 3, "M3": 5, "M4": 5, "V1": 5, "V2": 3, "V3": 5, "A1": 5, "A2": 5, "A3": 5, "C1": 5, "C2": 5, "C3": 0 },
  "ratings": [{ "score": 5, "daysAgo": 10, "accountId": "u1", "text": "…" }],
  "shares": 40, "lastUpdatedDays": 6
}] }
```
`{"id":"n","name":"新应用","isNew":true}` 走「新上线起步分」（67.5）。

## 配置文件 `pm.config.json`

见 README「七、配置」全量字段。要点：

- 只写想覆盖的键；`score.preset` 选预设（general / ai / devtool / marketplace，默认 general）；`score.checks` 为 `null` 时按 preset 解析，写数组则整表自定义（每项 `{ id, name, group?, groupLabel?, weight }`，权重合计必须为 100、id 不得重复、name 不得为空）；`score.S.weights` 合计 1。旧式 `score.weights` 仍兼容（自动作用到 marketplace 记分卡）。
- `score.tiers` 从高到低写，最低档 `min: null`。
- 配置校验失败会直接报错并列出每一处问题（不静默用默认值），例如：
  `配置校验失败（…/pm.config.json）：score.checks 权重合计必须为 100（当前 80）`
- 可用 `pm init --print-config` 打印一份默认配置。

## 退出码

| 码 | 含义 |
| --- | --- |
| 0 | 成功（lint：无 error，可有 warning） |
| 1 | lint 有 error；或参数/配置错误；或预期内错误（缺目录/缺项目/缺需求） |
| 2 | 保留（旧 pm-lint 的参数错误码；新版统一走 1 并打印原因） |

## 输出约定

- `--json` 只输出结构化 JSON（不混日志），便于被脚本/看板消费。
- `lint` 不带 `--json` 时输出 `pm-lint · projects=… files=… errors=… warnings=…` + 逐条 `[ERROR|WARN ] file:line  CODE  message`。
- `report` 用 `--print` 直接把 Markdown 打到 stdout；不加则只写文件并打印摘要。
- `eval gate` 未通过时退出码 1（可直接用于 CI / 事件钩子）。

## AI 评测与成本数据格式

### eval 输入

```json
// cases.json
[{ "id": "c1", "input": "…", "expected": "A", "dimensions": ["事实", "格式"], "threshold": 0.8 }]
// preds.json（每个被评版本一份）
[{ "id": "c1", "output": "A", "pass": true, "score": 0.9, "dimensions": { "事实": true, "格式": false } }]
```

- `pass` 布尔优先；否则有 `score` + case 的 `threshold` 按阈值判；否则按 `output` 与 `expected` 完全匹配。
- `dimensions` 可写在 case（默认该条是否通过）或 pred（逐维给定）。
- `eval compare` 用共同 id 配对：`aOnly` = A 过 B 挂，`bOnly` = A 挂 B 过；McNemar 精确检验 p；返回 `verdict`。
- `eval gate`：`--max-regress`（整体通过率允许下降，默认 0.02）；`--max-dim-regress`（维度允许下降，默认同 max-regress）；`--max-new-failures`（允许的新增失败样本数，默认 0）。

### cost 定价

默认内置三档示例定价（`small-class` / `mid-class` / `large-class`，美元/百万 token）。真实报价用 `--pricing pricing.json` 覆盖：

```json
{ "models": { "my-model": { "inputPerMTok": 2, "outputPerMTok": 8, "cachedInputPerMTok": 1 } } }
```

成本公式：`cachedInput = input × cacheHitRate`；`inputCost = (uncachedInput × 输入单价 + cachedInput × 缓存单价)/1e6`；`outputCost = output × 输出单价 / 1e6`；单会话 = 单次 × 调用数 × (1 + 重试率)；月度 = 单会话 × 会话数。
