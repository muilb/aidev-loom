import type * as ChildProcess from 'node:child_process';
import { beforeEach, expect, it, vi } from 'vitest';
import { codexCatalog, defaultThreadDelete } from '../src/index.ts';

const calls = vi.hoisted((): string[][] => []);
vi.mock('node:child_process', async (original) => ({
  ...(await original<typeof ChildProcess>()),
  execFile: (_cmd: string, args: string[], _opts: object, done: (err: ChildProcess.ExecFileException | null, stdout: string) => void) => {
    calls.push(args);
    done(null, '{"models":[]}');
  },
}));
beforeEach(() => void calls.splice(0));

const ID = '0199a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b';

it('lệnh xoá phiên tắt plugin bằng tham số, vẫn xoá đúng thread (T-06-43)', async () => {
  await expect(defaultThreadDelete({ env: {}, codexPathOverride: 'codex' })(ID)).resolves.toBe(true);
  expect(calls).toEqual([['delete', '-c', 'features.plugins=false', '--force', ID]]);
});

it('lệnh lấy danh mục model không đổi: không kèm tham số tắt plugin (T-06-43)', async () => {
  await expect(codexCatalog({}, 1000, 'codex')).resolves.toEqual([]);
  expect(calls).toEqual([['debug', 'models']]);
});
