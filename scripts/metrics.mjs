#!/usr/bin/env node
// metrics.mjs — C 端指标分析工具（零依赖）
// 能力：漏斗转化（按人数）、留存队列（D1/D7/D30）、环比/同比、分群对比、关键指标速览
// 用法：
//   node metrics.mjs funnel events.json --steps view,cart,pay
//   node metrics.mjs retention users.json --days 1,7,30
//   node metrics.mjs compare --current 1200 --previous 1000
//   node metrics.mjs demo

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * 漏斗：按步骤人数计算转化率与流失。
 * @param {Array<{step:string, count:number}>} steps 顺序数组
 */
export function funnel(steps = []) {
  if (!Array.isArray(steps) || steps.length === 0) throw new Error('steps 不能为空');
  let prev = steps[0]?.count ?? 0;
  const out = steps.map((s, i) => {
    const count = Number(s.count);
    if (!Number.isFinite(count) || count < 0) throw new Error(`步骤 ${s.step} 的 count 非法`);
    const top = steps[0].count || 0;
    const stepConv = i === 0 ? 1 : (prev > 0 ? count / prev : 0);
    const overall = top > 0 ? count / top : 0;
    const row = {
      step: s.step,
      count,
      stepConv: i === 0 ? 1 : Math.round(stepConv * 10000) / 10000,
      overallConv: Math.round(overall * 10000) / 10000,
      drop: i === 0 ? 0 : Math.max(0, prev - count),
      dropRate: i === 0 ? 0 : (prev > 0 ? Math.round((1 - count / prev) * 10000) / 10000 : 0),
    };
    prev = count;
    return row;
  });
  const first = steps[0].count, last = steps[steps.length - 1].count;
  const biggestDrop = out.slice(1).sort((a, b) => b.drop - a.drop)[0] || null;
  return {
    steps: out,
    totalConv: first > 0 ? Math.round((last / first) * 10000) / 10000 : 0,
    biggestDrop: biggestDrop ? { from: out[out.indexOf(biggestDrop) - 1]?.step, to: biggestDrop.step, drop: biggestDrop.drop, dropRate: biggestDrop.dropRate } : null,
  };
}

/**
 * 从事件流计算顺序漏斗（每个用户按时间顺序推进步骤，不能回退）。
 * @param {Array<{uid:string, step:string, ts?:number}>} events
 * @param {string[]} stepOrder
 */
export function funnelFromEvents(events = [], stepOrder = []) {
  if (!Array.isArray(stepOrder) || stepOrder.length === 0) throw new Error('stepOrder 不能为空');
  const idx = new Map(stepOrder.map((s, i) => [s, i]));
  const byUser = new Map();
  for (const e of events) {
    if (!idx.has(e.step)) continue;
    if (!byUser.has(e.uid)) byUser.set(e.uid, []);
    byUser.get(e.uid).push(e);
  }
  const counts = new Array(stepOrder.length).fill(0);
  for (const [, evs] of byUser) {
    evs.sort((a, b) => (a.ts ?? 0) - (b.ts ?? 0));
    let pos = -1;
    for (const e of evs) {
      const j = idx.get(e.step);
      if (j === pos + 1) { pos = j; counts[j]++; }
    }
  }
  return funnel(stepOrder.map((s, i) => ({ step: s, count: counts[i] })));
}

function toDate(s) {
  if (s instanceof Date) return new Date(Date.UTC(s.getUTCFullYear(), s.getUTCMonth(), s.getUTCDate()));
  const t = String(s).slice(0, 10);
  const d = new Date(t + 'T00:00:00Z');
  if (Number.isNaN(d.getTime())) throw new Error(`日期非法：${s}`);
  return d;
}
function diffDays(a, b) {
  return Math.round((toDate(b).getTime() - toDate(a).getTime()) / 86400000);
}

/**
 * 留存队列：按注册/首访日期分组，计算第 N 天留存（当天有活跃）。
 * @param {Array<{uid:string, cohort:string|Date, active:string[]|Date[]}>} users
 * @param {number[]} days 如 [1,7,30]
 */
export function retention(users = [], days = [1, 7, 30]) {
  if (!Array.isArray(users)) throw new Error('users 必须是数组');
  const cohorts = new Map();
  for (const u of users) {
    if (!u || !u.uid || !u.cohort) continue;
    const c = String(u.cohort).slice(0, 10);
    if (!cohorts.has(c)) cohorts.set(c, []);
    cohorts.get(c).push(u);
  }
  const rows = [];
  for (const [cohort, list] of [...cohorts.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    const size = list.length;
    const actives = list.map((u) => new Set((u.active || []).map((d) => String(d).slice(0, 10))));
    const row = { cohort, size };
    for (const d of days) {
      const date = new Date(toDate(cohort).getTime() + d * 86400000).toISOString().slice(0, 10);
      const retained = actives.filter((set) => set.has(date)).length;
      row[`d${d}`] = size > 0 ? Math.round((retained / size) * 10000) / 10000 : 0;
      row[`d${d}Count`] = retained;
    }
    rows.push(row);
  }
  const avg = {};
  for (const d of days) {
    const vals = rows.map((r) => r[`d${d}`]);
    avg[`d${d}`] = vals.length ? Math.round((vals.reduce((a, b) => a + b, 0) / vals.length) * 10000) / 10000 : 0;
  }
  return { days, rows, average: avg };
}

/** 环比 / 同比 */
export function periodCompare({ current, previous, base = '环比' }) {
  const c = Number(current), p = Number(previous);
  if (!Number.isFinite(c) || !Number.isFinite(p)) throw new Error('current/previous 必须是数字');
  const change = c - p;
  const pct = p !== 0 ? Math.round((change / Math.abs(p)) * 10000) / 100 : null;
  const direction = change > 0 ? 'up' : change < 0 ? 'down' : 'flat';
  return { base, current: c, previous: p, change, pct, direction };
}

/** 分群对比：按 key 分组聚合 metric 的均值/合计/人数 */
export function segmentCompare(rows = [], { key, metric }) {
  if (!key || !metric) throw new Error('需要 key 与 metric');
  const groups = new Map();
  for (const r of rows) {
    const k = String(r[key] ?? '(空)');
    if (!groups.has(k)) groups.set(k, { key: k, n: 0, sum: 0, values: [] });
    const g = groups.get(k);
    const v = Number(r[metric]);
    if (!Number.isFinite(v)) continue;
    g.n++; g.sum += v; g.values.push(v);
  }
  const out = [...groups.values()].map((g) => ({
    key: g.key, n: g.n,
    average: g.n ? Math.round((g.sum / g.n) * 10000) / 10000 : 0,
    total: Math.round(g.sum * 10000) / 10000,
    median: g.values.sort((a, b) => a - b)[Math.floor((g.n - 1) / 2)] ?? 0,
  })).sort((a, b) => b.n - a.n);
  return out;
}

/** 指标速览：给定一组指标数值，返回格式化百分比与差值描述 */
export function kpiSnapshot(items = []) {
  return items.map((it) => {
    const v = Number(it.value);
    return {
      name: it.name,
      value: v,
      display: it.percent ? `${(v * 100).toFixed(2)}%` : String(v),
      unit: it.unit || '',
      note: it.note || '',
    };
  });
}

function main(argv) {
  const [cmd, ...rest] = argv;
  const arg = (name, def) => { const i = rest.indexOf(name); return i >= 0 && rest[i + 1] !== undefined ? rest[i + 1] : def; };
  if (!cmd || cmd === '-h' || cmd === '--help') {
    console.log('用法：\n  node metrics.mjs funnel events.json --steps view,cart,pay\n  node metrics.mjs retention users.json --days 1,7,30\n  node metrics.mjs compare --current 1200 --previous 1000 [--yoy]\n  node metrics.mjs demo');
    return;
  }
  if (cmd === 'funnel') {
    const events = JSON.parse(fs.readFileSync(rest[0], 'utf8'));
    const steps = arg('--steps', '').split(',').filter(Boolean);
    console.log(JSON.stringify(steps.length ? funnelFromEvents(events, steps) : funnel(events), null, 2));
    return;
  }
  if (cmd === 'retention') {
    const users = JSON.parse(fs.readFileSync(rest[0], 'utf8'));
    const days = arg('--days', '1,7,30').split(',').map(Number);
    console.log(JSON.stringify(retention(users, days), null, 2));
    return;
  }
  if (cmd === 'compare') {
    console.log(JSON.stringify(periodCompare({ current: Number(arg('--current')), previous: Number(arg('--previous')), base: rest.includes('--yoy') ? '同比' : '环比' }), null, 2));
    return;
  }
  if (cmd === 'demo') {
    console.log('== 漏斗 ==');
    console.log(JSON.stringify(funnel([{ step: '进入商品页', count: 10000 }, { step: '加入购物车', count: 3200 }, { step: '进入结算', count: 2400 }, { step: '支付成功', count: 1680 }]), null, 2));
    console.log('\n== 留存 ==');
    const users = [
      { uid: 'u1', cohort: '2026-12-01', active: ['2026-12-02', '2026-12-08', '2026-12-31'] },
      { uid: 'u2', cohort: '2026-12-01', active: ['2026-12-02'] },
      { uid: 'u3', cohort: '2026-12-01', active: ['2026-12-08'] },
      { uid: 'u4', cohort: '2026-12-01', active: [] },
      { uid: 'u5', cohort: '2026-12-02', active: ['2026-12-03', '2026-12-09'] },
    ];
    console.log(JSON.stringify(retention(users, [1, 7, 30]), null, 2));
    console.log('\n== 环比 ==');
    console.log(JSON.stringify(periodCompare({ current: 1200, previous: 1000 }), null, 2));
    return;
  }
  console.error(`未知命令：${cmd}`);
  process.exitCode = 1;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) main(process.argv.slice(2));
