// lib/frontmatter.mjs — YAML frontmatter 的极简解析与序列化（零依赖）
// 只覆盖 PM 文档用到的子集：`key: value`、引号、行内数组、块列表（- item）、块标量（| / >）。
// 不追求完整 YAML；遇到解析不了的行直接跳过，不抛错（lint 负责报出缺字段）。

const FM_RE = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/;

function unquote(v) {
  const s = String(v).trim();
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) return s.slice(1, -1);
  return s;
}

function parseInlineArray(v) {
  const inner = v.slice(1, -1).trim();
  if (!inner) return [];
  const out = [];
  let cur = '';
  let quote = '';
  for (const ch of inner) {
    if (quote) { if (ch === quote) quote = ''; else cur += ch; continue; }
    if (ch === '"' || ch === "'") { quote = ch; continue; }
    if (ch === ',') { out.push(unquote(cur)); cur = ''; continue; }
    cur += ch;
  }
  if (cur.trim() !== '' || out.length) out.push(unquote(cur));
  return out;
}

function parseScalar(v) {
  const s = v.trim();
  if (s.startsWith('[') && s.endsWith(']')) return parseInlineArray(s);
  return unquote(s);
}

/**
 * 解析 Markdown 头部 frontmatter。
 * @param {string} text
 * @returns {{ fm: Record<string, any>|null, body: string, hasFrontmatter: boolean }}
 */
export function parseFrontmatter(text) {
  const src = String(text ?? '');
  if (!src.startsWith('---')) return { fm: null, body: src, hasFrontmatter: false };
  const m = src.match(FM_RE);
  if (!m) return { fm: null, body: src, hasFrontmatter: false };
  const fm = {};
  const lines = m[1].split(/\r?\n/);
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim() || line.trim().startsWith('#')) { i++; continue; }
    const idx = line.indexOf(':');
    if (idx < 0) { i++; continue; }
    const key = line.slice(0, idx).trim();
    const rest = line.slice(idx + 1).trim();
    const blockScalar = /^[|>][+-]?$/.test(rest);
    if (rest === '' || blockScalar) {
      const block = [];
      i++;
      while (i < lines.length && (lines[i].trim() === '' || /^\s+/.test(lines[i]))) { block.push(lines[i]); i++; }
      while (block.length && block[block.length - 1].trim() === '') block.pop();
      if (blockScalar) {
        const dedented = block.map((l) => l.replace(/^\s{2}/, ''));
        fm[key] = rest.startsWith('|') ? dedented.join('\n').trim() : dedented.map((l) => l.trim()).join(' ').trim();
      } else {
        const nonEmpty = block.filter((l) => l.trim() !== '');
        if (nonEmpty.length && nonEmpty.every((l) => /^\s*-\s+/.test(l))) {
          fm[key] = nonEmpty.map((l) => unquote(l.replace(/^\s*-\s+/, '')));
        } else {
          fm[key] = nonEmpty.map((l) => l.trim()).join(' ').trim();
        }
      }
      continue;
    }
    fm[key] = parseScalar(rest);
    i++;
  }
  return { fm, body: src.slice(m[0].length), hasFrontmatter: true };
}

function scalarOut(v) {
  const s = String(v);
  if (s === '' || /^[\s#:*&!|>'"%@`{}[\],?-]/.test(s) || /:\s/.test(s) || /\s#/.test(s)) return JSON.stringify(s);
  return s;
}

/**
 * 序列化 frontmatter + 正文。键按传入顺序输出；数组输出为块列表；多行字符串用 `|`。
 * @param {Record<string, any>} fm
 * @param {string} [body]
 * @returns {string}
 */
export function stringifyFrontmatter(fm = {}, body = '') {
  const lines = ['---'];
  for (const [k, v] of Object.entries(fm)) {
    if (v === undefined || v === null) continue;
    if (Array.isArray(v)) {
      if (v.length === 0) lines.push(`${k}: []`);
      else {
        lines.push(`${k}:`);
        for (const item of v) lines.push(`  - ${scalarOut(item)}`);
      }
    } else if (typeof v === 'string' && v.includes('\n')) {
      lines.push(`${k}: |`);
      for (const l of v.split('\n')) lines.push(`  ${l}`);
    } else {
      lines.push(`${k}: ${scalarOut(v)}`);
    }
  }
  lines.push('---');
  const head = lines.join('\n');
  const b = String(body ?? '').replace(/^\r?\n+/, '');
  return b ? `${head}\n\n${b}\n` : `${head}\n`;
}

export function isValidDateStr(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(s || ''))) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}
