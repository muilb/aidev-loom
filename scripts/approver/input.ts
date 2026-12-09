// Dựng đầu vào cho Approver — 03 §11.3: chỉ task, AC, phần spec liên quan, checklist §8, diff.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { walk } from '../lib/files.ts';

export interface TaskInfo {
  taskId: string;
  line: string;
  acs: string[];
}

export function taskIdFromTitle(title: string): string | undefined {
  return /\bT-\d{2}-\d{2}\b/.exec(title)?.[0];
}

/** Tìm dòng bảng `T-xx-yy | mô tả | AC | phụ thuộc | trạng thái` trong features/Fxx-*\/tasks.md. */
export function findTask(specDir: string, taskId: string): TaskInfo | undefined {
  const feature = `F${taskId.slice(2, 4)}`;
  for (const f of walk(specDir, 'features').filter((x) => x.endsWith('/tasks.md') && x.includes(`/${feature}-`))) {
    for (const line of fs.readFileSync(path.join(specDir, f), 'utf8').split('\n')) {
      if (new RegExp(`^\\|\\s*${taskId}\\s*\\|`).test(line)) {
        return { taskId, line: line.trim(), acs: [...line.matchAll(/\bAC-\d{2}-\d{2}\b/g)].map((m) => m[0]) };
      }
    }
  }
  return undefined;
}

/** Trích các dòng định nghĩa AC từ spec của feature. */
export function acExcerpt(specDir: string, acs: string[]): string {
  const wanted = new Set(acs);
  const out: string[] = [];
  for (const f of walk(specDir, 'features').filter((x) => x.endsWith('/spec.md'))) {
    for (const line of fs.readFileSync(path.join(specDir, f), 'utf8').split('\n')) {
      const id = /\b(AC-\d{2}-\d{2})\b/.exec(line)?.[1];
      if (id && wanted.has(id) && /^\s*[-*]/.test(line)) out.push(line.trim());
    }
  }
  return out.join('\n');
}

export function fillTemplate(template: string, values: Record<string, string>): string {
  return template.replace(/\{\{(\w+)\}\}/g, (_, k: string) => values[k] ?? '');
}

export function promptHash(prompt: string): string {
  return crypto.createHash('sha256').update(prompt, 'utf8').digest('hex');
}
