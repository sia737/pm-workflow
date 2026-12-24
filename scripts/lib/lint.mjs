// lib/lint.mjs — PM 工作区结构校验（确定性，零依赖）
// 校验对象：pm/<project>/ 下的 Markdown（frontmatter / 类型 / PRD 章节 / 行动项）与 backlog.json；
// 输出 report，并在 write 时写 pm/_reports/lint.json 与看板索引 pm/_reports/index.json。
import fs from 'node:fs';
import path from 'node:path';
import { parseFrontmatter, isValidDateStr } from './frontmatter.mjs';

const ARTIFACT_DIRS = ['insights', 'competitors', 'prd', 'reviews', 'delivery', 'retros'];
const BRIEF_TYPE = 'brief';

export function walk(dir, out = []) {
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

function lineOf(text, needle) {
  const i = text.indexOf(needle);
  if (i < 0) return 1;
  return text.slice(0, i).split('\n').length;
}

function firstHeading(text) {
  const m = text.match(/^#\s+(.+?)\s*$/m);
  return m ? m[1] : '';
}

export function listProjectDirs(pmDir) {
  if (!fs.existsSync(pmDir)) return [];
  return fs.readdirSync(pmDir, { withFileTypes: true })
    .filter((e) => e.isDirectory() && !e.name.startsWith('_') && !e.name.startsWith('.'))
    .map((e) => e.name)
    .sort();
}

/**
 * 运行 lint（不 process.exit）。参数/环境错误通过 throw 抛出，由 CLI 转成退出码。
 * @param {{ root?: string, project?: string|null, since?: number|null, write?: boolean, config: any, now?: number }} opts
 */
export function runLint({ root = process.cwd(), project = null, since = null, write = true, config, now = Date.now() }) {
  const pmName = config?.root || 'pm';
  const pmDir = path.join(root, pmName);
  if (!fs.existsSync(pmDir)) {
    const err = new Error(`未找到 ${pmName}/ 目录：${pmDir}`);
    err.code = 'PM_DIR_MISSING';
    throw err;
  }
  const cfg = config;
  const MD_STATUS = new Set(cfg.docs.statuses);
  const EXPERIMENT_STATUS = new Set(cfg.docs.experimentStatuses);
  const BACKLOG_STATUS = new Set(cfg.backlog.statuses);
  const PRIORITY = new Set(cfg.backlog.priorities);
  const TYPE_BY_DIR = cfg.docs.types;
  const REQUIRED_FM = cfg.docs.requiredFrontmatter;
  const PRD_SECTIONS = cfg.docs.prdSections;
  const PLACEHOLDER_RE = new RegExp(cfg.docs.placeholderPattern);
  const ID_RE = new RegExp(cfg.backlog.idPattern);

  const issues = [];
  let checked = 0;
  const projects = [];
  const add = (severity, file, code, message, line) => {
    const rel = path.relative(root, file).split(path.sep).join('/');
    issues.push({ severity, file: rel, ...(line ? { line } : {}), code, message });
  };

  const sinceMs = since !== null && since !== undefined ? since * 60 * 1000 : null;
  const isRecent = (st) => sinceMs === null || now - st.mtimeMs <= sinceMs;

  const projectDirs = listProjectDirs(pmDir).filter((name) => (project ? name === project : true));
  if (project && projectDirs.length === 0) {
    const err = new Error(`未找到项目目录：${pmName}/${project}`);
    err.code = 'PM_PROJECT_MISSING';
    throw err;
  }

  for (const proj of projectDirs) {
    const projDir = path.join(pmDir, proj);
    const projStat = { project: proj, files: 0, errors: 0, warnings: 0 };
    const beforeCount = issues.length;
    let checkedHere = 0;

    // ---- 1. Markdown 文档 ----
    const mdFiles = walk(projDir).filter((f) => f.endsWith('.md'));
    for (const file of mdFiles) {
      const st = fs.statSync(file);
      if (!isRecent(st)) continue;
      checked++;
      checkedHere++;
      projStat.files++;
      const relDir = path.relative(projDir, file).split(path.sep)[0];
      const isRootMd = !file.slice(projDir.length + 1).includes(path.sep);
      const text = fs.readFileSync(file, 'utf8');
      const { fm, body } = parseFrontmatter(text);

      if (!fm) {
        add('error', file, 'NO_FRONTMATTER', '缺少 YAML frontmatter（--- 包围）');
        continue;
      }
      for (const key of REQUIRED_FM) {
        if (fm[key] === undefined || fm[key] === null || fm[key] === '') {
          add('error', file, 'FM_MISSING', `frontmatter 缺少必填字段：${key}`, lineOf(text, `${key}:`));
        }
      }
      for (const key of ['created', 'updated']) {
        if (fm[key] && !isValidDateStr(String(fm[key]))) {
          add('error', file, 'FM_DATE', `${key} 不是合法 YYYY-MM-DD：${fm[key]}`, lineOf(text, `${key}:`));
        }
      }
      if (fm.status && !MD_STATUS.has(fm.status) && !(relDir === 'insights' && EXPERIMENT_STATUS.has(fm.status))) {
        add('error', file, 'FM_STATUS', `status 非法：${fm.status}（允许：${[...MD_STATUS].join('/')}）`, lineOf(text, 'status:'));
      }
      if (fm.project && fm.project !== proj) {
        add('error', file, 'FM_PROJECT', `frontmatter project=${fm.project} 与所在目录 ${proj} 不一致`, lineOf(text, 'project:'));
      }

      let expectedType = null;
      let kind = null;
      let allowedTypes = null;
      if (isRootMd && path.basename(file) === 'brief.md') {
        expectedType = BRIEF_TYPE;
        kind = 'brief';
      } else if (!isRootMd) {
        expectedType = TYPE_BY_DIR[relDir] || null;
        kind = relDir;
        if (relDir === 'insights') allowedTypes = new Set(cfg.docs.allowInsightTypes);
      }
      if (expectedType && fm.type !== expectedType && !(allowedTypes && allowedTypes.has(fm.type))) {
        add('error', file, 'FM_TYPE', `type 应为 ${expectedType}，实际 ${fm.type || '(空)'}`, lineOf(text, 'type:'));
      }

      if (kind === 'brief') {
        for (const key of ['stage', 'nextMilestone', 'nextMilestoneDate']) {
          if (!fm[key]) add('warn', file, 'FM_BRIEF_FIELD', `项目主页缺少字段：${key}`, lineOf(text, '---'));
        }
        if (fm.nextMilestoneDate && !isValidDateStr(String(fm.nextMilestoneDate))) {
          add('error', file, 'FM_DATE', `nextMilestoneDate 不是合法 YYYY-MM-DD：${fm.nextMilestoneDate}`);
        }
      }

      if (kind === 'prd') {
        if (!fm.version) add('error', file, 'PRD_VERSION', 'PRD 缺少 frontmatter version', lineOf(text, '---'));
        const headings = [...body.matchAll(/^#{2,3}\s+(.+?)\s*$/gm)].map((m) => m[1]);
        for (const sec of PRD_SECTIONS) {
          if (!headings.some((h) => h.includes(sec))) add('error', file, 'PRD_SECTION', `PRD 缺少必需章节：${sec}`);
        }
        if (!/版本记录/.test(body)) add('warn', file, 'PRD_CHANGELOG', 'PRD 缺少「版本记录」章节');
        const reqIds = [...body.matchAll(/^\|\s*(R-\d+)\s*\|/gm)].map((m) => m[1]);
        if (reqIds.length === 0) add('warn', file, 'PRD_NO_REQ', 'PRD 需求清单没有 R-xx 编号行');
        const acIds = [...body.matchAll(/- \[[ xX]\]\s*AC-\d+/g)].length;
        if (acIds === 0) add('error', file, 'PRD_NO_AC', 'PRD 验收标准没有 AC-xx 勾选项');
        const hasMetric = /口径/.test(body) && /数据源/.test(body);
        if (!hasMetric) add('warn', file, 'PRD_METRIC', 'PRD 成功指标未写清口径与数据源（C 端质量门要求）');
      }

      if (kind === 'insights' && fm.type === 'experiment') {
        for (const [label, re] of [
          ['假设', /假设/], ['主指标', /主指标/], ['护栏指标', /护栏/], ['样本量', /样本量/], ['结论', /结论/],
        ]) {
          if (!re.test(body)) add('warn', file, 'EXP_SECTION', `实验文档缺少「${label}」相关内容`);
        }
      }

      const ph = text.match(PLACEHOLDER_RE);
      if (ph) add('error', file, 'TEMPLATE_PLACEHOLDER', `存在未替换的模板占位符：${ph[0]}`, lineOf(text, ph[0]));

      // 行动项：- [ ] ... — @owner — 截止 YYYY-MM-DD
      const lines = text.split(/\r?\n/);
      lines.forEach((ln, i) => {
        const m = ln.match(/^\s*-\s*\[ \]\s+(.*)$/);
        if (!m) return;
        const item = m[1];
        const isChecklistHeader = /^([\u4e00-\u9fa5]{0,6}：)?\s*$/.test(item.trim());
        if (/^AC-\d+/.test(item.trim()) || isChecklistHeader) return;
        if (!/@[\w\u4e00-\u9fa5.-]+/.test(item)) {
          add('error', file, 'ACTION_NO_OWNER', `行动项缺少 @owner：${item.slice(0, 40)}`, i + 1);
        }
        const dm = item.match(/截止\s*(\d{4}-\d{2}-\d{2})/);
        if (!dm) add('error', file, 'ACTION_NO_DUE', `行动项缺少「截止 YYYY-MM-DD」：${item.slice(0, 40)}`, i + 1);
        else if (!isValidDateStr(dm[1])) add('error', file, 'ACTION_BAD_DUE', `截止日期非法：${dm[1]}`, i + 1);
      });
    }

    // ---- 2. 需求池 backlog.json ----
    const backlogPath = path.join(projDir, 'backlog.json');
    if (!fs.existsSync(backlogPath)) {
      if (mdFiles.length > 0) add('warn', backlogPath, 'NO_BACKLOG', `项目 ${proj} 缺少 backlog.json（需求池）`);
    } else {
      const st = fs.statSync(backlogPath);
      if (isRecent(st)) {
        checked++;
        checkedHere++;
        projStat.files++;
        let data = null;
        const raw = fs.readFileSync(backlogPath, 'utf8');
        try { data = JSON.parse(raw); }
        catch (e) { add('error', backlogPath, 'BACKLOG_JSON', `backlog.json 不是合法 JSON：${e.message}`); }
        if (data) {
          if (!data.project) add('error', backlogPath, 'BACKLOG_PROJECT', 'backlog.json 缺少 project 字段');
          else if (data.project !== proj) add('error', backlogPath, 'BACKLOG_PROJECT', `project=${data.project} 与目录 ${proj} 不一致`);
          if (!isValidDateStr(data.updatedAt)) add('error', backlogPath, 'BACKLOG_UPDATED', 'backlog.json 的 updatedAt 缺失或非法（YYYY-MM-DD）');
          if (!Array.isArray(data.items)) {
            add('error', backlogPath, 'BACKLOG_ITEMS', 'backlog.json 的 items 应为数组');
          } else {
            const seen = new Set();
            data.items.forEach((it, idx) => {
              const tag = it && it.id ? it.id : `items[${idx}]`;
              if (!it || typeof it !== 'object') { add('error', backlogPath, 'ITEM_SHAPE', `${tag} 不是对象`); return; }
              for (const f of cfg.backlog.requiredFields) {
                if (it[f] === undefined || it[f] === null || it[f] === '') add('error', backlogPath, 'ITEM_MISSING', `${tag} 缺少必填字段：${f}`);
              }
              if (it.id) {
                if (!ID_RE.test(it.id)) add('error', backlogPath, 'ITEM_ID', `${it.id} 编号格式应为 REQ-001`);
                if (seen.has(it.id)) add('error', backlogPath, 'ITEM_DUP', `需求编号重复：${it.id}`);
                seen.add(it.id);
              }
              if (it.status && !BACKLOG_STATUS.has(it.status)) add('error', backlogPath, 'ITEM_STATUS', `${tag} status 非法：${it.status}（允许：${[...BACKLOG_STATUS].join('/')}）`);
              if (it.priority && !PRIORITY.has(it.priority)) add('error', backlogPath, 'ITEM_PRIORITY', `${tag} priority 非法：${it.priority}（允许：${[...PRIORITY].join('/')}）`);
              if (!Array.isArray(it.evidence) || it.evidence.length === 0) add('error', backlogPath, 'ITEM_EVIDENCE', `${tag} evidence 至少需要一条证据`);
              if (it.status === cfg.backlog.shelfStatus && !it.reason) add('error', backlogPath, 'ITEM_REASON', `${tag} 状态为「${cfg.backlog.shelfStatus}」时必须写明 reason`);
              if (cfg.backlog.needsPrdStatuses.includes(it.status) && !it.prd) {
                add('warn', backlogPath, 'ITEM_PRD_EMPTY', `${tag} 状态为「${it.status}」但 prd 路径为空`);
              }
              for (const k of ['createdAt', 'updatedAt']) {
                if (it[k] && !isValidDateStr(it[k])) add('error', backlogPath, 'ITEM_DATE', `${tag} ${k} 不是合法 YYYY-MM-DD：${it[k]}`);
              }
              if (it.prd) {
                const p = path.resolve(root, it.prd);
                if (!fs.existsSync(p)) add('error', backlogPath, 'ITEM_PRD_MISSING', `${tag} 指向的 PRD 不存在：${it.prd}`);
              }
              if (it.value && typeof it.value === 'object') {
                for (const k of cfg.backlog.valueFields) {
                  if (it.value[k] === undefined || it.value[k] === null || it.value[k] === '') add('warn', backlogPath, 'ITEM_VALUE', `${tag} value 缺少 ${k}`);
                }
              }
            });
          }
        }
      }
    }

    // ---- 3. 交付必备文件提示 ----
    if (checkedHere > 0) {
      const plan = path.join(projDir, 'delivery', 'plan.md');
      const risks = path.join(projDir, 'delivery', 'risks.md');
      if (fs.existsSync(plan) && !fs.existsSync(risks)) {
        add('warn', risks, 'DELIVERY_NO_RISKS', '存在交付计划但缺少风险登记表（risks.md）');
      }
    }

    projStat.errors = issues.slice(beforeCount).filter((i) => i.severity === 'error').length;
    projStat.warnings = issues.slice(beforeCount).filter((i) => i.severity === 'warn').length;
    if (checkedHere > 0 || project) projects.push(projStat);
  }

  const errors = issues.filter((i) => i.severity === 'error');
  const warnings = issues.filter((i) => i.severity === 'warn');
  const report = {
    generatedAt: new Date(now).toISOString(),
    root,
    scope: { project, sinceMinutes: since },
    summary: { projects: projects.length, checked, errors: errors.length, warnings: warnings.length, ok: errors.length === 0 },
    projects,
    errors,
    warnings,
  };

  if (write) {
    const reportDir = path.join(pmDir, '_reports');
    fs.mkdirSync(reportDir, { recursive: true });
    const outPath = path.join(reportDir, 'lint.json');
    const tmp = outPath + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(report, null, 2));
    fs.renameSync(tmp, outPath);
    report.reportPath = path.relative(root, outPath).split(path.sep).join('/');
    writeIndex({ root, pmDir, config: cfg });
  }
  return report;
}

/**
 * 扫描 pm/<project>/ 生成看板索引，写到 pm/_reports/index.json。
 * 字段约定（看板依赖）：generatedAt / projects[{project, brief, backlog, artifacts, risks, scoreModel?}] / reports / lint
 */
export function writeIndex({ root, pmDir, config }) {
  const projects = listProjectDirs(pmDir);
  const out = { generatedAt: new Date().toISOString(), projects: [] };

  for (const proj of projects) {
    const projDir = path.join(pmDir, proj);
    const entry = { project: proj, brief: null, backlog: null, artifacts: [], risks: 0 };

    const briefPath = path.join(projDir, 'brief.md');
    if (fs.existsSync(briefPath)) {
      const text = fs.readFileSync(briefPath, 'utf8');
      const { fm, body } = parseFrontmatter(text);
      entry.brief = {
        path: path.relative(root, briefPath).split(path.sep).join('/'),
        title: fm?.title || firstHeading(body) || proj,
        stage: fm?.stage || '',
        status: fm?.status || '',
        owner: fm?.owner || '',
        nextMilestone: fm?.nextMilestone || '',
        nextMilestoneDate: fm?.nextMilestoneDate || '',
        updated: fm?.updated || '',
        body,
      };
    }

    const backlogPath = path.join(projDir, 'backlog.json');
    if (fs.existsSync(backlogPath)) {
      try {
        const data = JSON.parse(fs.readFileSync(backlogPath, 'utf8'));
        entry.backlog = {
          path: path.relative(root, backlogPath).split(path.sep).join('/'),
          updatedAt: data.updatedAt || '',
          items: Array.isArray(data.items) ? data.items : [],
        };
      } catch {
        entry.backlog = { path: path.relative(root, backlogPath).split(path.sep).join('/'), updatedAt: '', items: [], broken: true };
      }
    }

    for (const dir of ARTIFACT_DIRS) {
      const absDir = path.join(projDir, dir);
      if (!fs.existsSync(absDir)) continue;
      for (const f of walk(absDir)) {
        if (!f.endsWith('.md')) continue;
        const text = fs.readFileSync(f, 'utf8');
        const { fm, body } = parseFrontmatter(text);
        const st = fs.statSync(f);
        entry.artifacts.push({
          path: path.relative(root, f).split(path.sep).join('/'),
          dir,
          type: fm?.type || dir,
          title: fm?.title || firstHeading(body) || path.basename(f),
          status: fm?.status || '',
          version: fm?.version || '',
          owner: fm?.owner || '',
          updated: fm?.updated || '',
          mtime: Math.round(st.mtimeMs),
          body,
        });
        if (dir === 'delivery' && path.basename(f) === 'risks.md') {
          entry.risks = (body.match(/^\s*\|\s*R-?\d+/gm) || body.match(/^\s*\|/gm) || []).length;
        }
      }
    }
    entry.artifacts.sort((a, b) => (b.updated || '').localeCompare(a.updated || '') || b.mtime - a.mtime);

    const scorePath = path.join(projDir, 'data', 'asset-score-result.json');
    if (fs.existsSync(scorePath)) {
      try {
        const sd = JSON.parse(fs.readFileSync(scorePath, 'utf8'));
        entry.scoreModel = {
          path: path.relative(root, scorePath).split(path.sep).join('/'),
          generatedAt: sd.generatedAt || '',
          note: sd.note || '',
          apps: Array.isArray(sd.apps) ? sd.apps : [],
        };
      } catch {
        entry.scoreModel = { path: path.relative(root, scorePath).split(path.sep).join('/'), apps: [], broken: true };
      }
    }
    out.projects.push(entry);
  }

  const reportsDir = path.join(pmDir, '_reports');
  const reports = fs.existsSync(reportsDir)
    ? walk(reportsDir)
        .filter((f) => /\.md$/.test(f))
        .map((f) => {
          const text = fs.readFileSync(f, 'utf8');
          return {
            name: path.basename(f),
            path: path.relative(root, f).split(path.sep).join('/'),
            title: path.basename(f),
            dir: 'reports',
            mtime: Math.round(fs.statSync(f).mtimeMs),
            body: text,
          };
        })
        .sort((a, b) => b.mtime - a.mtime)
        .slice(0, 20)
    : [];
  out.reports = reports;
  out.lint = path.join(path.basename(pmDir), '_reports', 'lint.json').split(path.sep).join('/');

  fs.mkdirSync(reportsDir, { recursive: true });
  const outPath = path.join(reportsDir, 'index.json');
  const tmp = outPath + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(out, null, 2));
  fs.renameSync(tmp, outPath);
  return out;
}
