#!/usr/bin/env node
// pm.mjs — 产品经理工具包统一入口（零依赖）
//
// 子命令：
//   init       初始化 pm/<project>/ 骨架（可选 --with-config 生成 pm.config.json）
//   lint       文档结构与需求池校验，写 pm/_reports/lint.json 与 index.json
//   backlog    需求池操作：list / add / set / remove / rank
//   report     确定性周报与预警：weekly / reminder（写 pm/_reports/YYYY-MM-DD-*.md）
//   score      资产评分模型：score（打分写回看板）/ demo（文档算例）
//   experiment A/B 实验统计：sample / test / evaluate
//   metrics    指标分析：funnel / retention / compare / segment
//   rank       需求打分：RICE / ICE / WSJF / Kano + 敏感性分析
//   demo       在临时目录跑一遍完整工具链（自检）
//
// 通用参数：--root <dir>（默认 cwd） --config <file> --json
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { formatFlags, printJson, fail } from './lib/cli.mjs';
import { loadConfig, defaultConfigJson } from './lib/config.mjs';
import { runLint } from './lib/lint.mjs';
import { writeReport } from './lib/report.mjs';
import { initProject } from './lib/init.mjs';
import { addItem, updateItem, removeItem, rankBacklog, readBacklog } from './lib/backlog.mjs';
import { scoreProject, runScore } from './lib/score-run.mjs';
import { runDemo } from './lib/demo.mjs';
import { dateStr } from './lib/util.mjs';
import { computeS, computeQ, computeR, computeF, computeT, scoreNewApp, scoreApp, detectAnomalies, weightsTotal, DOC_EXAMPLES, listPresets, getPreset, PRESETS, MARKETPLACE_CHECKS } from './product-score.mjs';
import { sampleSize, twoProportionTest, srmCheck, evaluateExperiment } from './experiment.mjs';
import { evalRun, evalCompare, evalGate, wilsonInterval, mcnemarP } from './eval.mjs';
import { sessionCost, compareModels as compareModelCosts, costSensitivity, budgetFit, callCost, DEFAULT_PRICING } from './cost.mjs';
import { funnel, funnelFromEvents, retention, periodCompare, segmentCompare } from './metrics.mjs';
import { rank as riceRank, riceSensitivity, kanoCategory, IMPACT_SCALE } from './rice.mjs';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const HERE = path.join(SCRIPT_DIR, '..');

const HELP = `pm — 产品经理工具包 CLI

用法：node pm.mjs <command> [subcommand] [options]

命令：
  init <project> [--title 名] [--owner @x] [--stage 阶段] [--with-config] [--force]
  lint [--project <slug>] [--since <minutes>] [--quiet]
  backlog <list|add|set|remove|rank> <project> [--id REQ-001] [--status ...] [--priority ...] [--model RICE]
  report <weekly|reminder> [--today YYYY-MM-DD] [--print]
  score <project> --input <apps.json> [--preset general|ai|devtool|marketplace] [--out <result.json>]
  score presets | score demo
  experiment <sample|test|evaluate> [--baseline 0.1 --mde 0.01 | --nA .. --cA .. --nB .. --cB ..]
  metrics <funnel|retention|compare> ...
  rank <items.json> [--model RICE|ICE|WSJF] [--sensitivity] [--delta 0.2]
  eval <run|compare|gate|demo> --cases c.json --preds p.json [--a a.json --b b.json] [--baseline base.json --candidate cand.json] [--max-regress 0.02]
  cost <calc|compare|sensitivity|budget|demo> --model m --in 900 --out 300 --calls 6 --sessions 20000
  demo [--json]

通用：--root <dir>  --config <file>  --json  --help
配置文件：工作区根下 pm.config.json（用 init --with-config 或 init --print-config 生成）
`;

function numberFlag(v, name) {
  if (v === undefined || v === true) return undefined;
  const n = Number(v);
  if (!Number.isFinite(n)) fail(`--${name} 必须是数字`);
  return n;
}

function numList(v) {
  if (Array.isArray(v)) return v.map(Number);
  return String(v).split(',').map((s) => Number(s.trim())).filter((n) => Number.isFinite(n));
}

function splitComma(v) {
  if (Array.isArray(v)) return v.map(String);
  return String(v).split(',').map((s) => s.trim()).filter(Boolean);
}

function main(argv) {
  const { flags, rest } = formatFlags(argv);
  if (flags.help || rest.length === 0 || rest[0] === 'help') { console.log(HELP); return 0; }
  const cmd = rest[0];
  const root = path.resolve(flags.root ? String(flags.root) : process.cwd());
  const configPath = flags.config ? path.resolve(root, String(flags.config)) : undefined;
  const today = flags.today ? String(flags.today) : dateStr();
  const json = !!flags.json;
  const load = () => loadConfig(root, { configPath }).config;
  const out = (obj, text) => {
    if (json) printJson(obj);
    else if (text !== undefined) console.log(typeof text === 'string' ? text : JSON.stringify(obj, null, 2));
    return 0;
  };

  switch (cmd) {
    case 'init': {
      if (flags['print-config']) { process.stdout.write(defaultConfigJson()); return 0; }
      const project = rest[1] || fail('init 需要 <project>');
      const config = load();
      const r = initProject({
        root, config, project,
        title: flags.title ? String(flags.title) : '',
        owner: flags.owner ? String(flags.owner) : '@pm',
        stage: flags.stage ? String(flags.stage) : '需求发现',
        withConfig: !!flags.withConfig,
        force: !!flags.force,
        today,
      });
      return out(r, `已初始化项目骨架：${r.dir}\n  - ${r.brief}\n  - ${r.backlog}`);
    }

    case 'lint': {
      const config = load();
      const report = runLint({
        root, config,
        project: flags.project ? String(flags.project) : null,
        since: flags.since !== undefined ? numberFlag(flags.since, 'since') : null,
        write: flags.write !== false,
      });
      if (json) { printJson(report); return report.summary.errors ? 1 : 0; }
      if (!flags.quiet) {
        const lines = [`pm-lint · projects=${report.summary.projects} files=${report.summary.checked} errors=${report.summary.errors} warnings=${report.summary.warnings}${flags.since !== undefined ? ` (since ${flags.since}m)` : ''}`];
        for (const i of [...report.errors, ...report.warnings]) {
          lines.push(`  [${i.severity === 'error' ? 'ERROR' : 'WARN '}] ${i.file}${i.line ? ':' + i.line : ''}  ${i.code}  ${i.message}`);
        }
        if (report.reportPath) lines.push(`报告：${report.reportPath}`);
        console.log(lines.join('\n'));
      }
      return report.summary.errors ? 1 : 0;
    }

    case 'backlog': {
      const sub = rest[1] || fail('用法：backlog <list|add|set|remove|rank> <project>');
      const config = load();
      const project = rest[2] || fail('backlog 需要 <project>');
      if (sub === 'list') {
        const { data } = readBacklog(root, config, project);
        if (json) { printJson(data); return 0; }
        const lines = [`${project} · 需求 ${data.items.length} 条（updatedAt=${data.updatedAt}）`];
        for (const it of data.items) lines.push(`  ${it.id} [${it.priority}/${it.status}] ${it.title} (${it.owner})`);
        console.log(lines.join('\n'));
        return 0;
      }
      if (sub === 'add') {
        const it = addItem({ root, config, project, today, fields: {
          id: flags.id, title: flags.title, source: flags.source, persona: flags.persona, problem: flags.problem,
          evidence: flags.evidence, value: flags.value, priority: flags.priority, status: flags.status,
          owner: flags.owner, prd: flags.prd, reason: flags.reason, rice: flags.rice,
        } });
        return out(it, `已新增 ${it.id}：${it.title}（${it.priority}/${it.status}）`);
      }
      if (sub === 'set') {
        const id = flags.id || rest[3] || fail('set 需要 --id REQ-001');
        const it = updateItem({ root, config, project, id, today, fields: {
          title: flags.title, priority: flags.priority, status: flags.status, owner: flags.owner,
          prd: flags.prd, reason: flags.reason, source: flags.source, persona: flags.persona, problem: flags.problem,
          evidence: flags.evidence, value: flags.value, rice: flags.rice,
        } });
        return out(it, `已更新 ${it.id}：${it.status} / ${it.priority}`);
      }
      if (sub === 'remove') {
        const id = flags.id || rest[3] || fail('remove 需要 --id REQ-001');
        const it = removeItem({ root, config, project, id, today });
        return out(it, `已删除 ${it.id}：${it.title}`);
      }
      if (sub === 'rank') {
        const r = rankBacklog({ root, config, project, model: flags.model ? String(flags.model) : 'RICE', write: flags.write !== false, today });
        if (json) { printJson(r); return 0; }
        console.log(`${r.model} 排序（项目 ${project}）：`);
        for (const x of r.ranked) console.log(`  ${x.rank}. ${x.id} ${x.title}  score=${x.score}  → ${x.priority}`);
        if (r.updated.length) console.log(`已写回 priority：${r.updated.join(', ')}`);
        return 0;
      }
      fail(`未知 backlog 子命令：${sub}`);
    }

    case 'report': {
      const sub = rest[1] || 'weekly';
      if (sub !== 'weekly' && sub !== 'reminder') fail('report 支持 weekly / reminder');
      const config = load();
      const r = writeReport({ root, config, kind: sub, today });
      if (json) { printJson({ date: r.date, summary: r.summary, issues: r.issues, file: r.relPath }); return 0; }
      if (flags.print) console.log(r.markdown);
      else {
        console.log(`${sub} 报告已生成：${r.relPath}`);
        console.log(`项目 ${r.summary.projects} 个，异常 ${r.summary.issues} 条`);
        for (const i of r.issues.slice(0, 10)) console.log(`  [${i.type}] ${i.project} · ${i.target}：${i.detail}`);
        if (r.issues.length > 10) console.log(`  …还有 ${r.issues.length - 10} 条，见报告文件`);
      }
      return 0;
    }

    case 'score': {
      if (rest[1] === 'presets') {
        const presets = listPresets();
        if (json) { printJson(presets); return 0; }
        console.log('可用记分卡预设：');
        for (const p of presets) console.log(`  ${p.name}\t${p.label}\t${p.count} 项\t权重合计 ${p.weightTotal}\t${p.description}`);
        return 0;
      }
      if (rest[1] === 'demo') {
        const rows = DOC_EXAMPLES.map((ex) => { const r = computeS(ex); return { ...ex, ...r }; });
        const n = scoreNewApp();
        const r80 = computeR([1, 2, 3, 4, 5].map(() => ({ score: 5, daysAgo: 0 })));
        const q87 = computeQ({ M1: 5, M2: 3, M3: 5, M4: 5, V1: 5, V2: 3, V3: 5, A1: 5, A2: 5, A3: 5, C1: 5, C2: 5, C3: 0 }, MARKETPLACE_CHECKS);
        const presets = listPresets();
        if (json) { printJson({ examples: rows, newApp: n, r80, q87, presets }); return 0; }
        console.log('== 综合分算例（S = 0.50Q + 0.25R + 0.10F + 0.15T）==');
        for (const r of rows) console.log(`${r.name}\tQ=${r.Q} R=${r.R} F=${r.F} T=${r.T}\tS=${r.S1}\t${r.status}`);
        console.log(`新上线起步分\tQ=70 R=70 F=0 T=100\tS=${n.S1}\t${n.status}`);
        console.log(`R 算例（5 条 5 星）\tR=${r80.R}`);
        console.log(`Q 算例（应用市场记分卡）\tQ=${q87.Q}\t权重合计=${weightsTotal(MARKETPLACE_CHECKS)}`);
        console.log('\n== 记分卡预设 ==');
        for (const p of presets) console.log(`${p.name}\t${p.label}\t${p.count} 项\t权重合计 ${p.weightTotal}`);
        return 0;
      }
      const project = rest[1] || fail('用法：score <project> --input <apps.json> | score presets | score demo');
      const input = flags.input || flags.in || fail('score 需要 --input <apps.json>');
      const config = load();
      if (flags.preset) {
        const name = String(flags.preset);
        if (!PRESETS[name]) fail(`未知记分卡预设：${name}（可选：${Object.keys(PRESETS).join(' / ')}）`);
        config.score.preset = name;
        config.score.checks = getPreset(name).checks;
      }
      const r = scoreProject({ root, config, project, inputPath: String(input), outPath: flags.out ? String(flags.out) : undefined, today });
      if (json) { printJson(r.result); return 0; }
      console.log(`评分结果：${path.relative(root, r.outPath)}（记分卡：${r.result.preset || config.score.preset}）`);
      for (const a of r.result.apps) {
        console.log(`  ${a.name}\tQ=${a.components.Q} R=${a.components.R} F=${a.components.F} T=${a.components.T}\tS=${a.S1}\t${a.status}`);
      }
      return 0;
    }

    case 'experiment': {
      const sub = rest[1] || 'sample';
      if (sub === 'sample') {
        const r = sampleSize({ baseline: numberFlag(flags.baseline, 'baseline') ?? 0.1, mde: numberFlag(flags.mde, 'mde') ?? 0.01, alpha: numberFlag(flags.alpha, 'alpha') ?? 0.05, power: numberFlag(flags.power, 'power') ?? 0.8 });
        return out(r, `每组样本量：${r.perArm}（合计 ${r.total}）；基线 ${r.p1} → ${r.p2}`);
      }
      if (sub === 'test') {
        const r = twoProportionTest({ nA: numberFlag(flags.nA, 'nA') ?? 0, cA: numberFlag(flags.cA, 'cA') ?? 0, nB: numberFlag(flags.nB, 'nB') ?? 0, cB: numberFlag(flags.cB, 'cB') ?? 0, alpha: numberFlag(flags.alpha, 'alpha') ?? 0.05 });
        return out(r, `${(r.pA * 100).toFixed(2)}% → ${(r.pB * 100).toFixed(2)}%，diff=${(r.diff * 100).toFixed(2)}pp，lift=${r.lift == null ? '—' : (r.lift * 100).toFixed(1) + '%'}，z=${r.z.toFixed(3)}，p=${r.pValue.toExponential(2)}，${r.significant ? '显著' : '不显著'}`);
      }
      if (sub === 'srm') {
        const observed = numList(flags.observed || rest[2] || fail('srm 需要 --observed 1000,1020'));
        const expected = flags.expected ? (String(flags.expected).includes(',') ? numList(flags.expected) : Number(flags.expected)) : undefined;
        const r = srmCheck({ observed, expected, alpha: numberFlag(flags.alpha, 'alpha') ?? 0.001 });
        return out(r, `SRM：χ²=${r.chi2.toFixed(2)} p=${r.pValue.toExponential(2)} → ${r.passed ? '通过' : '未通过'}`);
      }
      if (sub === 'evaluate') {
        const r = evaluateExperiment({
          control: { n: numberFlag(flags.nA, 'nA') ?? 0, conv: numberFlag(flags.cA, 'cA') ?? 0 },
          treatment: { n: numberFlag(flags.nB, 'nB') ?? 0, conv: numberFlag(flags.cB, 'cB') ?? 0 },
          alpha: numberFlag(flags.alpha, 'alpha') ?? 0.05,
          srm: flags.observed ? { observed: numList(flags.observed), expected: flags.expected ? numList(flags.expected) : [0.5, 0.5] } : undefined,
          minSamplePerArm: numberFlag(flags.minSample, 'minSample') ?? 0,
        });
        return out(r, `判定：${r.decision}${r.reasons.length ? '（' + r.reasons.join('；') + '）' : ''}`);
      }
      fail(`未知 experiment 子命令：${sub}`);
    }

    case 'metrics': {
      const sub = rest[1] || 'funnel';
      if (sub === 'funnel') {
        const file = rest[2] || flags.file || fail('funnel 需要数据文件');
        const data = JSON.parse(fs.readFileSync(path.resolve(root, String(file)), 'utf8'));
        const steps = flags.steps ? splitComma(flags.steps) : [];
        const r = steps.length && data.every((e) => e.uid) ? funnelFromEvents(data, steps) : funnel(data);
        return out(r, `漏斗总体转化 ${(r.totalConv * 100).toFixed(1)}%，最大流失：${r.biggestDrop ? r.biggestDrop.from + '→' + r.biggestDrop.to + '（' + (r.biggestDrop.dropRate * 100).toFixed(1) + '%）' : '—'}`);
      }
      if (sub === 'retention') {
        const file = rest[2] || flags.file || fail('retention 需要数据文件');
        const users = JSON.parse(fs.readFileSync(path.resolve(root, String(file)), 'utf8'));
        const days = flags.days ? numList(flags.days) : [1, 7, 30];
        const r = retention(users, days);
        return out(r, `留存队列 ${r.rows.length} 组；均值 ${Object.entries(r.average).map(([k, v]) => `${k.toUpperCase()}=${(v * 100).toFixed(1)}%`).join(' ')}`);
      }
      if (sub === 'compare') {
        const r = periodCompare({ current: numberFlag(flags.current, 'current') ?? 0, previous: numberFlag(flags.previous, 'previous') ?? 0, base: flags.yoy ? '同比' : '环比' });
        return out(r, `${r.base}：${r.previous} → ${r.current}（${r.change >= 0 ? '+' : ''}${r.change}，${r.pct == null ? '—' : (r.pct >= 0 ? '+' : '') + r.pct + '%'}）`);
      }
      if (sub === 'segment') {
        const file = rest[2] || flags.file || fail('segment 需要数据文件');
        const rows = JSON.parse(fs.readFileSync(path.resolve(root, String(file)), 'utf8'));
        const r = segmentCompare(rows, { key: String(flags.key || fail('segment 需要 --key')), metric: String(flags.metric || fail('segment 需要 --metric')) });
        return out(r, r.map((g) => `${g.key}: n=${g.n} avg=${g.average}`).join('\n'));
      }
      fail(`未知 metrics 子命令：${sub}`);
    }

    case 'rank': {
      const file = rest[1] || flags.file || fail('rank 需要 <items.json>');
      const items = JSON.parse(fs.readFileSync(path.resolve(root, String(file)), 'utf8'));
      const model = flags.model ? String(flags.model) : 'RICE';
      if (flags.sensitivity) {
        const r = riceSensitivity(items, numberFlag(flags.delta, 'delta') ?? 0.2);
        return out(r, r.map((x) => `${x.id} 基准第${x.baseRank} 最好第${x.bestRank} 最差第${x.worstRank} ${x.stable ? '稳定' : '会变'}`).join('\n'));
      }
      const r = riceRank(items, model);
      return out(r, r.map((x) => `${x.rank}. ${x.id} ${x.title || ''} score=${x.score}`).join('\n'));
    }

    case 'kano': {
      const f = numberFlag(flags.functional, 'functional') ?? fail('kano 需要 --functional 1-5');
      const d = numberFlag(flags.dysfunctional, 'dysfunctional') ?? fail('kano 需要 --dysfunctional 1-5');
      const c = kanoCategory(f, d);
      return out({ category: c }, `Kano 分类：${c}`);
    }

    case 'eval': {
      const sub = rest[1] || 'run';
      const readJ = (file, label) => {
        if (!file) fail(`eval ${sub} 需要 --${label} <file.json>`);
        try { return JSON.parse(fs.readFileSync(path.resolve(root, String(file)), 'utf8')); }
        catch (e) { fail(`读取 ${label} 失败（${file}）：${e.message}`); }
      };
      if (sub === 'run') {
        const r = evalRun({ cases: readJ(flags.cases, 'cases'), preds: readJ(flags.preds || flags.pred, 'preds'), alpha: numberFlag(flags.alpha, 'alpha') ?? 0.05 });
        if (json) { printJson(r); return 0; }
        console.log(`通过率 ${(r.rate * 100).toFixed(1)}%（${r.pass}/${r.n}），CI [${(r.ci[0] * 100).toFixed(1)}%, ${(r.ci[1] * 100).toFixed(1)}%]`);
        for (const d of r.dimensions) console.log(`  ${d.name}: ${(d.rate * 100).toFixed(1)}% (${d.pass}/${d.total})`);
        if (r.failures.length) console.log(`失败样本：${r.failures.map((x) => x.id).join(', ')}`);
        return 0;
      }
      if (sub === 'compare') {
        const r = evalCompare({ cases: flags.cases ? readJ(flags.cases, 'cases') : [], a: readJ(flags.a, 'a'), b: readJ(flags.b, 'b'), alpha: numberFlag(flags.alpha, 'alpha') ?? 0.05 });
        if (json) { printJson(r); return 0; }
        console.log(`A ${(r.aRate * 100).toFixed(1)}% → B ${(r.bRate * 100).toFixed(1)}%（diff ${(r.diff * 100).toFixed(1)}pp），McNemar p=${r.p.toExponential(3)}：${r.verdict}`);
        return 0;
      }
      if (sub === 'gate') {
        const r = evalGate({
          cases: readJ(flags.cases, 'cases'), baseline: readJ(flags.baseline, 'baseline'), candidate: readJ(flags.candidate, 'candidate'),
          maxRegress: numberFlag(flags['max-regress'], 'max-regress') ?? 0.02,
          maxDimensionRegress: flags['max-dim-regress'] !== undefined ? numberFlag(flags['max-dim-regress'], 'max-dim-regress') : null,
          maxNewFailures: numberFlag(flags['max-new-failures'], 'max-new-failures') ?? 0,
        });
        if (json) { printJson(r); return r.passed ? 0 : 1; }
        console.log(r.passed ? '✅ 门禁通过' : '❌ 门禁未通过');
        console.log(`  基线 ${(r.baseline.rate * 100).toFixed(1)}%（${r.baseline.pass}/${r.baseline.n}）→ 候选 ${(r.candidate.rate * 100).toFixed(1)}%（${r.candidate.pass}/${r.candidate.n}）`);
        for (const reason of r.reasons) console.log(`  - ${reason}`);
        return r.passed ? 0 : 1;
      }
      if (sub === 'demo') {
        // 内置演示：5 条样本、两版预测，覆盖 run / compare / gate
        const demoCases = [
          { id: 'c1', expected: 'A', dimensions: ['事实', '格式'] },
          { id: 'c2', expected: 'B', dimensions: ['事实'] },
          { id: 'c3', expected: 'C', dimensions: ['格式'] },
          { id: 'c4', expected: 'D', dimensions: ['事实'] },
          { id: 'c5', expected: 'E', dimensions: ['事实', '格式'] },
        ];
        const predA = [
          { id: 'c1', output: 'A' }, { id: 'c2', output: 'B' }, { id: 'c3', output: 'X' }, { id: 'c4', output: 'D' }, { id: 'c5', output: 'E' },
        ];
        const predB = [
          { id: 'c1', output: 'A' }, { id: 'c2', output: 'X' }, { id: 'c3', output: 'C' }, { id: 'c4', output: 'D' }, { id: 'c5', output: 'E' },
        ];
        const run = evalRun({ cases: demoCases, preds: predA });
        const compare = evalCompare({ cases: demoCases, a: predA, b: predB });
        const gate = evalGate({ cases: demoCases, baseline: predA, candidate: predB });
        if (json) { printJson({ run, compare, gate }); return 0; }
        console.log(`== eval run ==  通过率 ${(run.rate * 100).toFixed(1)}%（${run.pass}/${run.n}），95% CI [${(run.ci[0] * 100).toFixed(1)}%, ${(run.ci[1] * 100).toFixed(1)}%]`);
        for (const d of run.dimensions) console.log(`  ${d.name}: ${(d.rate * 100).toFixed(1)}% (${d.pass}/${d.total})`);
        console.log(`== eval compare ==  A ${(compare.aRate * 100).toFixed(1)}% → B ${(compare.bRate * 100).toFixed(1)}%，p=${compare.p.toExponential(2)}：${compare.verdict}`);
        console.log(`== eval gate ==  ${gate.passed ? '通过' : '未通过'}${gate.reasons.length ? '（' + gate.reasons.join('；') + '）' : ''}`);
        return 0;
      }
      fail(`未知 eval 子命令：${sub}（run / compare / gate / demo）`);
    }

    case 'cost': {
      const sub = rest[1] || 'calc';
      const n = (k, def = 0) => numberFlag(flags[k], k) ?? def;
      const pricing = flags.pricing ? JSON.parse(fs.readFileSync(path.resolve(root, String(flags.pricing)), 'utf8')) : DEFAULT_PRICING;
      if (sub === 'calc') {
        const r = sessionCost({ model: flags.model ? String(flags.model) : 'mid-class', inputTokens: n('in'), outputTokens: n('out'), callsPerSession: n('calls', 1), retryRate: n('retry'), cacheHitRate: n('cache'), sessionsPerMonth: n('sessions'), pricing });
        if (json) { printJson(r); return 0; }
        console.log(`模型 ${r.model}：单次 $${r.perCall.totalCost} → 单会话 $${r.perSession.totalCost}（${r.perSession.calls} 次调用）→ 月度 $${r.monthly.totalCost}（${r.monthly.sessions} 会话）`);
        return 0;
      }
      if (sub === 'compare') {
        const models = String(flags.models || 'small-class,mid-class').split(',').map((s) => s.trim()).filter(Boolean);
        const r = compareModelCosts({ models, inputTokens: n('in'), outputTokens: n('out'), callsPerSession: n('calls', 1), retryRate: n('retry'), cacheHitRate: n('cache'), sessionsPerMonth: n('sessions'), pricing });
        if (json) { printJson(r); return 0; }
        for (const x of r) console.log(`${x.model}\t单会话 $${x.perSession.totalCost}\t月度 $${x.monthly.totalCost}`);
        return 0;
      }
      if (sub === 'sensitivity') {
        const r = costSensitivity({ model: flags.model ? String(flags.model) : 'mid-class', inputTokens: n('in'), outputTokens: n('out'), callsPerSession: n('calls', 1), retryRate: n('retry'), cacheHitRate: n('cache'), sessionsPerMonth: n('sessions'), pricing, volumeMult: n('volume-mult', 3), tokenMult: n('token-mult', 1.2), outputMult: n('output-mult', 1.5) });
        if (json) { printJson(r); return 0; }
        console.log(`基准月度 $${r.base.totalCost}`);
        for (const s of r.scenarios) console.log(`  ${s.name}\t$${s.monthlyCost}\t(Δ$${s.delta})`);
        return 0;
      }
      if (sub === 'budget') {
        const r = budgetFit({ monthlyBudget: n('budget'), perSessionCost: n('per-session') });
        if (json) { printJson(r); return 0; }
        console.log(`月度预算 $${r.monthlyBudget} 可支撑 ${r.sessions} 次会话，花费 $${r.cost}（余 $${r.leftover}）`);
        return 0;
      }
      if (sub === 'demo') {
        const r = sessionCost({ model: 'mid-class', inputTokens: 900, outputTokens: 300, callsPerSession: 6, retryRate: 0.05, cacheHitRate: 0.3, sessionsPerMonth: 20000 });
        if (json) { printJson(r); return 0; }
        console.log(`demo：单会话 $${r.perSession.totalCost}，月度 $${r.monthly.totalCost}（${r.monthly.sessions} 会话）`);
        return 0;
      }
      fail(`未知 cost 子命令：${sub}（calc / compare / sensitivity / budget）`);
    }

    case 'demo': {
      const config = load();
      const r = runDemo({ config, today: flags.today ? String(flags.today) : undefined });
      const summary = {
        project: r.proj,
        lint: r.lint.summary,
        weekly: r.weekly.summary,
        reminder: r.reminder.summary,
        score: r.score.apps.map((a) => ({ name: a.name, S: a.S1, status: a.status })),
        ranked: r.ranked.ranked,
        stats: {
          sample: r.stats.sample.perArm,
          z: Number(r.stats.test.z.toFixed(3)),
          p: r.stats.test.pValue,
          decision: r.stats.decision,
          funnelTotal: r.stats.funnel.totalConv,
          d1: r.stats.retention.average.d1,
          comparePct: r.stats.compare.pct,
        },
        sampleArtifacts: ['brief.md', 'backlog.json', 'prd/v0.1-onboarding.md', 'insights/2026-06-15-experiment-guide.md', 'reviews/2026-06-15-review.md', 'delivery/plan.md', 'delivery/risks.md', 'data/asset-score-result.json'],
      };
      if (json) { printJson(summary); return 0; }
      console.log('pm demo（临时目录，自包含）');
      console.log(`  项目：${summary.project}`);
      console.log(`  lint：errors=${summary.lint.errors} warnings=${summary.lint.warnings} checked=${summary.lint.checked}`);
      console.log(`  周检：异常 ${summary.weekly.issues} 条；预警：异常 ${summary.reminder.issues} 条`);
      console.log(`  评分模型：${summary.score.map((a) => a.name + '=' + a.S + '(' + a.status + ')').join('；')}`);
      console.log(`  RICE 排序：${summary.ranked.map((x) => x.id + '=' + x.score + '/' + x.priority).join('，')}`);
      console.log(`  实验：每组 ${summary.stats.sample} 人；z=${summary.stats.z}，p=${summary.stats.p.toExponential(2)}；判定=${summary.stats.decision}`);
      console.log(`  漏斗总体转化 ${(summary.stats.funnelTotal * 100).toFixed(1)}%；D1 留存 ${(summary.stats.d1 * 100).toFixed(0)}%；环比 ${summary.stats.comparePct}%`);
      return 0;
    }

    case 'guide': {
      console.log(HELP);
      return 0;
    }

    default:
      fail(`未知命令：${cmd}（node pm.mjs help 查看用法）`);
  }
}

try {
  const code = main(process.argv.slice(2));
  process.exitCode = code || 0;
} catch (e) {
  const msg = String((e && e.message) || e);
  const expected = e && (e.cli || /^配置校验失败|不是合法 JSON|未找到 pm\/ 目录|未找到项目目录|未找到需求池|项目已存在|未找到需求/.test(msg));
  if (expected) {
    console.error(msg);
    process.exitCode = (e && e.exitCode) || 1;
  } else {
    console.error(e && e.stack ? e.stack : msg);
    process.exitCode = 1;
  }
}
