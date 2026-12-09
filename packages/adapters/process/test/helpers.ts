import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const FIXTURES = path.join(import.meta.dirname, 'fixtures');
export const CHAIN = path.join(FIXTURES, 'chain.ts');
export const PRINT = path.join(FIXTURES, 'print.ts');

export const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

export function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

export function readPids(file: string): number[] {
  if (!fs.existsSync(file)) return [];
  return fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean).map(Number);
}

/** Chờ tới khi `file` có ít nhất `n` pid (cây đã dựng xong). */
export async function waitPids(file: string, n: number, maxMs = 15_000): Promise<number[]> {
  const t = Date.now();
  while (Date.now() - t < maxMs) {
    const pids = readPids(file);
    if (pids.length >= n) return pids;
    await sleep(25);
  }
  throw new Error(`cây tiến trình chưa đủ ${n} pid sau ${maxMs} ms: ${readPids(file).join(',')}`);
}

/** Chờ mọi pid chết; trả thời gian (ms) hoặc -1 nếu quá hạn. */
export async function waitDead(pids: number[], maxMs: number): Promise<number> {
  const t = Date.now();
  while (Date.now() - t < maxMs) {
    if (pids.every((p) => !alive(p))) return Date.now() - t;
    await sleep(10);
  }
  return -1;
}

export function killAll(pids: number[]): void {
  for (const p of pids) {
    try {
      process.kill(p);
    } catch {
      /* đã chết */
    }
  }
}

/** Thư mục tạm có khoảng trắng + Unicode (NFR-08). */
export function tempDir(prefix = 's6 thư mục '): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}
