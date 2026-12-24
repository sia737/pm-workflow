#!/usr/bin/env node
// eval.mjs — AI 产品评测统计（零依赖）
// 能力：通过率与 Wilson 置信区间、按维度通过率、新旧版本配对对比（McNemar 检验）、
//       回归门禁（相对基线退化超过阈值即 fail）、失败样本清单。
// 用法：
//   node eval.mjs run --cases cases.json --preds preds.json [--alpha 0.05]
//   node eval.mjs compare --a predsA.json --b predsB.json [--cases cases.json]
//   node eval.mjs gate --baseline predsBase.json --candidate predsCand.json --cases cases.json [--max-regress 0.02]
//   node eval.mjs demo
//
// 数据约定：
//   cases: [{ id, input?, expected?, dimensions?: string[] }]
//   preds: [{ id, output, pass?: boolean, score?: number, dimensions?: { [dim]: boolean } }]
//   - 若 preds 里有 pass（布尔），以它为准；否则用 cases 的 expected 与 output 做相等/包含判断
//   - dimensions 若给出，按维度统计通过率

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** 标准正态 CDF（与 experiment.mjs 实现一致，零依赖） */
function erf(x) {
  const sign = x < 0 ? -1 : 1;
  const ax = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * ax);
  const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-ax * ax);
  return sign * y;
}
export function normCdf(z) { return 0.5 * (1 + erf(z / Math.SQRT2)); }
export function normInv(p) {
  if (!(p > 0 && p < 1)) throw new Error('normInv: p 必须在 (0,1)');
  const a = [-3.969683028665376e+01, 2.209460984245205e+02, -2.759285104469687e+02, 1.383577518672690e+02, -3.066479806614716e+01, 2.506628277459239e+00];
  const b = [-5.447609879822406e+01, 1.615858368580409e+02, -1.556989798598866e+02, 6.680131188771972e+01, -1.328068155288572e+01];
  const c = [-7.784894002430293e-03, -3.223964580411365e-01, -2.400758277161838e+00, -2.549732539343734e+00, 4.374664141464968e+00, 2.938163982698783e+00];
  const d = [7.784695709041462e-03, 3.224671290700398e-01, 2.445134137142996e+00, 3.754408661907416e+00];
  const pLow = 0.02425, pHigh = 1 - pLow;
  let q, r;
  if (p < pLow) {
    q = Math.sqrt(-2 * Math.log(p));
    return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  }
  if (p <= pHigh) {
    q = p - 0.5; r = q * q;
    return (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
  }
  q = Math.sqrt(-2 * Math.log(1 - p));
  return -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
}

/**
 * Wilson 置信区间（比例的 95% CI 等）。
 * @param {number} k 成功数
 * @param {number} n 总数
 * @param {number} [z] 默认 1.96（95%）
 * @returns {{ lower:number, upper:number, p:number, k:number, n:number }}
 */
export function wilsonInterval(k, n, z = 1.959963984540054) {
  if (!Number.isFinite(k) || !Number.isFinite(n) || n <= 0) throw new Error('wilsonInterval: n 必须 > 0');
  if (k < 0 || k > n) throw new Error('wilsonInterval: k 必须在 [0, n]');
  const p = k / n;
  const z2 = z * z;
  const denom = 1 + z2 / n;
  const center = (p + z2 / (2 * n)) / denom;
  const half = (z * Math.sqrt((p * (1 - p) + z2 / (4 * n)) / n)) / denom;
  return { p, k, n, lower: Math.max(0, center - half), upper: Math.min(1, center + half) };
}

/** 由 cases + preds 判定每条是否通过 */
function judge(cases, preds) {
  const caseById = new Map((cases || []).map((c) => [c.id, c]));
  return (preds || []).map((p) => {
    const c = caseById.get(p.id);
    let pass;
    if (typeof p.pass === 'boolean') pass = p.pass;
    else if (p.score !== undefined && c && c.threshold !== undefined) pass = Number(p.score) >= Number(c.threshold);
    else if (c && c.expected !== undefined && p.output !== undefined) pass = String(p.output).trim() === String(c.expected).trim();
    else pass = false;
    const dims = {};
    if (p.dimensions && typeof p.dimensions === 'object') {
      for (const [d, v] of Object.entries(p.dimensions)) dims[d] = !!v;
    } else if (Array.isArray(c?.dimensions)) {
      for (const d of c.dimensions) dims[d] = pass;
    }
    return { id: p.id, pass, output: p.output, expected: c?.expected, dims };
  });
}

/**
 * 评测运行：通过率、Wilson CI、按维度通过率、失败样本。
 * @param {{ cases: any[], preds: any[], alpha?: number }} args
 */
export function evalRun({ cases = [], preds = [], alpha = 0.05 }) {
  const judged = judge(cases, preds);
  const n = judged.length;
  const k = judged.filter((j) => j.pass).length;
  const p = n > 0 ? k / n : 0;
  const z = normInv(1 - alpha / 2);
  const ci = n > 0 ? wilsonInterval(k, n, z) : { p: 0, k: 0, n: 0, lower: 0, upper: 0 };
  const dimMap = new Map();
  for (const j of judged) {
    for (const [d, ok] of Object.entries(j.dims)) {
      if (!dimMap.has(d)) dimMap.set(d, { total: 0, pass: 0 });
      const s = dimMap.get(d);
      s.total++; if (ok) s.pass++;
    }
  }
  const dimensions = [...dimMap.entries()].map(([name, s]) => {
    const dci = wilsonInterval(s.pass, s.total, z);
    return { name, pass: s.pass, total: s.total, rate: s.total ? s.pass / s.total : 0, ci: [dci.lower, dci.upper] };
  }).sort((a, b) => b.rate - a.rate);
  return {
    n, pass: k, fail: n - k, rate: p, alpha, ci: [ci.lower, ci.upper],
    dimensions,
    failures: judged.filter((j) => !j.pass),
    judged,
  };
}

/**
 * McNemar 精确检验（配对二分类）：
 *   b = A 通过 B 不通过；c = A 不通过 B 通过；n = b + c
 *   双侧 p：2 * Σ_{i=0}^{min(b,c)} C(n,i) / 2^n（截断到 1）
 * 小样本用精确二项，大样本（n>100）可用连续性校正卡方近似（这里始终精确，n 大时用 log 空间避免溢出）。
 */
export function mcnemarP(b, c) {
  const n = b + c;
  if (n === 0) return 1;
  const k = Math.min(b, c);
  // 用 ln C(n,i) 累加避免溢出
  const logFact = (m) => { let s = 0; for (let i = 2; i <= m; i++) s += Math.log(i); return s; };
  const lfn = logFact(n);
  let sum = 0;
  for (let i = 0; i <= k; i++) {
    const ln = lfn - logFact(i) - logFact(n - i) - n * Math.LN2;
    sum += Math.exp(ln);
  }
  return Math.min(1, 2 * sum);
}

/**
 * 新旧版本对比（配对：同一批 case 两个版本都跑过）。
 * @param {{ cases?: any[], a: any[], b: any[], alpha?: number }} args
 * @returns {{ n, aRate, bRate, diff, b, c, p, significant, aOnly, bOnly, bothPass, bothFail }}
 */
export function evalCompare({ cases = [], a = [], b = [], alpha = 0.05 }) {
  const ja = judge(cases, a);
  const jb = judge(cases, b);
  const mapA = new Map(ja.map((x) => [x.id, x]));
  const mapB = new Map(jb.map((x) => [x.id, x]));
  const common = [...mapA.keys()].filter((id) => mapB.has(id));
  if (common.length === 0) throw new Error('evalCompare: 没有共同 id 的样本（需要同一批 case 的两个版本预测）');
  let bothPass = 0, bothFail = 0, aOnly = 0, bOnly = 0;
  for (const id of common) {
    const x = mapA.get(id).pass, y = mapB.get(id).pass;
    if (x && y) bothPass++;
    else if (!x && !y) bothFail++;
    else if (x && !y) aOnly++; // A 通过 B 不通过（b）
    else bOnly++;             // A 不通过 B 通过（c）
  }
  const n = common.length;
  const aRate = (bothPass + aOnly) / n, bRate = (bothPass + bOnly) / n;
  const p = mcnemarP(aOnly, bOnly);
  return {
    n, aRate, bRate, diff: bRate - aRate,
    b: aOnly, c: bOnly, p, alpha, significant: p < alpha,
    bothPass, bothFail, aOnly, bOnly,
    verdict: p < alpha ? (bRate > aRate ? 'B 显著优于 A' : 'B 显著劣于 A') : '无显著差异',
  };
}

/**
 * 回归门禁：候选版本 vs 基线版本。
 *  - maxRegress：允许的整体通过率下降（绝对值，默认 0.02 = 2pp）
 *  - 维度退化：任一维度通过率下降超过 maxDimensionRegress（默认同 maxRegress）也 fail
 *  - 新增失败（baseline 通过但候选失败）超过 maxNewFailures（默认 0 = 不许新增）也 fail
 * @returns {{ passed:boolean, reasons:string[], ... }}
 */
export function evalGate({ cases = [], baseline = [], candidate = [], maxRegress = 0.02, maxDimensionRegress = null, maxNewFailures = 0, alpha = 0.05 }) {
  const base = evalRun({ cases, preds: baseline, alpha });
  const cand = evalRun({ cases, preds: candidate, alpha });
  // 共同样本比较（更严谨）
  const cmp = (() => { try { return evalCompare({ cases, a: baseline, b: candidate, alpha }); } catch { return null; } })();
  const reasons = [];
  const dimLimit = maxDimensionRegress === null ? maxRegress : maxDimensionRegress;
  // 维度对比（按共同 id 重算）
  const baseDim = new Map(base.dimensions.map((d) => [d.name, d]));
  for (const d of cand.dimensions) {
    const b = baseDim.get(d.name);
    if (b && b.rate - d.rate > dimLimit + 1e-12) {
      reasons.push(`维度「${d.name}」通过率 ${(b.rate * 100).toFixed(1)}% → ${(d.rate * 100).toFixed(1)}%，下降 ${((b.rate - d.rate) * 100).toFixed(1)}pp 超过 ${(dimLimit * 100).toFixed(1)}pp`);
    }
  }
  const rateDown = base.rate - cand.rate;
  if (rateDown > maxRegress + 1e-12) {
    reasons.push(`整体通过率 ${(base.rate * 100).toFixed(1)}% → ${(cand.rate * 100).toFixed(1)}%，下降 ${(rateDown * 100).toFixed(1)}pp 超过 ${(maxRegress * 100).toFixed(1)}pp`);
  }
  if (cmp && cmp.aOnly > maxNewFailures) {
    reasons.push(`新增失败样本 ${cmp.aOnly} 条（基线通过、候选失败），超过允许 ${maxNewFailures} 条`);
  }
  return {
    passed: reasons.length === 0,
    reasons,
    baseline: { n: base.n, pass: base.pass, rate: base.rate, ci: base.ci },
    candidate: { n: cand.n, pass: cand.pass, rate: cand.rate, ci: cand.ci },
    compare: cmp,
    limits: { maxRegress, maxDimensionRegress: dimLimit, maxNewFailures },
  };
}

function readJsonArg(file, name) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (e) { throw new Error(`读取 ${name} 失败（${file}）：${e.message}`); }
}

function main(argv) {
  const [cmd, ...rest] = argv;
  const arg = (name, def) => { const i = rest.indexOf(name); return i >= 0 && rest[i + 1] !== undefined ? rest[i + 1] : def; };
  if (!cmd || cmd === '-h' || cmd === '--help') {
    console.log('用法：\n  node eval.mjs run --cases cases.json --preds preds.json [--json]\n  node eval.mjs compare --a a.json --b b.json [--cases cases.json] [--json]\n  node eval.mjs gate --baseline base.json --candidate cand.json --cases cases.json [--max-regress 0.02] [--json]\n  node eval.mjs demo');
    return;
  }
  const jsonOut = rest.includes('--json');
  if (cmd === 'run') {
    const cases = readJsonArg(arg('--cases'), 'cases');
    const preds = readJsonArg(arg('--preds'), 'preds');
    const r = evalRun({ cases, preds, alpha: Number(arg('--alpha', 0.05)) });
    if (jsonOut) { console.log(JSON.stringify(r, null, 2)); return; }
    console.log(`通过率 ${(r.rate * 100).toFixed(1)}%（${r.pass}/${r.n}），${((r.ci[1] - r.ci[0]) * 100).toFixed(0)}% CI [${(r.ci[0] * 100).toFixed(1)}%, ${(r.ci[1] * 100).toFixed(1)}%]`);
    for (const d of r.dimensions) console.log(`  ${d.name}: ${(d.rate * 100).toFixed(1)}% (${d.pass}/${d.total})`);
    if (r.failures.length) console.log(`失败样本：${r.failures.map((f) => f.id).join(', ')}`);
    return;
  }
  if (cmd === 'compare') {
    const a = readJsonArg(arg('--a'), 'a');
    const b = readJsonArg(arg('--b'), 'b');
    const cases = arg('--cases') ? readJsonArg(arg('--cases'), 'cases') : [];
    const r = evalCompare({ cases, a, b, alpha: Number(arg('--alpha', 0.05)) });
    if (jsonOut) { console.log(JSON.stringify(r, null, 2)); return; }
    console.log(`A ${(r.aRate * 100).toFixed(1)}% → B ${(r.bRate * 100).toFixed(1)}%（diff ${(r.diff * 100).toFixed(1)}pp），McNemar p=${r.p.toExponential(3)}：${r.verdict}`);
    console.log(`  A 通过 B 失败 ${r.aOnly} 条；A 失败 B 通过 ${r.bOnly} 条；都通过 ${r.bothPass}；都失败 ${r.bothFail}`);
    return;
  }
  if (cmd === 'gate') {
    const base = readJsonArg(arg('--baseline'), 'baseline');
    const cand = readJsonArg(arg('--candidate'), 'candidate');
    const cases = readJsonArg(arg('--cases'), 'cases');
    const r = evalGate({
      cases, baseline: base, candidate: cand,
      maxRegress: Number(arg('--max-regress', 0.02)),
      maxDimensionRegress: arg('--max-dim-regress', null) === null ? null : Number(arg('--max-dim-regress')),
      maxNewFailures: Number(arg('--max-new-failures', 0)),
    });
    if (jsonOut) { console.log(JSON.stringify(r, null, 2)); process.exitCode = r.passed ? 0 : 1; return; }
    console.log(r.passed ? '✅ 门禁通过' : '❌ 门禁未通过');
    console.log(`  基线 ${(r.baseline.rate * 100).toFixed(1)}%（${r.baseline.pass}/${r.baseline.n}）→ 候选 ${(r.candidate.rate * 100).toFixed(1)}%（${r.candidate.pass}/${r.candidate.n}）`);
    for (const reason of r.reasons) console.log(`  - ${reason}`);
    process.exitCode = r.passed ? 0 : 1;
    return;
  }
  if (cmd === 'demo') {
    console.log(JSON.stringify(evalRun({ cases: [], preds: [], alpha: 0.05 }), null, 2));
    return;
  }
  console.error(`未知命令：${cmd}`);
  process.exitCode = 1;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) main(process.argv.slice(2));
