// Tiện ích dùng chung cho script cổng: duyệt file, đọc dòng, chạy git.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export const IGNORED_DIRS = new Set(['node_modules', 'dist', 'out', 'release', 'coverage', '.git', '.claude']);

/** Duyệt đệ quy, trả đường dẫn tương đối (dấu `/`) so với `root`. */
export function walk(root: string, dir = '', acc: string[] = []): string[] {
  const abs = path.join(root, dir);
  if (!fs.existsSync(abs)) return acc;
  for (const entry of fs.readdirSync(abs, { withFileTypes: true })) {
    if (IGNORED_DIRS.has(entry.name)) continue;
    const rel = dir ? `${dir}/${entry.name}` : entry.name;
    if (entry.isDirectory()) walk(root, rel, acc);
    else if (entry.isFile()) acc.push(rel);
  }
  return acc;
}

export function isTestFile(rel: string): boolean {
  return /(^|\/)(test|tests|e2e)\//.test(rel) || /\.test\.tsx?$/.test(rel);
}

export function countLines(text: string): number {
  if (text.length === 0) return 0;
  const n = text.split('\n').length;
  return text.endsWith('\n') ? n - 1 : n;
}

/** Danh sách file được git theo dõi (dùng cho quét secret). */
export function gitTrackedFiles(root: string): string[] {
  const out = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  return out.split('\0').filter(Boolean);
}

export function git(root: string, args: string[]): string {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
}

export function argValue(argv: string[], name: string): string | undefined {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
}
