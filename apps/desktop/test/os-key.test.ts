// T-16-47: khoá gốc của safeStorage phải có trên đĩa trước khi app tạo khoá audit (ADR-007), nên tắt ép ở lần chạy đầu
// không làm mất khoá. Chạy thật trên bản đóng gói: `e2e/audit-first-run-kill.e2e.ts`.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OS_KEY_ARG, ensureOsKey, isOsKeyHelper, osKeyOnDisk, runOsKeyHelper } from '../src/main/os-key.ts';

let dir: string;
beforeEach(() => void (dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aidev os key '))));
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const write = (text: string): void => fs.writeFileSync(path.join(dir, 'Local State'), text);
const WITH_KEY = JSON.stringify({ os_crypt: { encrypted_key: 'RFBBUEk=' } });

function run(runHelper: () => number | null, platform: NodeJS.Platform = 'win32') {
  const log = vi.fn();
  ensureOsKey({ sessionData: dir, platform, runHelper, log });
  return log;
}

describe('ensureOsKey (T-16-47)', () => {
  it('chưa có Local State → mở phụ một lần, ghi log khoá gốc đã có trên đĩa', () => {
    const helper = vi.fn(() => (write(WITH_KEY), 0));
    const log = run(helper);
    expect(helper).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledWith('app:os-key', { onDisk: true, exitCode: 0, ms: expect.any(Number) });
  });

  it('đã có khoá gốc trên đĩa → không mở phụ (chỉ chậm ở lần chạy đầu)', () => {
    write(WITH_KEY);
    const helper = vi.fn(() => 0);
    expect(run(helper)).not.toHaveBeenCalled();
    expect(helper).not.toHaveBeenCalled();
  });

  it('mở phụ hỏng hoặc quá giờ → ghi log rồi chạy tiếp, không ném lỗi', () => {
    const log = run(() => null);
    expect(log).toHaveBeenCalledWith('app:os-key', { onDisk: false, exitCode: null, ms: expect.any(Number) });
  });

  it('nền tảng khác Windows → không làm gì', () => {
    const helper = vi.fn(() => 0);
    run(helper, 'linux');
    expect(helper).not.toHaveBeenCalled();
  });
});

describe('osKeyOnDisk (T-16-47)', () => {
  it.each([
    ['tệp ghi dở', '{"os_crypt":'],
    ['chưa có mục os_crypt', '{}'],
    ['khoá rỗng', '{"os_crypt":{"encrypted_key":""}}'],
    ['khoá sai kiểu', '{"os_crypt":{"encrypted_key":1}}'],
    ['không phải object', 'null'],
  ])('%s → chưa có khoá gốc', (_name, text) => {
    write(text);
    expect(osKeyOnDisk(dir)).toBe(false);
  });
});

describe('lần mở phụ (T-16-47)', () => {
  it('nhận ra bằng tham số; mở thường không phải lần mở phụ', () => {
    expect(isOsKeyHelper(['aidev.exe', OS_KEY_ARG])).toBe(true);
    expect(isOsKeyHelper(['aidev.exe'])).toBe(false);
  });

  it('chờ ready rồi mới thoát bình thường: thoát sớm hơn thì khoá gốc chưa được tạo', async () => {
    const calls: string[] = [];
    await runOsKeyHelper({ whenReady: async () => void calls.push('ready'), quit: () => void calls.push('quit') });
    expect(calls).toEqual(['ready', 'quit']);
  });
});
