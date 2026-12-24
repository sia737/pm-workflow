#!/usr/bin/env node
// pm-lint.mjs — 兼容入口（薄壳）：转发到 scripts/pm.mjs lint
// 用法：node pm-lint.mjs [--root <dir>] [--project <slug>] [--since <minutes>] [--json] [--quiet] [--no-write]
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const pm = path.join(here, 'pm.mjs');
const res = spawnSync(process.execPath, [pm, 'lint', ...process.argv.slice(2)], { stdio: 'inherit' });
process.exit(res.status ?? 1);
