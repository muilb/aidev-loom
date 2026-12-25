// T-16-38: khoá một engine mỗi DB — bên thứ hai bị từ chối, nhả khi đóng và khi tiến trình giữ khoá bị giết.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { EngineLockedError, StoreOpenError, acquireEngineLock } from '../src/index.ts';

const dirs: string[] = [];
const file = () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'aidev lock '));
  dirs.push(d);
  return path.join(d, 'home', 'engine.lock');
};
afterEach(() => dirs.splice(0).forEach((d) => fs.rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })));

describe('acquireEngineLock (T-16-38)', () => {
  it('đang có bên giữ → EngineLockedError, thông điệp không lộ đường dẫn; nhả rồi thì lấy được', () => {
    const f = file();
    const first = acquireEngineLock(f);
    const again = () => acquireEngineLock(f, 50);
    expect(again).toThrow(EngineLockedError);
    expect(again).toThrow(expect.objectContaining({ code: 'engine_already_running', message: expect.not.stringContaining(path.dirname(f)) as string }));
    first.release();
    first.release();
    again().release();
  });

  it('hai thư mục khác nhau không chặn nhau', () => {
    const a = acquireEngineLock(file());
    const b = acquireEngineLock(file(), 50);
    a.release();
    b.release();
  });

  it('không mở được file khoá vì lý do khác → StoreOpenError, không báo nhầm là đang chạy', () => {
    const f = file();
    fs.mkdirSync(f, { recursive: true });
    expect(() => acquireEngineLock(f, 50)).toThrow(StoreOpenError);
  });

  it('tiến trình giữ khoá bị giết → khoá tự nhả, bên chờ lấy được', { timeout: 30_000 }, async () => {
    const f = file();
    const lockTs = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src/lock.ts');
    const code = `const { acquireEngineLock } = await import(${JSON.stringify(new URL(`file:///${lockTs.replaceAll('\\', '/').replace(/^\//, '')}`).href)}); acquireEngineLock(process.argv[1]); console.log('giu'); setInterval(() => {}, 1000);`;
    const child = spawn(process.execPath, ['--no-warnings', '--input-type=module', '-e', code, f], { stdio: ['ignore', 'pipe', 'inherit'] });
    const exited = new Promise((r) => child.once('exit', r));
    try {
      await new Promise<void>((resolve, reject) => {
        child.stdout.once('data', () => resolve());
        child.once('exit', (c) => reject(new Error(`tiến trình con thoát mã ${String(c)}`)));
      });
      expect(() => acquireEngineLock(f, 50)).toThrow(EngineLockedError);
    } finally {
      child.kill('SIGKILL');
      await exited;
    }
    acquireEngineLock(f).release();
  });
});
