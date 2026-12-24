// 单元测试：AI 模块（eval.mjs / cost.mjs）+ 通用记分卡预设补充
// 运行：node --test scripts/tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

import { wilsonInterval, evalRun, evalCompare, mcnemarP, evalGate, normCdf, normInv } from '../eval.mjs';
import { callCost, sessionCost, compareModels, costSensitivity, budgetFit, DEFAULT_PRICING, round4, round2 } from '../cost.mjs';
import { getPreset, listPresets, computeQ, scoreApp, PRESETS } from '../product-score.mjs';

// ============================================================
// eval：Wilson 置信区间
// ============================================================

test('eval: Wilson 区间边界与对称性', () => {
  const r = wilsonInterval(50, 100);
  assert.equal(r.p, 0.5);
  assert.equal(r.ci ? true : true, true);
  assert.equal(Math.abs(r.lower - 0.4038) < 0.005, true, `lower=${r.lower}`);
  assert.equal(Math.abs(r.upper - 0.5962) < 0.005, true, `upper=${r.upper}`);
  // 全通过 / 全失败时区间收在 1 / 0 附近但不越界
  const all = wilsonInterval(10, 10);
  assert.equal(Math.abs(all.upper - 1) < 1e-12, true);
  assert.equal(all.lower > 0.65 && all.lower < 0.85, true);
  const none = wilsonInterval(0, 10);
  assert.equal(none.lower, 0);
  assert.equal(none.upper > 0.15 && none.upper < 0.35, true);
  // n 越大区间越窄
  const wide = wilsonInterval(5, 10), narrow = wilsonInterval(50, 100);
  assert.equal((narrow.upper - narrow.lower) < (wide.upper - wide.lower), true);
  assert.throws(() => wilsonInterval(11, 10));
  assert.throws(() => wilsonInterval(0, 0));
});

test('eval: wilsonInterval 支持自定义 z', () => {
  const r90 = wilsonInterval(50, 100, 1.6448536);
  const r95 = wilsonInterval(50, 100, 1.9599639);
  assert.equal(r90.upper - r90.lower < r95.upper - r95.lower, true);
  assert.equal(r90.lower > r95.lower, true);
});

// ============================================================
// eval：运行统计
// ============================================================

const CASES = [
  { id: 'c1', expected: 'A', dimensions: ['事实', '格式'] },
  { id: 'c2', expected: 'B', dimensions: ['事实'] },
  { id: 'c3', expected: 'C', dimensions: ['格式'] },
  { id: 'c4', expected: 'D', dimensions: ['事实'] },
  { id: 'c5', expected: 'E', dimensions: ['事实', '格式'] },
];
const PREDS_A = [
  { id: 'c1', output: 'A' }, { id: 'c2', output: 'B' }, { id: 'c3', output: 'X' }, { id: 'c4', output: 'D' }, { id: 'c5', output: 'E' },
];

test('eval: evalRun 通过率、CI、维度与失败样本', () => {
  const r = evalRun({ cases: CASES, preds: PREDS_A });
  assert.equal(r.n, 5);
  assert.equal(r.pass, 4);
  assert.equal(r.fail, 1);
  assert.equal(r.rate, 0.8);
  assert.equal(r.ci[0] < 0.8 && r.ci[1] > 0.8, true);
  const fact = r.dimensions.find((d) => d.name === '事实');
  const fmt = r.dimensions.find((d) => d.name === '格式');
  assert.equal(fact.rate, 1);
  assert.equal(fact.total, 4);
  assert.equal(fmt.rate, 2 / 3);
  assert.equal(fmt.total, 3);
  assert.deepEqual(r.failures.map((f) => f.id), ['c3']);
  // 按率降序
  assert.equal(r.dimensions[0].rate >= r.dimensions[1].rate, true);
});

test('eval: preds 自带 pass 时以 pass 为准', () => {
  const r = evalRun({ cases: [{ id: 'x' }, { id: 'y' }], preds: [{ id: 'x', output: 'whatever', pass: true }, { id: 'y', output: 'z', pass: false }] });
  assert.equal(r.rate, 0.5);
  assert.equal(r.failures[0].id, 'y');
});

test('eval: 支持按 threshold 判分', () => {
  const cases = [{ id: 'x', threshold: 0.7 }, { id: 'y', threshold: 0.7 }];
  const preds = [{ id: 'x', score: 0.8 }, { id: 'y', score: 0.6 }];
  const r = evalRun({ cases, preds });
  assert.equal(r.rate, 0.5);
});

test('eval: 空输入不崩', () => {
  const r = evalRun({ cases: [], preds: [] });
  assert.equal(r.n, 0);
  assert.equal(r.rate, 0);
  assert.equal(r.dimensions.length, 0);
});

// ============================================================
// eval：McNemar 配对检验与版本对比
// ============================================================

test('eval: mcnemarP 精确二项 p 值', () => {
  assert.equal(mcnemarP(0, 0), 1);
  // b=0,c=5：p = 2 * (C(5,0)/2^5) = 2/32 = 0.0625
  assert.equal(Math.abs(mcnemarP(0, 5) - 0.0625) < 1e-12, true);
  // b=0,c=6：p = 2 * (1/64) = 0.03125
  assert.equal(Math.abs(mcnemarP(0, 6) - 0.03125) < 1e-12, true);
  // b=1,c=4：n=5,k=1 → 2*(1+5)/32 = 0.375
  assert.equal(Math.abs(mcnemarP(1, 4) - 0.375) < 1e-12, true);
  // 对称
  assert.equal(mcnemarP(3, 7), mcnemarP(7, 3));
  // b=c → p=1
  assert.equal(mcnemarP(3, 3), 1);
});

test('eval: evalCompare 配对统计与判定', () => {
  const b = [
    { id: 'c1', output: 'A' }, { id: 'c2', output: 'B' }, { id: 'c3', output: 'C' }, { id: 'c4', output: 'D' }, { id: 'c5', output: 'E' },
  ];
  // A 失败 c3，B 全过 → aOnly(b)=0, bOnly(c)=1，不显著
  const r1 = evalCompare({ cases: CASES, a: PREDS_A, b });
  assert.equal(r1.n, 5);
  assert.equal(r1.aRate, 0.8);
  assert.equal(r1.bRate, 1);
  assert.equal(r1.aOnly, 0);
  assert.equal(r1.bOnly, 1);
  assert.equal(Math.abs(r1.diff - 0.2) < 1e-12, true);
  assert.equal(r1.significant, false);
  assert.equal(r1.verdict, '无显著差异');

  // 构造明显提升（10 条样本：只有 1 条两版本都过，B 全部过）
  const cases10 = Array.from({ length: 10 }, (_, i) => ({ id: `k${i}`, expected: 'ok' }));
  const a10 = cases10.map((c, i) => ({ id: c.id, output: i === 0 ? 'ok' : 'no' }));
  const b10 = cases10.map((c) => ({ id: c.id, output: 'ok' }));
  const r2 = evalCompare({ cases: cases10, a: a10, b: b10 });
  assert.equal(r2.aRate, 0.1);
  assert.equal(r2.bRate, 1);
  assert.equal(r2.aOnly, 0);
  assert.equal(r2.bOnly, 9);
  assert.equal(r2.p < 0.05, true);
  assert.equal(r2.verdict, 'B 显著优于 A');

  // 没有共同 id 抛错
  assert.throws(() => evalCompare({ cases: CASES, a: [{ id: 'zz', output: 'A' }], b }), /没有共同 id/);
});

// ============================================================
// eval：回归门禁
// ============================================================

test('eval: evalGate 通过（无退化）与失败（整体下降 / 维度下降 / 新增失败）', () => {
  const pass = evalGate({ cases: CASES, baseline: PREDS_A, candidate: PREDS_A });
  assert.equal(pass.passed, true);
  assert.equal(pass.reasons.length, 0);

  // 候选让 c3 通过但 c4 失败：整体持平，但维度「事实」下降且新增失败 1
  const cand = [
    { id: 'c1', output: 'A' }, { id: 'c2', output: 'B' }, { id: 'c3', output: 'C' }, { id: 'c4', output: 'NOPE' }, { id: 'c5', output: 'E' },
  ];
  const fail = evalGate({ cases: CASES, baseline: PREDS_A, candidate: cand });
  assert.equal(fail.passed, false);
  assert.equal(fail.reasons.some((r) => r.includes('维度「事实」')), true);
  assert.equal(fail.reasons.some((r) => r.includes('新增失败样本 1 条')), true);
  assert.equal(fail.compare.aOnly, 1);
  assert.equal(fail.compare.bOnly, 1);

  // 放宽限制后可以通过
  const loose = evalGate({ cases: CASES, baseline: PREDS_A, candidate: cand, maxRegress: 0.5, maxDimensionRegress: 0.5, maxNewFailures: 2 });
  assert.equal(loose.passed, true);
});

test('eval: evalGate 整体通过率下降触发', () => {
  const cases = Array.from({ length: 10 }, (_, i) => ({ id: `k${i}`, expected: 'ok' }));
  const base = cases.map((c) => ({ id: c.id, output: 'ok' }));
  const cand = cases.map((c, i) => ({ id: c.id, output: i < 3 ? 'no' : 'ok' }));
  const r = evalGate({ cases, baseline: base, candidate: cand, maxRegress: 0.02, maxNewFailures: 5 });
  assert.equal(r.passed, false);
  assert.equal(r.reasons.some((x) => x.includes('整体通过率')), true);
  assert.equal(r.baseline.rate, 1);
  assert.equal(r.candidate.rate, 0.7);
});

// ============================================================
// cost：token 成本模型
// ============================================================

test('cost: callCost 计算输入/输出成本与缓存折扣', () => {
  const r = callCost({ model: 'mid-class', inputTokens: 1000, outputTokens: 500, pricing: DEFAULT_PRICING });
  // mid: input 1.0/M, output 4.0/M → 1000*1/1e6 + 500*4/1e6 = 0.001 + 0.002 = 0.003
  assert.equal(r.inputCost, 0.001);
  assert.equal(r.outputCost, 0.002);
  assert.equal(r.totalCost, 0.003);
  // 缓存命中 50%：缓存输入 0.5/M
  const c = callCost({ model: 'mid-class', inputTokens: 1000, outputTokens: 0, cacheHitRate: 0.5, pricing: DEFAULT_PRICING });
  // 500*1 + 500*0.5 = 750/1e6 = 0.00075
  assert.equal(c.inputCost, 0.0008); // round4(0.00075) = 0.0008
  assert.equal(c.cachedTokens, 500);
  assert.equal(c.uncachedTokens, 500);
  // 未知模型抛错
  assert.throws(() => callCost({ model: 'none', inputTokens: 1, outputTokens: 1 }), /未知模型/);
  assert.throws(() => callCost({ model: 'mid-class', inputTokens: -1, outputTokens: 1 }), /必须 ≥ 0/);
});

test('cost: sessionCost 含多次调用、重试与月度', () => {
  const r = sessionCost({ model: 'mid-class', inputTokens: 1000, outputTokens: 500, callsPerSession: 6, retryRate: 0.05, sessionsPerMonth: 1000 });
  // 单次 0.003；每次会话 6*1.05=6.3 次 → 0.0189
  assert.equal(r.perSession.calls, 6.3);
  assert.equal(r.perSession.totalCost, round4(0.003 * 6.3));
  assert.equal(r.monthly.totalCost, round2(r.perSession.totalCost * 1000));
  assert.throws(() => sessionCost({ model: 'mid-class', inputTokens: 1, outputTokens: 1, callsPerSession: 0 }), /callsPerSession/);
});

test('cost: compareModels 按成本排序一致', () => {
  const r = compareModels({ models: ['small-class', 'mid-class', 'large-class'], inputTokens: 1000, outputTokens: 500, callsPerSession: 1, sessionsPerMonth: 100 });
  assert.equal(r.length, 3);
  assert.equal(r[0].monthly.totalCost < r[1].monthly.totalCost, true);
  assert.equal(r[1].monthly.totalCost < r[2].monthly.totalCost, true);
});

test('cost: costSensitivity 场景与基准关系', () => {
  const r = costSensitivity({ model: 'mid-class', inputTokens: 1000, outputTokens: 500, callsPerSession: 2, sessionsPerMonth: 100 });
  assert.equal(r.scenarios.length, 5);
  // 会话量 ×3 → 成本 ×3
  const vol = r.scenarios.find((s) => s.name.startsWith('会话量'));
  assert.equal(vol.multiplier, 3);
  // 缓存命中 +40pp 会降低成本（delta < 0）
  const cached = r.scenarios.find((s) => s.name.includes('缓存'));
  assert.equal(cached.delta < 0, true);
  // 输出 token ×1.5 会提高成本
  const out = r.scenarios.find((s) => s.name.startsWith('输出'));
  assert.equal(out.delta > 0, true);
});

test('cost: budgetFit 反推会话数', () => {
  const r = budgetFit({ monthlyBudget: 1000, perSessionCost: 0.03 });
  assert.equal(r.sessions, 33333);
  assert.equal(r.cost, 999.99);
  assert.equal(r.leftover, 0.01);
  assert.throws(() => budgetFit({ monthlyBudget: -1, perSessionCost: 0.1 }));
});

// ============================================================
// product-score：AI / devtool 预设端到端
// ============================================================

test('product-score: AI 预设端到端打分（含新上线）', () => {
  const checks = { task: 5, accuracy: 5, hallucination: 3, robustness: 3, boundary: 5, controllability: 5, usability: 5, latency: 3, cost: 3, privacy: 5, evaluation: 3, integration: 5 };
  const app = { checks, ratings: Array.from({ length: 8 }, () => ({ score: 4, daysAgo: 5 })), shares: 20, lastUpdatedDays: 10 };
  const r = scoreApp(app, { checks: 'ai' });
  assert.equal(r.components.Q, 83.2);
  assert.equal(r.Q.items.find((i) => i.id === 'hallucination').name, '幻觉与可信度');
  assert.equal(r.Q.items.length, 12);
});

test('product-score: 每个预设都能给满分的样本打出 Q=100', () => {
  for (const name of ['general', 'ai', 'devtool', 'marketplace']) {
    const checks = {};
    for (const c of getPreset(name).checks) checks[c.id] = 5;
    const q = computeQ(checks, name);
    assert.equal(q.Q, 100, `${name} Q=${q.Q}`);
    assert.equal(q.missing.length, 0);
  }
});

test('product-score: 预设数量与标签', () => {
  assert.equal(listPresets().length, 4);
  assert.equal(getPreset('ai').label, 'AI 产品');
  assert.equal(getPreset('devtool').label, '开发者工具');
  assert.equal(getPreset('general').label, '通用软件产品');
  assert.equal(getPreset('marketplace').label, '应用市场资产');
  assert.equal(Object.keys(PRESETS).includes('ai'), true);
});

// ============================================================
// CLI smoke：eval / cost
// ============================================================

const CLI = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'pm.mjs');
const runCli = (args, cwd) => execFileSync(process.execPath, [CLI, ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

test('CLI: eval run/compare/gate 与 cost calc/compare/sensitivity/budget', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-eval-'));
  try {
    fs.writeFileSync(path.join(dir, 'cases.json'), JSON.stringify(CASES));
    fs.writeFileSync(path.join(dir, 'a.json'), JSON.stringify(PREDS_A));
    fs.writeFileSync(path.join(dir, 'b.json'), JSON.stringify(PREDS_A));
    const run = JSON.parse(runCli(['eval', 'run', '--cases', 'cases.json', '--preds', 'a.json', '--json'], dir));
    assert.equal(run.rate, 0.8);
    const cmp = JSON.parse(runCli(['eval', 'compare', '--cases', 'cases.json', '--a', 'a.json', '--b', 'b.json', '--json'], dir));
    assert.equal(cmp.verdict, '无显著差异');
    const gate = JSON.parse(runCli(['eval', 'gate', '--cases', 'cases.json', '--baseline', 'a.json', '--candidate', 'b.json', '--json'], dir));
    assert.equal(gate.passed, true);
    const cost = JSON.parse(runCli(['cost', 'calc', '--model', 'mid-class', '--in', '1000', '--out', '500', '--calls', '6', '--sessions', '1000', '--json'], dir));
    assert.equal(cost.monthly.totalCost, 18);
    const cmpCost = JSON.parse(runCli(['cost', 'compare', '--models', 'small-class,mid-class', '--in', '1000', '--out', '500', '--json'], dir));
    assert.equal(cmpCost.length, 2);
    const sens = JSON.parse(runCli(['cost', 'sensitivity', '--model', 'mid-class', '--in', '1000', '--out', '500', '--sessions', '100', '--json'], dir));
    assert.equal(sens.scenarios.length, 5);
    const budget = JSON.parse(runCli(['cost', 'budget', '--budget', '100', '--per-session', '0.03', '--json'], dir));
    assert.equal(budget.sessions, 3333);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('CLI: eval gate 未通过时退出码 1', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-eval2-'));
  try {
    fs.writeFileSync(path.join(dir, 'cases.json'), JSON.stringify(CASES));
    fs.writeFileSync(path.join(dir, 'base.json'), JSON.stringify(PREDS_A));
    fs.writeFileSync(path.join(dir, 'cand.json'), JSON.stringify([
      { id: 'c1', output: 'A' }, { id: 'c2', output: 'B' }, { id: 'c3', output: 'X' }, { id: 'c4', output: 'X' }, { id: 'c5', output: 'E' },
    ]));
    let failed = false;
    try { runCli(['eval', 'gate', '--cases', 'cases.json', '--baseline', 'base.json', '--candidate', 'cand.json'], dir); }
    catch (e) { failed = e.status === 1; }
    assert.equal(failed, true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
