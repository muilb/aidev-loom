// Spawn có timeout + abort, kill cả cây, output ra file tạm có giới hạn (02 §6.2, §6.3; NFR-05). Spike S6.
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AbortSignalLike, ProcessOutcome, ProcessResult } from '@aidev/contracts';
import type { SpawnSpec } from './cmd.ts';
import type { ProcessTree, TreeKiller } from './job-object.ts';

export const DEFAULT_MAX_OUTPUT_BYTES = 10 * 1024 * 1024;
/** Sau khi kill, chờ `exit` tối đa chừng này rồi trả kết quả (NFR-05: dừng hẳn ≤ 10 s). */
export const KILL_GRACE_MS = 5_000;
const WATCH_INTERVAL_MS = 200;

export interface RunSpawnOptions {
  cwd: string;
  env: Record<string, string>;
  timeoutMs: number;
  signal?: AbortSignalLike | undefined;
  maxOutputBytes?: number | undefined;
  stdin?: string | undefined;
  /** `latin1`: mỗi byte stdout thành một ký tự, để đọc output nhị phân; mặc định UTF-8. */
  stdoutEncoding?: 'latin1' | undefined;
  /** Thư mục chứa file output tạm (mặc định `os.tmpdir()`). */
  tempDir?: string | undefined;
}

/** Spawn thất bại bất đồng bộ (ENOENT…): không có pid, không có gì để kill. */
const NO_TREE = (killer: TreeKiller): ProcessTree => ({ method: killer.method, kill: () => undefined, dispose: () => undefined });

/** Đọc tối đa `max` byte cuối của file. */
function readTail(file: string, max: number, encoding: BufferEncoding = 'utf8'): { text: string; size: number } {
  const fd = fs.openSync(file, 'r');
  try {
    const size = fs.fstatSync(fd).size;
    const length = Math.min(size, max);
    const buf = Buffer.alloc(length);
    let read = 0;
    while (read < length) {
      const n = fs.readSync(fd, buf, read, length - read, size - length + read);
      if (n <= 0) break;
      read += n;
    }
    return { text: buf.subarray(0, read).toString(encoding), size };
  } finally {
    fs.closeSync(fd);
  }
}

function sizeOf(fd: number): number {
  try {
    return fs.fstatSync(fd).size;
  } catch {
    return 0;
  }
}

interface Files {
  dir: string;
  out: string;
  err: string;
  outFd: number;
  errFd: number;
}

function openFiles(tempDir: string): Files {
  const dir = fs.mkdtempSync(path.join(tempDir, 'aidev-proc-'));
  const out = path.join(dir, 'stdout');
  const err = path.join(dir, 'stderr');
  return { dir, out, err, outFd: fs.openSync(out, 'w'), errFd: fs.openSync(err, 'w') };
}

function closeFiles(f: Files): void {
  for (const fd of [f.outFd, f.errFd]) {
    try {
      fs.closeSync(fd);
    } catch {
      /* đã đóng */
    }
  }
}

function removeDir(dir: string): void {
  try {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  } catch {
    /* hậu duệ còn giữ file (chỉ khi dùng taskkill) → để lại trong TEMP */
  }
}

function startChild(spec: SpawnSpec, o: RunSpawnOptions, f: Files): ChildProcess {
  return spawn(spec.file, spec.args, {
    cwd: o.cwd,
    env: o.env,
    stdio: [o.stdin === undefined ? 'ignore' : 'pipe', f.outFd, f.errFd],
    windowsHide: true,
    windowsVerbatimArguments: spec.verbatim,
    shell: false,
  });
}

function spawnErrorResult(e: unknown, killer: TreeKiller, started: number): ProcessResult {
  return {
    outcome: 'spawn_error',
    exitCode: null,
    stdout: '',
    stderr: '',
    truncated: false,
    durationMs: Date.now() - started,
    treeKill: killer.method,
    error: e instanceof Error ? e.message : String(e),
  };
}

/** Chạy một process đã dựng sẵn (`SpawnSpec`). Không bao giờ reject. */
export function runSpawn(spec: SpawnSpec, o: RunSpawnOptions, killer: TreeKiller): Promise<ProcessResult> {
  const started = Date.now();
  if (o.signal?.aborted) {
    return Promise.resolve({ ...spawnErrorResult('aborted before start', killer, started), outcome: 'aborted' });
  }
  const files = openFiles(o.tempDir ?? os.tmpdir());
  let child: ChildProcess;
  let tree: ProcessTree;
  try {
    child = startChild(spec, o, files);
    tree = child.pid === undefined ? NO_TREE(killer) : killer.attach(child.pid);
  } catch (e) {
    closeFiles(files);
    removeDir(files.dir);
    return Promise.resolve(spawnErrorResult(e, killer, started));
  }
  return supervise(child, tree, files, o, started);
}

function supervise(child: ChildProcess, tree: ProcessTree, files: Files, o: RunSpawnOptions, started: number): Promise<ProcessResult> {
  const max = o.maxOutputBytes ?? DEFAULT_MAX_OUTPUT_BYTES;
  return new Promise((resolve) => {
    let outcome: ProcessOutcome = 'exited';
    let killedAt: number | undefined;
    let settled = false;
    const timers: NodeJS.Timeout[] = [];

    const finish = (exitCode: number | null, error?: string): void => {
      if (settled) return;
      settled = true;
      timers.forEach((t) => clearTimeout(t));
      clearInterval(watch);
      o.signal?.removeEventListener('abort', onAbort);
      // Job Object: đóng handle = kill hậu duệ còn sót sau khi process gốc đã thoát (02 §6.3: kill cả cây khi xong).
      tree.dispose();
      closeFiles(files);
      const so = readTail(files.out, max, o.stdoutEncoding);
      const se = readTail(files.err, max);
      removeDir(files.dir);
      resolve({
        outcome: error !== undefined && outcome === 'exited' ? 'spawn_error' : outcome,
        exitCode: outcome === 'exited' ? exitCode : null,
        stdout: so.text,
        stderr: se.text,
        truncated: so.size > max || se.size > max,
        durationMs: Date.now() - started,
        treeKill: tree.method,
        ...(killedAt !== undefined ? { stopMs: Date.now() - killedAt } : {}),
        ...(error !== undefined ? { error } : {}),
      });
    };
    const kill = (why: ProcessOutcome): void => {
      if (settled || killedAt !== undefined) return;
      outcome = why;
      killedAt = Date.now();
      tree.kill();
      timers.push(setTimeout(() => finish(null), KILL_GRACE_MS));
    };
    const onAbort = (): void => kill('aborted');

    o.signal?.addEventListener('abort', onAbort, { once: true });
    timers.push(setTimeout(() => kill('timeout'), o.timeoutMs));
    const watch = setInterval(() => {
      if (sizeOf(files.outFd) > max || sizeOf(files.errFd) > max) kill('output_limit');
    }, WATCH_INTERVAL_MS);
    child.on('error', (e) => finish(null, e.message));
    // Output là file, không phải pipe: khi process gốc thoát, mọi thứ nó ghi đã nằm trên đĩa.
    child.on('exit', (code) => finish(code));
    if (o.stdin !== undefined && child.stdin) {
      child.stdin.on('error', () => undefined);
      child.stdin.end(o.stdin);
    }
  });
}
