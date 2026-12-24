// lib/backlog.mjs — 需求池读写与操作（add / set / rank 写回）
import fs from 'node:fs';
import path from 'node:path';
import { writeJson, dateStr } from './util.mjs';
import { rank as rankItems } from '../rice.mjs';

export function backlogPath(root, config, project) {
  return path.join(root, config.root || 'pm', project, 'backlog.json');
}

export function readBacklog(root, config, project) {
  const file = backlogPath(root, config, project);
  if (!fs.existsSync(file)) {
    const err = new Error(`未找到需求池：${file}`);
    err.code = 'BACKLOG_MISSING';
    throw err;
  }
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!Array.isArray(data.items)) data.items = [];
  return { file, data };
}

export function nextId(items = []) {
  let max = 0;
  for (const it of items) {
    const m = /^REQ-(\d+)$/.exec(String(it.id || ''));
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `REQ-${String(max + 1).padStart(3, '0')}`;
}

const KNOWN = new Set(['id', 'title', 'source', 'persona', 'problem', 'evidence', 'value', 'priority', 'status', 'owner', 'prd', 'reason', 'createdAt', 'updatedAt', 'rice', 'notes']);

/**
 * 新增需求条目。参数可以是 `--key value` 风格的字符串数组或对象。
 * @param {{ root: string, config: any, project: string, fields: Record<string, any>, today?: string }} opts
 */
export function addItem({ root, config, project, fields = {}, today = dateStr() }) {
  const { file, data } = readBacklog(root, config, project);
  const it = { id: fields.id || nextId(data.items) };
  for (const [k, v] of Object.entries(fields)) {
    if (k === 'id' || v === undefined || v === null || v === '') continue;
    if (!KNOWN.has(k)) continue;
    it[k] = k === 'evidence' || k === 'value' || k === 'rice' ? parseStructured(v) : v;
  }
  it.title = it.title || '（待补标题）';
  it.source = it.source || '内部';
  it.persona = it.persona || '（待补）';
  it.problem = it.problem || '（待补）';
  it.evidence = it.evidence || [{ summary: '（待补证据）' }];
  it.value = it.value || { user: 3, business: 3, cost: 3, confidence: 2 };
  it.priority = it.priority || 'P2';
  it.status = it.status || '待评估';
  it.owner = it.owner || '@pm';
  it.prd = it.prd || '';
  it.createdAt = it.createdAt || today;
  it.updatedAt = it.updatedAt || today;
  data.items.push(it);
  data.updatedAt = today;
  writeJson(file, data);
  return it;
}

function parseStructured(v) {
  if (typeof v !== 'string') return v;
  try { return JSON.parse(v); } catch { return v; }
}

/** 修改条目的若干字段（status / priority / owner / prd / reason / title ...） */
export function updateItem({ root, config, project, id, fields = {}, today = dateStr() }) {
  const { file, data } = readBacklog(root, config, project);
  const it = data.items.find((x) => x.id === id);
  if (!it) throw new Error(`未找到需求 ${id}`);
  for (const [k, v] of Object.entries(fields)) {
    if (v === undefined) continue;
    if (k === 'evidence' || k === 'value' || k === 'rice') it[k] = parseStructured(v);
    else if (KNOWN.has(k)) it[k] = v;
  }
  it.updatedAt = today;
  data.updatedAt = today;
  writeJson(file, data);
  return it;
}

export function removeItem({ root, config, project, id, today = dateStr() }) {
  const { file, data } = readBacklog(root, config, project);
  const idx = data.items.findIndex((x) => x.id === id);
  if (idx < 0) throw new Error(`未找到需求 ${id}`);
  const [it] = data.items.splice(idx, 1);
  data.updatedAt = today;
  writeJson(file, data);
  return it;
}

/**
 * 用打分模型排序并写回 priority：
 *  - 对带 `rice`（或 ICE/WSJF 字段）的条目按模型排序
 *  - 按名次映射 P0/P1/P2/P3（第 1 名 P0、2-3 名 P1、4-6 名 P2、其余 P3；可在 opts.quota 覆盖）
 * @returns {{ model: string, ranked: Array, updated: string[] }}
 */
export function rankBacklog({ root, config, project, model = 'RICE', quota = [1, 2, 3], write = true, today = dateStr() }) {
  const { file, data } = readBacklog(root, config, project);
  const m = String(model).toUpperCase();
  const candidates = [];
  for (const it of data.items) {
    // 搁置/已上线条目不参与排序写回（避免把已拍板的优先级再改回去）
    if (it.status === config.backlog.shelfStatus || it.status === '已上线') continue;
    const rawRice = typeof it.rice === 'string' ? parseStructured(it.rice) : it.rice;
    const src = rawRice && typeof rawRice === 'object' ? rawRice : it;
    try {
      const ranked = rankItems([{ id: it.id, title: it.title, ...src }], m)[0];
      if (ranked) candidates.push({ it, score: ranked.score, detail: ranked.detail });
    } catch { /* 缺字段的条目跳过 */ }
  }
  candidates.sort((a, b) => b.score - a.score);
  const p0 = quota[0] ?? 1, p1 = p0 + (quota[1] ?? 2), p2 = p1 + (quota[2] ?? 3);
  const updated = [];
  candidates.forEach((c, i) => {
    const rank = i + 1;
    const pr = rank <= p0 ? 'P0' : rank <= p1 ? 'P1' : rank <= p2 ? 'P2' : 'P3';
    c.it.rank = rank;
    c.it.riceScore = Number(c.score.toFixed(2));
    if (write && c.it.priority !== pr) { c.it.priority = pr; c.it.updatedAt = today; updated.push(c.it.id); }
  });
  if (write) { data.updatedAt = today; writeJson(file, data); }
  return {
    model: m,
    ranked: candidates.map((c, i) => ({ rank: i + 1, id: c.it.id, title: c.it.title, score: Number(c.score.toFixed(2)), priority: c.it.priority })),
    updated,
  };
}
