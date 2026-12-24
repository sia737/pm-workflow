#!/usr/bin/env node
// rice.mjs — 需求打分与排序（RICE / ICE / WSJF / Kano）+ 敏感性分析（零依赖）
// 用法：
//   node rice.mjs rank items.json            # 默认 RICE
//   node rice.mjs rank items.json --model ICE
//   node rice.mjs sensitivity items.json     # 改 effort ±20% 看排名变化
//   node rice.mjs demo

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const IMPACT_SCALE = {
  massive: 3, high: 2, medium: 1, low: 0.5, minimal: 0.25,
};

function n(v, field) {
  const x = Number(v);
  if (!Number.isFinite(x)) throw new Error(`${field} 必须是数字，收到 ${v}`);
  return x;
}

/** RICE = (Reach × Impact × Confidence) / Effort */
export function riceScore(item) {
  const reach = n(item.reach, 'reach');
  const impact = typeof item.impact === 'string' ? IMPACT_SCALE[item.impact] ?? n(item.impact, 'impact') : n(item.impact, 'impact');
  const confidence = n(item.confidence, 'confidence'); // 0–1
  const effort = n(item.effort, 'effort');
  if (reach < 0 || effort <= 0) throw new Error('reach 必须 ≥0 且 effort 必须 >0');
  if (confidence < 0 || confidence > 1) throw new Error('confidence 必须在 0–1 之间');
  const score = (reach * impact * confidence) / effort;
  return { score: Math.round(score * 100) / 100, reach, impact, confidence, effort };
}

/** ICE = Impact × Confidence × Ease（各 1–10） */
export function iceScore(item) {
  const impact = n(item.impact, 'impact'), confidence = n(item.confidence, 'confidence'), ease = n(item.ease, 'ease');
  for (const [k, v] of Object.entries({ impact, confidence, ease })) {
    if (v < 1 || v > 10) throw new Error(`ICE ${k} 必须在 1–10`);
  }
  const score = impact * confidence * ease;
  return { score, impact, confidence, ease };
}

/** WSJF = 延迟成本 / 工作量；延迟成本 = 业务价值 + 时间关键性 + 风险降低与机会价值（各 1–10） */
export function wsjfScore(item) {
  const bv = n(item.businessValue, 'businessValue');
  const tc = n(item.timeCriticality, 'timeCriticality');
  const rr = n(item.riskReduction, 'riskReduction');
  const js = n(item.jobSize, 'jobSize');
  if (js <= 0) throw new Error('jobSize 必须 > 0');
  const cod = bv + tc + rr;
  return { score: Math.round((cod / js) * 100) / 100, costOfDelay: cod, jobSize: js };
}

/** Kano 分类（功能问题得分 vs 反向问题得分，取值 1–5） */
export function kanoCategory(functional, dysfunctional) {
  const f = n(functional, 'functional'), d = n(dysfunctional, 'dysfunctional');
  if (f >= 4 && d <= 2) return 'Attractive';   // 魅力
  if (f >= 4 && d >= 4) return 'Performance';  // 期望
  if (f <= 2 && d >= 4) return 'Must-be';      // 必备
  if (f <= 2 && d <= 2) return 'Indifferent';  // 无差异
  if (f >= 4 && d <= 2 && f >= 4) return 'Attractive';
  if (f <= 2 && d <= 2) return 'Indifferent';
  if (f <= 2 && d >= 4) return 'Must-be';
  if (f >= 4 && d >= 4) return 'Performance';
  return 'Questionable'; // 无效回答
}

export const MODELS = {
  RICE: riceScore,
  ICE: iceScore,
  WSJF: wsjfScore,
};

/** 排序：返回带名次的结果（同分按原始顺序） */
export function rank(items = [], model = 'RICE') {
  const fn = MODELS[String(model).toUpperCase()];
  if (!fn) throw new Error(`未知模型：${model}（可选 ${Object.keys(MODELS).join('/')}）`);
  const scored = items.map((it, i) => {
    const r = fn(it);
    return { ...it, ...r, _i: i };
  });
  scored.sort((a, b) => b.score - a.score || a._i - b._i);
  return scored.map((s, i) => ({ rank: i + 1, id: s.id ?? `item-${s._i + 1}`, title: s.title ?? '', score: s.score, detail: s }));
}

/**
 * 敏感性分析：逐项扰动 Effort ±delta（其余项不变），看单个需求的排名区间。
 * 这样能回答「如果这个需求高估/低估了工时，它还会排在前面吗」。
 */
export function riceSensitivity(items = [], delta = 0.2) {
  const base = rank(items, 'RICE');
  const scoreOf = (it) => riceScore(it).score;
  const pos = (arr, id) => arr.find((r) => r.id === id)?.rank ?? 0;
  return base.map((r) => {
    const item = items.find((it) => (it.id ?? '') === r.id) ?? items.find((it, i) => `item-${i + 1}` === r.id);
    if (!item) return { id: r.id, title: r.title, baseRank: r.rank, bestRank: r.rank, worstRank: r.rank, stable: true };
    const eff = Number(item.effort);
    const lowScore = scoreOf({ ...item, effort: eff * (1 - delta) });
    const highScore = scoreOf({ ...item, effort: eff * (1 + delta) });
    const rankIf = (score) => 1 + base.filter((b) => b.id !== r.id && b.score > score).length;
    // 同分时按原顺序（id 在前），所以用 > 而不是 >=
    const lowRank = rankIf(lowScore);
    const highRank = rankIf(highScore);
    const best = Math.min(r.rank, lowRank, highRank);
    const worst = Math.max(r.rank, lowRank, highRank);
    return {
      id: r.id, title: r.title, baseRank: r.rank, score: r.score,
      lowEffortRank: lowRank, highEffortRank: highRank,
      bestRank: best, worstRank: worst, stable: best === worst,
    };
  });
}

function main(argv) {
  const [cmd, file, ...rest] = argv;
  if (!cmd || cmd === '-h' || cmd === '--help') {
    console.log('用法：\n  node rice.mjs rank items.json [--model RICE|ICE|WSJF]\n  node rice.mjs sensitivity items.json [--delta 0.2]\n  node rice.mjs demo');
    return;
  }
  if (cmd === 'demo') {
    const items = [
      { id: 'REQ-001', title: '评分系统', reach: 5000, impact: 'high', confidence: 0.8, effort: 3 },
      { id: 'REQ-002', title: '开发者注册与免费上架', reach: 800, impact: 'massive', confidence: 0.7, effort: 8 },
      { id: 'REQ-003', title: '付费应用与分成', reach: 1200, impact: 'medium', confidence: 0.5, effort: 10 },
      { id: 'REQ-004', title: '发现页信息架构改版', reach: 6000, impact: 'high', confidence: 0.9, effort: 5 },
    ];
    console.log('== RICE 排名 ==');
    for (const r of rank(items, 'RICE')) console.log(`${r.rank}. ${r.id} ${r.title}\tRICE=${r.score}`);
    console.log('\n== 敏感性（Effort ±20%） ==');
    for (const r of riceSensitivity(items)) console.log(`${r.id} ${r.title}\t基准=${r.baseRank}\t最好=${r.bestRank}\t最差=${r.worstRank}\t${r.stable ? '稳定' : '会变'}`);
    return;
  }
  if (cmd === 'rank' || cmd === 'sensitivity') {
    const items = JSON.parse(fs.readFileSync(file, 'utf8'));
    const modelArg = rest.indexOf('--model');
    const model = modelArg >= 0 ? rest[modelArg + 1] : 'RICE';
    const deltaArg = rest.indexOf('--delta');
    const delta = deltaArg >= 0 ? Number(rest[deltaArg + 1]) : 0.2;
    const out = cmd === 'rank' ? rank(items, model) : riceSensitivity(items, delta);
    console.log(JSON.stringify(out, null, 2));
    return;
  }
  console.error(`未知命令：${cmd}`);
  process.exitCode = 1;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) main(process.argv.slice(2));
