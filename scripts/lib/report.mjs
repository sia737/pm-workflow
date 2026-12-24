// lib/report.mjs — 确定性周报与预警（纯规则，不调模型；同输入同输出）
import fs from 'node:fs';
import path from 'node:path';
import { parseFrontmatter } from './frontmatter.mjs';
import { walk, listProjectDirs } from './lint.mjs';
import { dateStr, diffDays, parseDay, toPosix } from './util.mjs';

const ACTION_RE = /^\s*-\s*\[\s\]\s+(.*)$/;

/** 从文档里提取未完成行动项（`- [ ] 内容 — @owner — 截止 YYYY-MM-DD`） */
export function extractActions(relPath, text) {
  const out = [];
  String(text || '').split(/\r?\n/).forEach((ln, i) => {
    const m = ln.match(ACTION_RE);
    if (!m) return;
    const item = m[1].trim();
    if (!item || /^AC-\d+/.test(item)) return;
    const owner = (item.match(/@[\w\u4e00-\u9fa5.-]+/) || [''])[0];
    const due = (item.match(/截止\s*(\d{4}-\d{2}-\d{2})/) || [null, ''])[1];
    out.push({ file: relPath, line: i + 1, text: item, owner, due });
  });
  return out;
}

/**
 * 收集所有项目状态：backlog、brief、行动项、交付文档、风险登记。
 * @param {{ root: string, config: any }} opts
 */
export function collectProjectStates({ root, config }) {
  const pmName = config.root || 'pm';
  const pmDir = path.join(root, pmName);
  const states = [];
  for (const proj of listProjectDirs(pmDir)) {
    const projDir = path.join(pmDir, proj);
    const st = { project: proj, backlog: [], backlogUpdatedAt: '', brief: null, actions: [], hasDeliveryPlan: false, risks: [] };
    const bp = path.join(projDir, 'backlog.json');
    if (fs.existsSync(bp)) {
      try {
        const d = JSON.parse(fs.readFileSync(bp, 'utf8'));
        st.backlog = Array.isArray(d.items) ? d.items : [];
        st.backlogUpdatedAt = d.updatedAt || '';
      } catch { /* lint 会报错；这里忽略 */ }
    }
    const briefPath = path.join(projDir, 'brief.md');
    if (fs.existsSync(briefPath)) {
      const { fm } = parseFrontmatter(fs.readFileSync(briefPath, 'utf8'));
      st.brief = fm || {};
    }
    const mdFiles = walk(projDir).filter((f) => f.endsWith('.md'));
    for (const f of mdFiles) {
      const rel = toPosix(path.relative(root, f));
      const text = fs.readFileSync(f, 'utf8');
      st.actions.push(...extractActions(rel, text));
      const relInside = toPosix(path.relative(projDir, f));
      if (relInside === 'delivery/plan.md') st.hasDeliveryPlan = true;
      if (relInside === 'delivery/risks.md') {
        // 风险表：| 编号 | 风险 | 概率 | 影响 | 应对 | 负责人 | 状态 |
        for (const ln of text.split(/\r?\n/)) {
          if (!/^\s*\|/.test(ln)) continue;
          const cells = ln.split('|').slice(1, -1).map((c) => c.trim());
          if (cells.length < 7) continue;
          if (/^-+$/.test(cells[0]) || /^编号$/.test(cells[0])) continue;
          st.risks.push({ id: cells[0], text: cells[1], probability: cells[2], impact: cells[3], mitigation: cells[4], owner: cells[5], status: cells[6], file: rel });
        }
      }
    }
    states.push(st);
  }
  return states;
}

function mdTable(headers, rows) {
  const out = [`| ${headers.join(' | ')} |`, `| ${headers.map(() => '---').join(' | ')} |`];
  for (const r of rows) out.push(`| ${r.map((c) => String(c).replace(/\|/g, '\\|')).join(' | ')} |`);
  return out.join('\n');
}

/**
 * 需求池周检（确定性规则）：
 *  - 待评估且 updatedAt 超过 staleDays 天
 *  - 行动项已过期或 dueSoonDays 内到期
 *  - 状态到「评审中/开发中/已上线」但 prd 为空
 *  - 搁置但无 reason
 *  - 待评估条目缺 owner（owner 为空）
 * @returns {{ date: string, issues: Array, summary: object, markdown: string }}
 */
export function weeklyReport({ root, config, today = dateStr(), warnDays = null }) {
  const cfgWarn = warnDays ?? config.report.dueSoonDays;
  const states = collectProjectStates({ root, config });
  const issues = [];
  let totalItems = 0;

  for (const st of states) {
    totalItems += st.backlog.length;
    for (const it of st.backlog) {
      const age = diffDays(String(it.updatedAt || it.createdAt || ''), today);
      if (it.status === '待评估' && age !== null && age > config.report.staleDays) {
        issues.push({ project: st.project, target: it.id, type: '需求停滞', detail: `待评估已 ${age} 天（>${config.report.staleDays}）`, suggestion: '评估立项或转入搁置', owner: it.owner || '' });
      }
      if (config.backlog.needsPrdStatuses.includes(it.status) && !it.prd) {
        issues.push({ project: st.project, target: it.id, type: '缺 PRD', detail: `状态为「${it.status}」但 prd 为空`, suggestion: '补 PRD 路径或回退状态', owner: it.owner || '' });
      }
      if (it.status === config.backlog.shelfStatus && !it.reason) {
        issues.push({ project: st.project, target: it.id, type: '缺搁置原因', detail: '状态为搁置但没有 reason', suggestion: '补 reason', owner: it.owner || '' });
      }
      if (!it.owner) {
        issues.push({ project: st.project, target: it.id, type: '缺负责人', detail: 'owner 为空', suggestion: '指定 owner', owner: '' });
      }
    }
    for (const a of st.actions) {
      if (!a.due) continue;
      const d = diffDays(today, a.due);
      if (d === null) continue;
      if (d < 0) issues.push({ project: st.project, target: a.file, type: '行动项过期', detail: `${a.due} 已过期 ${-d} 天：${a.text.slice(0, 40)}`, suggestion: '更新状态或延期', owner: a.owner });
      else if (d <= cfgWarn) issues.push({ project: st.project, target: a.file, type: '行动项即将到期', detail: `${a.due} 还有 ${d} 天：${a.text.slice(0, 40)}`, suggestion: '确认按期完成', owner: a.owner });
    }
  }

  const lines = [];
  lines.push('---');
  lines.push('type: report');
  lines.push(`title: PM 周检 · ${today}`);
  lines.push('status: done');
  lines.push('owner: @pm-bot');
  lines.push(`created: ${today}`);
  lines.push(`updated: ${today}`);
  lines.push('---');
  lines.push('');
  lines.push(`# PM 周检 · ${today}`);
  lines.push('');
  lines.push('## 汇总');
  lines.push('');
  lines.push(`- 项目数：${states.length}`);
  lines.push(`- 需求总数：${totalItems}`);
  lines.push(`- 异常数：${issues.length}`);
  lines.push('');
  lines.push('## 异常清单');
  lines.push('');
  if (issues.length) {
    lines.push(mdTable(['项目', '条目/文件', '类型', '说明', '建议', '负责人'], issues.map((i) => [i.project, i.target, i.type, i.detail, i.suggestion, i.owner || '—'])));
  } else {
    lines.push('本周无异常。');
  }
  lines.push('');
  return { date: today, issues, summary: { projects: states.length, items: totalItems, issues: issues.length }, markdown: lines.join('\n') };
}

/**
 * 里程碑与风险预警（确定性规则）：
 *  - brief.nextMilestoneDate 在 milestoneSoonDays 天内且不在「完成」状态
 *  - 风险登记中概率为高且状态未关闭
 *  - 状态为开发中但缺 delivery/plan.md
 */
export function reminderReport({ root, config, today = dateStr() }) {
  const states = collectProjectStates({ root, config });
  const issues = [];
  const soon = config.report.milestoneSoonDays;
  for (const st of states) {
    const b = st.brief || {};
    if (b.nextMilestoneDate) {
      const d = diffDays(today, String(b.nextMilestoneDate));
      const done = /完成|done/i.test(String(b.status || ''));
      if (d !== null && d >= 0 && d <= soon && !done) {
        issues.push({ project: st.project, target: 'brief.md', type: '里程碑临近', detail: `${b.nextMilestone || '里程碑'} 于 ${b.nextMilestoneDate} 到期（${d} 天）`, suggestion: '确认进度或调整日期', owner: b.owner || '' });
      }
    }
    for (const r of st.risks) {
      if (/高/.test(r.probability) && !/关闭|已缓解|关闭/.test(r.status)) {
        issues.push({ project: st.project, target: r.id, type: '高风险未关闭', detail: r.text, suggestion: r.mitigation || '确认应对进展', owner: r.owner || '' });
      }
    }
    if (st.backlog.some((it) => it.status === '开发中') && !st.hasDeliveryPlan) {
      issues.push({ project: st.project, target: 'delivery/plan.md', type: '缺交付计划', detail: '存在「开发中」需求但没有 delivery/plan.md', suggestion: '补交付计划与里程碑', owner: '@pm' });
    }
  }
  const lines = [];
  lines.push('---');
  lines.push('type: report');
  lines.push(`title: PM 预警 · ${today}`);
  lines.push('status: done');
  lines.push('owner: @pm-bot');
  lines.push(`created: ${today}`);
  lines.push(`updated: ${today}`);
  lines.push('---');
  lines.push('');
  lines.push(`# PM 预警 · ${today}`);
  lines.push('');
  if (!issues.length) {
    lines.push('今日无预警');
  } else {
    lines.push(mdTable(['项目', '对象', '类型', '到期或风险', '建议', '负责人'], issues.map((i) => [i.project, i.target, i.type, i.detail, i.suggestion, i.owner || '—'])));
  }
  lines.push('');
  return { date: today, issues, summary: { projects: states.length, issues: issues.length }, markdown: lines.join('\n') };
}

/** 写入报告文件到 pm/_reports/，返回相对路径 */
export function writeReport({ root, config, kind, today = dateStr() }) {
  const pmName = config.root || 'pm';
  const res = kind === 'reminder' ? reminderReport({ root, config, today }) : weeklyReport({ root, config, today });
  const name = kind === 'reminder' ? `${today}-reminder.md` : `${today}-weekly.md`;
  const file = path.join(root, pmName, '_reports', name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, res.markdown);
  return { ...res, file, relPath: toPosix(path.relative(root, file)) };
}

export { parseDay };
