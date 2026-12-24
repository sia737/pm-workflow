// lib/demo.mjs — 自包含演示：在临时目录里建一个最小可用 PM 项目，跑完整条工具链。
// 不依赖任何外部数据或本机环境；每次运行结果确定（除时间戳外）。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { stringifyFrontmatter } from './frontmatter.mjs';
import { initProject } from './init.mjs';
import { runLint } from './lint.mjs';
import { writeReport } from './report.mjs';
import { scoreProject } from './score-run.mjs';
import { rankBacklog } from './backlog.mjs';
import { sampleSize, twoProportionTest, srmCheck, evaluateExperiment } from '../experiment.mjs';
import { funnel, retention, periodCompare } from '../metrics.mjs';
import { rank as riceRank, riceSensitivity } from '../rice.mjs';
import { writeJson, writeTextAtomic, dateStr } from './util.mjs';

export const DEMO_TODAY = '2026-06-15';

/**
 * 在 rootDir 下建立演示项目并返回结果摘要。
 * @param {{ rootDir: string, config: any, today?: string, quiet?: boolean }} opts
 */
export function buildDemo({ rootDir, config, today = DEMO_TODAY }) {
  const proj = 'demo-product';
  const owner = '@you';
  const { config: cfg, dir } = { config, dir: initProject({ root: rootDir, config, project: proj, title: '演示产品', owner, stage: 'PRD', today }) };
  const projDir = path.join(rootDir, (config.root || 'pm'), proj);

  writeTextAtomic(path.join(projDir, 'prd', 'v0.1-onboarding.md'), stringifyFrontmatter({
    type: 'prd', title: 'PRD · 新用户引导', project: proj, status: 'review', version: '0.1',
    owner, created: today, updated: today,
  }, `# PRD · 新用户引导 v0.1

## 1. 背景与目标

- 背景：新用户首次打开后不知道下一步做什么。
- 成功指标：次日留存提升。口径 = D1 回访 UV / 首日新增 UV（uid 去重，自然日）；数据源 = 埋点 \`app_open\`；基线 35%；目标 42%。

## 2. 用户故事

| 编号 | 角色 | 诉求 | 价值 |
| --- | --- | --- | --- |
| US-01 | 新用户 | 三步内完成首次配置 | 降低流失 |

## 3. 流程

主流程：进入 → 引导页 → 完成配置 → 首屏。

## 4. 需求清单

| 编号 | 需求 | 优先级 | 说明 |
| --- | --- | --- | --- |
| R-01 | 首次进入展示三步引导 | P0 | 可跳过 |
| R-02 | 引导进度可恢复 | P1 | 中途退出再回来接着走 |

## 5. 规则与边界

- 空态：无历史数据时展示引导
- 异常：配置保存失败可重试
- 权限：仅本人可操作

## 6. 交互与接口说明

引导浮层 3 步，底部「跳过」常驻。

## 7. 埋点与指标

| 事件 | 触发时机 | 字段 | 对应指标 |
| --- | --- | --- | --- |
| app_open | 打开应用 | uid | D1 留存 |
| guide_done | 完成引导 | uid, step | 引导完成率 |

## 8. 验收标准

- [ ] AC-01：给定新用户，当首次进入，则展示三步引导（对应 R-01）
- [ ] AC-02：给定中途退出，当再次进入，则从上次步骤继续（对应 R-02）

## 9. 风险、依赖与里程碑

| 类型 | 内容 | 负责人 | 状态/日期 |
| --- | --- | --- | --- |
| 依赖 | 埋点上报 | ${owner} | 待确认 |

## 10. 待定项

- [ ] 引导是否可按渠道差异化 — ${owner} — 截止 2026-06-20

## 11. 版本记录

| 版本 | 日期 | 变更 | 作者 |
| --- | --- | --- | --- |
| 0.1 | ${today} | 初稿 | ${owner} |
`));

  writeTextAtomic(path.join(projDir, 'insights', `${today}-experiment-guide.md`), stringifyFrontmatter({
    type: 'experiment', title: '实验 · 三步引导提升 D1 留存', project: proj, status: 'shipped',
    owner, created: today, updated: today,
  }, `# 实验 · 三步引导提升 D1 留存

## 假设

如果给新用户展示三步引导，则 D1 留存会提升 5pp，因为降低首次配置成本。

## 指标

| 类型 | 指标 | 口径 | 基线 | 目标 | 数据源 |
| --- | --- | --- | --- | --- | --- |
| 主指标 | D1 留存 | D1 回访 UV / 首日新增 UV | 35% | 40% | app_open |
| 护栏 | 崩溃率 | 崩溃 UV / 启动 UV | 0.5% | ±0.2pp | crash |

## 样本量与设计检查

- 每组样本量：约 1.5 万（基线 0.35，MDE +0.05）。
- 只设一个主指标；护栏已定义容差。

## 结果

- 对照组 18,204 人 / 6,371 留存；实验组 18,110 人 / 7,244 留存。
- p = 2.0e-20，相对提升 12.7%，95% CI 不含 0。

## 结论

- 判定：建议上线；护栏未触发。
- [ ] 全量发布并观察一周 — ${owner} — 截止 2026-06-22
`));

  writeJson(path.join(projDir, 'backlog.json'), {
    project: proj,
    updatedAt: today,
    items: [
      {
        id: 'REQ-001', title: '新用户三步引导', source: '数据分析', persona: '首次打开的新用户',
        problem: '不知道下一步做什么，次日不回来',
        evidence: [{ summary: 'D1 留存 35%，低于目标 42%', source: '埋点看板 2026-06-01' }],
        value: { user: 5, business: 4, cost: 3, confidence: 4 },
        priority: 'P0', status: 'PRD中', owner, prd: 'pm/demo-product/prd/v0.1-onboarding.md',
        rice: { reach: 20000, impact: 'high', confidence: 0.8, effort: 4 },
        createdAt: today, updatedAt: today,
      },
      {
        id: 'REQ-002', title: '引导进度可恢复', source: '用户反馈', persona: '首次打开的新用户',
        problem: '中途退出后要从头再来',
        evidence: [{ summary: '3 位用户提到退出后重来很烦', source: '访谈 2026-06-02' }],
        value: { user: 3, business: 2, cost: 3, confidence: 2 },
        priority: 'P2', status: '待评估', owner, prd: '',
        rice: { reach: 6000, impact: 'medium', confidence: 0.5, effort: 3 },
        createdAt: today, updatedAt: '2026-05-01',
      },
      {
        id: 'REQ-003', title: '按渠道差异化引导', source: '内部', persona: '渠道新用户',
        problem: '不同渠道用户任务不同',
        evidence: [{ summary: '渠道来源差异明显（待核实）', source: '内部讨论' }],
        value: { user: 2, business: 2, cost: 5, confidence: 1 },
        priority: 'P3', status: '搁置', reason: '成本高、证据不足，等主引导跑通后再评估', owner,
        prd: '', rice: { reach: 3000, impact: 'low', confidence: 0.3, effort: 8 },
        createdAt: today, updatedAt: today,
      },
    ],
  });

  writeTextAtomic(path.join(projDir, 'reviews', `${today}-review.md`), stringifyFrontmatter({
    type: 'review', title: '评审纪要 · 新用户引导', project: proj, status: 'done', owner, created: today, updated: today,
  }, `# 评审纪要 · 新用户引导（${today}）

## 评审对象

- PRD：\`pm/${proj}/prd/v0.1-onboarding.md\` v0.1
- 评审结论：修改后通过

## 异议与决策

| 编号 | 问题 | 提出人 | 结论 | 理由 | 负责人 | 截止 |
| --- | --- | --- | --- | --- | --- | --- |
| D-01 | 引导能否跳过 | @design | 采纳：可跳过 | 不阻塞老用户 | ${owner} | 2026-06-20 |

## 行动项

- [ ] 补埋点字段说明 — ${owner} — 截止 2026-06-20
- [x] 已评审的 PRD 更新版本记录 — ${owner} — 截止 2026-06-15
`));

  writeTextAtomic(path.join(projDir, 'delivery', 'plan.md'), stringifyFrontmatter({
    type: 'delivery-plan', title: '交付计划 · 新用户引导', project: proj, status: 'active', owner, created: today, updated: today,
  }, `# 交付计划 · 新用户引导

## 里程碑

| 里程碑 | 日期 | 负责人 | 状态 |
| --- | --- | --- | --- |
| 提测 | 2026-06-18 | ${owner} | 未开始 |
| 上线 | 2026-06-22 | ${owner} | 未开始 |

## 风险

见 \`risks.md\`。
`));

  writeTextAtomic(path.join(projDir, 'delivery', 'risks.md'), stringifyFrontmatter({
    type: 'delivery-plan', title: '风险登记 · 新用户引导', project: proj, status: 'active', owner, created: today, updated: today,
  }, `# 风险登记

| 编号 | 风险 | 概率 | 影响 | 应对措施 | 负责人 | 状态 |
| --- | --- | --- | --- | --- | --- | --- |
| R-01 | 埋点未上线导致无法评估 | 高 | 中 | 与数据侧确认埋点字段并排期 | ${owner} | 进行中 |
| R-02 | 引导弹层遮挡首屏 | 中 | 低 | 可跳过 + 只展示一次 | ${owner} | 已缓解 |
`));

  writeJson(path.join(projDir, 'data', 'asset-score-input.json'), {
    note: 'demo（通用软件产品记分卡）',
    generatedAt: today,
    apps: [
      {
        id: 'demo-mature', name: '演示 · 成熟产品', category: '效率',
        checks: { value: 5, ux: 5, feature: 5, onboarding: 5, perf: 5, reliability: 5, security: 5, compat: 5, maintenance: 5, docs: 3 },
        ratings: Array.from({ length: 10 }, () => ({ score: 5, daysAgo: 10 })),
        shares: 40, lastUpdatedDays: 6,
      },
      { id: 'demo-new', name: '演示 · 新上线', category: '效率', isNew: true },
    ],
  });

  // 跑工具链
  const lint = runLint({ root: rootDir, config: cfg, write: true });
  const weekly = writeReport({ root: rootDir, config: cfg, kind: 'weekly', today });
  const reminder = writeReport({ root: rootDir, config: cfg, kind: 'reminder', today });
  const score = scoreProject({ root: rootDir, config: cfg, project: proj, inputPath: path.join('pm', proj, 'data', 'asset-score-input.json'), today });
  const ranked = rankBacklog({ root: rootDir, config: cfg, project: proj, model: 'RICE', write: true, today });

  const stats = {
    sample: sampleSize({ baseline: 0.35, mde: 0.05 }),
    test: twoProportionTest({ nA: 18204, cA: 6371, nB: 18110, cB: 7244 }),
    srm: srmCheck({ observed: [18204, 18110], expected: [0.5, 0.5] }),
    decision: evaluateExperiment({ control: { n: 18204, conv: 6371 }, treatment: { n: 18110, conv: 7244 }, srm: { observed: [18204, 18110] } }).decision,
    funnel: funnel([{ step: '进入', count: 10000 }, { step: '完成引导', count: 4200 }, { step: '次日回访', count: 2100 }]),
    retention: retention([{ uid: 'u1', cohort: '2026-06-01', active: ['2026-06-02'] }, { uid: 'u2', cohort: '2026-06-01', active: [] }], [1]),
    compare: periodCompare({ current: 4200, previous: 3500 }),
    rice: riceRank([{ id: 'REQ-001', reach: 20000, impact: 'high', confidence: 0.8, effort: 4 }], 'RICE'),
    sensitivity: riceSensitivity([
      { id: 'a', reach: 1000, impact: 'high', confidence: 0.8, effort: 2 },
      { id: 'b', reach: 1000, impact: 'high', confidence: 0.8, effort: 2.1 },
    ]),
  };

  return { proj, dir, lint, weekly, reminder, score: score.result, ranked, stats };
}

/** 在系统临时目录跑 demo（不污染工作区），返回摘要并清理 */
export function runDemo({ config, today = DEMO_TODAY }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-demo-'));
  try {
    const res = buildDemo({ rootDir: dir, config, today });
    return { ...res, tempDir: dir };
  } finally {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}

export { dateStr };
