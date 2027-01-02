// T-08-40 (ADR-049): phần khác nhau theo hệ điều hành nằm sau một giao diện; runner và guard chỉ dùng bản được chọn.
import { describe, expect, it } from 'vitest';
import { type ProcessPlatform, createGuardScriptHost, createProcessRunner, currentPlatform, pathKey, resolveExecutable } from '../src/index.ts';
import { platformFor } from '../src/platform.ts';
import { windowsPlatform } from '../src/windows/index.ts';
import { tempDir } from './helpers.ts';

/** Bản giả: mọi lệnh thành một lệnh node in ra những gì nó nhận. */
function fakePlatform() {
  const calls: string[] = [];
  const print = (text: string) => ({ file: process.execPath, args: ['-e', `process.stdout.write(${JSON.stringify(text)})`], verbatim: false });
  const platform: ProcessPlatform = {
    ...currentPlatform,
    commandSpec: (command, args) => print(`lệnh ${[command, ...args].join(' ')}`),
    shellSpec: (line) => print(`shell ${line}`),
    createTreeKiller: () => ({
      method: 'taskkill',
      attach: () => ({ method: 'taskkill', kill: () => void calls.push('kill'), dispose: () => void calls.push('dispose') }),
    }),
  };
  return { platform, calls };
}

describe('T-08-40: chọn bản theo hệ điều hành', () => {
  it('Windows dùng bản Windows; hàm của gói là của bản đang chọn', () => {
    expect(platformFor('win32')).toBe(windowsPlatform);
    expect(currentPlatform).toBe(platformFor(process.platform));
    expect([pathKey, resolveExecutable]).toEqual([currentPlatform.pathKey, currentPlatform.resolveExecutable]);
  });

  it.each(['linux', 'darwin'] as const)('%s chưa có bản riêng: không báo đang dùng cách dự phòng, không chờ dọn lúc tắt', (os) => {
    const p = platformFor(os);
    expect(p.createTreeKiller().method).toBe('taskkill');
    expect(p.treeKillFallback()).toBeNull();
    expect(p.finishTreeKills(0)).toBe(true);
  });

  it('runner tìm lệnh, chạy shell và dọn cây qua bản được đưa vào', async () => {
    const { platform, calls } = fakePlatform();
    const runner = createProcessRunner({ platform });
    const o = { cwd: tempDir(), timeoutMs: 30_000 };
    expect((await runner.run({ ...o, command: 'khong-co', args: ['a', 'b'] })).stdout).toBe('lệnh khong-co a b');
    expect((await runner.runShell({ ...o, commandLine: 'x && y' })).stdout).toBe('shell x && y');
    expect(calls).toEqual(['dispose', 'dispose']);
  });

  it('guard giữ chạy lâu cũng chạy và dừng qua bản được đưa vào', async () => {
    const { platform, calls } = fakePlatform();
    const host = createGuardScriptHost({ processRunner: createProcessRunner({ platform }), platform });
    await host.open('s', [{ name: 'g', run: ['khong-co'], mode: 'persistent', timeout: 5 }], { cwd: tempDir() });
    await host.closeAll();
    expect(calls.length).toBeGreaterThan(0);
  });
});
