#!/usr/bin/env node
// asset-score.mjs — 兼容入口（薄壳）：转发到 product-score.mjs，并保留应用市场方案导出
// 新代码请直接用 product-score.mjs（通用产品评分引擎，多预设计分卡）。
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  computeQ, computeR, computeF, computeT, computeS, scoreApp, scoreNewApp, detectAnomalies,
  round1, round2, daysSince, distributionOf, weightsTotal, normalizeChecks,
  DEFAULT_CHECKS, DEFAULTS, SCORE_FACTOR, MARKETPLACE_CHECKS, PRESETS, getPreset, listPresets,
  DOC_EXAMPLES, WEIGHTS, CHECK_GROUPS, CHECK_NAMES,
} from './product-score.mjs';

export {
  computeQ, computeR, computeF, computeT, computeS, scoreApp, scoreNewApp, detectAnomalies,
  round1, round2, daysSince, distributionOf, weightsTotal, normalizeChecks,
  DEFAULT_CHECKS, DEFAULTS, SCORE_FACTOR, MARKETPLACE_CHECKS, PRESETS, getPreset, listPresets,
  DOC_EXAMPLES, WEIGHTS, CHECK_GROUPS, CHECK_NAMES,
};

function main(argv) {
  const cmd = argv[0] || 'demo';
  if (cmd === '--help' || cmd === '-h') {
    console.log('用法:\n  node asset-score.mjs demo\n  node asset-score.mjs score <app.json>\n  node asset-score.mjs ratings <ratings.json>\n  （完整通用引擎见 product-score.mjs）');
    return;
  }
  if (cmd === 'demo') {
    console.log('== 综合分算例（文档 5.2） ==');
    for (const ex of DOC_EXAMPLES) {
      const r = computeS(ex);
      console.log(`${ex.name}\tQ=${ex.Q} R=${ex.R} F=${ex.F} T=${ex.T}\tS=${r.S1}\t${r.status}`);
    }
    const n = scoreNewApp();
    console.log(`新上线（起步分）\tQ=70 R=70 F=0 T=100\tS=${n.S1}\t${n.status}`);
    const r = computeR([1, 2, 3, 4, 5].map(() => ({ score: 5, daysAgo: 0 })));
    console.log(`\n== R 算例：5 条 5 星 ==\nR=${r.R} (期望 80)`);
    const q = computeQ({ M1: 5, M2: 3, M3: 5, M4: 5, V1: 5, V2: 3, V3: 5, A1: 5, A2: 5, A3: 5, C1: 5, C2: 5, C3: 0 }, MARKETPLACE_CHECKS);
    console.log(`\n== 质量分算例（应用市场） ==\nQ=${q.Q} (期望 87)`);
    return;
  }
  if (cmd === 'score') {
    const app = JSON.parse(fs.readFileSync(argv[1], 'utf8'));
    console.log(JSON.stringify(scoreApp(app, { checks: app.checks && !Array.isArray(app.checks) && Object.keys(app.checks).some((k) => k.startsWith('M')) ? MARKETPLACE_CHECKS : undefined }), null, 2));
    return;
  }
  if (cmd === 'ratings') {
    const res = computeR(JSON.parse(fs.readFileSync(argv[1], 'utf8')));
    console.log(JSON.stringify(res, null, 2));
    return;
  }
  console.error(`未知命令：${cmd}`);
  process.exitCode = 1;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === fs.realpathSync(process.argv[1])) {
  main(process.argv.slice(2));
}
