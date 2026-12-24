#!/usr/bin/env node
// experiment.mjs — C 端 A/B 实验统计工具（零依赖）
// 能力：样本量估算、两比例 z 检验（p 值 + 置信区间）、SRM 卡方检查、护栏指标、综合判定
// 用法：
//   node experiment.mjs sample --baseline 0.10 --mde 0.01
//   node experiment.mjs test --nA 2000 --cA 200 --nB 2000 --cB 240
//   node experiment.mjs srm --observed 1000,1020 --expected 50,50
//   node experiment.mjs demo

import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** 误差函数（Abramowitz–Stegun 7.1.26） */
export function erf(x) {
  const sign = x < 0 ? -1 : 1;
  const ax = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * ax);
  const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-ax * ax);
  return sign * y;
}

/** 标准正态 CDF */
export function normCdf(z) {
  return 0.5 * (1 + erf(z / Math.SQRT2));
}

/** 两尾 p 值：|z| 大于 6 时 erf 近似会饱和成 1，改用渐近尾概率 */
export function normalTwoSidedP(z) {
  const a = Math.abs(z);
  if (a > 6) return Math.min(1, 2 * Math.exp(-0.5 * a * a) / (a * Math.sqrt(2 * Math.PI)));
  return 2 * (1 - normCdf(a));
}


/** 标准正态分位数（Acklam 近似，精度 ~1e-9） */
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

/** 两比例样本量（每组，双侧） */
export function sampleSize({ baseline, mde, alpha = 0.05, power = 0.8 }) {
  const p1 = Number(baseline), delta = Number(mde);
  if (!(p1 > 0 && p1 < 1)) throw new Error('baseline 必须在 (0,1)');
  if (!(delta > 0)) throw new Error('mde 必须 > 0');
  const p2 = Math.max(1e-9, p1 + delta);
  if (p2 >= 1) throw new Error('baseline + mde 必须 < 1');
  const zA = normInv(1 - alpha / 2);
  const zB = normInv(power);
  const pBar = (p1 + p2) / 2;
  const n = Math.pow(zA * Math.sqrt(2 * pBar * (1 - pBar)) + zB * Math.sqrt(p1 * (1 - p1) + p2 * (1 - p2)), 2) / (delta * delta);
  return {
    perArm: Math.ceil(n),
    total: Math.ceil(n) * 2,
    p1, p2: p2,
    alpha, power,
    relativeLift: delta / p1,
  };
}

/** 两比例 z 检验（合并方差）+ 差值的 95% Wald 置信区间 */
export function twoProportionTest({ nA, cA, nB, cB, alpha = 0.05 }) {
  if (![nA, cA, nB, cB].every(Number.isFinite)) throw new Error('nA/cA/nB/cB 必须是数字');
  if (nA <= 0 || nB <= 0) throw new Error('样本量必须 > 0');
  if (cA < 0 || cA > nA || cB < 0 || cB > nB) throw new Error('转化数必须在 [0, n] 内');
  const pA = cA / nA, pB = cB / nB;
  const diff = pB - pA;
  const pooled = (cA + cB) / (nA + nB);
  const sePooled = Math.sqrt(pooled * (1 - pooled) * (1 / nA + 1 / nB));
  const z = sePooled > 0 ? diff / sePooled : 0;
  const pValue = normalTwoSidedP(z);
  const seUnpooled = Math.sqrt(pA * (1 - pA) / nA + pB * (1 - pB) / nB);
  const zA = normInv(1 - alpha / 2);
  const ci = [diff - zA * seUnpooled, diff + zA * seUnpooled];
  return {
    pA, pB, diff,
    lift: pA > 0 ? diff / pA : null,
    z, pValue,
    significant: pValue < alpha,
    alpha,
    ci95: ci,
    ciContainsZero: ci[0] <= 0 && ci[1] >= 0,
  };
}

/** 对数伽马（Lanczos 近似） */
export function logGamma(z) {
  const g = 7;
  const c = [0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059, 12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7];
  if (z < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * z)) - logGamma(1 - z);
  z -= 1;
  let x = c[0];
  for (let i = 1; i < g + 2; i++) x += c[i] / (z + i);
  const t = z + g + 0.5;
  return 0.5 * Math.log(2 * Math.PI) + (z + 0.5) * Math.log(t) - t + Math.log(x);
}

/** 正则化下不完全伽马 P(a,x) */
export function gammaP(a, x) {
  if (x <= 0) return 0;
  if (x < a + 1) {
    let sum = 1 / a, term = sum, n = 0;
    const eps = 1e-12;
    do {
      n++;
      term *= x / (a + n);
      sum += term;
    } while (Math.abs(term) > Math.abs(sum) * eps && n < 10000);
    return sum * Math.exp(-x + a * Math.log(x) - logGamma(a));
  }
  // 连分式求 Q，再 1-Q
  let b = x + 1 - a, c = 1e300, d = 1 / b, h = d;
  for (let i = 1; i < 10000; i++) {
    const an = -i * (i - a);
    b += 2;
    d = an * d + b; if (Math.abs(d) < 1e-300) d = 1e-300;
    c = b + an / c; if (Math.abs(c) < 1e-300) c = 1e-300;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < 1e-12) break;
  }
  return 1 - Math.exp(-x + a * Math.log(x) - logGamma(a)) * h;
}

/** 卡方分布上尾概率 P(X ≥ x) */
export function chiSquareP(x, df) {
  if (x <= 0) return 1;
  return 1 - gammaP(df / 2, x / 2);
}

/**
 * 样本比例失衡检查（SRM, Sample Ratio Mismatch）。
 * @param {{observed:number[], expected:number[]|number, alpha?:number}} args expected 为各项期望占比（自动归一）
 */
export function srmCheck({ observed, expected, alpha = 0.001 }) {
  if (!Array.isArray(observed) || observed.length < 2) throw new Error('observed 至少需要 2 组');
  const total = observed.reduce((a, b) => a + b, 0);
  if (total <= 0) throw new Error('observed 总和必须 > 0');
  let expArr;
  if (Array.isArray(expected)) {
    const sum = expected.reduce((a, b) => a + b, 0);
    if (sum <= 0) throw new Error('expected 总和必须 > 0');
    expArr = expected.map((e) => (e / sum) * total);
  } else {
    const k = observed.length;
    expArr = observed.map(() => total / k);
  }
  let chi2 = 0;
  for (let i = 0; i < observed.length; i++) chi2 += Math.pow(observed[i] - expArr[i], 2) / expArr[i];
  const df = observed.length - 1;
  const pValue = chiSquareP(chi2, df);
  return {
    chi2,
    df,
    pValue,
    passed: pValue >= alpha,
    alpha,
    expected: expArr,
    observedRatio: observed.map((x) => x / total),
    expectedRatio: expArr.map((x) => x / total),
  };
}

/** 护栏指标检查：treatment 相对 control 变化是否越过阈值（绝对值） */
export function guardrailCheck({ control, treatment, higherIsBetter = false, tolerence, tolerance, name = 'guardrail' }) {
  const tol = tolerence ?? tolerance ?? 0;
  const diff = treatment - control;
  const relative = control !== 0 ? diff / control : null;
  const breach = higherIsBetter ? (diff < -Math.abs(tol)) : (diff > Math.abs(tol));
  return { name, control, treatment, diff, relative, tolerance: tol, higherIsBetter, breach: Math.abs(diff) > Math.abs(tol) && (higherIsBetter ? diff < 0 : diff > 0) };
}

/**
 * 综合判定。
 * @param {{ control:{n:number, conv:number}, treatment:{n:number, conv:number}, alpha?:number,
 *           srm?:{observed:number[], expected?:number[]|number, alpha?:number},
 *           guardrails?:Array<{name?:string, control:number, treatment:number, higherIsBetter?:boolean, tolerance?:number}>,
 *           minSamplePerArm?:number }} args
 */
export function evaluateExperiment(args = {}) {
  const { control, treatment, alpha = 0.05, srm, guardrails = [], minSamplePerArm = 0 } = args;
  if (!control || !treatment) throw new Error('需要 control 与 treatment（各含 n, conv）');
  const test = twoProportionTest({ nA: control.n, cA: control.conv, nB: treatment.n, cB: treatment.conv, alpha });
  const reasons = [];
  let decision = '结论：无显著差异';
  let blocked = false; // 被 SRM / 样本量阻断时，后续显著性不得覆盖

  let srmResult = null;
  if (srm) {
    srmResult = srmCheck({ observed: srm.observed, expected: srm.expected ?? [0.5, 0.5], alpha: srm.alpha ?? 0.001 });
    if (!srmResult.passed) {
      decision = '不可判定：SRM 未通过';
      reasons.push(`SRM 未通过（chi2=${srmResult.chi2.toFixed(2)}, p=${srmResult.pValue.toExponential(2)}）`);
      blocked = true;
    }
  }
  if (minSamplePerArm > 0 && (control.n < minSamplePerArm || treatment.n < minSamplePerArm)) {
    if (!blocked) decision = '样本不足，继续观察';
    reasons.push(`每组样本量需 ≥ ${minSamplePerArm}（当前 ${control.n} / ${treatment.n}）`);
    blocked = true;
  }
  const gs = guardrails.map((g) => guardrailCheck(g));
  const breached = gs.filter((g) => g.breach);
  for (const g of breached) {
    reasons.push(`护栏 ${g.name} 变化 ${g.diff} 超出容差 ±${g.tolerance}`);
  }
  if (breached.length) {
    decision = '护栏触发，不建议上线';
  } else if (!blocked) {
    if (test.significant && test.diff > 0) {
      decision = '建议上线';
      reasons.push(`提升显著：${(test.pA * 100).toFixed(2)}% → ${(test.pB * 100).toFixed(2)}%，p=${test.pValue.toExponential(2)}`);
    } else if (test.significant && test.diff < 0) {
      decision = '显著下降，建议回滚/不下线';
      reasons.push(`下降显著：p=${test.pValue.toExponential(2)}`);
    }
  }
  return { decision, reasons, test, srm: srmResult, guardrails: gs };
}

function num(v, d) { const n = Number(v); return Number.isFinite(n) ? n : d; }

function main(argv) {
  const [cmd, ...rest] = argv;
  const arg = (name, def) => {
    const i = rest.indexOf(name);
    return i >= 0 && rest[i + 1] !== undefined ? rest[i + 1] : def;
  };
  if (!cmd || cmd === '-h' || cmd === '--help') {
    console.log('用法：\n  node experiment.mjs sample --baseline 0.10 --mde 0.01 [--alpha 0.05] [--power 0.8]\n  node experiment.mjs test --nA 2000 --cA 200 --nB 2000 --cB 240\n  node experiment.mjs srm --observed 1000,1020 --expected 50,50\n  node experiment.mjs demo');
    return;
  }
  if (cmd === 'sample') {
    console.log(JSON.stringify(sampleSize({ baseline: num(arg('--baseline'), 0.1), mde: num(arg('--mde'), 0.01), alpha: num(arg('--alpha'), 0.05), power: num(arg('--power'), 0.8) }), null, 2));
    return;
  }
  if (cmd === 'test') {
    console.log(JSON.stringify(twoProportionTest({ nA: num(arg('--nA'), 0), cA: num(arg('--cA'), 0), nB: num(arg('--nB'), 0), cB: num(arg('--cB'), 0) }), null, 2));
    return;
  }
  if (cmd === 'srm') {
    const obs = arg('--observed', '').split(',').map(Number);
    const expRaw = arg('--expected', '');
    const exp = expRaw ? expRaw.split(',').map(Number) : undefined;
    console.log(JSON.stringify(srmCheck({ observed: obs, expected: exp }), null, 2));
    return;
  }
  if (cmd === 'demo') {
    console.log('== 样本量（基线 10%，想检出绝对 +1 个百分点） ==');
    console.log(JSON.stringify(sampleSize({ baseline: 0.10, mde: 0.01 }), null, 2));
    console.log('\n== 两比例 z 检验（C 组 10% → 12%，各 2000 人） ==');
    const t = twoProportionTest({ nA: 2000, cA: 200, nB: 2000, cB: 240 });
    console.log(JSON.stringify(t, null, 2));
    console.log('\n== SRM（1000 vs 1020，期望 50:50） ==');
    console.log(JSON.stringify(srmCheck({ observed: [1000, 1020], expected: [50, 50] }), null, 2));
    return;
  }
  console.error(`未知命令：${cmd}`);
  process.exitCode = 1;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) main(process.argv.slice(2));
