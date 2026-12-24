// lib/util.mjs — 时间、JSON、路径等小工具
import fs from 'node:fs';
import path from 'node:path';

export const DAY_MS = 86400000;

export function pad2(n) { return String(n).padStart(2, '0'); }

/** 本地日期 YYYY-MM-DD */
export function dateStr(d = new Date()) {
  const x = d instanceof Date ? d : new Date(d);
  return `${x.getFullYear()}-${pad2(x.getMonth() + 1)}-${pad2(x.getDate())}`;
}

/** 解析 YYYY-MM-DD 为 UTC 零点毫秒 */
export function parseDay(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(s || ''))) return NaN;
  return Date.parse(`${s}T00:00:00Z`);
}

/** 两个日期字符串相差天数（b - a） */
export function diffDays(a, b) {
  const x = parseDay(a), y = parseDay(b);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  return Math.round((y - x) / DAY_MS);
}

export function addDays(s, n) {
  const t = parseDay(s);
  if (!Number.isFinite(t)) return null;
  return dateStr(new Date(t + n * DAY_MS));
}

export function readJson(file, fallback = null) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}

export function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n');
  fs.renameSync(tmp, file);
  return file;
}

export function writeTextAtomic(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, text);
  fs.renameSync(tmp, file);
  return file;
}

export function toPosix(p) { return String(p).split(path.sep).join('/'); }
