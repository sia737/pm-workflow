#!/usr/bin/env node
// cost.mjs — AI 产品 token 成本模型（零依赖）
// 能力：单次调用/单会话/月度成本；缓存命中折扣；重试与失败放大；多模型对比；敏感性分析。
// 定价单位：美元 / 百万 token（可换成任意货币，只要全表一致）。
// 用法：
//   node cost.mjs calc --model gpt-class --in 900 --out 300 --calls 6 --sessions 20000
//   node cost.mjs compare --models a,b --in 900 --out 300 --calls 6 --sessions 20000
//   node cost.mjs sensitivity --model a --in 900 --out 300 --calls 6 --sessions 20000 --volume-mult 3
//   node cost.mjs demo
//
// 定价表在脚本内 DEFAULT_PRICING，可用 --pricing pricing.json 覆盖：
//   { "models": { "a": { "inputPerMTok": 0.15, "outputPerMTok": 0.6, "cachedInputPerMTok": 0.075 } } }

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** 默认定价（示例档位，美元 / 百万 token；真实报价请用 --pricing 覆盖） */
export const DEFAULT_PRICING = {
  models: {
    'small-class': { inputPerMTok: 0.15, outputPerMTok: 0.6, cachedInputPerMTok: 0.075 },
    'mid-class': { inputPerMTok: 1.0, outputPerMTok: 4.0, cachedInputPerMTok: 0.5 },
    'large-class': { inputPerMTok: 5.0, outputPerMTok: 15.0, cachedInputPerMTok: 2.5 },
  },
};

/** 数值修约 */
export function round4(x) { return Math.round((x + Number.EPSILON) * 10000) / 10000; }
export function round2(x) { return Math.round((x + Number.EPSILON) * 100) / 100; }

function getPrice(pricing, model) {
  const m = pricing?.models?.[model];
  if (!m) throw new Error(`未知模型：${model}（可用：${Object.keys(pricing?.models || {}).join(' / ')}）`);
  const inputPerMTok = Number(m.inputPerMTok);
  const outputPerMTok = Number(m.outputPerMTok);
  const cachedInputPerMTok = Number.isFinite(Number(m.cachedInputPerMTok)) ? Number(m.cachedInputPerMTok) : inputPerMTok;
  if (!(inputPerMTok >= 0 && outputPerMTok >= 0)) throw new Error(`模型 ${model} 的定价非法`);
  return { inputPerMTok, outputPerMTok, cachedInputPerMTok };
}

/**
 * 单次调用成本。
 * @param {{ model:string, inputTokens:number, outputTokens:number, cacheHitRate?:number, pricing?:any }} args
 */
export function callCost({ model, inputTokens, outputTokens, cacheHitRate = 0, pricing = DEFAULT_PRICING }) {
  const price = getPrice(pricing, model);
  const inTok = Number(inputTokens), outTok = Number(outputTokens);
  if (!(inTok >= 0 && outTok >= 0)) throw new Error('inputTokens / outputTokens 必须 ≥ 0');
  const hit = Math.min(1, Math.max(0, Number(cacheHitRate) || 0));
  const cachedTokens = inTok * hit;
  const uncachedTokens = inTok - cachedTokens;
  const inputCost = (uncachedTokens * price.inputPerMTok + cachedTokens * price.cachedInputPerMTok) / 1e6;
  const outputCost = outTok * price.outputPerMTok / 1e6;
  return {
    model, inputTokens: inTok, outputTokens: outTok, cacheHitRate: hit,
    cachedTokens, uncachedTokens,
    inputCost: round4(inputCost), outputCost: round4(outputCost),
    totalCost: round4(inputCost + outputCost),
  };
}

/**
 * 单会话成本（一次会话里多次调用）与月度成本。
 * @param {{ model:string, inputTokens:number, outputTokens:number, callsPerSession?:number,
 *           retryRate?:number, cacheHitRate?:number, sessionsPerMonth?:number, pricing?:any }} args
 * - callsPerSession 默认 1；retryRate 0–1（失败重试导致的额外调用比例，默认 0）
 * - 月度总 = 单会话 × 会话数
 */
export function sessionCost({
  model, inputTokens, outputTokens,
  callsPerSession = 1, retryRate = 0, cacheHitRate = 0, sessionsPerMonth = 0, pricing = DEFAULT_PRICING,
}) {
  const calls = Number(callsPerSession);
  if (!(calls > 0)) throw new Error('callsPerSession 必须 > 0');
  const retry = Math.min(1, Math.max(0, Number(retryRate) || 0));
  const effectiveCalls = calls * (1 + retry);
  const single = callCost({ model, inputTokens, outputTokens, cacheHitRate, pricing });
  const perSession = {
    model,
    calls: round2(effectiveCalls),
    inputTokensTotal: round2(single.inputTokens * effectiveCalls),
    outputTokensTotal: round2(single.outputTokens * effectiveCalls),
    inputCost: round4(single.inputCost * effectiveCalls),
    outputCost: round4(single.outputCost * effectiveCalls),
    totalCost: round4(single.totalCost * effectiveCalls),
  };
  const sessions = Number(sessionsPerMonth) || 0;
  const monthly = {
    sessions,
    totalCost: round2(perSession.totalCost * sessions),
    inputCost: round2(perSession.inputCost * sessions),
    outputCost: round2(perSession.outputCost * sessions),
    perSessionCost: perSession.totalCost,
  };
  return { model, perCall: single, perSession, monthly };
}

/** 多模型对比（同用量） */
export function compareModels({ models = [], inputTokens, outputTokens, callsPerSession = 1, retryRate = 0, cacheHitRate = 0, sessionsPerMonth = 0, pricing = DEFAULT_PRICING }) {
  return models.map((m) => sessionCost({ model: m, inputTokens, outputTokens, callsPerSession, retryRate, cacheHitRate, sessionsPerMonth, pricing }));
}

/**
 * 敏感性分析：看单会话成本随变量变化（每条链路对同一变量做多档取值）。
 * @param {{ model:string, inputTokens:number, outputTokens:number, callsPerSession?:number,
 *           retryRate?:number, cacheHitRate?:number, sessionsPerMonth?:number, pricing?:any,
 *           volumeMult?:number, tokenMult?:number, outputMult?:number }} args
 */
export function costSensitivity(args = {}) {
  const {
    model, inputTokens, outputTokens, callsPerSession = 1, retryRate = 0, cacheHitRate = 0, sessionsPerMonth = 0,
    pricing = DEFAULT_PRICING, volumeMult = 3, tokenMult = 1.2, outputMult = 1.5,
  } = args;
  const base = sessionCost({ model, inputTokens, outputTokens, callsPerSession, retryRate, cacheHitRate, sessionsPerMonth, pricing });
  const vol = sessionCost({ model, inputTokens, outputTokens, callsPerSession, retryRate, cacheHitRate, sessionsPerMonth: sessionsPerMonth * volumeMult, pricing });
  const longerInput = sessionCost({ model, inputTokens: inputTokens * tokenMult, outputTokens, callsPerSession, retryRate, cacheHitRate, sessionsPerMonth, pricing });
  const longerOutput = sessionCost({ model, inputTokens, outputTokens: outputTokens * outputMult, callsPerSession, retryRate, cacheHitRate, sessionsPerMonth, pricing });
  const moreCalls = sessionCost({ model, inputTokens, outputTokens, callsPerSession: callsPerSession * 2, retryRate, cacheHitRate, sessionsPerMonth, pricing });
  const cached = sessionCost({ model, inputTokens, outputTokens, callsPerSession, retryRate, cacheHitRate: Math.min(1, Number(cacheHitRate) + 0.4), sessionsPerMonth, pricing });
  return {
    base: base.monthly,
    scenarios: [
      { name: `会话量 ×${volumeMult}`, monthlyCost: vol.monthly.totalCost, delta: round2(vol.monthly.totalCost - base.monthly.totalCost), multiplier: base.monthly.totalCost ? round2(vol.monthly.totalCost / base.monthly.totalCost) : null },
      { name: `输入 token ×${tokenMult}`, monthlyCost: longerInput.monthly.totalCost, delta: round2(longerInput.monthly.totalCost - base.monthly.totalCost), multiplier: base.monthly.totalCost ? round2(longerInput.monthly.totalCost / base.monthly.totalCost) : null },
      { name: `输出 token ×${outputMult}`, monthlyCost: longerOutput.monthly.totalCost, delta: round2(longerOutput.monthly.totalCost - base.monthly.totalCost), multiplier: base.monthly.totalCost ? round2(longerOutput.monthly.totalCost / base.monthly.totalCost) : null },
      { name: '调用次数 ×2', monthlyCost: moreCalls.monthly.totalCost, delta: round2(moreCalls.monthly.totalCost - base.monthly.totalCost), multiplier: base.monthly.totalCost ? round2(moreCalls.monthly.totalCost / base.monthly.totalCost) : null },
      { name: '缓存命中 +40pp', monthlyCost: cached.monthly.totalCost, delta: round2(cached.monthly.totalCost - base.monthly.totalCost), multiplier: base.monthly.totalCost ? round2(cached.monthly.totalCost / base.monthly.totalCost) : null },
    ],
  };
}

/** 给定预算反推可支撑的会话数 / 或给定会话数算每会话预算 */
export function budgetFit({ monthlyBudget, perSessionCost }) {
  const b = Number(monthlyBudget), c = Number(perSessionCost);
  if (!(b >= 0) || !(c > 0)) throw new Error('monthlyBudget ≥ 0 且 perSessionCost > 0');
  const sessions = Math.floor(b / c);
  return { monthlyBudget: b, perSessionCost: c, sessions, cost: round4(sessions * c), leftover: round4(b - sessions * c) };
}

function main(argv) {
  const [cmd, ...rest] = argv;
  const arg = (name, def) => { const i = rest.indexOf(name); return i >= 0 && rest[i + 1] !== undefined ? rest[i + 1] : def; };
  if (!cmd || cmd === '-h' || cmd === '--help') {
    console.log('用法：\n  node cost.mjs calc --model small-class --in 900 --out 300 --calls 6 --sessions 20000 [--cache 0.3] [--retry 0.05]\n  node cost.mjs compare --models small-class,mid-class --in 900 --out 300 --calls 6 --sessions 20000\n  node cost.mjs sensitivity --model mid-class --in 900 --out 300 --calls 6 --sessions 20000\n  node cost.mjs budget --budget 1000 --per-session 0.01\n  node cost.mjs demo');
    return;
  }
  const pricing = arg('--pricing') ? JSON.parse(fs.readFileSync(arg('--pricing'), 'utf8')) : DEFAULT_PRICING;
  const jsonOut = rest.includes('--json');
  const n = (name, def = 0) => Number(arg(name, def));
  if (cmd === 'calc') {
    const r = sessionCost({ model: arg('--model', 'mid-class'), inputTokens: n('--in'), outputTokens: n('--out'), callsPerSession: n('--calls', 1), retryRate: n('--retry'), cacheHitRate: n('--cache'), sessionsPerMonth: n('--sessions'), pricing });
    if (jsonOut) { console.log(JSON.stringify(r, null, 2)); return; }
    console.log(`模型 ${r.model}：单次 $${r.perCall.totalCost} → 单会话 $${r.perSession.totalCost}（${r.perSession.calls} 次调用）→ 月度 $${r.monthly.totalCost}（${r.monthly.sessions} 会话）`);
    return;
  }
  if (cmd === 'compare') {
    const models = String(arg('--models', 'small-class,mid-class')).split(',').map((s) => s.trim()).filter(Boolean);
    const r = compareModels({ models, inputTokens: n('--in'), outputTokens: n('--out'), callsPerSession: n('--calls', 1), retryRate: n('--retry'), cacheHitRate: n('--cache'), sessionsPerMonth: n('--sessions'), pricing });
    if (jsonOut) { console.log(JSON.stringify(r, null, 2)); return; }
    for (const x of r) console.log(`${x.model}\t单会话 $${x.perSession.totalCost}\t月度 $${x.monthly.totalCost}`);
    return;
  }
  if (cmd === 'sensitivity') {
    const r = costSensitivity({ model: arg('--model', 'mid-class'), inputTokens: n('--in'), outputTokens: n('--out'), callsPerSession: n('--calls', 1), retryRate: n('--retry'), cacheHitRate: n('--cache'), sessionsPerMonth: n('--sessions'), pricing, volumeMult: n('--volume-mult', 3), tokenMult: n('--token-mult', 1.2), outputMult: n('--output-mult', 1.5) });
    if (jsonOut) { console.log(JSON.stringify(r, null, 2)); return; }
    console.log(`基准月度 $${r.base.totalCost}`);
    for (const s of r.scenarios) console.log(`  ${s.name}\t$${s.monthlyCost}\t(Δ$${s.delta}${s.multiplier !== null ? '，×' + s.multiplier : ''})`);
    return;
  }
  if (cmd === 'budget') {
    const r = budgetFit({ monthlyBudget: n('--budget'), perSessionCost: n('--per-session') });
    if (jsonOut) { console.log(JSON.stringify(r, null, 2)); return; }
    console.log(`月度预算 $${r.monthlyBudget} 可支撑 ${r.sessions} 次会话，花费 $${r.cost}（余 $${r.leftover}）`);
    return;
  }
  if (cmd === 'demo') {
    const r = sessionCost({ model: 'mid-class', inputTokens: 900, outputTokens: 300, callsPerSession: 6, retryRate: 0.05, cacheHitRate: 0.3, sessionsPerMonth: 20000 });
    console.log(JSON.stringify(r, null, 2));
    return;
  }
  console.error(`未知命令：${cmd}`);
  process.exitCode = 1;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) main(process.argv.slice(2));
