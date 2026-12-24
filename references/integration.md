# 接入 VanorOS 环境（integration.md）

技能本体是**环境无关**的（任何有 Node.js 的目录都能跑）。本文说明在本机 VanorOS 里怎么把它接上自动化；接不接都不影响技能本身。
其它平台（Claude Code / Codex / Cursor / ChatGPT 等）的接法见 [`platforms.md`](platforms.md)。

## 1. 工作区布局

技能放在技能目录（如 `~/.vanor/skills/pm-workflow/`），工作区根下建 `pm/`：

```text
<工作区>/
  pm.config.json               # 可选：覆盖默认配置
  pm/
    <project>/                 # 由 `pm init <project>` 生成
      brief.md  backlog.json
      insights/  competitors/  prd/  reviews/  delivery/  retros/  data/
    _reports/                  # 自动生成：lint.json / index.json / YYYY-MM-DD-*.md
```

## 2. 事件钩子（turn.end 自动质检）

在对话回合结束自动跑一次增量 lint（只查最近 15 分钟改动的文件，`--quiet` 静默）：

```json
{
  "name": "PM 文档质检（pm-lint）",
  "event": "turn.end",
  "type": "exec",
  "cooldown": 30,
  "timeout": 20,
  "action": {
    "type": "exec",
    "command": "node <技能目录>/scripts/pm.mjs lint --root <工作区> --since 15 --quiet",
    "cwd": "<工作区>",
    "network": false
  }
}
```

> 注意：command 里请用裸 `node`（不要写绝对路径 `/usr/local/bin/node`），否则钩子指纹校验会把很大的可执行文件当脚本读取而失败；内容变更后的首次运行需要用户在弹窗里确认一次。

## 3. 定时任务

- **需求池周检**：`node <技能目录>/scripts/pm.mjs report weekly --root <工作区>`，建议周一 09:30，报告写到 `pm/_reports/YYYY-MM-DD-weekly.md`。
- **里程碑与风险预警**：`node <技能目录>/scripts/pm.mjs report reminder --root <工作区>`，建议工作日 09:00，报告写到 `pm/_reports/YYYY-MM-DD-reminder.md`。

这两条都是确定性规则（不调模型），可以用 shell 直接跑；想让任务把结果推给用户，可在任务 prompt 里让模型读取生成的报告文件再摘要输出。

## 4. 看板（可选）

`pm/_reports/index.json` 是给看板用的索引，字段约定：

```json
{
  "generatedAt": "…",
  "projects": [{
    "project": "shop",
    "brief": { "title": "…", "stage": "PRD", "owner": "@pm", "nextMilestone": "…", "nextMilestoneDate": "…", "updated": "…", "body": "…" },
    "backlog": { "updatedAt": "…", "items": [ … ] },
    "artifacts": [{ "path": "pm/shop/prd/v0.1.md", "dir": "prd", "type": "prd", "title": "…", "status": "review", "version": "0.1", "owner": "@pm", "updated": "…", "body": "…" }],
    "risks": 2,
    "scoreModel": { "generatedAt": "…", "note": "…", "apps": [ … ] }
  }],
  "reports": [{ "name": "2026-06-15-weekly.md", "path": "pm/_reports/……", "title": "…", "dir": "reports", "mtime": 0, "body": "…" }],
  "lint": "pm/_reports/lint.json"
}
```

任何读这份索引的界面（桌面应用、静态页、CI 看板）都只依赖以上字段；`pm score` 产出的 `data/asset-score-result.json` 会被自动并进 `projects[].scoreModel`。
若改了 `pm/` 下的文件但看板没更新，重跑一次 `pm lint`（或 `pm-lint.mjs --root .`）即可刷新索引。

## 5. 知识库沉淀（可选）

正式 PRD / 评审结论 / 复盘 / 关键洞察在对话结束时用知识库工具同步到「产品管理/<项目>」目录，摘要 ≤ 200 字。草稿与过程记录不入库。
