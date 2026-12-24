// lib/score-run.mjs — 用配置跑评分模型，输出看板可直接消费的结果结构
import fs from 'node:fs';
import path from 'node:path';
import { scoreApp } from '../asset-score.mjs';
import { writeJson } from './util.mjs';

/**
 * 给一批资产打分（输入数据为 { note, generatedAt, apps: [{id,name,category,checks,ratings,shares,lastUpdatedDays,isNew}] }）。
 * @param {{ input: any, config: any, today?: string }} opts
 */
export function runScore({ input, config, today }) {
  const scoreCfg = config?.score || {};
  const opts = {
    checks: scoreCfg.checks,
    R: scoreCfg.R,
    F: scoreCfg.F,
    T: scoreCfg.T,
    S: scoreCfg.S,
    tiers: scoreCfg.tiers,
  };
  const out = {
    generatedAt: input?.generatedAt || today || new Date().toISOString().slice(0, 10),
    note: input?.note || '',
    preset: scoreCfg.preset || 'general',
    apps: [],
  };
  for (const app of input?.apps || []) {
    const r = scoreApp(app, opts);
    out.apps.push({
      id: app.id || '',
      name: app.name || app.id || '',
      category: app.category || '',
      isNew: !!app.isNew,
      components: r.components,
      S: r.raw,
      S1: r.S1,
      status: r.status,
      statusNote: r.statusNote,
      QItems: r.Q ? r.Q.items : null,
      RCount: r.R ? r.R.count : null,
      RDisplay: r.R ? r.R.display : null,
      RDistribution: r.R ? r.R.distribution : null,
      shares: app.shares ?? 0,
      lastUpdatedDays: app.lastUpdatedDays ?? 0,
    });
  }
  out.apps.sort((a, b) => b.S - a.S);
  return out;
}

/** 读取输入 → 打分 → 写到 pm/<project>/data/asset-score-result.json */
export function scoreProject({ root, config, project, inputPath, outPath, today }) {
  const absIn = path.resolve(root, inputPath);
  const input = JSON.parse(fs.readFileSync(absIn, 'utf8'));
  const result = runScore({ input, config, today });
  const absOut = outPath ? path.resolve(root, outPath) : path.join(root, config.root || 'pm', project, 'data', 'asset-score-result.json');
  writeJson(absOut, result);
  return { result, outPath: absOut };
}
