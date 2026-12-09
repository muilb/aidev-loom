// Đọc diff base...head bằng git (execFile, không shell) → FileChange[].
import { git } from '../lib/files.ts';
import type { FileChange } from './rules.ts';

export function parseNameStatus(out: string): Pick<FileChange, 'path' | 'status' | 'oldPath'>[] {
  const res: Pick<FileChange, 'path' | 'status' | 'oldPath'>[] = [];
  for (const line of out.split('\n').filter(Boolean)) {
    const parts = line.split('\t');
    const code = (parts[0] ?? 'M').charAt(0) as FileChange['status'];
    if ((code === 'R' || code === 'C') && parts.length >= 3) {
      res.push({ status: code, oldPath: parts[1] as string, path: parts[2] as string });
    } else {
      res.push({ status: code, path: parts[1] as string });
    }
  }
  return res;
}

export function parseNumstat(out: string): Map<string, { added: number; deleted: number }> {
  const m = new Map<string, { added: number; deleted: number }>();
  for (const line of out.split('\n').filter(Boolean)) {
    const [a, d, ...rest] = line.split('\t');
    let p = rest.join('\t');
    // Đổi tên dạng "dir/{old => new}/f" hoặc "old => new".
    const brace = /^(.*)\{(.*) => (.*)\}(.*)$/.exec(p);
    if (brace) p = `${brace[1]}${brace[3]}${brace[4]}`.replace('//', '/');
    else if (p.includes(' => ')) p = p.split(' => ')[1] as string;
    m.set(p, { added: a === '-' ? 0 : Number(a), deleted: d === '-' ? 0 : Number(d) });
  }
  return m;
}

/** Tách patch theo file → dòng thêm / xoá. */
export function parsePatch(out: string): Map<string, { addedLines: string[]; deletedLines: string[] }> {
  const m = new Map<string, { addedLines: string[]; deletedLines: string[] }>();
  let cur: { addedLines: string[]; deletedLines: string[] } | undefined;
  for (const line of out.split('\n')) {
    if (line.startsWith('diff --git ')) {
      const b = / b\/(.*)$/.exec(line);
      cur = { addedLines: [], deletedLines: [] };
      if (b) m.set(b[1] as string, cur);
    } else if (cur && line.startsWith('+') && !line.startsWith('+++')) cur.addedLines.push(line.slice(1));
    else if (cur && line.startsWith('-') && !line.startsWith('---')) cur.deletedLines.push(line.slice(1));
  }
  return m;
}

export function parseModes(out: string): Set<string> {
  const exec = new Set<string>();
  for (const line of out.split('\n')) {
    const m = /^\s*(create mode|mode change \d+ =>) 100755 (.*)$/.exec(line);
    if (m) exec.add((m[2] as string).trim());
  }
  return exec;
}

export function readDiff(root: string, base: string, head: string): FileChange[] {
  const range = `${base}...${head}`;
  const ns = parseNameStatus(git(root, ['diff', '--name-status', '-M', range]));
  const num = parseNumstat(git(root, ['diff', '--numstat', '-M', range]));
  const patch = parsePatch(git(root, ['diff', '-M', '--unified=0', '--no-color', range]));
  const modes = parseModes(git(root, ['diff', '--summary', '-M', range]));
  return ns.map((f) => ({
    ...f,
    added: num.get(f.path)?.added ?? 0,
    deleted: num.get(f.path)?.deleted ?? 0,
    executable: modes.has(f.path),
    addedLines: patch.get(f.path)?.addedLines ?? [],
    deletedLines: patch.get(f.path)?.deletedLines ?? [],
  }));
}
