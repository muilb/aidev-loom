// T-06-71: AC-06-61, INV-13 trên hệ file thật của Linux: guard phải kết luận theo đúng file mà Linux mở.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createToolGuard, hostGuardEnv } from '../src/index.ts';

describe.skipIf(process.platform !== 'linux')('AC-06-61, INV-13: guard trên Linux thật', () => {
  let root = '';
  let fd = -1;
  const at = (...p: string[]): string => path.join(root, ...p);
  const read = async (file: string, readScope: 'worktree' | 'unrestricted' = 'worktree'): Promise<string> => {
    const guard = createToolGuard({ profile: 'workspace-write', worktree: at('wt'), aidevHome: at('aidev'), readScope, host: { ...hostGuardEnv('linux'), home: at('home') } });
    const d = await guard({ tool: 'Read', input: { file_path: file } });
    return d.decision === 'deny' ? d.rule : 'pass';
  };
  beforeAll(() => {
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'guard-linux-')));
    for (const d of ['wt/src', 'home/.ssh', 'out/sub']) fs.mkdirSync(at(d), { recursive: true });
    for (const f of ['wt/s.txt', 'wt/src/a.ts', 'out/s.txt', 'home/.ssh/id_rsa']) fs.writeFileSync(at(f), f);
    fs.symlinkSync('../out/sub', at('wt/link'));
    fs.symlinkSync(at('out/s.txt'), at('wt/file-link'));
    fd = fs.openSync(at('home/.ssh/id_rsa'), 'r');
  });
  afterAll(() => {
    fs.closeSync(fd);
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('đọc trong worktree thì qua; file nằm ngoài thì chặn', async () => {
    expect(await read('src/a.ts')).toBe('pass');
    expect(await read(at('wt/s.txt'))).toBe('pass');
    expect(await read('file-link')).toBe('readScope');
    expect(await read('SRC/../../out/s.txt')).toBe('readScope');
  });

  it('không xác định được đúng một file → chặn', async () => {
    expect(fs.readFileSync(`${at('wt')}/link/../s.txt`, 'utf8')).toBe('out/s.txt');
    expect(await read('link/../s.txt')).toBe('parse');
    expect(await read('link/../s.txt', 'unrestricted')).toBe('parse');
  });

  it('đường dẫn theo tiến trình → chặn', async () => {
    const key = at('home/.ssh/id_rsa');
    for (const p of [`/proc/self/root${key}`, `/proc/${process.pid}/root${key}`, `/proc/self/fd/${fd}`, `/dev/fd/${fd}`]) {
      expect(fs.readFileSync(p, 'utf8'), p).toBe('home/.ssh/id_rsa');
      expect(await read(p, 'unrestricted'), p).toBe('parse');
    }
    expect(fs.realpathSync.native(`/proc/${process.pid}/cwd`)).toBe(fs.realpathSync.native('.'));
    expect(await read(`/proc/${process.pid}/cwd/package.json`, 'unrestricted')).toBe('parse');
    expect(await read('~/.ssh/id_rsa', 'unrestricted')).toBe('sensitive');
  });

  it('không khai hệ nào → chặn', async () => {
    const guard = createToolGuard({ profile: 'read-only', worktree: at('wt'), aidevHome: at('aidev'), host: hostGuardEnv() });
    expect(await guard({ tool: 'Read', input: { file_path: at('wt/s.txt') } })).toMatchObject({ decision: 'deny' });
  });
});
