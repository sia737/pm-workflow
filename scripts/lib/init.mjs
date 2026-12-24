// lib/init.mjs — 初始化 pm/ 工作区（项目骨架 + 可选示例 + 默认配置）
import fs from 'node:fs';
import path from 'node:path';
import { stringifyFrontmatter } from './frontmatter.mjs';
import { writeJson, dateStr } from './util.mjs';
import { defaultConfigJson, CONFIG_FILE } from './config.mjs';

export function initProject({ root, config, project, title = '', owner = '@pm', stage = '需求发现', withConfig = false, force = false, today = dateStr() }) {
  const slug = project || 'my-product';
  const pmName = config?.root || 'pm';
  const projDir = path.join(root, pmName, slug);
  if (fs.existsSync(path.join(projDir, 'brief.md')) && !force) {
    const err = new Error(`项目已存在：${projDir}（加 --force 覆盖 brief.md 与 backlog.json）`);
    err.code = 'PROJECT_EXISTS';
    throw err;
  }
  for (const d of ['insights', 'competitors', 'prd', 'reviews', 'delivery', 'retros', 'data']) {
    fs.mkdirSync(path.join(projDir, d), { recursive: true });
  }
  fs.mkdirSync(path.join(root, pmName, '_reports'), { recursive: true });

  const md = stringifyFrontmatter({
    type: 'brief',
    title: `项目主页 · ${title || slug}`,
    project: slug,
    status: 'active',
    owner,
    created: today,
    updated: today,
    stage,
    nextMilestone: '完成需求洞察与立项',
    nextMilestoneDate: today,
  }, `# ${title || slug}

## 一句话定位

（为谁解决什么问题，做什么）

## 背景与目标

- 背景：
- 成功指标：口径 / 数据源 / 基线 / 目标

## 范围与边界

- 本期做：
- 本期不做：

## 当前阶段与进展

- 当前阶段：${stage}
- 下一步：补充需求洞察与需求池 — ${owner} — 截止 ${today}

## 关键决策记录

| 日期 | 决策 | 依据 | 备选为何不选 |
| --- | --- | --- | --- |

## 待决问题

- [ ] （待补问题） — ${owner} — 截止 ${today}
`);
  fs.writeFileSync(path.join(projDir, 'brief.md'), md);

  const backlogFile = path.join(projDir, 'backlog.json');
  if (!fs.existsSync(backlogFile) || force) {
    writeJson(backlogFile, { project: slug, updatedAt: today, items: [] });
  }
  if (withConfig) {
    const cfgFile = path.join(root, CONFIG_FILE);
    if (!fs.existsSync(cfgFile) || force) fs.writeFileSync(cfgFile, defaultConfigJson());
  }
  return { project: slug, dir: projDir, brief: path.join(projDir, 'brief.md'), backlog: backlogFile };
}
