# AI 产品专题（ai.md）

AI 产品（对话/Agent/生成工具）在通用 PM 流程之外多出五件事：**能力边界、评测、成本延迟、安全合规、模型与 Prompt 版本治理**。
本手册给产出模板与检查清单；能算的用脚本：`pm eval`（评测/对比/门禁）、`pm cost`（成本模型）、`pm score`（`--preset ai`）。

## 一、AI 产品 PRD 多写什么

在通用 PRD 的 11 节之上，加这 7 节（模板见 `templates/prd-ai.md`）：

1. **能力边界**：能做什么（列 3–5 条典型任务）、不能做什么（明确拒答/转人工）、失败时的兜底。
2. **模型与 Prompt 策略**：候选模型（见 `templates/model-selection.md`）、系统提示词要点、few-shot、工具/函数、上下文窗口策略、版本号与变更记录。
3. **输出质量与可控性**：置信度/引用/来源展示、可编辑可重试、结构化输出约束、幻觉缓解（RAG/校验/引用）。
4. **人机协同**：哪些动作必须人工确认（支付、删除、外发）、哪些自动执行、拒绝后的反馈路径。
5. **数据与合规**：采集什么、是否用于训练、日志是否脱敏、留存期、PII 处理、提示注入/越狱防护、内容安全策略。
6. **评测方案**：评测集构成（正常/边界/对抗/多语言）、主指标（通过率/准确率/任务完成率）、维度拆分、基线、上线门禁阈值、回归机制。
7. **成本与延迟预算**：单会话 token 与成本、月度预算、TTFT P95、端到端 P95、缓存策略、限流与降级。

## 二、评测怎么定（eval）

- **评测集**：≥50 条起步，按维度标注（如 事实 / 格式 / 安全 / 边界）；覆盖正常、边界、对抗、多语言、长输入。
- **判定**：优先用规则（完全匹配/包含/JSON Schema 校验）；主观质量用人工或 LLM-as-judge 打分并抽样复核；每条给出 `pass` 或 `score + threshold`。
- **跑评测**：`pm eval run --cases cases.json --preds preds.json` → 通过率 + Wilson 95% CI + 维度通过率 + 失败样本。
- **版本对比**：`pm eval compare --cases cases.json --a predsA.json --b predsB.json` → 同批样本配对，McNemar 精确检验判断「提升是否显著」，避免看两个数就下结论。
- **回归门禁**：`pm eval gate --cases cases.json --baseline base.json --candidate cand.json --max-regress 0.02 --max-new-failures 0` → 整体通过率下降超阈、维度退化、新增失败样本（基线过候选挂）任一触发即退出码 1，可直接进 CI/钩子。

内置 AI 记分卡：`pm score <project> --input apps.json --preset ai`（12 项：任务完成度、准确性、幻觉与可信度、鲁棒性与注入防护、边界与拒答、可控性与可解释、交互易用性、响应延迟、成本效率、数据隐私与合规、评测与反馈闭环、集成与生态）。

## 三、成本与延迟怎么算（cost）

- 单次调用：`(uncachedInput × 输入单价 + cachedInput × 缓存单价 + output × 输出单价) / 1e6`
- 单会话：单次 × 每次会话调用数 × (1 + 重试率)
- 月度：单会话 × 月会话数
- 命令：`pm cost calc --model mid-class --in 900 --out 300 --calls 6 --retry 0.05 --cache 0.3 --sessions 20000`
- 对比模型：`pm cost compare --models small-class,mid-class --in 900 --out 300 --calls 6 --sessions 20000`
- 敏感性：`pm cost sensitivity ...`（会话量 ×3、输入 ×1.2、输出 ×1.5、调用 ×2、缓存 +40pp）
- 预算反推：`pm cost budget --budget 1000 --per-session 0.0126`
- 定价表在 `cost.mjs` 的 `DEFAULT_PRICING`（示例档位），真实报价用 `--pricing pricing.json` 覆盖：`{ "models": { "my-model": { "inputPerMTok": 2, "outputPerMTok": 8, "cachedInputPerMTok": 1 } } }`。

## 四、上线前的 AI 专项门禁

逐项过 `checklists/ai.md`：能力边界、评测达标、注入/安全、PII 与日志、成本与延迟、模型回滚与降级、灰度与观察。

## 五、与通用流程的衔接

- 阶段 1 洞察：用户反馈里 AI 特有痛点（答不对、太慢、贵、不敢用）单独归类。
- 阶段 3 PRD：用 `templates/prd-ai.md`，模型选型用 `templates/model-selection.md`。
- 阶段 4 评审：过 `checklists/prd-quality.md` + `checklists/ai.md`。
- 阶段 6 复盘：目标 vs 实际除了业务指标，还要看评测通过率、单会话成本、TTFT P95、用户采纳率/拒答率。
