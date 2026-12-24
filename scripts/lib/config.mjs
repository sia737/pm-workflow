// lib/config.mjs — 集中配置：默认值 + pm.config.json 加载 + 校验
// 所有可调参数（文档 schema、需求池枚举、周检阈值、评分模型权重/先验/状态分档/异常阈值）都在这里。
import fs from 'node:fs';
import path from 'node:path';
import { DEFAULTS as SCORE_DEFAULTS, DEFAULT_PRESET, getPreset, hasPreset, listPresets } from '../product-score.mjs';

export const CONFIG_FILE = 'pm.config.json';

const clone = (v) => (typeof structuredClone === 'function' ? structuredClone(v) : JSON.parse(JSON.stringify(v)));
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

export const DEFAULT_CONFIG = Object.freeze({
  schemaVersion: 1,
  root: 'pm',
  docs: {
    requiredFrontmatter: ['type', 'title', 'project', 'status', 'owner', 'created', 'updated'],
    statuses: ['draft', 'review', 'approved', 'done', 'active', 'archived'],
    experimentStatuses: ['draft', 'running', 'inconclusive', 'shipped', 'rolled-back', 'archived', 'done'],
    prdSections: ['背景与目标', '用户故事', '流程', '需求清单', '规则与边界', '验收标准', '风险'],
    types: {
      insights: 'insight',
      competitors: 'competitor',
      prd: 'prd',
      reviews: 'review',
      retros: 'retro',
      delivery: 'delivery-plan',
    },
    allowInsightTypes: ['insight', 'experiment'],
    placeholderPattern: '\\{\\{[^}]*\\}\\}',
  },
  backlog: {
    statuses: ['待评估', '已立项', 'PRD中', '评审中', '开发中', '已上线', '搁置'],
    priorities: ['P0', 'P1', 'P2', 'P3'],
    requiredFields: ['id', 'title', 'source', 'persona', 'problem', 'value', 'priority', 'status', 'owner', 'createdAt', 'updatedAt'],
    valueFields: ['user', 'business', 'cost', 'confidence'],
    idPattern: '^REQ-\\d{3,}$',
    needsPrdStatuses: ['评审中', '开发中', '已上线'],
    shelfStatus: '搁置',
  },
  report: {
    staleDays: 14,
    dueSoonDays: 7,
    milestoneSoonDays: 3,
  },
  score: {
    // 记分卡：preset 选领域预设（general / ai / devtool / marketplace）；checks 非 null 时整表自定义覆盖
    preset: DEFAULT_PRESET,
    checks: null,
    R: { ...SCORE_DEFAULTS.R },
    F: { ...SCORE_DEFAULTS.F },
    T: { ...SCORE_DEFAULTS.T },
    S: { weights: { ...SCORE_DEFAULTS.S.weights } },
    tiers: clone(SCORE_DEFAULTS.tiers),
    anomalies: { ...SCORE_DEFAULTS.anomalies },
  },
});

/** 深合并：对象逐键合并，数组与标量由用户值覆盖 */
export function deepMerge(base, over) {
  if (!isObj(over)) return Array.isArray(over) ? clone(over) : over;
  const out = isObj(base) ? clone(base) : {};
  for (const [k, v] of Object.entries(over)) {
    if (v === undefined) continue;
    out[k] = isObj(v) && isObj(out[k]) ? deepMerge(out[k], v) : clone(v);
  }
  return out;
}

const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;

/**
 * 校验配置对象，返回错误列表（空数组 = 通过）。
 * @param {ReturnType<typeof clone>} cfg
 * @returns {string[]}
 */
export function validateConfig(cfg) {
  const errs = [];
  if (!isObj(cfg)) return ['配置必须是 JSON 对象'];
  if (cfg.schemaVersion !== 1) errs.push(`schemaVersion 必须为 1（当前 ${JSON.stringify(cfg.schemaVersion)}）`);
  if (typeof cfg.root !== 'string' || !cfg.root.trim()) errs.push('root 必须是非空字符串（如 "pm"）');

  const d = cfg.docs || {};
  for (const k of ['requiredFrontmatter', 'statuses', 'experimentStatuses', 'prdSections', 'allowInsightTypes']) {
    if (!Array.isArray(d[k]) || d[k].length === 0) errs.push(`docs.${k} 必须是非空数组`);
  }
  if (!isObj(d.types)) errs.push('docs.types 必须是对象（目录名 → type）');
  if (typeof d.placeholderPattern !== 'string') errs.push('docs.placeholderPattern 必须是字符串');
  else { try { new RegExp(d.placeholderPattern); } catch { errs.push('docs.placeholderPattern 不是合法正则'); } }

  const b = cfg.backlog || {};
  for (const k of ['statuses', 'priorities', 'requiredFields', 'valueFields', 'needsPrdStatuses']) {
    if (!Array.isArray(b[k]) || b[k].length === 0) errs.push(`backlog.${k} 必须是非空数组`);
  }
  if (typeof b.idPattern !== 'string') errs.push('backlog.idPattern 必须是字符串');
  else { try { new RegExp(b.idPattern); } catch { errs.push('backlog.idPattern 不是合法正则'); } }
  if (typeof b.shelfStatus !== 'string' || !b.statuses?.includes(b.shelfStatus)) errs.push('backlog.shelfStatus 必须是 backlog.statuses 之一');

  const r = cfg.report || {};
  for (const k of ['staleDays', 'dueSoonDays', 'milestoneSoonDays']) {
    if (!Number.isFinite(r[k]) || r[k] <= 0) errs.push(`report.${k} 必须是正数`);
  }

  const s = cfg.score || {};
  // 记分卡校验：preset 必须已知；checks 为 null 时用 preset，否则必须是合法检查项数组；
  // 兼容旧式 score.weights（作用在 marketplace 记分卡上）
  if (!hasPreset(s.preset)) errs.push(`score.preset 未知：${JSON.stringify(s.preset)}（可选：${listPresets().map((p) => p.name).join(' / ')}）`);
  if (s.checks === null || s.checks === undefined) {
    // 用 preset，无需再校验 checks
  } else if (!Array.isArray(s.checks) || s.checks.length === 0) {
    errs.push('score.checks 必须是非空数组或 null（null 表示用 score.preset）');
  } else {
    const seenIds = new Set();
    let total = 0;
    s.checks.forEach((c, i) => {
      if (!isObj(c)) { errs.push(`score.checks[${i}] 必须是对象`); return; }
      if (!c.id || typeof c.id !== 'string') errs.push(`score.checks[${i}].id 必须是非空字符串`);
      else if (seenIds.has(c.id)) errs.push(`score.checks 存在重复 id：${c.id}`);
      else seenIds.add(c.id);
      if (!Number.isFinite(Number(c.weight)) || Number(c.weight) < 0) errs.push(`score.checks[${i}].weight 必须是非负数`);
      else total += Number(c.weight);
      if (typeof c.name !== 'string' || !c.name.trim()) errs.push(`score.checks[${i}].name 必须是非空字符串`);
    });
    if (!near(total, 100, 0.01)) errs.push(`score.checks 权重合计必须为 100（当前 ${total}）`);
  }
  for (const sec of ['R', 'F', 'T', 'anomalies', 'S']) {
    if (!isObj(s[sec])) errs.push(`score.${sec} 必须是对象`);
  }
  if (isObj(s.S)) {
    const w = s.S.weights || {};
    const total = ['Q', 'R', 'F', 'T'].reduce((a, k) => a + Number(w[k] || 0), 0);
    if (!near(total, 1, 0.001)) errs.push(`score.S.weights 合计必须为 1（当前 ${total}）`);
  }
  if (!Array.isArray(s.tiers) || s.tiers.length === 0) errs.push('score.tiers 必须是非空数组');
  else {
    for (let i = 0; i < s.tiers.length; i++) {
      const t = s.tiers[i];
      if (!isObj(t) || typeof t.status !== 'string' || typeof t.label !== 'string') errs.push(`score.tiers[${i}] 需要 status 与 label`);
      if (isObj(t) && !Number.isFinite(t.min) && t.min !== -Infinity && t.min !== null && t.min !== undefined) errs.push(`score.tiers[${i}].min 必须是数字或 -Infinity（JSON 用 null 表示）`);
      if (i > 0 && isObj(t) && isObj(s.tiers[i - 1]) && Number(t.min) > Number(s.tiers[i - 1].min)) errs.push('score.tiers 必须按 min 从高到低排列');    }
  }
  if (isObj(s.R)) {
    for (const k of ['halfLifeDays', 'C', 'priorM', 'minValid', 'fallback']) {
      if (!Number.isFinite(s.R[k])) errs.push(`score.R.${k} 必须是数字`);
    }
  }
  if (isObj(s.F)) for (const k of ['perShare', 'max']) if (!Number.isFinite(s.F[k])) errs.push(`score.F.${k} 必须是数字`);
  if (isObj(s.T) && !Number.isFinite(s.T.halfLifeDays)) errs.push('score.T.halfLifeDays 必须是数字');
  if (isObj(s.anomalies)) {
    for (const k of Object.keys(SCORE_DEFAULTS.anomalies)) {
      if (!Number.isFinite(s.anomalies[k])) errs.push(`score.anomalies.${k} 必须是数字`);
    }
  }
  return errs;
}

/** JSON 不支持 -Infinity：tiers 的 min 允许用 null 表示最低档 */
function normalizeTiers(tiers) {
  return tiers.map((t, i) => ({ ...t, min: t.min === null ? -Infinity : i === tiers.length - 1 && t.min === undefined ? -Infinity : t.min }));
}

/**
 * 加载配置：默认值 ← 工作区根下 pm.config.json（或显式路径）覆盖，然后校验。
 * @param {string} root 工作区根目录
 * @param {{ configPath?: string }} [opts]
 * @returns {{ config: any, source: 'file'|'defaults', path: string|null }}
 */
export function loadConfig(root, opts = {}) {
  const configPath = opts.configPath
    || process.env.PM_CONFIG
    || path.join(root, CONFIG_FILE);
  let user = {};
  let source = 'defaults';
  let usedPath = null;
  if (configPath && fs.existsSync(configPath)) {
    let raw;
    try { raw = JSON.parse(fs.readFileSync(configPath, 'utf8')); }
    catch (e) { throw new Error(`配置文件不是合法 JSON：${configPath}（${e.message}）`); }
    user = raw;
    source = 'file';
    usedPath = configPath;
  }
  const merged = deepMerge(DEFAULT_CONFIG, user);
  // 兼容旧式 score.weights：作用在 marketplace 记分卡上（并切到该预设）
  if (user && user.score && user.score.weights && !user.score.checks && !user.score.preset) {
    const w = user.score.weights;
    merged.score.preset = 'marketplace';
    merged.score.checks = getPreset('marketplace').checks.map((c) => (Number.isFinite(Number(w[c.id])) ? { ...c, weight: Number(w[c.id]) } : c));
  }
  delete merged.score.weights;
  // checks 为 null 时按 preset 解析成实际检查项（供下游直接用；保留 preset 记录来源）
  if (merged.score.checks === null || merged.score.checks === undefined) {
    if (hasPreset(merged.score.preset)) merged.score.checks = getPreset(merged.score.preset).checks;
  }
  merged.score.tiers = normalizeTiers(merged.score.tiers);
  const errors = validateConfig(merged);
  if (errors.length) throw new Error(`配置校验失败（${usedPath || '默认配置'}）：\n  - ${errors.join('\n  - ')}`);
  return { config: merged, source, path: usedPath };
}

/** 生成一份默认 config（preset + 解析后的 checks，方便用户剪改） */
export function defaultConfigJson() {
  const c = clone(DEFAULT_CONFIG);
  c.score.checks = getPreset(c.score.preset).checks;
  c.score.tiers = c.score.tiers.map((t) => ({ ...t, min: t.min === -Infinity || !Number.isFinite(t.min) ? null : t.min }));
  return JSON.stringify(c, null, 2) + '\n';
}
