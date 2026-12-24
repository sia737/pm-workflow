// 单元测试：c-end-pm 四个脚本（node --test，零依赖）
// 运行：node --test scripts/tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  WEIGHTS, weightsTotal, computeQ, computeR, computeF, computeT, computeS,
  scoreNewApp, scoreApp, detectAnomalies, round1, round2, DOC_EXAMPLES, normalizeChecks, DEFAULT_CHECKS,
  MARKETPLACE_CHECKS, getPreset, listPresets, PRESETS, GENERAL_CHECKS, AI_CHECKS, DEVTOOL_CHECKS,
} from '../product-score.mjs';
import {
  normCdf, normInv, sampleSize, twoProportionTest, srmCheck, chiSquareP,
  guardrailCheck, evaluateExperiment,
} from '../experiment.mjs';
import {
  funnel, funnelFromEvents, retention, periodCompare, segmentCompare, kpiSnapshot,
} from '../metrics.mjs';
import {
  riceScore, iceScore, wsjfScore, kanoCategory, rank, riceSensitivity, IMPACT_SCALE,
} from '../rice.mjs';

// ============================================================
// asset-score：资产质量评判引擎
// ============================================================

test('asset-score: 权重表合计 100，共 13 项', () => {
  assert.equal(weightsTotal(), 100);
  assert.equal(Object.keys(WEIGHTS).length, 13);
  // 分组小计：元数据 30 / 维护 30 / 审核 20 / 兼容 20
  const sum = (ids) => ids.reduce((a, k) => a + WEIGHTS[k], 0);
  assert.equal(sum(['M1', 'M2', 'M3', 'M4']), 30);
  assert.equal(sum(['V1', 'V2', 'V3']), 30);
  assert.equal(sum(['A1', 'A2', 'A3']), 20);
  assert.equal(sum(['C1', 'C2', 'C3']), 20);
});

test('asset-score: 自定义记分卡（不同行业）计算正确，默认记分卡不变', () => {
  // 电商店铺健康度示例：3 项，权重 40/30/30
  const checks = [
    { id: 'content', name: '内容质量', group: 'CN', groupLabel: '内容', weight: 40 },
    { id: 'service', name: '服务态度', group: 'SV', groupLabel: '服务', weight: 30 },
    { id: 'timeliness', name: '发货时效', group: 'SV', groupLabel: '服务', weight: 30 },
  ];
  assert.equal(weightsTotal(checks), 100);
  // 5/3/0 → 40*1 + 30*0.6 + 30*0 = 58
  const q = computeQ({ content: 5, service: 3, timeliness: 0 }, checks);
  assert.equal(q.Q, 58);
  assert.equal(q.items.find((i) => i.id === 'service').name, '服务态度');
  assert.equal(q.items.find((i) => i.id === 'service').points, 18);
  // 缺项与非法值按自定义记分卡判定
  const q2 = computeQ({ content: 5 }, checks);
  assert.deepEqual(q2.missing.sort(), ['service', 'timeliness']);
  // scoreApp 端到端用自定义记分卡
  const app = {
    checks: { content: 5, service: 5, timeliness: 5 },
    ratings: Array.from({ length: 10 }, () => ({ score: 5, daysAgo: 0 })),
    shares: 10, lastUpdatedDays: 0,
  };
  const s = scoreApp(app, { checks });
  assert.equal(s.components.Q, 100);
  assert.equal(s.components.F, 20);
  // 显式指定应用市场记分卡时仍复现文档算例
  const d = computeQ({ M1: 5, M2: 3, M3: 5, M4: 5, V1: 5, V2: 3, V3: 5, A1: 5, A2: 5, A3: 5, C1: 5, C2: 5, C3: 0 }, 'marketplace');
  assert.equal(d.Q, 87);
  // 不传 checks 时默认是通用软件记分卡（10 项）
  const g = computeQ({ value: 5, ux: 5, feature: 5, onboarding: 5, perf: 5, reliability: 5, security: 5, compat: 5, maintenance: 5, docs: 0 });
  assert.equal(g.Q, 93);
});

test('asset-score: normalizeChecks 兼容预设名 / 旧式权重对象 / {checks} 包装', () => {
  const fromObj = normalizeChecks({ M1: 20 });
  assert.equal(fromObj.length, 13); // 旧式权重对象作用于应用市场记分卡
  assert.equal(fromObj.find((c) => c.id === 'M1').weight, 20);
  assert.equal(fromObj.find((c) => c.id === 'M2').weight, 10); // 未覆写取默认
  const fromWrap = normalizeChecks({ checks: [{ id: 'a', name: 'A', weight: 100 }] });
  assert.equal(fromWrap.length, 1);
  assert.equal(fromWrap[0].id, 'a');
  // 默认预设为通用软件产品（10 项）
  const def = normalizeChecks();
  assert.equal(def.length, 10);
  assert.equal(def[0].id, 'value');
  // 预设名可直接传
  assert.equal(normalizeChecks('marketplace').length, 13);
  assert.equal(normalizeChecks('ai').length, 12);
  assert.equal(normalizeChecks('devtool').length, 9);
  assert.equal(normalizeChecks('general').length, 10);
  assert.throws(() => normalizeChecks('nope'), /未知记分卡预设/);
});

test('product-score: 四套预设权重合计均为 100，listPresets 完整', () => {
  for (const name of ['general', 'ai', 'devtool', 'marketplace']) {
    const p = getPreset(name);
    const total = p.checks.reduce((a, c) => a + c.weight, 0);
    assert.equal(total, 100, `${name} 权重合计=${total}`);
    assert.equal(new Set(p.checks.map((c) => c.id)).size, p.checks.length, `${name} id 唯一`);
  }
  const list = listPresets();
  assert.equal(list.length, 4);
  assert.deepEqual(list.map((p) => p.name).sort(), ['ai', 'devtool', 'general', 'marketplace']);
  assert.equal(list.every((p) => p.weightTotal === 100), true);
});

test('product-score: 同一组事实用不同预设得到不同的 Q（领域通用性）', () => {
  // AI 产品：任务完成度 5、准确性 5、其余 3/0 等
  const aiChecks = { task: 5, accuracy: 5, hallucination: 3, robustness: 3, boundary: 3, controllability: 5, usability: 5, latency: 3, cost: 3, privacy: 5, evaluation: 3, integration: 3 };
  const q = computeQ(aiChecks, 'ai');
  assert.equal(q.Q, 15 + 15 + 6 + 6 + 3.6 + 6 + 5 + 4.8 + 4.8 + 8 + 3.6 + 1.8);
  // 开发者工具
  const devChecks = { api: 5, docs: 5, onboarding: 5, stability: 5, perf: 5, tests: 5, security: 5, maintenance: 5, community: 5 };
  assert.equal(computeQ(devChecks, 'devtool').Q, 100);
});

test('asset-score: 质量分 Q 复现文档 3.4 算例（Q=87）', () => {
  const q = computeQ({ M1: 5, M2: 3, M3: 5, M4: 5, V1: 5, V2: 3, V3: 5, A1: 5, A2: 5, A3: 5, C1: 5, C2: 5, C3: 0 }, MARKETPLACE_CHECKS);
  assert.equal(q.Q, 87);
  // 分组小计：26 / 26 / 20 / 15
  const byGroup = (g) => q.items.filter((i) => i.group === g).reduce((a, i) => a + i.points, 0);
  assert.equal(byGroup('M'), 26);
  assert.equal(byGroup('V'), 26);
  assert.equal(byGroup('A'), 20);
  assert.equal(byGroup('C'), 15);
});

test('asset-score: 质量分三档换算 5→100%、3→60%、0→0%', () => {
  const q = computeQ({ M1: 3, M2: 0, M3: 5, M4: 5, V1: 3, V2: 0, V3: 5, A1: 3, A2: 0, A3: 5, C1: 3, C2: 0, C3: 5 }, MARKETPLACE_CHECKS);
  assert.equal(q.Q, 10 * 0.6 + 0 + 5 + 5 + 15 * 0.6 + 0 + 5 + 10 * 0.6 + 0 + 5 + 10 * 0.6 + 0 + 5);
});

test('asset-score: 质量分缺项/非法评分会被标出', () => {
  const q = computeQ({ M1: 5, M2: 4 }, MARKETPLACE_CHECKS);
  assert.deepEqual(q.missing.includes('C3'), true);
  assert.deepEqual(q.invalid, ['M2']);
  assert.equal(q.Q, 10);
});

test('asset-score: 用户评分 R —— 5 条 5 星 = 80（贝叶斯 C=10, m=3.8）', () => {
  const r = computeR([1, 2, 3, 4, 5].map(() => ({ score: 5, daysAgo: 0 })));
  assert.equal(r.R, 80);
  assert.equal(r.count, 5);
  assert.equal(r.display, true);
  // 手算：r = (5*5 + 10*3.8)/(5+10) = 63/15 = 4.2 → (4.2-1)/4*100 = 80
  assert.equal(r.r, 4.2);
});

test('asset-score: 用户评分 R —— 有效评分 <5 条按 70 计且不展示', () => {
  const r = computeR([{ score: 5, daysAgo: 0 }, { score: 5, daysAgo: 0 }]);
  assert.equal(r.R, 70);
  assert.equal(r.display, false);
  assert.equal(r.count, 2);
});

test('asset-score: 用户评分 R —— 90 天时间衰减', () => {
  // 两条评分，一条今天 5 星、一条 90 天前 1 星：权重 1 与 0.5
  const r = computeR([
    { score: 5, daysAgo: 0 },
    { score: 1, daysAgo: 90 },
    { score: 5, daysAgo: 0 },
    { score: 5, daysAgo: 0 },
    { score: 5, daysAgo: 0 },
  ]);
  // w: 4×1 + 0.5；加权和：4*5 + 0.5*1 = 20.5；r=(20.5+38)/(4.5+10)=58.5/14.5
  const expectR = ((58.5 / 14.5) - 1) / 4 * 100;
  assert.equal(round2(expectR), r.R);
  // 时间越久权重越低：同样星级里，旧评分对最终 R 的拉扯更弱
  const recent = computeR(Array.from({ length: 5 }, () => ({ score: 4, daysAgo: 0 })));
  const old = computeR(Array.from({ length: 5 }, () => ({ score: 4, daysAgo: 360 })));
  assert.equal(recent.R > old.R, true);
});

test('asset-score: 用户评分 R —— 非法星级被忽略', () => {
  const r = computeR([{ score: 0 }, { score: 6 }, { score: 'x' }, { score: 5 }, { score: 5 }, { score: 5 }, { score: 5 }, { score: 5 }]);
  assert.equal(r.count, 5);
  assert.equal(r.R, 80);
});

test('asset-score: 分享分 F = min(100, 2n)，50 次封顶', () => {
  assert.equal(computeF(0).F, 0);
  assert.equal(computeF(10).F, 20);
  assert.equal(computeF(49).F, 98);
  assert.equal(computeF(50).F, 100);
  assert.equal(computeF(80).F, 100);
});

test('asset-score: 时效分 T = 100 × 0.5^(天数/90)', () => {
  assert.equal(computeT(0).T, 100);
  assert.equal(computeT(90).T, 50);
  assert.equal(computeT(180).T, 25);
  assert.equal(round1(computeT(30).T), 79.4);
});

test('asset-score: 综合分 S 复现文档 5.2 全部算例与状态', () => {
  const expected = [
    { Q: 90, R: 85, F: 80, T: 90, raw: 87.75, S1: 87.8, status: '推荐' },
    { Q: 75, R: 72, F: 40, T: 70, raw: 70.0, S1: 70.0, status: '正常' },
    { Q: 62, R: 55, F: 15, T: 60, raw: 55.25, S1: 55.3, status: '观察' }, // 文档写作 55.2，实为 55.25 四舍五入应为 55.3
    { Q: 78, R: 75, F: 5, T: 20, raw: 61.25, S1: 61.3, status: '观察' },
  ];
  for (const ex of expected) {
    const r = computeS(ex);
    assert.equal(r.raw, ex.raw, `raw ${ex.Q}/${ex.R}/${ex.F}/${ex.T}`);
    assert.equal(r.S1, ex.S1);
    assert.equal(r.status, ex.status);
  }
  assert.equal(DOC_EXAMPLES.length, 4);
});

test('asset-score: 状态分档边界（85 / 70 / 55）', () => {
  // S = 0.5Q + 0.25R + 0.1F + 0.15T；用 Q=100 固定贡献 50 分，再用 R/F/T 湊到边界附近
  const at = (q, r, f, t) => computeS({ Q: q, R: r, F: f, T: t });
  // 85 = 50 + 25 + 10 + 0 → Q100 R100 F100 T0
  assert.equal(at(100, 100, 100, 0).status, '推荐');
  assert.equal(at(100, 100, 99, 0).status, '正常');// 84.9
  assert.equal(at(100, 80, 0, 0).status, '正常');      // 50+20=70
  assert.equal(at(100, 79.6, 0, 0).status, '观察');    // 69.9
  assert.equal(at(100, 20, 0, 0).status, '观察');      // 55
  assert.equal(at(100, 19.6, 0, 0).status, '下架建议');// 54.9
});

test('asset-score: 新上线起步分 Q=70 R=70 F=0 T=100 → S=67.5，状态「新上线」', () => {
  const n = scoreNewApp();
  assert.equal(n.raw, 67.5);
  assert.equal(n.S1, 67.5);
  assert.equal(n.status, '新上线');
  assert.deepEqual(n.components, { Q: 70, R: 70, F: 0, T: 100 });
});

test('asset-score: scoreApp 端到端（完整检查 + 评分 + 分享 + 更新天数）', () => {
  const app = {
    checks: { M1: 5, M2: 3, M3: 5, M4: 5, V1: 5, V2: 3, V3: 5, A1: 5, A2: 5, A3: 5, C1: 5, C2: 5, C3: 0 },
    ratings: Array.from({ length: 10 }, () => ({ score: 5, daysAgo: 0 })),
    shares: 20,
    lastUpdatedDays: 0,
  };
  const r = scoreApp(app, { checks: MARKETPLACE_CHECKS });
  assert.equal(r.components.Q, 87);
  assert.equal(r.components.F, 40);
  assert.equal(r.components.T, 100);
  assert.equal(r.status === '推荐' || r.status === '正常', true);
  // 缺检查项应抛错（默认 general 记分卡下，M1 等字段会被判缺失）
  assert.throws(() => scoreApp({ checks: { M1: 5 } }), /质量分评分不完整/);
  // 显式传应用市场记分卡时同样校验完整性
  assert.throws(() => scoreApp({ checks: { M1: 5 } }, { checks: MARKETPLACE_CHECKS }), /质量分评分不完整/);
});

test('asset-score: 评分异常检测 —— 同账号 24h ≥10 条', () => {
  const now = Date.UTC(2026, 11, 1);
  const ratings = Array.from({ length: 10 }, (_, i) => ({ id: `a${i}`, appId: 'app1', accountId: 'u1', score: 5, createdAt: now + i * 1000 }));
  const res = detectAnomalies(ratings, { now });
  assert.equal(res.flagged.length, 10);
  assert.equal(res.reasons.a0.includes('same-account-24h'), true);
});

test('asset-score: 评分异常检测 —— 同设备 24h ≥20 条', () => {
  const now = Date.UTC(2026, 11, 1);
  const ratings = Array.from({ length: 20 }, (_, i) => ({ id: `d${i}`, appId: 'app1', deviceId: 'dev1', score: 5, createdAt: now + i * 60000 }));
  const res = detectAnomalies(ratings, { now });
  assert.equal(res.reasons.d0.includes('same-device-24h'), true);
});

test('asset-score: 评分异常检测 —— 单应用 1 小时窗口 ≥5 条（burst-hour）', () => {
  const now = Date.UTC(2026, 11, 1);
  const ratings = Array.from({ length: 5 }, (_, i) => ({ id: `b${i}`, appId: 'app1', accountId: `u${i}`, score: 5, createdAt: now + i * 60000 }));
  const res = detectAnomalies(ratings, { now });
  assert.equal(res.reasons.b0.includes('burst-hour'), true);
});

test('asset-score: 评分异常检测 —— 同应用 ≥3 条相同短评', () => {
  const now = Date.UTC(2026, 11, 1);
  const ratings = [
    { id: 't1', appId: 'app1', accountId: 'u1', score: 5, text: '非常好用', createdAt: now },
    { id: 't2', appId: 'app1', accountId: 'u2', score: 5, text: '非常好用', createdAt: now + 86400000 * 2 },
    { id: 't3', appId: 'app1', accountId: 'u3', score: 5, text: '非常好用', createdAt: now + 86400000 * 4 },
  ];
  const res = detectAnomalies(ratings, { now });
  assert.equal(res.reasons.t1.includes('duplicate-comment'), true);
  assert.equal(res.reasons.t2.includes('duplicate-comment'), true);
  assert.equal(res.reasons.t3.includes('duplicate-comment'), true);
});

test('asset-score: 评分异常检测 —— 单应用 24h 异常 ≥10 条 → 暂停新评分', () => {
  const now = Date.UTC(2026, 11, 1);
  // 10 个账号同一小时集中给 app1 评分 → 全部命中 burst-hour，累计 10 条 → suspended
  const ratings = Array.from({ length: 10 }, (_, i) => ({ id: `s${i}`, appId: 'app1', accountId: `u${i}`, score: 5, createdAt: now + i * 1000 }));
  const res = detectAnomalies(ratings, { now });
  assert.equal(res.counts.flagged, 10);
  assert.equal(res.appStatus.app1.suspended, true);
  assert.equal(res.appStatus.app1.anomalous, 10);
});

test('asset-score: 正常评分不误报', () => {
  const now = Date.UTC(2026, 11, 1);
  const ratings = [
    { id: 'n1', appId: 'app1', accountId: 'u1', score: 5, text: '喜欢', createdAt: now },
    { id: 'n2', appId: 'app1', accountId: 'u2', score: 4, text: '还不错', createdAt: now + 86400000 * 3 },
    { id: 'n3', appId: 'app1', accountId: 'u3', score: 5, text: '好用', createdAt: now + 86400000 * 6 },
  ];
  const res = detectAnomalies(ratings, { now });
  assert.equal(res.counts.flagged, 0);
  assert.equal(res.appStatus.app1.suspended, false);
});

// ============================================================
// experiment：A/B 实验统计
// ============================================================

test('experiment: normCdf / normInv 互逆与常用分位', () => {
  assert.equal(Math.abs(normCdf(0) - 0.5) < 1e-7, true);
  assert.equal(Math.abs(normCdf(1.96) - 0.975) < 1e-3, true);
  assert.equal(Math.abs(normInv(0.975) - 1.95996) < 1e-3, true);
  assert.equal(Math.abs(normInv(0.8) - 0.84162) < 1e-3, true);
  assert.equal(Math.abs(normCdf(normInv(0.7)) - 0.7) < 1e-5, true);
});

test('experiment: 样本量估算合理（基线 10% → +1pp，80% 效能约每组 1.5 万）', () => {
  const s = sampleSize({ baseline: 0.10, mde: 0.01, alpha: 0.05, power: 0.8 });
  assert.equal(s.perArm > 14000 && s.perArm < 16000, true, `perArm=${s.perArm}`);
  assert.equal(s.total, s.perArm * 2);
  // MDE 越大样本越少
  const big = sampleSize({ baseline: 0.10, mde: 0.02 });
  assert.equal(big.perArm < s.perArm, true);
  // 基线越高（越接近 50%）所需样本越多
  const mid = sampleSize({ baseline: 0.50, mde: 0.02 });
  const low = sampleSize({ baseline: 0.05, mde: 0.02 });
  assert.equal(mid.perArm > low.perArm, true);
  assert.throws(() => sampleSize({ baseline: 1.2, mde: 0.01 }));
  assert.throws(() => sampleSize({ baseline: 0.1, mde: 0 }));
});

test('experiment: 两比例 z 检验（10% → 12%，各 2000 人）显著', () => {
  const t = twoProportionTest({ nA: 2000, cA: 200, nB: 2000, cB: 240 });
  assert.equal(t.pA, 0.1);
  assert.equal(t.pB, 0.12);
  assert.equal(Math.abs(t.diff - 0.02) < 1e-12, true);
  assert.equal(Math.abs(t.lift - 0.2) < 1e-12, true);
  assert.equal(t.significant, true);
  assert.equal(t.pValue < 0.05, true);
  assert.equal(t.ci95[0] > 0, true);
  assert.equal(t.ciContainsZero, false);
  // z 值在 1.96–2.2 之间（经典值约 2.063）
  assert.equal(t.z > 1.9 && t.z < 2.2, true, `z=${t.z}`);
});

test('experiment: 两比例 z 检验不显著（差异很小）', () => {
  const t = twoProportionTest({ nA: 2000, cA: 200, nB: 2000, cB: 205 });
  assert.equal(t.significant, false);
  assert.equal(t.pValue > 0.05, true);
  assert.equal(t.ciContainsZero, true);
});

test('experiment: 边界校验', () => {
  assert.throws(() => twoProportionTest({ nA: 0, cA: 0, nB: 10, cB: 1 }));
  assert.throws(() => twoProportionTest({ nA: 10, cA: 11, nB: 10, cB: 1 }));
  assert.throws(() => twoProportionTest({ nA: 'x', cA: 1, nB: 10, cB: 1 }));
});

test('experiment: SRM 检查 —— 1000 vs 1020 通过，1000 vs 1300 不通过', () => {
  const ok = srmCheck({ observed: [1000, 1020], expected: [50, 50] });
  assert.equal(ok.passed, true);
  assert.equal(ok.df, 1);
  const bad = srmCheck({ observed: [1000, 1300], expected: [0.5, 0.5] });
  assert.equal(bad.passed, false);
  assert.equal(bad.pValue < 0.001, true);
  // 卡方值手算：(1000-1150)^2/1150 + (1300-1150)^2/1150 = 39.13
  assert.equal(Math.abs(bad.chi2 - 39.1304) < 0.01, true);
  assert.throws(() => srmCheck({ observed: [100] }));
});

test('experiment: 卡方分布上尾 p 值 sanity', () => {
  assert.equal(Math.abs(chiSquareP(3.841, 1) - 0.05) < 0.002, true);
  assert.equal(Math.abs(chiSquareP(5.991, 2) - 0.05) < 0.002, true);
  assert.equal(chiSquareP(0.001, 1) > 0.9, true);
});

test('experiment: 护栏指标判定', () => {
  // 崩溃率越低越好：0.02 → 0.025 超出容差 0.003 → breach
  const g1 = guardrailCheck({ name: 'crash', control: 0.02, treatment: 0.025, higherIsBetter: false, tolerance: 0.003 });
  assert.equal(g1.breach, true);
  // 未超容差
  const g2 = guardrailCheck({ name: 'crash', control: 0.02, treatment: 0.022, higherIsBetter: false, tolerance: 0.003 });
  assert.equal(g2.breach, false);
  // 越高越好的护栏：1.0 → 0.95 超出 0.03 → breach
  const g3 = guardrailCheck({ name: 'dau', control: 1.0, treatment: 0.95, higherIsBetter: true, tolerance: 0.03 });
  assert.equal(g3.breach, true);
});

test('experiment: 综合判定（建议上线 / SRM 不可判定 / 护栏拦截 / 样本不足）', () => {
  const ok = evaluateExperiment({
    control: { n: 5000, conv: 500 },
    treatment: { n: 5000, conv: 600 },
    srm: { observed: [5000, 5000], expected: [0.5, 0.5] },
    guardrails: [{ name: 'crash', control: 0.02, treatment: 0.021, higherIsBetter: false, tolerance: 0.005 }],
    minSamplePerArm: 1000,
  });
  assert.equal(ok.decision, '建议上线');

  const srmBad = evaluateExperiment({
    control: { n: 5000, conv: 500 },
    treatment: { n: 6000, conv: 700 },
    srm: { observed: [5000, 6000] },
  });
  assert.equal(srmBad.decision, '不可判定：SRM 未通过');

  const guard = evaluateExperiment({
    control: { n: 5000, conv: 500 },
    treatment: { n: 5000, conv: 600 },
    guardrails: [{ name: 'crash', control: 0.02, treatment: 0.03, higherIsBetter: false, tolerance: 0.005 }],
  });
  assert.equal(guard.decision, '护栏触发，不建议上线');

  const small = evaluateExperiment({
    control: { n: 50, conv: 5 },
    treatment: { n: 50, conv: 6 },
    minSamplePerArm: 1000,
  });
  assert.equal(small.decision.startsWith('样本不足'), true);
});

// ============================================================
// metrics：漏斗 / 留存 / 对比
// ============================================================

test('metrics: 漏斗计算（步骤转化率、总体转化、最大流失）', () => {
  const f = funnel([
    { step: '进入商品页', count: 10000 },
    { step: '加入购物车', count: 3200 },
    { step: '进入结算', count: 2400 },
    { step: '支付成功', count: 1680 },
  ]);
  assert.equal(f.steps[0].stepConv, 1);
  assert.equal(f.steps[1].stepConv, 0.32);
  assert.equal(f.steps[2].stepConv, 0.75);
  assert.equal(f.steps[3].stepConv, 0.7);
  assert.equal(f.totalConv, 0.168);
  assert.equal(f.biggestDrop.to, '加入购物车');
  assert.equal(f.biggestDrop.drop, 6800);
  assert.equal(f.biggestDrop.dropRate, 0.68);
});

test('metrics: 漏斗异常输入', () => {
  assert.throws(() => funnel([]));
  assert.throws(() => funnel([{ step: 'a', count: -1 }]));
});

test('metrics: 事件流漏斗 —— 按时间顺序推进，不回退、乱序不算', () => {
  const events = [
    { uid: 'u1', step: 'view', ts: 1 },
    { uid: 'u1', step: 'cart', ts: 2 },
    { uid: 'u1', step: 'pay', ts: 3 },
    { uid: 'u2', step: 'view', ts: 1 },
    { uid: 'u2', step: 'pay', ts: 2 },   // 跳过 cart，不算
    { uid: 'u3', step: 'cart', ts: 1 },  // 没 view
    { uid: 'u4', step: 'view', ts: 1 },
    { uid: 'u4', step: 'cart', ts: 5 },
    { uid: 'u4', step: 'pay', ts: 4 },   // 乱序：pay 在 cart 前，不算
  ];
  const f = funnelFromEvents(events, ['view', 'cart', 'pay']);
  assert.equal(f.steps[0].count, 3); // u1,u2,u4
  assert.equal(f.steps[1].count, 2); // u1,u4
  assert.equal(f.steps[2].count, 1); // u1
});

test('metrics: 留存队列（D1 / D7 / D30）', () => {
  const users = [
    { uid: 'u1', cohort: '2026-12-01', active: ['2026-12-02', '2026-12-08', '2026-12-31'] },
    { uid: 'u2', cohort: '2026-12-01', active: ['2026-12-02'] },
    { uid: 'u3', cohort: '2026-12-01', active: ['2026-12-08'] },
    { uid: 'u4', cohort: '2026-12-01', active: [] },
    { uid: 'u5', cohort: '2026-12-02', active: ['2026-12-03', '2026-12-09'] },
  ];
  const r = retention(users, [1, 7, 30]);
  assert.equal(r.rows.length, 2);
  const c1 = r.rows.find((x) => x.cohort === '2026-12-01');
  assert.equal(c1.size, 4);
  assert.equal(c1.d1, 0.5);   // u1,u2
  assert.equal(c1.d7, 0.5);   // u1,u3
  assert.equal(c1.d30, 0.25); // u1
  const c2 = r.rows.find((x) => x.cohort === '2026-12-02');
  assert.equal(c2.d1, 1);
  assert.equal(c2.d7, 1);
  assert.equal(c2.d30, 0);
  assert.equal(r.average.d1, 0.75);
});

test('metrics: 环比 / 同比', () => {
  const c = periodCompare({ current: 1200, previous: 1000 });
  assert.equal(c.change, 200);
  assert.equal(c.pct, 20);
  assert.equal(c.direction, 'up');
  const down = periodCompare({ current: 800, previous: 1000, base: '同比' });
  assert.equal(down.pct, -20);
  assert.equal(down.direction, 'down');
  assert.equal(down.base, '同比');
  const flat = periodCompare({ current: 100, previous: 100 });
  assert.equal(flat.direction, 'flat');
  assert.equal(flat.pct, 0);
});

test('metrics: 分群对比', () => {
  const rows = [
    { seg: '新用户', v: 1 }, { seg: '新用户', v: 3 },
    { seg: '老用户', v: 10 }, { seg: '老用户', v: 20 }, { seg: '老用户', v: 30 },
  ];
  const out = segmentCompare(rows, { key: 'seg', metric: 'v' });
  assert.equal(out.length, 2);
  assert.equal(out[0].key, '老用户');
  assert.equal(out[0].n, 3);
  assert.equal(out[0].average, 20);
  assert.equal(out[1].average, 2);
  assert.throws(() => segmentCompare(rows, {}));
});

test('metrics: KPI 快照格式化', () => {
  const s = kpiSnapshot([{ name: '转化率', value: 0.168, percent: true, note: '本周' }]);
  assert.equal(s[0].display, '16.80%');
});

// ============================================================
// rice：需求打分
// ============================================================

test('rice: RICE 打分与校验', () => {
  const r = riceScore({ reach: 5000, impact: 'high', confidence: 0.8, effort: 3 });
  // (5000 * 2 * 0.8) / 3 = 2666.67
  assert.equal(r.score, 2666.67);
  assert.equal(r.impact, 2);
  assert.equal(IMPACT_SCALE.massive, 3);
  assert.throws(() => riceScore({ reach: 1, impact: 1, confidence: 1.5, effort: 1 }));
  assert.throws(() => riceScore({ reach: 1, impact: 1, confidence: 0.5, effort: 0 }));
});

test('rice: ICE 打分（1–10 分）', () => {
  const s = iceScore({ impact: 8, confidence: 7, ease: 6 });
  assert.equal(s.score, 336);
  assert.throws(() => iceScore({ impact: 11, confidence: 5, ease: 5 }));
});

test('rice: WSJF = 延迟成本 / 工作量', () => {
  const s = wsjfScore({ businessValue: 8, timeCriticality: 6, riskReduction: 4, jobSize: 3 });
  assert.equal(s.costOfDelay, 18);
  assert.equal(s.score, 6);
  assert.throws(() => wsjfScore({ businessValue: 1, timeCriticality: 1, riskReduction: 1, jobSize: 0 }));
});

test('rice: Kano 分类映射', () => {
  assert.equal(kanoCategory(5, 1), 'Attractive');
  assert.equal(kanoCategory(5, 5), 'Performance');
  assert.equal(kanoCategory(1, 5), 'Must-be');
  assert.equal(kanoCategory(1, 1), 'Indifferent');
  assert.equal(kanoCategory(3, 3), 'Questionable');
});

test('rice: 排序（RICE）与并列处理', () => {
  const items = [
    { id: 'b', title: 'B', reach: 1000, impact: 'medium', confidence: 0.5, effort: 2 },
    { id: 'a', title: 'A', reach: 2000, impact: 'high', confidence: 0.8, effort: 2 },
  ];
  const ranked = rank(items, 'RICE');
  assert.equal(ranked[0].id, 'a');
  assert.equal(ranked[1].id, 'b');
  assert.equal(ranked[0].rank, 1);
  // 未知模型报错
  assert.throws(() => rank(items, 'FOO'));
});

test('rice: 敏感性分析（Effort ±20%）', () => {
  const items = [
    { id: 'x', title: 'X', reach: 1000, impact: 'high', confidence: 0.8, effort: 2 },
    { id: 'y', title: 'Y', reach: 1000, impact: 'high', confidence: 0.8, effort: 2.1 },
  ];
  const sens = riceSensitivity(items, 0.2);
  // 原本 x > y，effort 各调 ±20% 后名次互换 → 会变
  assert.equal(sens.find((s) => s.id === 'x').stable, false);
  assert.equal(sens.find((s) => s.id === 'x').bestRank, 1);
  assert.equal(sens.find((s) => s.id === 'x').worstRank, 2);
});
