# 横向专题：需求打分与优先级排序

引擎：`scripts/rice.mjs`（RICE / ICE / WSJF / Kano + 敏感性分析）。

## 何时用哪种模型

| 模型 | 适用 | 公式 |
| --- | --- | --- |
| RICE | 有用户规模数据、需要投入产出比 | `(Reach × Impact × Confidence) / Effort` |
| ICE | 早期/信息不全、快速粗排 | `Impact × Confidence × Ease`（各 1–10） |
| WSJF | 有明确时间压力/先后依赖 | `延迟成本 / 工作量`，延迟成本 = 业务价值 + 时间关键性 + 风险降低 |
| Kano | 判断功能属性、做体验取舍 | 功能问题/反向问题 1–5 分映射：魅力/期望/必备/无差异/可疑 |

RICE 参数口径：`Reach` = 影响人数（季度内可触达用户数）；`Impact` 可写数字或量表（massive 3 / high 2 / medium 1 / low 0.5 / minimal 0.25）；`Confidence` 0–1（证据越强越接近 1）；`Effort` 人月或相对工作量（>0）。

## 流程

1. 从 `backlog.json` 取候选需求，按模型填齐字段（reach/impact/confidence/effort 等）。
2. 跑 `pm rank items.json --model RICE` 得排序。
3. 跑 `pm rank items.json --sensitivity --delta 0.2`：逐项把 Effort 调 ±20%，看每个需求的排名区间；**稳定**的排名可放心；**会变**的要在结论里写明「该需求排位依赖工时估算，需再核实」。
4. 把最终 `priority`（P0–P3）写回 `backlog.json`，并在洞察/决策记录里写清：排序结果、敏感性结论、与主观判断的差异及理由。

## 常见错误

- 只打一个总分不写依据（Reach 从哪来、Confidence 为何是 0.8）。
- 拍脑袋估 Effort，不做敏感性分析。
- 不分场景强行用 RICE（早期没用户规模数据时 Reach 意义不大）。
- 打分完不更新需求池，导致看板与结论脱节。
- 模型混用同一批需求但口径不一致（ICE 和 RICE 的 confidence 含义不同）。
