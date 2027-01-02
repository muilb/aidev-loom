// T-13-31 (F16 R33, AC-16-35, 01 §5.1): thư mục dữ liệu trên Linux ở quyền 0700, kiểm mỗi lần mở app.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { keepDataDirPrivate, reportDataDir } from '../src/main/data-dir.ts';
import { IPC } from '../src/shared/ipc.ts';

const roots: string[] = [];
function root(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aidev quyền '));
  roots.push(dir);
  return dir;
}
const modeOf = (p: string): string => (fs.statSync(p).mode & 0o777).toString(8);

afterEach(() => {
  vi.restoreAllMocks();
  for (const dir of roots.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe.skipIf(process.platform === 'win32')('T-13-31: thư mục dữ liệu trên Linux', () => {
  it('AC-16-35: mở app lần đầu → thư mục dữ liệu ở quyền 0700, kể cả khi thư mục cha chưa có', () => {
    const dir = path.join(root(), 'cha', 'dữ liệu');
    expect(keepDataDirPrivate(dir, 'linux')).toEqual({ notPrivate: null });
    expect(modeOf(dir)).toBe('700');
  });

  it.each([0o755, 0o777, 0o750, 0o500])('AC-16-35: thư mục đang ở quyền khác (%o) → mở app xong là 0700, file bên trong giữ nguyên', (mode) => {
    const dir = root();
    fs.writeFileSync(path.join(dir, 'a.txt'), 'x', { mode: 0o640 });
    fs.chmodSync(dir, mode);
    expect(keepDataDirPrivate(dir, 'linux')).toEqual({ notPrivate: null });
    expect(modeOf(dir)).toBe('700');
    expect(modeOf(path.join(dir, 'a.txt'))).toBe('640');
  });

  it('AC-16-35: thư mục dữ liệu là link → đặt quyền cho thư mục thật', () => {
    const real = path.join(root(), 'thật');
    fs.mkdirSync(real, { mode: 0o755 });
    const link = path.join(root(), 'link');
    fs.symlinkSync(real, link);
    expect(keepDataDirPrivate(link, 'linux')).toEqual({ notPrivate: null });
    expect(modeOf(real)).toBe('700');
  });

  it('AC-16-35: hệ điều hành từ chối, hoặc nhận lệnh mà quyền không đổi → báo đúng thư mục, app vẫn chạy tiếp', () => {
    const dir = root();
    fs.chmodSync(dir, 0o755);
    const chmod = vi.spyOn(fs, 'chmodSync').mockImplementation(() => {
      throw Object.assign(new Error('từ chối'), { code: 'EPERM' });
    });
    expect(keepDataDirPrivate(dir, 'linux')).toEqual({ notPrivate: dir, code: 'EPERM' });
    chmod.mockImplementation(() => undefined);
    expect(keepDataDirPrivate(dir, 'linux')).toEqual({ notPrivate: dir, code: 'unchanged' });
  });

  it('AC-16-35: thư mục thuộc tài khoản khác → báo, dù quyền là 0700', () => {
    const dir = root();
    fs.chmodSync(dir, 0o700);
    vi.spyOn(process as Required<Pick<NodeJS.Process, 'getuid'>>, 'getuid').mockReturnValue(-1);
    expect(keepDataDirPrivate(dir, 'linux').notPrivate).toBe(dir);
  });
});

it('T-13-31: Windows không tạo thư mục, không đổi quyền, không báo', () => {
  const dir = path.join(root(), 'chưa có');
  const chmod = vi.spyOn(fs, 'chmodSync');
  expect(keepDataDirPrivate(dir, 'win32')).toEqual({ notPrivate: null });
  expect(fs.existsSync(dir)).toBe(false);
  expect(chmod).not.toHaveBeenCalled();
});

describe('T-13-31: cửa sổ hỏi main có thư mục nào phải báo không', () => {
  function serve(access: Parameters<typeof reportDataDir>[0]) {
    const log = vi.fn();
    const handlers = new Map<string, (e: never) => unknown>();
    reportDataDir(access, { handle: (ch, fn) => void handlers.set(ch, fn) }, log);
    return { log, ask: (url: string) => handlers.get(IPC.dataDirNotPrivate)?.({ senderFrame: { url } } as never) };
  }

  it('AC-16-35: trả tên thư mục cho trang của app, trang lạ không nhận được; log chỉ có mã lỗi', async () => {
    const { ask, log } = serve({ notPrivate: '/du-lieu', code: 'EPERM' });
    expect(await ask('aidev://app/index.html')).toEqual({ ok: true, output: '/du-lieu' });
    expect(await ask('https://example.com/')).toEqual({ ok: true, output: null });
    expect(log.mock.calls).toEqual([['app:data-dir-not-private', { code: 'EPERM' }]]);
  });

  it('thư mục đã riêng → không có gì phải báo, không ghi log', async () => {
    const { ask, log } = serve({ notPrivate: null });
    expect(await ask('aidev://app/index.html')).toEqual({ ok: true, output: null });
    expect(log).not.toHaveBeenCalled();
  });
});
