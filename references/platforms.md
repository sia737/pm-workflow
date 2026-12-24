# 跨平台使用（platforms.md）

技能本体只依赖 **Node.js ≥ 22.13**（零 npm 依赖）与普通文件系统。任何能读文件、能执行 `node` 的 AI 代理平台都可以用；不同平台的差别只在**技能怎么被发现**、**怎么调起**。

## 一、通用前提

```bash
node --version        # ≥ 22.13
node scripts/pm.mjs demo     # 在技能目录跑一遍自检（临时目录，不污染）
node --test scripts/tests/   # 106 条测试
```

三个文件就够了：`SKILL.md`（给模型看的路由与规则）、`references/`+`templates/`+`checklists/`（按需加载的手册）、`scripts/`（可执行工具）。
`README.md` 是给人看的说明；`examples/reading-streak/` 是自包含示例项目。

## 二、各平台安装方式

### 1. VanorOS（本机原生支持）

- 技能目录：`~/.vanor/data/desktop-profiles/<profile>/skills/pm-workflow/`（桌面版按账号分区；或 `~/.vanor/skills/pm-workflow/`）。
- 放进去即自动出现在技能清单，**下一轮对话生效**（无需重启）。
- 派生的自动化：`references/integration.md`（`turn.end` 钩子跑 `pm lint --since 15`、定时任务跑 `pm report weekly/reminder`、看板读 `pm/_reports/index.json`）。

### 2. Claude Code（Anthropic CLI）

- 技能目录：`~/.claude/skills/pm-workflow/`（用户级），或项目内 `.claude/skills/pm-workflow/`。
- 把整个 `pm-workflow/` 目录（含 `SKILL.md`、`scripts/`、`references/` 等）复制进去即可；Claude Code 按 `SKILL.md` 的 `name` + `description` 识别技能，正文与附属文件按需读取。
- 调用：直接说「用 pm-workflow 写一个 PRD」；或在 prompt 里让它先读 `~/.claude/skills/pm-workflow/SKILL.md`。
- 允许 Bash 工具调用 `node scripts/pm.mjs ...`（用技能目录绝对路径最稳，或用 `--root` 指定项目目录）。

### 3. Codex CLI（OpenAI）

- 技能目录：`~/.codex/skills/pm-workflow/`（注意：Claude 与 Codex 的技能目录互不共用，各装一份）。
- 直接在对话里说「用 pm-workflow 技能：分析这个需求并写 PRD」；Codex 会按 `SKILL.md` 的 description 命中并加载正文。
- 若你的 Codex 版本不自动加载技能，也可在会话开头让它 `read` 这个 `SKILL.md`。

### 4. Cursor / Windsurf / VS Code Copilot 等

- 项目内放 `pm-workflow/` 目录并在 `.cursorrules` / `.github/copilot-instructions.md` 里加一行：
  `产品经理类任务请先读 pm-workflow/SKILL.md（pm 工作流技能）再动手。`
- 模型会读 `SKILL.md` 并按需打开 `references/`、`templates/`，用终端执行 `node pm-workflow/scripts/pm.mjs ...`。
- Cursor 新版支持 `.cursor/skills/<name>/SKILL.md`，可直接放进去。

### 5. Web 版对话（ChatGPT / Claude.ai 等，无本地执行）

- 纯文档能力（阶段路由、模板、评审清单）可直接用：把 `SKILL.md` 贴进系统提示词 / 项目指令，或作为附件上传。
- 需要跑脚本时，让平台执行环境里装 Node ≥ 22.13（如 ChatGPT Code Interpreter 有 node 时），把 `scripts/` 一起带上；否则退化为「按手册产出文档」，由本地再跑 `pm lint`。

### 6. GitHub 仓库 → 任何人克隆可用

```bash
git clone https://github.com/<you>/pm-workflow.git
cd pm-workflow
node scripts/pm.mjs demo
node --test scripts/tests/
```

然后按上面任一种平台方式安装该目录。也可 `npm i -g .`（`package.json` 里 `bin` 已配置 `pm` 命令，安装后可直接 `pm demo`）。

## 三、跨平台调用约定

- **路径**：所有脚本用 `fileURLToPath(import.meta.url)` 定位自身，不依赖当前目录；命令里建议用绝对路径或 `--root <项目目录>`。
- **工作目录**：`--root` 默认当前目录，其下需要有 `pm/`（或 `pm.config.json` 的 `root` 指定的目录）；没有则先 `pm init <project>`。
- **输出**：`pm lint` / `pm eval gate` 失败时退出码非 0，适合接 CI；`--json` 输出纯 JSON，方便管道处理。
- **平台专有能力**（钩子、定时任务、看板、知识库同步）不是必需的：它们只是把同一套 CLI 接到不同宿主的自动化上。换平台时用该平台自己的调度/CI 替代即可。

## 四、最小接入清单（任何平台）

1. 放好 `pm-workflow/` 目录（`SKILL.md` 在顶层）。
2. 确认 `node --version` ≥ 22.13。
3. 在项目根 `node <技能目录>/scripts/pm.mjs init <project> --with-config` 建 `pm/` 工作区。
4. 把 `SKILL.md` 交给模型（自动发现，或手动 read / 贴入系统提示词）。
5. 需要自动化时：CI 里跑 `pm lint`、`pm eval gate`；定时跑 `pm report weekly|reminder`。
