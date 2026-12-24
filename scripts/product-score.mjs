#!/usr/bin/env node
// product-score.mjs — 通用产品/资产质量评分引擎（零依赖）
//
// 一个引擎 + 可插拔记分卡，适用于多类计算机/数字产品：
//   general     通用软件产品（应用、Web 工具、SaaS、桌面/移动端）
//   ai          AI 产品（对话、Agent、生成工具）
//   devtool     开发者工具（SDK / 库 / CLI）
//   marketplace  应用市场资产（平台侧评判，原豌豆花园 13 项方案）
//
// 计算模型（与领域无关）：
//   Q = Σ (weight_i × score_i / 5)，评分三档 5/3/0（100% / 60% / 0%），权重合计 100
//   R = 用户评分：时间衰减（半衰期 90 天）+ 贝叶斯平滑（C=10, m=3.8）→ (r-1)/4×100；有效评分 <5 条按 70 计
//   F = 分享分：min(100, 2 × 近 90 天有效分享次数)
//   T = 时效分：100 × 0.5 ^ (未更新天数 / 90)
//   S = 0.50Q + 0.25R + 0.10F + 0.15T
//   状态分档：≥85 推荐 / 70–84 正常 / 55–69 观察 / <55 下架建议
//   新上线起步：Q=70, R=70, F=0, T=100 → S=67.5，状态「新上线」
// 任意领域可通过 pm.config.json 的 score.preset / score.checks 换记分卡；
// 权重、R/F/T/S 参数、分档、异常阈值也全部可配置。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const SCORE_FACTOR = { 5: 1, 3: 0.6, 0: 0 };

/** 通用软件产品（默认） */
export const GENERAL_CHECKS = [
  { id: 'value', name: '价值与场景', group: 'V', groupLabel: '价值', weight: 15 },
  { id: 'ux', name: '核心体验', group: 'X', groupLabel: '体验', weight: 15 },
  { id: 'feature', name: '功能完整性', group: 'X', groupLabel: '体验', weight: 10 },
  { id: 'onboarding', name: '上手与引导', group: 'X', groupLabel: '体验', weight: 5 },
  { id: 'perf', name: '性能与响应', group: 'Q', groupLabel: '质量', weight: 10 },
  { id: 'reliability', name: '稳定性', group: 'Q', groupLabel: '质量', weight: 15 },
  { id: 'security', name: '安全与隐私', group: 'Q', groupLabel: '质量', weight: 10 },
  { id: 'compat', name: '兼容与平台覆盖', group: 'Q', groupLabel: '质量', weight: 5 },
  { id: 'maintenance', name: '维护与更新', group: 'L', groupLabel: '生命周期', weight: 8 },
  { id: 'docs', name: '文档与帮助', group: 'L', groupLabel: '生命周期', weight: 7 },
];

/** AI 产品（对话、Agent、生成类工具） */
export const AI_CHECKS = [
  { id: 'task', name: '任务完成度', group: 'C', groupLabel: '能力', weight: 15 },
  { id: 'accuracy', name: '输出准确性', group: 'C', groupLabel: '能力', weight: 15 },
  { id: 'hallucination', name: '幻觉与可信度', group: 'C', groupLabel: '能力', weight: 10 },
  { id: 'robustness', name: '鲁棒性与注入防护', group: 'C', groupLabel: '能力', weight: 10 },
  { id: 'boundary', name: '边界与拒答', group: 'C', groupLabel: '能力', weight: 6 },
  { id: 'controllability', name: '可控性与可解释', group: 'X', groupLabel: '体验', weight: 6 },
  { id: 'usability', name: '交互易用性', group: 'X', groupLabel: '体验', weight: 5 },
  { id: 'latency', name: '响应延迟', group: 'P', groupLabel: '性能与成本', weight: 8 },
  { id: 'cost', name: '成本效率', group: 'P', groupLabel: '性能与成本', weight: 8 },
  { id: 'privacy', name: '数据隐私与合规', group: 'S', groupLabel: '安全与治理', weight: 8 },
  { id: 'evaluation', name: '评测与反馈闭环', group: 'S', groupLabel: '安全与治理', weight: 6 },
  { id: 'integration', name: '集成与生态', group: 'S', groupLabel: '安全与治理', weight: 3 },
];

/** 开发者工具（SDK / 库 / CLI） */
export const DEVTOOL_CHECKS = [
  { id: 'api', name: 'API / 接口设计', group: 'D', groupLabel: '设计', weight: 15 },
  { id: 'docs', name: '文档与示例', group: 'D', groupLabel: '设计', weight: 20 },
  { id: 'onboarding', name: '安装与上手', group: 'D', groupLabel: '设计', weight: 10 },
  { id: 'stability', name: '稳定性与兼容性', group: 'Q', groupLabel: '质量', weight: 15 },
  { id: 'perf', name: '性能', group: 'Q', groupLabel: '质量', weight: 10 },
  { id: 'tests', name: '测试与质量保障', group: 'Q', groupLabel: '质量', weight: 10 },
  { id: 'security', name: '安全性', group: 'Q', groupLabel: '质量', weight: 5 },
  { id: 'maintenance', name: '维护活跃度', group: 'L', groupLabel: '生态', weight: 10 },
  { id: 'community', name: '社区与支持', group: 'L', groupLabel: '生态', weight: 5 },
];

/** 应用市场资产（平台侧评判，原豌豆花园方案） */
export const MARKETPLACE_CHECKS = [
  { id: 'M1', name: '名称与简介', group: 'M', groupLabel: '元数据质量', weight: 10 },
  { id: 'M2', name: '描述', group: 'M', groupLabel: '元数据质量', weight: 10 },
  { id: 'M3', name: '截图', group: 'M', groupLabel: '元数据质量', weight: 5 },
  { id: 'M4', name: '分类', group: 'M', groupLabel: '元数据质量', weight: 5 },
  { id: 'V1', name: '更新活跃', group: 'V', groupLabel: '版本与维护', weight: 15 },
  { id: 'V2', name: '版本节奏', group: 'V', groupLabel: '版本与维护', weight: 10 },
  { id: 'V3', name: '更新日志', group: 'V', groupLabel: '版本与维护', weight: 5 },
  { id: 'A1', name: '一次通过', group: 'A', groupLabel: '审核与合规', weight: 10 },
  { id: 'A2', name: '无下架', group: 'A', groupLabel: '审核与合规', weight: 5 },
  { id: 'A3', name: '合规整改', group: 'A', groupLabel: '审核与合规', weight: 5 },
  { id: 'C1', name: '平台声明', group: 'C', groupLabel: '兼容与资源', weight: 10 },
  { id: 'C2', name: '图标资源', group: 'C', groupLabel: '兼容与资源', weight: 5 },
  { id: 'C3', name: '包体积', group: 'C', groupLabel: '兼容与资源', weight: 5 },
];

export const PRESETS = {
  general: {
    label: '通用软件产品',
    description: '应用、Web 工具、SaaS、桌面/移动端：价值、体验、性能稳定性、安全、维护与文档',
    checks: GENERAL_CHECKS,
  },
  ai: {
    label: 'AI 产品',
    description: '对话、Agent、生成类工具：任务完成度、准确性、幻觉与鲁棒性、延迟成本、隐私与评测闭环',
    checks: AI_CHECKS,
  },
  devtool: {
    label: '开发者工具',
    description: 'SDK / 库 / CLI：接口设计、文档示例、稳定性、测试、性能、维护与社区',
    checks: DEVTOOL_CHECKS,
  },
  marketplace: {
    label: '应用市场资产',
    description: '平台侧资产评判（原应用市场 13 项方案）：元数据、维护、审核合规、兼容资源',
    checks: MARKETPLACE_CHECKS,
  },
};

export const DEFAULT_PRESET = 'general';
export const DEFAULT_CHECKS = GENERAL_CHECKS;

/** 兼容导出（应用市场方案） */
export const WEIGHTS = Object.fromEntries(MARKETPLACE_CHECKS.map((c) => [c.id, c.weight]));

function buildGroups(checks) {
  const groups = [];
  for (const c of checks) {
    let g = groups.find((x) => x.key === c.group);
    if (!g) { g = { key: c.group, label: c.groupLabel || c.group, items: [] }; groups.push(g); }
    g.items.push(c.id);
  }
  return groups;
}

export const CHECK_GROUPS = buildGroups(MARKETPLACE_CHECKS);
export const CHECK_NAMES = Object.fromEntries(MARKETPLACE_CHECKS.map((c) => [c.id, c.name]));

/** 列出的预设（不含 checks 正文，用于 CLI 展示） */
export function listPresets() {
  return Object.entries(PRESETS).map(([name, p]) => ({ name, label: p.label, description: p.description, count: p.checks.length, weightTotal: p.checks.reduce((a, c) => a + c.weight, 0) }));
}

export function hasPreset(name) {
  return Object.prototype.hasOwnProperty.call(PRESETS, String(name));
}

/** 取预设（返回 checks 副本；未知 preset 抛错） */
export function getPreset(name = DEFAULT_PRESET) {
  if (!hasPreset(name)) throw new Error(`未知记分卡预设：${name}（可选：${Object.keys(PRESETS).join(' / ')}）`);
  const p = PRESETS[name];
  return { name, label: p.label, description: p.description, checks: p.checks.map((c) => ({ ...c })) };
}

/** 把检查项数组补全成规范形式 */
export function normalizeChecks(spec, defaultPreset = DEFAULT_PRESET) {
  if (spec === undefined || spec === null) return getPreset(defaultPreset).checks;
  if (typeof spec === 'string') return getPreset(spec).checks;
  if (Array.isArray(spec)) {
    return spec.map((c, i) => {
      const id = String(c?.id ?? `C${i + 1}`);
      return {
        id,
        name: String(c?.name ?? id),
        group: String(c?.group ?? id[0] ?? 'G'),
        groupLabel: String(c?.groupLabel ?? c?.group ?? id[0] ?? '其他'),
        weight: Number(c?.weight ?? 0),
      };
    });
  }
  if (typeof spec === 'object') {
    if (typeof spec.preset === 'string' && !Array.isArray(spec.checks)) return getPreset(spec.preset).checks;
    if (Array.isArray(spec.checks)) return normalizeChecks(spec.checks, defaultPreset);
    // 旧式权重对象（M1…C3）：作用在应用市场记分卡上
    const weights = spec.weights && typeof spec.weights === 'object' ? spec.weights : spec;
    return MARKETPLACE_CHECKS.map((c) => ({
      ...c,
      weight: Number.isFinite(Number(weights[c.id])) ? Number(weights[c.id]) : c.weight,
    }));
  }
  return getPreset(defaultPreset).checks;
}

/** 数值修约：保留 1 位 / 2 位小数（四舍五入） */
export function round1(x) {
  return Math.round((x + Number.EPSILON) * 10) / 10;
}
export function round2(x) {
  return Math.round((x + Number.EPSILON) * 100) / 100;
}

export const DEFAULTS = {
  R: { halfLifeDays: 90, C: 10, priorM: 3.8, minValid: 5, fallback: 70 },
  F: { windowDays: 90, perShare: 2, max: 100 },
  T: { halfLifeDays: 90 },
  S: { weights: { Q: 0.50, R: 0.25, F: 0.10, T: 0.15 } },
  tiers: [
    { min: 85, status: '推荐', label: '带「推荐」标记，排序靠前' },
    { min: 70, status: '正常', label: '正常展示与排序' },
    { min: 55, status: '观察', label: '带「待完善」标记，排序靠后，不进入排行页' },
    { min: -Infinity, status: '下架建议', label: '带「长期未维护」标记，进入季度清理清单' },
  ],
  anomalies: {
    sameAccount24h: 10,
    sameDevice24h: 20,
    sameHourWindow: 5,
    identicalComments: 3,
    appAnomalous24h: 10,
    delayHours: 24,
  },
};

/**
 * 计算质量分 Q。
 * @param {Record<string, 0|3|5>} scores 各检查项评分（键为检查项 id）
 * @param {string|Array|Object} [spec] 记分卡：预设名 / 检查项数组 / {checks} / 旧式权重对象；默认 general
 */
export function computeQ(scores = {}, spec = undefined, defaultPreset = DEFAULT_PRESET) {
  const checks = normalizeChecks(spec, defaultPreset);
  const items = [];
  const missing = [];
  const invalid = [];
  let Q = 0;
  for (const c of checks) {
    const raw = scores[c.id];
    if (raw === undefined || raw === null) { missing.push(c.id); continue; }
    const score = Number(raw);
    if (!(score in SCORE_FACTOR)) { invalid.push(c.id); continue; }
    const points = c.weight * SCORE_FACTOR[score];
    Q += points;
    items.push({ id: c.id, group: c.group, name: c.name, weight: c.weight, score, points });
  }
  return { Q: round2(Q), items, missing, invalid };
}

/** 权重合计（接受记分卡 spec：预设名 / 数组 / {checks} / 权重对象） */
export function weightsTotal(spec = DEFAULT_CHECKS) {
  if (Array.isArray(spec) || (spec && Array.isArray(spec.checks))) {
    return normalizeChecks(spec).reduce((a, c) => a + c.weight, 0);
  }
  if (typeof spec === 'string') return getPreset(spec).checks.reduce((a, c) => a + c.weight, 0);
  return Object.values(spec || {}).reduce((a, b) => a + Number(b || 0), 0);
}

/**
 * 用户评分 R。
 * @param {Array<{score:number, daysAgo?:number, date?:string|number, accountId?:string, deviceId?:string, appId?:string, text?:string, id?:string, createdAt?:number}>} ratings
 * @param {{ now?:number, halfLifeDays?:number, C?:number, priorM?:number, minValid?:number, fallback?:number }} opts
 */
export function computeR(ratings = [], opts = {}) {
  const cfg = { ...DEFAULTS.R, ...opts };
  const now = cfg.now ?? Date.now();
  const valid = [];
  for (const r of ratings) {
    const s = Number(r?.score);
    if (!Number.isFinite(s) || s < 1 || s > 5) continue;
    let days;
    if (Number.isFinite(r.daysAgo)) days = r.daysAgo;
    else {
      const t = r.createdAt ?? (typeof r.date === 'number' ? r.date : r.date ? Date.parse(r.date) : NaN);
      days = Number.isFinite(t) ? Math.max(0, (now - t) / 86400000) : 0;
    }
    if (days < 0) days = 0;
    const w = Math.pow(0.5, days / cfg.halfLifeDays);
    valid.push({ score: s, days, w });
  }
  const count = valid.length;
  if (count < cfg.minValid) {
    return {
      R: cfg.fallback, raw: null, r: null, count, display: false,
      note: `有效评分不足 ${cfg.minValid} 条，按先验均值 R=${cfg.fallback}`,
      distribution: distributionOf(valid.map((x) => x.score)),
    };
  }
  let sumW = 0, sumWS = 0;
  for (const v of valid) { sumW += v.w; sumWS += v.w * v.score; }
  const r = (sumWS + cfg.C * cfg.priorM) / (sumW + cfg.C);
  const R = Math.max(0, Math.min(100, ((r - 1) / 4) * 100));
  return {
    R: round2(R), raw: R, r: round2(r), count, display: true,
    weightedCount: round2(sumW),
    distribution: distributionOf(valid.map((x) => x.score)),
  };
}

export function distributionOf(scores) {
  const d = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
  for (const s of scores) d[Math.round(s)] = (d[Math.round(s)] || 0) + 1;
  return d;
}

/** 分享分 F = min(100, 2 × n)，n 为近 90 天有效分享次数 */
export function computeF(validShares = 0, opts = {}) {
  const cfg = { ...DEFAULTS.F, ...opts };
  const n = Number.isFinite(validShares) ? Math.max(0, Math.floor(validShares)) : 0;
  return { F: Math.min(cfg.max, cfg.perShare * n), n };
}

/** 时效分 T = 100 × 0.5 ^ (未更新天数 / 90) */
export function computeT(daysSinceUpdate = 0, opts = {}) {
  const cfg = { ...DEFAULTS.T, ...opts };
  const d = Math.max(0, Number(daysSinceUpdate) || 0);
  return { T: round2(100 * Math.pow(0.5, d / cfg.halfLifeDays)), days: d };
}

/** 从日期计算未更新天数 */
export function daysSince(dateInput, now = Date.now()) {
  if (typeof dateInput === 'number') return Math.max(0, Math.floor((now - dateInput) / 86400000));
  if (typeof dateInput === 'string') {
    const t = Date.parse(dateInput);
    if (Number.isFinite(t)) return Math.max(0, Math.floor((now - t) / 86400000));
  }
  return null;
}

/**
 * 综合分 S 与状态。
 * @param {{Q:number,R:number,F:number,T:number}} parts
 * @param {{ weights?: {Q:number,R:number,F:number,T:number}, tiers?: Array<{min:number,status:string,label:string}> }} [opts]
 */
export function computeS({ Q, R, F, T }, opts = {}) {
  const w = opts.weights || DEFAULTS.S.weights;
  const tiers = opts.tiers || DEFAULTS.tiers;
  for (const [k, v] of Object.entries({ Q, R, F, T })) {
    if (!Number.isFinite(v)) throw new Error(`computeS: ${k} 不是有效数字`);
    if (v < 0 || v > 100) throw new Error(`computeS: ${k}=${v} 超出 0–100`);
  }
  const raw = w.Q * Q + w.R * R + w.F * F + w.T * T;
  const S = round2(raw);
  const tier = tiers.find((t) => raw >= t.min) || tiers[tiers.length - 1];
  return { S, S1: round1(raw), raw, status: tier.status, statusNote: tier.label };
}

/** 新上线起步分：Q=70, R=70, F=0, T=100 → S=67.5 */
export function scoreNewApp(opts = {}) {
  const s = computeS({ Q: 70, R: 70, F: 0, T: 100 }, opts);
  return { ...s, status: '新上线', statusNote: '首版、无有效评分与分享记录，不落入观察/下架建议档', components: { Q: 70, R: 70, F: 0, T: 100 } };
}

/**
 * 给一个产品/资产记录打分。
 * @param {{ checks: Record<string, 0|3|5>, ratings?: Array, shares?: number, lastUpdatedDays?: number, isNew?: boolean }} app
 * @param {{ checks?: any, weights?: Record<string,number>, R?: object, F?: object, T?: object, S?: object, tiers?: Array }} [opts]
 */
export function scoreApp(app = {}, opts = {}) {
  if (app.isNew) return { ...scoreNewApp({ weights: opts.S?.weights, tiers: opts.tiers || opts.S?.tiers }), isNew: true };
  const q = computeQ(app.checks || {}, opts.checks ?? opts.weights);
  if (q.missing.length || q.invalid.length) {
    throw new Error(`质量分评分不完整：缺少 ${q.missing.join(',') || '无'}；非法 ${q.invalid.join(',') || '无'}`);
  }
  const r = computeR(app.ratings || [], opts.R || {});
  const f = computeF(app.shares || 0, opts.F || {});
  const t = computeT(app.lastUpdatedDays ?? 0, opts.T || {});
  const s = computeS({ Q: q.Q, R: r.R, F: f.F, T: t.T }, { weights: opts.S?.weights, tiers: opts.tiers });
  return {
    S: s.S, S1: s.S1, raw: s.raw, status: s.status, statusNote: s.statusNote,
    components: { Q: q.Q, R: r.R, F: f.F, T: t.T },
    Q: q, R: r, F: f, T: t,
  };
}

/** 通用别名 */
export const scoreProduct = scoreApp;

/**
 * 评分异常检测（阈值 10 / 20 / 5 / 3 / 10，可在 opts 里覆盖）。
 * 规则：同账号 24h ≥10 条；同设备 24h ≥20 条；单应用 1 小时窗口 ≥5 条；同应用 ≥3 条短评完全一致；
 *       单应用 24h 异常评分累计 ≥10 条 → 暂停新评分并转人工。
 */
export function detectAnomalies(ratings = [], opts = {}) {
  const cfg = { ...DEFAULTS.anomalies, ...opts };
  const now = opts.now ?? Date.now();
  const windowMs = 24 * 3600 * 1000;
  const list = ratings.map((r, i) => ({
    idx: i,
    id: r.id ?? `r${i}`,
    appId: r.appId ?? '',
    accountId: r.accountId ?? '',
    deviceId: r.deviceId ?? '',
    text: String(r.text ?? '').trim(),
    score: Number(r.score),
    createdAt: r.createdAt ?? (r.date ? Date.parse(r.date) : now),
  })).filter((r) => Number.isFinite(r.createdAt));

  const flags = new Map();
  const mark = (item, rule) => {
    if (!flags.has(item.id)) flags.set(item.id, new Set());
    flags.get(item.id).add(rule);
  };
  const groupBy = (keyFn) => {
    const m = new Map();
    for (const r of list) {
      const k = keyFn(r);
      if (!k) continue;
      if (!m.has(k)) m.set(k, []);
      m.get(k).push(r);
    }
    return m;
  };
  const sliding = (group, limit, rule, spanMs = windowMs) => {
    const sorted = [...group].sort((a, b) => a.createdAt - b.createdAt);
    for (let i = 0; i < sorted.length; i++) {
      const win = sorted.filter((x) => x.createdAt >= sorted[i].createdAt && x.createdAt - sorted[i].createdAt <= spanMs);
      if (win.length >= limit) win.forEach((x) => mark(x, rule));
    }
  };

  for (const [, group] of groupBy((r) => r.accountId)) sliding(group, cfg.sameAccount24h, 'same-account-24h', windowMs);
  for (const [, group] of groupBy((r) => r.deviceId)) sliding(group, cfg.sameDevice24h, 'same-device-24h', windowMs);
  for (const [, group] of groupBy((r) => r.appId)) sliding(group, cfg.sameHourWindow, 'burst-hour', 3600 * 1000);
  for (const [, group] of groupBy((r) => r.appId)) {
    const byText = new Map();
    for (const r of group) {
      if (!r.text) continue;
      if (!byText.has(r.text)) byText.set(r.text, []);
      byText.get(r.text).push(r);
    }
    for (const [, same] of byText) {
      if (same.length >= cfg.identicalComments) same.forEach((x) => mark(x, 'duplicate-comment'));
    }
  }

  const appStatus = {};
  for (const [, group] of groupBy((r) => r.appId)) {
    let suspended = false, maxAnomalous = 0;
    const sorted = [...group].sort((a, b) => a.createdAt - b.createdAt);
    for (const r of sorted) {
      const in24 = sorted.filter((x) => x.createdAt >= r.createdAt && x.createdAt - r.createdAt <= windowMs);
      const anomalous = in24.filter((x) => flags.has(x.id)).length;
      maxAnomalous = Math.max(maxAnomalous, anomalous);
      if (anomalous >= cfg.appAnomalous24h) suspended = true;
    }
    const totalFlagged = group.filter((x) => flags.has(x.id)).length;
    if (group[0]?.appId) {
      appStatus[group[0].appId] = { anomalous: totalFlagged, suspended, maxAnomalous24h: maxAnomalous };
    }
  }

  const reasons = {};
  for (const [id, set] of flags) reasons[id] = [...set];
  return {
    flagged: [...flags.keys()],
    reasons,
    appStatus,
    counts: {
      total: list.length,
      flagged: flags.size,
      byRule: [...new Set([...flags.values()].flatMap((s) => [...s]))].reduce((acc, rule) => {
        acc[rule] = Object.values(reasons).filter((rs) => rs.includes(rule)).length;
        return acc;
      }, {}),
    },
  };
}

/** 文档算例（应用市场方案 5.2 表） */
export const DOC_EXAMPLES = [
  { name: '成熟优质应用（4.4 星）', Q: 90, R: 85, F: 80, T: 90, expectS: '87.8', expectStatus: '推荐' },
  { name: '普通应用', Q: 75, R: 72, F: 40, T: 70, expectS: '70.0', expectStatus: '正常' },
  { name: '体验较差（3 星左右）', Q: 62, R: 55, F: 15, T: 60, expectS: '55.2', expectStatus: '观察' },
  { name: '长期停更', Q: 78, R: 75, F: 5, T: 20, expectS: '61.3', expectStatus: '观察' },
];

function main(argv) {
  const cmd = argv[0] || 'demo';
  if (cmd === '--help' || cmd === '-h') {
    console.log('用法:\n  node product-score.mjs presets\n  node product-score.mjs demo\n  node product-score.mjs score <item.json> [--preset general|ai|devtool|marketplace]');
    return;
  }
  if (cmd === 'presets') {
    for (const p of listPresets()) console.log(`${p.name}\t${p.label}\t${p.count} 项\t权重合计 ${p.weightTotal}\t${p.description}`);
    return;
  }
  if (cmd === 'demo') {
    console.log('== 综合分算例（S = 0.50Q + 0.25R + 0.10F + 0.15T） ==');
    for (const ex of DOC_EXAMPLES) {
      const r = computeS(ex);
      console.log(`${ex.name}\tQ=${ex.Q} R=${ex.R} F=${ex.F} T=${ex.T}\tS=${r.S1}\t${r.status}`);
    }
    const n = scoreNewApp();
    console.log(`新上线起步分\tQ=70 R=70 F=0 T=100\tS=${n.S1}\t${n.status}`);
    const r80 = computeR([1, 2, 3, 4, 5].map(() => ({ score: 5, daysAgo: 0 })));
    console.log(`R 算例（5 条 5 星）\tR=${r80.R}`);
    console.log('\n== 各预设计分卡 ==');
    for (const p of listPresets()) console.log(`${p.name}\t${p.label}\t${p.count} 项\t权重合计 ${p.weightTotal}`);
    return;
  }
  if (cmd === 'score') {
    const file = argv[1];
    const pi = argv.indexOf('--preset');
    const preset = pi >= 0 ? argv[pi + 1] : DEFAULT_PRESET;
    const app = JSON.parse(fs.readFileSync(file, 'utf8'));
    const s = scoreApp(app, { checks: getPreset(preset).checks });
    console.log(JSON.stringify({ preset, ...s }, null, 2));
    return;
  }
  console.error(`未知命令：${cmd}`);
  process.exitCode = 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2));
}
