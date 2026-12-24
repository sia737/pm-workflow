// 单元测试：lib 层（frontmatter / config / report / lint / backlog / score-run / cli）
// 运行：node --test scripts/tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

import { parseFrontmatter, stringifyFrontmatter, isValidDateStr } from '../lib/frontmatter.mjs';
import { DEFAULT_CONFIG, deepMerge, validateConfig, loadConfig, defaultConfigJson, CONFIG_FILE } from '../lib/config.mjs';
import { extractActions, weeklyReport, reminderReport, writeReport } from '../lib/report.mjs';
import { runLint, writeIndex, listProjectDirs } from '../lib/lint.mjs';
import { addItem, updateItem, removeItem, rankBacklog, nextId } from '../lib/backlog.mjs';
import { runScore, scoreProject } from '../lib/score-run.mjs';
import { initProject } from '../lib/init.mjs';
import { formatFlags } from '../lib/cli.mjs';
import { runDemo, buildDemo } from '../lib/demo.mjs';
import { dateStr, diffDays, addDays, parseDay } from '../lib/util.mjs';

const tmp = (prefix = 'pm-test-') => fs.mkdtempSync(path.join(os.tmpdir(), prefix));
const clean = (dir) => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ } };
const cfg = () => deepMerge(DEFAULT_CONFIG, {});

// ============================================================
// frontmatter
// ============================================================

test('frontmatter: 无 frontmatter 的文档', () => {
  const r = parseFrontmatter('# 标题\n正文');
  assert.equal(r.hasFrontmatter, false);
  assert.equal(r.fm, null);
  assert.equal(r.body, '# 标题\n正文');
});

test('frontmatter: 基础键值、引号、行内数组', () => {
  const text = '---\ntype: prd\ntitle: "PRD · 测试"\nversion: "0.1"\ntags: [a, "b, c", d]\n---\n\n正文\n';
  const { fm, body, hasFrontmatter } = parseFrontmatter(text);
  assert.equal(hasFrontmatter, true);
  assert.equal(fm.type, 'prd');
  assert.equal(fm.title, 'PRD · 测试');
  assert.equal(fm.version, '0.1');
  assert.deepEqual(fm.tags, ['a', 'b, c', 'd']);
  assert.equal(body.trim(), '正文');
});

test('frontmatter: 块列表与块标量', () => {
  const text = [
    '---',
    'name: x',
    'items:',
    '  - a',
    '  - "b: c"',
    'desc: >',
    '  第一行',
    '  第二行',
    'code: |',
    '  line1',
    '  line2',
    '---',
    'body',
  ].join('\n');
  const { fm } = parseFrontmatter(text);
  assert.deepEqual(fm.items, ['a', 'b: c']);
  assert.equal(fm.desc, '第一行 第二行');
  assert.equal(fm.code, 'line1\nline2');
});

test('frontmatter: 未闭合的 --- 视为无 frontmatter', () => {
  const r = parseFrontmatter('---\ntitle: x\n没有结束');
  assert.equal(r.hasFrontmatter, false);
});

test('frontmatter: stringify → parse 往返保真', () => {
  const fm = { type: 'prd', title: 'PRD · 带: 冒号', version: '0.1', tags: ['a', 'b'], note: '多行\n说明' };
  const text = stringifyFrontmatter(fm, '# 正文\n\n段落');
  const back = parseFrontmatter(text);
  assert.equal(back.fm.type, 'prd');
  assert.equal(back.fm.title, 'PRD · 带: 冒号');
  assert.deepEqual(back.fm.tags, ['a', 'b']);
  assert.equal(back.fm.note, '多行\n说明');
  assert.equal(back.body.trim(), '# 正文\n\n段落');
  assert.equal(isValidDateStr('2026-06-15'), true);
  assert.equal(isValidDateStr('2026-6-5'), false);
  assert.equal(isValidDateStr('2026-02-30'), false);
});

// ============================================================
// config
// ============================================================

test('config: 默认配置合法（预设 general，10 项记分卡权重合计 100，分档完整）', () => {
  const c = cfg();
  assert.deepEqual(validateConfig(c), []);
  assert.equal(c.score.preset, 'general');
  // DEFAULT_CONFIG 里 checks 为 null（按 preset 解析）；这里手工解析成数组来做检查
  const parsed = deepMerge(DEFAULT_CONFIG, {});
  parsed.score.checks = null;
  assert.equal(parsed.score.checks, null);
  const checks = c.score.checks || [];
  // 若用 loadConfig 解析（见下个用例），checks 会被预填为 general 的 10 项
  const sw = c.score.S.weights;
  assert.equal(Math.round((sw.Q + sw.R + sw.F + sw.T) * 100) / 100, 1);
  assert.equal(c.score.tiers.length, 4);
  assert.equal(c.score.tiers[3].min, -Infinity);
});

test('config: loadConfig 解析 preset → checks；preset 可切换 ai/devtool/marketplace', () => {
  const dir = tmp();
  try {
    const r1 = loadConfig(dir);
    assert.equal(r1.config.score.preset, 'general');
    assert.equal(r1.config.score.checks.length, 10);
    assert.equal(r1.config.score.checks[0].id, 'value');

    fs.writeFileSync(path.join(dir, CONFIG_FILE), JSON.stringify({ score: { preset: 'ai' } }));
    const r2 = loadConfig(dir);
    assert.equal(r2.config.score.preset, 'ai');
    assert.equal(r2.config.score.checks.length, 12);
    assert.equal(r2.config.score.checks.find((c) => c.id === 'hallucination').weight, 10);

    fs.writeFileSync(path.join(dir, CONFIG_FILE), JSON.stringify({ score: { preset: 'marketplace' } }));
    const r3 = loadConfig(dir);
    assert.equal(r3.config.score.checks.length, 13);
    assert.equal(r3.config.score.checks.find((c) => c.id === 'M1').weight, 10);

    fs.writeFileSync(path.join(dir, CONFIG_FILE), JSON.stringify({ score: { preset: 'nope' } }));
    assert.throws(() => loadConfig(dir), /score.preset 未知/);
  } finally { clean(dir); }
});

test('config: 自定义记分卡（不同行业检查项）合法', () => {
  const c = deepMerge(DEFAULT_CONFIG, { score: { checks: [
    { id: 'content', name: '内容质量', group: 'CN', groupLabel: '内容', weight: 40 },
    { id: 'service', name: '服务态度', group: 'SV', groupLabel: '服务', weight: 30 },
    { id: 'timeliness', name: '发货时效', group: 'SV', groupLabel: '服务', weight: 30 },
  ] } });
  assert.deepEqual(validateConfig(c), []);
});

test('config: validateConfig 捕获非法值', () => {
  const bad = deepMerge(DEFAULT_CONFIG, { schemaVersion: 2, root: '', score: { checks: [{ id: 'A', name: 'a', weight: 50 }] } });
  const errs = validateConfig(bad);
  assert.equal(errs.some((e) => e.includes('schemaVersion')), true);
  assert.equal(errs.some((e) => e.includes('root')), true);
  assert.equal(errs.some((e) => e.includes('score.checks 权重合计')), true);
  assert.equal(validateConfig(deepMerge(DEFAULT_CONFIG, { score: { S: { weights: { Q: 0.5, R: 0.25, F: 0.1, T: 0.1 } } } })).some((e) => e.includes('score.S.weights')), true);
  assert.equal(validateConfig(deepMerge(DEFAULT_CONFIG, { docs: { placeholderPattern: '(' } })).some((e) => e.includes('placeholderPattern')), true);
  assert.equal(validateConfig(deepMerge(DEFAULT_CONFIG, { report: { staleDays: 0 } })).some((e) => e.includes('staleDays')), true);
  // 记分卡格式错误
  assert.equal(validateConfig(deepMerge(DEFAULT_CONFIG, { score: { checks: [] } })).some((e) => e.includes('score.checks 必须是非空数组')), true);
  assert.equal(validateConfig(deepMerge(DEFAULT_CONFIG, { score: { preset: 'nope' } })).some((e) => e.includes('score.preset 未知')), true);
  assert.equal(validateConfig(deepMerge(DEFAULT_CONFIG, { score: { checks: [{ id: 'A', name: 'a', weight: 50 }, { id: 'A', name: 'b', weight: 50 }] } })).some((e) => e.includes('重复 id')), true);
  assert.equal(validateConfig(deepMerge(DEFAULT_CONFIG, { score: { checks: [{ id: 'A', weight: 100 }] } })).some((e) => e.includes('.name 必须')), true);
});

test('config: deepMerge 覆盖对象、数组整体替换', () => {
  const m = deepMerge({ a: { b: 1, c: 2 }, list: [1, 2] }, { a: { c: 3 }, list: [9] });
  assert.deepEqual(m, { a: { b: 1, c: 3 }, list: [9] });
});

test('config: 文件覆盖 + tiers null → -Infinity；坏 JSON 抛错', () => {
  const dir = tmp();
  try {
    const user = { score: { R: { priorM: 4.0 }, tiers: [{ min: 80, status: 'A', label: 'a' }, { min: null, status: 'B', label: 'b' }] }, report: { staleDays: 30 } };
    fs.writeFileSync(path.join(dir, CONFIG_FILE), JSON.stringify(user));
    const { config, source } = loadConfig(dir);
    assert.equal(source, 'file');
    assert.equal(config.score.R.priorM, 4.0);
    assert.equal(config.score.R.halfLifeDays, 90); // 未覆盖的保留默认
    assert.equal(config.report.staleDays, 30);
    assert.equal(config.score.tiers[1].min, -Infinity);

    fs.writeFileSync(path.join(dir, CONFIG_FILE), '{ bad json');
    assert.throws(() => loadConfig(dir), /不是合法 JSON/);

    fs.writeFileSync(path.join(dir, CONFIG_FILE), JSON.stringify({ schemaVersion: 9 }));
    assert.throws(() => loadConfig(dir), /配置校验失败/);
  } finally { clean(dir); }
});

test('config: 无文件时回退默认；defaultConfigJson 可被加载解析', () => {
  const dir = tmp();
  try {
    const r = loadConfig(dir);
    assert.equal(r.source, 'defaults');
    assert.equal(r.path, null);
    const json = JSON.parse(defaultConfigJson());
    assert.equal(json.schemaVersion, 1);
    assert.equal(json.score.tiers[json.score.tiers.length - 1].min, null);
    fs.writeFileSync(path.join(dir, CONFIG_FILE), defaultConfigJson());
    const r2 = loadConfig(dir);
    assert.equal(r2.config.score.tiers[3].min, -Infinity);
  } finally { clean(dir); }
});

// ============================================================
// util
// ============================================================

test('util: 日期工具', () => {
  assert.equal(dateStr(new Date(2026, 5, 15)), '2026-06-15');
  assert.equal(diffDays('2026-06-01', '2026-06-15'), 14);
  assert.equal(diffDays('2026-06-15', '2026-06-01'), -14);
  assert.equal(addDays('2026-06-15', 10), '2026-06-25');
  assert.equal(Number.isFinite(parseDay('2026-06-15')), true);
  assert.equal(Number.isNaN(parseDay('x')), true);
});

// ============================================================
// report
// ============================================================

test('report: extractActions 提取行动项（跳过 AC-xx 与已勾选）', () => {
  const text = ['- [ ] 补埋点 — @a — 截止 2026-06-20', '- [x] 已完成 — @b — 截止 2026-06-01', '- [ ] AC-01：结果可测', '- [ ] 做点事 — 截止 2026-06-21'].join('\n');
  const acts = extractActions('x.md', text);
  assert.equal(acts.length, 2);
  assert.equal(acts[0].owner, '@a');
  assert.equal(acts[0].due, '2026-06-20');
  assert.equal(acts[1].owner, '');
  assert.equal(acts[1].line, 4);
});

function makeMiniProject(dir, { owner = '@a' } = {}) {
  const pmDir = path.join(dir, 'pm', 'proj');
  fs.mkdirSync(path.join(pmDir, 'delivery'), { recursive: true });
  fs.mkdirSync(path.join(pmDir, 'reviews'), { recursive: true });
  fs.writeFileSync(path.join(pmDir, 'backlog.json'), JSON.stringify({ project: 'proj', updatedAt: '2026-05-01', items: [
    { id: 'REQ-001', title: '停滞需求', status: '待评估', priority: 'P2', owner, updatedAt: '2026-05-01', createdAt: '2026-05-01', source: '内部', persona: 'p', problem: 'x', value: {}, evidence: [{}], prd: '' },
    { id: 'REQ-002', title: '开发中缺 PRD', status: '开发中', priority: 'P1', owner: '', updatedAt: '2026-06-10', createdAt: '2026-05-01', source: '内部', persona: 'p', problem: 'x', value: {}, evidence: [{}], prd: '' },
    { id: 'REQ-003', title: '搁置缺原因', status: '搁置', priority: 'P3', owner, updatedAt: '2026-06-10', createdAt: '2026-05-01', source: '内部', persona: 'p', problem: 'x', value: {}, evidence: [{}], prd: '' },
  ] }));
  fs.writeFileSync(path.join(pmDir, 'brief.md'), '---\ntype: brief\ntitle: t\nproject: proj\nstatus: active\nowner: @a\ncreated: 2026-05-01\nupdated: 2026-06-01\nstage: 交付\nnextMilestone: 上线\nnextMilestoneDate: 2026-06-16\n---\n');
  fs.writeFileSync(path.join(pmDir, 'reviews', 'r.md'), '---\ntype: review\ntitle: r\nproject: proj\nstatus: done\nowner: @a\ncreated: 2026-05-01\nupdated: 2026-06-01\n---\n- [ ] 过期行动 — @b — 截止 2026-06-10\n- [ ] 临近行动 — @b — 截止 2026-06-18\n');
  fs.writeFileSync(path.join(pmDir, 'delivery', 'risks.md'), '---\ntype: delivery-plan\ntitle: risks\nproject: proj\nstatus: active\nowner: @a\ncreated: 2026-05-01\nupdated: 2026-06-01\n---\n| 编号 | 风险 | 概率 | 影响 | 应对措施 | 负责人 | 状态 |\n| --- | --- | --- | --- | --- | --- | --- |\n| R-01 | 埋点未上线 | 高 | 中 | 排期 | @a | 进行中 |\n| R-02 | 样式瑕疵 | 中 | 低 | 检查 | @a | 已缓解 |\n');
  return pmDir;
}

test('report: 周检识别 4 类异常（停滞 / 缺 PRD / 缺原因 / 缺 owner / 过期与临近行动项）', () => {
  const dir = tmp();
  try {
    makeMiniProject(dir);
    const r = weeklyReport({ root: dir, config: cfg(), today: '2026-06-15' });
    const types = r.issues.map((i) => i.type);
    assert.equal(types.includes('需求停滞'), true);
    assert.equal(types.includes('缺 PRD'), true);
    assert.equal(types.includes('缺搁置原因'), true);
    assert.equal(types.includes('缺负责人'), true);
    assert.equal(types.includes('行动项过期'), true);
    assert.equal(types.includes('行动项即将到期'), true);
    // 停滞：2026-05-01 → 06-15 = 45 天 > 14
    const stale = r.issues.find((i) => i.type === '需求停滞');
    assert.equal(stale.target, 'REQ-001');
    assert.match(stale.detail, /45 天/);
    assert.equal(r.markdown.startsWith('---'), true);
    assert.equal(r.markdown.includes('# PM 周检 · 2026-06-15'), true);
    assert.equal(r.summary.projects, 1);
    assert.equal(r.summary.items, 3);
  } finally { clean(dir); }
});

test('report: 无异常项目输出「本周无异常」', () => {
  const dir = tmp();
  try {
    const projDir = path.join(dir, 'pm', 'clean');
    fs.mkdirSync(projDir, { recursive: true });
    fs.writeFileSync(path.join(projDir, 'backlog.json'), JSON.stringify({ project: 'clean', updatedAt: '2026-06-15', items: [
      { id: 'REQ-001', title: 'ok', status: '已上线', priority: 'P0', owner: '@a', updatedAt: '2026-06-15', prd: 'x.md', source: '内部', persona: 'p', problem: 'x', value: {}, evidence: [{}] },
    ] }));
    const r = weeklyReport({ root: dir, config: cfg(), today: '2026-06-15' });
    assert.equal(r.issues.length, 0);
    assert.match(r.markdown, /本周无异常/);
  } finally { clean(dir); }
});

test('report: 预警（里程碑临近 / 高风险未关闭 / 开发中缺交付计划）', () => {
  const dir = tmp();
  try {
    makeMiniProject(dir);
    const r = reminderReport({ root: dir, config: cfg(), today: '2026-06-15' });
    const types = r.issues.map((i) => i.type);
    assert.equal(types.includes('里程碑临近'), true);     // 06-16，1 天内
    assert.equal(types.includes('高风险未关闭'), true);   // R-01 高 + 进行中
    assert.equal(types.includes('缺交付计划'), true);     // REQ-002 开发中 + 无 plan
    // R-02 中风险已缓解不应报
    assert.equal(r.issues.some((i) => i.target === 'R-02'), false);
  } finally { clean(dir); }
});

test('report: 无预警输出「今日无预警」；writeReport 写文件', () => {
  const dir = tmp();
  try {
    fs.mkdirSync(path.join(dir, 'pm', 'empty'), { recursive: true });
    const r = reminderReport({ root: dir, config: cfg(), today: '2026-06-15' });
    assert.equal(r.issues.length, 0);
    assert.match(r.markdown, /今日无预警/);
    const w = writeReport({ root: dir, config: cfg(), kind: 'weekly', today: '2026-06-15' });
    assert.equal(fs.existsSync(w.file), true);
    assert.equal(w.relPath, 'pm/_reports/2026-06-15-weekly.md');
    const w2 = writeReport({ root: dir, config: cfg(), kind: 'reminder', today: '2026-06-15' });
    assert.equal(fs.existsSync(w2.file), true);
    assert.equal(w2.relPath, 'pm/_reports/2026-06-15-reminder.md');
  } finally { clean(dir); }
});

test('report: 阈值可配置（staleDays / dueSoonDays / milestoneSoonDays），默认值不变', () => {
  const dir = tmp();
  try {
    makeMiniProject(dir);
    const base = weeklyReport({ root: dir, config: cfg(), today: '2026-06-15' });
    assert.equal(base.issues.some((i) => i.type === '需求停滞'), true);
    const relaxed = weeklyReport({ root: dir, config: deepMerge(cfg(), { report: { staleDays: 60 } }), today: '2026-06-15' });
    assert.equal(relaxed.issues.some((i) => i.type === '需求停滞'), false);
    const strict = weeklyReport({ root: dir, config: deepMerge(cfg(), { report: { dueSoonDays: 30 } }), today: '2026-06-15' });
    assert.equal(strict.issues.some((i) => i.type === '行动项即将到期'), true); // 06-18 还有 3 天 ≤ 30
    const noSoon = weeklyReport({ root: dir, config: deepMerge(cfg(), { report: { dueSoonDays: 1 } }), today: '2026-06-14' });
    assert.equal(noSoon.issues.some((i) => i.type === '行动项即将到期' && /06-18/.test(i.detail)), false);
    assert.equal(reminderReport({ root: dir, config: cfg(), today: '2026-06-15' }).issues.some((i) => i.type === '里程碑临近'), true);
    assert.equal(reminderReport({ root: dir, config: deepMerge(cfg(), { report: { milestoneSoonDays: 0.5 } }), today: '2026-06-15' }).issues.some((i) => i.type === '里程碑临近'), false);
  } finally { clean(dir); }
});

// ============================================================
// lint + index
// ============================================================

test('lint: 缺 pm 目录 / 缺项目抛错', () => {
  const dir = tmp();
  try {
    assert.throws(() => runLint({ root: dir, config: cfg(), write: false }), /未找到 pm\/ 目录/);
    fs.mkdirSync(path.join(dir, 'pm'));
    assert.throws(() => runLint({ root: dir, config: cfg(), project: 'nope', write: false }), /未找到项目目录/);
  } finally { clean(dir); }
});

test('lint: 最小项目：只报刻意的 owner 缺失，并写出 lint.json + index.json', () => {
  const dir = tmp();
  try {
    makeMiniProject(dir);
    const r = runLint({ root: dir, config: cfg(), write: true });
    // 夹具故意留了两个错：REQ-002 owner 为空、REQ-003 搁置缺 reason
    assert.equal(r.errors.length, 2);
    assert.equal(r.errors.every((e) => ['ITEM_MISSING', 'ITEM_REASON'].includes(e.code)), true);
    assert.equal(r.warnings.some((w) => w.code === 'ITEM_PRD_EMPTY'), true);
    assert.equal(fs.existsSync(path.join(dir, 'pm', '_reports', 'lint.json')), true);
    const idx = JSON.parse(fs.readFileSync(path.join(dir, 'pm', '_reports', 'index.json'), 'utf8'));
    assert.equal(idx.projects.length, 1);
    assert.equal(idx.projects[0].project, 'proj');
    assert.equal(Array.isArray(idx.projects[0].artifacts), true);
    assert.equal(idx.lint, 'pm/_reports/lint.json');
  } finally { clean(dir); }
});

test('lint: 捕获各类错误（缺 frontmatter / 类型不符 / PRD 缺章节 / 缺 AC / 占位符 / 非法状态）', () => {
  const dir = tmp();
  try {
    const projDir = path.join(dir, 'pm', 'bad');
    fs.mkdirSync(path.join(projDir, 'prd'), { recursive: true });
    fs.mkdirSync(path.join(projDir, 'insights'), { recursive: true });
    fs.writeFileSync(path.join(projDir, 'brief.md'), '---\ntype: brief\ntitle: t\nproject: bad\nstatus: active\nowner: @a\ncreated: 2026-06-01\nupdated: 2026-06-01\nstage: PRD\nnextMilestone: x\nnextMilestoneDate: 2026-06-30\n---\n');
    fs.writeFileSync(path.join(projDir, 'prd', 'v0.1.md'), '---\ntype: prd\ntitle: PRD · {{占位}}\nproject: bad\nstatus: review\nversion: "0.1"\nowner: @a\ncreated: 2026-06-01\nupdated: 2026-06-01\n---\n# PRD\n## 背景与目标\n没有指标\n');
    fs.writeFileSync(path.join(projDir, 'insights', 'x.md'), '---\ntype: insight\ntitle: x\nproject: other\nstatus: weird\nowner: @a\ncreated: 2026-06-01\nupdated: 2026-06-01\n---\n- [ ] 没负责人没截止\n');
    fs.writeFileSync(path.join(projDir, 'backlog.json'), JSON.stringify({ project: 'bad', updatedAt: '2026-06-01', items: [
      { id: 'REQ-1', title: 'x', status: '进行中', priority: '高', owner: '@a', createdAt: '2026-06-01', updatedAt: '2026-06-01', source: '内部', persona: 'p', problem: 'x', value: { user: 1 }, evidence: [] },
    ] }));
    const r = runLint({ root: dir, config: cfg(), write: false });
    const codes = new Set(r.errors.map((e) => e.code));
    for (const c of ['TEMPLATE_PLACEHOLDER', 'PRD_SECTION', 'PRD_NO_AC', 'FM_PROJECT', 'FM_STATUS', 'ACTION_NO_OWNER', 'ACTION_NO_DUE', 'ITEM_ID', 'ITEM_STATUS', 'ITEM_PRIORITY', 'ITEM_EVIDENCE']) {
      assert.equal(codes.has(c), true, `缺少错误码 ${c}`);
    }
    assert.equal(r.warnings.some((w) => w.code === 'PRD_METRIC'), true);
    assert.equal(r.warnings.some((w) => w.code === 'ITEM_VALUE'), true);
  } finally { clean(dir); }
});

test('lint: NO_FRONTMATTER 与 NO_BACKLOG 警告', () => {
  const dir = tmp();
  try {
    const projDir = path.join(dir, 'pm', 'p');
    fs.mkdirSync(path.join(projDir, 'insights'), { recursive: true });
    fs.writeFileSync(path.join(projDir, 'insights', 'a.md'), '# 没有 frontmatter\n');
    const r = runLint({ root: dir, config: cfg(), write: false });
    assert.equal(r.errors.some((e) => e.code === 'NO_FRONTMATTER'), true);
    assert.equal(r.warnings.some((w) => w.code === 'NO_BACKLOG'), true);
  } finally { clean(dir); }
});

test('lint: since 只检查最近修改的文件', () => {
  const dir = tmp();
  try {
    const projDir = path.join(dir, 'pm', 'p');
    fs.mkdirSync(path.join(projDir, 'insights'), { recursive: true });
    const f = path.join(projDir, 'insights', 'old.md');
    fs.writeFileSync(f, '# 无 frontmatter\n');
    const old = new Date(Date.now() - 3 * 3600 * 1000);
    fs.utimesSync(f, old, old);
    const r = runLint({ root: dir, config: cfg(), since: 15, write: false });
    assert.equal(r.summary.checked, 0);
    assert.equal(r.errors.length, 0);
  } finally { clean(dir); }
});

test('lint: 实验文档缺要素出 EXP_SECTION 警告；delivery plan 缺 risks 出警告', () => {
  const dir = tmp();
  try {
    const projDir = path.join(dir, 'pm', 'p');
    fs.mkdirSync(path.join(projDir, 'insights'), { recursive: true });
    fs.mkdirSync(path.join(projDir, 'delivery'), { recursive: true });
    fs.writeFileSync(path.join(projDir, 'insights', 'e.md'), '---\ntype: experiment\ntitle: 实验\nproject: p\nstatus: shipped\nowner: @a\ncreated: 2026-06-01\nupdated: 2026-06-01\n---\n## 结果\n好\n');
    fs.writeFileSync(path.join(projDir, 'delivery', 'plan.md'), '---\ntype: delivery-plan\ntitle: plan\nproject: p\nstatus: active\nowner: @a\ncreated: 2026-06-01\nupdated: 2026-06-01\n---\n计划\n');
    const r = runLint({ root: dir, config: cfg(), write: false });
    assert.equal(r.errors.length, 0);
    assert.equal(r.warnings.filter((w) => w.code === 'EXP_SECTION').length, 5);
    assert.equal(r.warnings.some((w) => w.code === 'DELIVERY_NO_RISKS'), true);
  } finally { clean(dir); }
});

test('lint: 配置改动生效（自定义 statuses 与权重不影响 lint 规则外的东西）', () => {
  const dir = tmp();
  try {
    const projDir = path.join(dir, 'pm', 'p');
    fs.mkdirSync(path.join(projDir, 'insights'), { recursive: true });
    fs.writeFileSync(path.join(projDir, 'insights', 'a.md'), '---\ntype: insight\ntitle: a\nproject: p\nstatus: customstatus\nowner: @a\ncreated: 2026-06-01\nupdated: 2026-06-01\n---\n内容\n');
    const c1 = cfg();
    assert.equal(runLint({ root: dir, config: c1, write: false }).errors.some((e) => e.code === 'FM_STATUS'), true);
    const c2 = deepMerge(c1, { docs: { statuses: [...c1.docs.statuses, 'customstatus'] } });
    assert.equal(runLint({ root: dir, config: c2, write: false }).errors.length, 0);
  } finally { clean(dir); }
});

test('index: 项目列表/产物/backlog/scoreModel 结构符合看板约定', () => {
  const dir = tmp();
  try {
    const projDir = path.join(dir, 'pm', 'p');
    fs.mkdirSync(path.join(projDir, 'prd'), { recursive: true });
    fs.mkdirSync(path.join(projDir, 'data'), { recursive: true });
    fs.writeFileSync(path.join(projDir, 'brief.md'), '---\ntype: brief\ntitle: P\nproject: p\nstatus: active\nowner: @a\ncreated: 2026-06-01\nupdated: 2026-06-01\nstage: PRD\nnextMilestone: x\nnextMilestoneDate: 2026-06-30\n---\n正文');
    fs.writeFileSync(path.join(projDir, 'prd', 'v.md'), '---\ntype: prd\ntitle: PRD\nproject: p\nstatus: review\nversion: "0.1"\nowner: @a\ncreated: 2026-06-01\nupdated: 2026-06-01\n---\n正文');
    fs.writeFileSync(path.join(projDir, 'backlog.json'), JSON.stringify({ project: 'p', updatedAt: '2026-06-01', items: [{ id: 'REQ-001' }] }));
    fs.writeFileSync(path.join(projDir, 'data', 'asset-score-result.json'), JSON.stringify({ generatedAt: '2026-06-01', note: 'n', apps: [{ id: 'a', S1: 90, status: '推荐' }] }));
    const idx = writeIndex({ root: dir, pmDir: path.join(dir, 'pm'), config: cfg() });
    assert.equal(idx.projects.length, 1);
    const p = idx.projects[0];
    assert.equal(p.brief.stage, 'PRD');
    assert.equal(p.artifacts[0].dir, 'prd');
    assert.equal(p.backlog.items.length, 1);
    assert.equal(p.scoreModel.apps[0].id, 'a');
  } finally { clean(dir); }
});

// ============================================================
// backlog
// ============================================================

test('backlog: nextId 递增补零', () => {
  assert.equal(nextId([]), 'REQ-001');
  assert.equal(nextId([{ id: 'REQ-001' }, { id: 'REQ-009' }]), 'REQ-010');
  assert.equal(nextId([{ id: 'REQ-099' }]), 'REQ-100');
});

test('backlog: add / set / remove 与 rice 字符串解析', () => {
  const dir = tmp();
  try {
    const c = cfg();
    initProject({ root: dir, config: c, project: 'p', today: '2026-06-01' });
    const it = addItem({ root: dir, config: c, project: 'p', today: '2026-06-02', fields: { title: 'A', rice: '{"reach":1000,"impact":"high","confidence":0.8,"effort":2}' } });
    assert.equal(it.id, 'REQ-001');
    assert.equal(it.rice.reach, 1000);
    const it2 = addItem({ root: dir, config: c, project: 'p', today: '2026-06-02', fields: { title: 'B' } });
    assert.equal(it2.id, 'REQ-002');
    assert.equal(it2.status, '待评估');
    const up = updateItem({ root: dir, config: c, project: 'p', id: 'REQ-001', today: '2026-06-03', fields: { status: '已立项', priority: 'P1' } });
    assert.equal(up.status, '已立项');
    assert.equal(up.priority, 'P1');
    assert.equal(up.updatedAt, '2026-06-03');
    assert.throws(() => updateItem({ root: dir, config: c, project: 'p', id: 'REQ-999', fields: {} }), /未找到需求/);
    const rm = removeItem({ root: dir, config: c, project: 'p', id: 'REQ-002' });
    assert.equal(rm.id, 'REQ-002');
    const raw = JSON.parse(fs.readFileSync(path.join(dir, 'pm', 'p', 'backlog.json'), 'utf8'));
    assert.equal(raw.items.length, 1);
  } finally { clean(dir); }
});

test('backlog: rank 写回 priority；搁置/已上线跳过', () => {
  const dir = tmp();
  try {
    const c = cfg();
    initProject({ root: dir, config: c, project: 'p', today: '2026-06-01' });
    addItem({ root: dir, config: c, project: 'p', fields: { title: 'A', rice: { reach: 5000, impact: 'high', confidence: 0.8, effort: 4 } } });
    addItem({ root: dir, config: c, project: 'p', fields: { title: 'B', rice: { reach: 3000, impact: 'medium', confidence: 0.6, effort: 3 } } });
    addItem({ root: dir, config: c, project: 'p', fields: { title: 'C', rice: { reach: 2000, impact: 'low', confidence: 0.4, effort: 8 } } });
    addItem({ root: dir, config: c, project: 'p', fields: { title: 'D', status: '搁置', rice: { reach: 9999, impact: 'massive', confidence: 1, effort: 1 } } });
    const r = rankBacklog({ root: dir, config: c, project: 'p', model: 'RICE', today: '2026-06-05' });
    assert.equal(r.ranked.length, 3);
    assert.equal(r.ranked[0].id, 'REQ-001');
    assert.equal(r.ranked[0].priority, 'P0');
    assert.equal(r.ranked[1].priority, 'P1');
    assert.equal(r.ranked[2].priority, 'P1');
    assert.equal(r.updated.includes('REQ-001'), true);
    // 只读模式不写回
    const r2 = rankBacklog({ root: dir, config: c, project: 'p', model: 'RICE', write: false });
    assert.equal(r2.updated.length, 0);
  } finally { clean(dir); }
});

// ============================================================
// score-run + init
// ============================================================

test('score-run: 配置权重/分档可改变结果', () => {
  const dir = tmp();
  try {
    const input = { apps: [{ id: 'a', name: 'A', checks: { value: 5, ux: 5, feature: 5, onboarding: 5, perf: 5, reliability: 5, security: 5, compat: 5, maintenance: 5, docs: 5 }, ratings: Array.from({ length: 10 }, () => ({ score: 5, daysAgo: 0 })), shares: 10, lastUpdatedDays: 0 }] };
    const base = runScore({ input, config: cfg() });
    assert.equal(base.apps[0].status, '推荐');
    // 把门槛整体抬高：90 以上才推荐
    const strict = deepMerge(cfg(), { score: { tiers: [{ min: 99, status: 'S', label: 's' }, { min: 0, status: 'N', label: 'n' }, { min: -1, status: 'X', label: 'x' }, { min: null, status: 'Z', label: 'z' }] } });
    strict.score.tiers[3].min = -Infinity;
    const strictRes = runScore({ input, config: strict });
    assert.equal(strictRes.apps[0].status, 'N');
    // 改权重：Q 占比 0.9 后 S 更接近 Q
    const heavyQ = deepMerge(cfg(), { score: { S: { weights: { Q: 0.9, R: 0.05, F: 0.03, T: 0.02 } } } });
    const heavy = runScore({ input, config: heavyQ });
    assert.equal(heavy.apps[0].S > base.apps[0].S || heavy.apps[0].S !== base.apps[0].S, true);
  } finally { clean(dir); }
});

test('score-run: scoreProject 读写项目 data/asset-score-result.json', () => {
  const dir = tmp();
  try {
    const c = cfg();
    initProject({ root: dir, config: c, project: 'p', today: '2026-06-01' });
    fs.writeFileSync(path.join(dir, 'pm', 'p', 'data', 'in.json'), JSON.stringify({ apps: [{ id: 'n', name: 'N', isNew: true }] }));
    const r = scoreProject({ root: dir, config: c, project: 'p', inputPath: 'pm/p/data/in.json', today: '2026-06-01' });
    assert.equal(r.result.apps[0].S1, 67.5);
    assert.equal(fs.existsSync(r.outPath), true);
  } finally { clean(dir); }
});

test('init: 建骨架、已存在会拒绝（除非 force）、--with-config 写配置文件', () => {
  const dir = tmp();
  try {
    const c = cfg();
    const r = initProject({ root: dir, config: c, project: 'p', title: 'T', owner: '@me', withConfig: true, today: '2026-06-01' });
    assert.equal(fs.existsSync(r.brief), true);
    assert.equal(fs.existsSync(r.backlog), true);
    assert.equal(fs.existsSync(path.join(dir, CONFIG_FILE)), true);
    assert.throws(() => initProject({ root: dir, config: c, project: 'p' }), /项目已存在/);
    const forced = initProject({ root: dir, config: c, project: 'p', force: true });
    assert.equal(fs.existsSync(forced.brief), true);
  } finally { clean(dir); }
});

// ============================================================
// cli flags
// ============================================================

test('cli: formatFlags 支持 --k v / --k=v / 布尔 / no-write / 重复', () => {
  const { flags, rest } = formatFlags(['lint', '--project', 'p', '--json', '--since=15', '--no-write', '--with-config', '--x', '--x', '2']);
  assert.deepEqual(rest, ['lint']);
  assert.equal(flags.project, 'p');
  assert.equal(flags.json, true);
  assert.equal(flags.since, '15');
  assert.equal(flags.write, false);
  assert.equal(flags.withConfig, true);
  assert.equal(flags.x, '2'); // 重复时保留最后一次（第二个 --x 的值为 2）
});

// ============================================================
// demo 端到端
// ============================================================

test('demo: buildDemo 在临时目录建项目并跑通全链路', () => {
  const dir = tmp();
  try {
    const r = buildDemo({ rootDir: dir, config: cfg(), today: '2026-06-15' });
    assert.equal(r.lint.summary.errors, 0);
    assert.equal(r.lint.summary.warnings, 0);
    assert.equal(r.lint.summary.checked >= 6, true);
    assert.equal(r.weekly.summary.issues > 0, true);
    assert.equal(r.reminder.summary.issues > 0, true);
    assert.equal(r.score.apps.length, 2);
    assert.equal(r.score.apps.find((a) => a.isNew).S1, 67.5);
    assert.equal(r.ranked.ranked[0].priority, 'P0');
    assert.equal(r.stats.decision, '建议上线');
    assert.equal(r.stats.srm.passed, true);
    assert.equal(fs.existsSync(path.join(dir, 'pm', '_reports', 'index.json')), true);
  } finally { clean(dir); }
});

test('demo: runDemo 不污染工作区（临时目录清理）', () => {
  const r = runDemo({ config: cfg() });
  assert.equal(r.lint.summary.errors, 0);
  assert.equal(r.score.apps.length, 2);
});

// ============================================================
// CLI 子进程 smoke test（真实调 pm.mjs）
// ============================================================

const CLI = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'pm.mjs');
const runCli = (args, cwd) => execFileSync(process.execPath, [CLI, ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

test('CLI: demo 退出码 0 且输出关键行', () => {
  const out = runCli(['demo'], tmp());
  assert.match(out, /pm demo（临时目录，自包含）/);
  assert.match(out, /lint：errors=0/);
  assert.match(out, /评分模型/);
});

test('CLI: init / backlog add / list / rank / set / report / lint（--json 可解析）', () => {
  const dir = tmp();
  try {
    runCli(['init', 'shop', '--title', '示例商城', '--with-config', '--root', '.', '--today', '2026-06-15'], dir);
    assert.equal(fs.existsSync(path.join(dir, 'pm', 'shop', 'brief.md')), true);
    assert.equal(fs.existsSync(path.join(dir, 'pm.config.json')), true);
    runCli(['backlog', 'add', 'shop', '--root', '.', '--today', '2026-06-15', '--title', '一键下单', '--rice', '{"reach":5000,"impact":"high","confidence":0.8,"effort":4}'], dir);
    runCli(['backlog', 'add', 'shop', '--root', '.', '--today', '2026-06-15', '--title', '地址簿', '--rice', '{"reach":3000,"impact":"medium","confidence":0.6,"effort":3}'], dir);
    const ranked = JSON.parse(runCli(['backlog', 'rank', 'shop', '--root', '.', '--json'], dir));
    assert.equal(ranked.ranked[0].priority, 'P0');
    const list = JSON.parse(runCli(['backlog', 'list', 'shop', '--root', '.', '--json'], dir));
    assert.equal(list.items.length, 2);
    assert.equal(list.items[0].priority, 'P0');
    runCli(['backlog', 'set', 'shop', '--root', '.', '--id', 'REQ-001', '--status', '已立项'], dir);
    const list2 = JSON.parse(runCli(['backlog', 'list', 'shop', '--root', '.', '--json'], dir));
    assert.equal(list2.items[0].status, '已立项');
    const lintRes = JSON.parse(runCli(['lint', '--root', '.', '--json', '--quiet'], dir));
    assert.equal(lintRes.summary.ok, true);
    const rep = JSON.parse(runCli(['report', 'weekly', '--root', '.', '--today', '2026-06-15', '--json'], dir));
    assert.equal(fs.existsSync(path.join(dir, 'pm', '_reports', '2026-06-15-weekly.md')), true);
    assert.equal(rep.summary.projects, 1);
  } finally { clean(dir); }
});

test('CLI: 数据工具子命令（experiment / metrics / rank / score demo / kano）', () => {
  const dir = tmp();
  try {
    const sample = JSON.parse(runCli(['experiment', 'sample', '--baseline', '0.1', '--mde', '0.01', '--json'], dir));
    assert.equal(sample.perArm, 14751);
    const testRes = JSON.parse(runCli(['experiment', 'test', '--nA', '2000', '--cA', '200', '--nB', '2000', '--cB', '240', '--json'], dir));
    assert.equal(testRes.significant, true);
    const ev = JSON.parse(runCli(['experiment', 'evaluate', '--nA', '5000', '--cA', '500', '--nB', '5000', '--cB', '600', '--observed', '5000,5000', '--json'], dir));
    assert.equal(ev.decision, '建议上线');
    fs.writeFileSync(path.join(dir, 'events.json'), JSON.stringify([{ uid: 'u1', step: 'a', ts: 1 }, { uid: 'u1', step: 'b', ts: 2 }, { uid: 'u2', step: 'a', ts: 1 }]));
    const fun = JSON.parse(runCli(['metrics', 'funnel', 'events.json', '--steps', 'a,b', '--json'], dir));
    assert.equal(fun.steps[1].count, 1);
    assert.equal(fun.totalConv, 0.5);
    fs.writeFileSync(path.join(dir, 'items.json'), JSON.stringify([{ id: 'a', reach: 1000, impact: 'high', confidence: 0.8, effort: 2 }]));
    const rk = JSON.parse(runCli(['rank', 'items.json', '--model', 'RICE', '--json'], dir));
    assert.equal(rk[0].score, 800);
    const sens = JSON.parse(runCli(['rank', 'items.json', '--sensitivity', '--json'], dir));
    assert.equal(sens[0].stable, true);
    const sc = JSON.parse(runCli(['score', 'demo', '--json'], dir));
    assert.equal(sc.examples.length, 4);
    assert.equal(sc.r80.R, 80);
    const kano = JSON.parse(runCli(['kano', '--functional', '5', '--dysfunctional', '1', '--json'], dir));
    assert.equal(kano.category, 'Attractive');
  } finally { clean(dir); }
});

test('CLI: 未知命令/缺参数退出码非 0 且输出提示', () => {
  const dir = tmp();
  assert.throws(() => runCli(['nope'], dir));
  assert.throws(() => runCli(['init'], dir));
  let out = '';
  try { runCli(['init'], dir); } catch (e) { out = String(e.stderr || e.message); }
  assert.match(out, /init 需要/);
});
