// lib/cli.mjs — 统一参数解析与输出小工具
export function formatFlags(argv = []) {
  const flags = {};
  const rest = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) { rest.push(a); continue; }
    const eq = a.indexOf('=');
    if (eq > 0) { flags[a.slice(2, eq)] = a.slice(eq + 1); continue; }
    const key = a.slice(2);
    const next = argv[i + 1];
    if (next === undefined || next.startsWith('--')) { flags[key] = true; continue; }
    flags[key] = next; // 重复参数以最后一次为准
    i++;
  }
  return { flags: normalizeBoolFlags(flags), rest };
}

const BOOL_FLAGS = new Set(['json', 'quiet', 'write', 'force', 'demo', 'help', 'no-write', 'dry-run', 'with-config']);

function normalizeBoolFlags(flags) {
  const out = {};
  for (const [k, v] of Object.entries(flags)) {
    if (k === 'no-write') { out.write = false; continue; }
    if (k === 'dry-run') { out.dryRun = true; continue; }
    if (k === 'with-config') { out.withConfig = true; continue; }
    if (BOOL_FLAGS.has(k)) {
      out[k] = v === true || v === 'true' || v === '1' || v === 'yes' || v === '';
      continue;
    }
    out[k] = v;
  }
  return out;
}

export function printJson(v) {
  process.stdout.write(JSON.stringify(v, null, 2) + '\n');
}

export function fail(message, code = 1) {
  const err = new Error(message);
  err.cli = true;
  err.exitCode = code;
  throw err;
}
