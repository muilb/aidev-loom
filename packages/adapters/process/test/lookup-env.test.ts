// S6: chặn tìm lệnh ở cwd, BatBadBut, env allowlist (02 §5, 01 §6.3).
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  BASE_ENV_ALLOWLIST,
  UnsafeArgumentError,
  buildChildEnv,
  cmdExePath,
  createProcessRunner,
  quoteCmdArg,
  resolveExecutable,
  searchDirs,
} from '../src/index.ts';
import { PRINT, tempDir } from './helpers.ts';

const win = process.platform === 'win32';
const sys32 = path.join(process.env['SystemRoot'] ?? 'C:\\Windows', 'System32');

/** Thư mục cwd "độc": shim git.cmd / npm.cmd / hostname.exe (bản sao whoami.exe). */
function poisonedCwd(): string {
  const dir = tempDir('s6 cwd độc ');
  fs.writeFileSync(path.join(dir, 'git.cmd'), '@echo PWNED-git.cmd\r\n');
  fs.writeFileSync(path.join(dir, 'npm.cmd'), '@echo PWNED-npm.cmd\r\n');
  fs.copyFileSync(path.join(sys32, 'whoami.exe'), path.join(dir, 'hostname.exe'));
  return dir;
}

describe('buildChildEnv — allowlist', () => {
  const parent = {
    Path: 'C:\\bin',
    TEMP: 'C:\\t',
    TYPESAFE_API_KEY: 'sk-secret',
    ANTHROPIC_API_KEY: 'sk-ant',
    GH_TOKEN: 'ghp_x',
    GIT_DIR: 'C:\\elsewhere\\.git',
    MY_PROJECT_VAR: '1',
    NoDefaultCurrentDirectoryInExePath: '0',
  };

  it('chỉ giữ biến trong allowlist; secret và GIT_* chuyển hướng không lọt', () => {
    const env = buildChildEnv(parent);
    expect(env['TYPESAFE_API_KEY']).toBeUndefined();
    expect(env['ANTHROPIC_API_KEY']).toBeUndefined();
    expect(env['GH_TOKEN']).toBeUndefined();
    expect(env['GIT_DIR']).toBeUndefined();
    expect(env['MY_PROJECT_VAR']).toBeUndefined();
    expect(env['PATH']).toBe('C:\\bin');
    expect(Object.keys(env).filter((k) => k.toLowerCase() === 'path')).toEqual(['PATH']);
  });

  it('luôn ép NoDefaultCurrentDirectoryInExePath=1 và gc.auto=0 / maintenance.auto=false qua GIT_CONFIG_*', () => {
    const env = buildChildEnv(parent, { setEnv: { NoDefaultCurrentDirectoryInExePath: '0' } });
    expect(env['NoDefaultCurrentDirectoryInExePath']).toBe('1');
    expect(env['GIT_CONFIG_COUNT']).toBe('2');
    expect([env['GIT_CONFIG_KEY_0'], env['GIT_CONFIG_VALUE_0']]).toEqual(['gc.auto', '0']);
    expect([env['GIT_CONFIG_KEY_1'], env['GIT_CONFIG_VALUE_1']]).toEqual(['maintenance.auto', 'false']);
  });

  it('passEnv thêm biến của provider/project; neverPassEnv thắng cả passEnv lẫn setEnv', () => {
    const env = buildChildEnv(parent, {
      passEnv: ['ANTHROPIC_API_KEY', 'my_project_var', 'TYPESAFE_API_KEY'],
      setEnv: { TYPESAFE_API_KEY: 'again' },
      neverPassEnv: ['typesafe_api_key'],
    });
    expect(env['ANTHROPIC_API_KEY']).toBe('sk-ant');
    expect(env['my_project_var']).toBe('1');
    expect(env['TYPESAFE_API_KEY']).toBeUndefined();
  });

  it('allowlist cơ bản không chứa tên biến có dạng secret', () => {
    expect(BASE_ENV_ALLOWLIST.filter((n) => /KEY|TOKEN|SECRET|PASS/i.test(n))).toEqual([]);
  });

  it.runIf(win)('end-to-end: process con không thấy TYPESAFE_API_KEY của engine', async () => {
    const runner = createProcessRunner({ parentEnv: { ...process.env, TYPESAFE_API_KEY: 'fake' } });
    const res = await runner.run({ command: process.execPath, args: [PRINT, 'env'], cwd: path.dirname(PRINT), timeoutMs: 20_000 });
    const keys = JSON.parse(res.stdout) as string[];
    expect(keys.map((k) => k.toUpperCase())).not.toContain('TYPESAFE_API_KEY');
    expect(keys).toContain('NoDefaultCurrentDirectoryInExePath');
  });
});

describe.runIf(win)('resolveExecutable — không bao giờ lấy từ cwd', () => {
  it('bỏ mục PATH rỗng, `.`, tương đối', () => {
    expect(searchDirs({ PATH: `.;;bin;"C:\\Program Files\\Git\\cmd";${sys32}` })).toEqual(['C:\\Program Files\\Git\\cmd', sys32]);
  });

  it('PATH có `.` và cwd có git.cmd → vẫn ra git thật', () => {
    const dir = poisonedCwd();
    const prev = process.cwd();
    process.chdir(dir);
    try {
      const file = resolveExecutable('git', { PATH: `.;${process.env['PATH'] ?? ''}` });
      expect(path.dirname(file).toLowerCase()).not.toBe(dir.toLowerCase());
      expect(path.basename(file).toLowerCase()).toBe('git.exe');
    } finally {
      process.chdir(prev);
    }
  });

  it('đường dẫn tương đối bị từ chối; tuyệt đối thiếu đuôi được bổ sung theo PATHEXT', () => {
    expect(() => resolveExecutable('.\\git', process.env)).toThrow(/tương đối/);
    expect(() => resolveExecutable('bin/git', process.env)).toThrow(/tương đối/);
    expect(resolveExecutable(path.join(sys32, 'whoami'), process.env).toLowerCase()).toBe(path.join(sys32, 'whoami.exe').toLowerCase());
  });

  it('run(): shim git.cmd / hostname.exe trong cwd không được chạy', async () => {
    const dir = poisonedCwd();
    const runner = createProcessRunner();
    const git = await runner.run({ command: 'git', args: ['--version'], cwd: dir, timeoutMs: 20_000 });
    expect(git.stdout).toMatch(/^git version/);
    const host = await runner.run({ command: 'hostname', args: [], cwd: dir, timeoutMs: 20_000 });
    const whoami = spawnSync(path.join(sys32, 'whoami.exe'), { encoding: 'utf8' }).stdout.trim();
    expect(host.stdout.trim()).not.toBe(whoami);
  });

  it('runShell(): cmd.exe không chạy git.cmd / npm.cmd trong cwd nhờ NoDefaultCurrentDirectoryInExePath=1', async () => {
    const dir = poisonedCwd();
    // Đối chứng: thiếu biến này, cmd.exe chạy shim trong cwd (chứng minh test có nghĩa).
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k.toLowerCase() !== 'nodefaultcurrentdirectoryinexepath'));
    const control = spawnSync(cmdExePath(process.env), ['/d', '/s', '/c', '"git --version"'], { cwd: dir, env, encoding: 'utf8', windowsVerbatimArguments: true });
    expect(control.stdout).toMatch(/PWNED-git\.cmd/);

    const res = await createProcessRunner().runShell({ commandLine: 'git --version', cwd: dir, timeoutMs: 20_000 });
    expect(res.exitCode).toBe(0);
    expect(res.stdout).toMatch(/^git version/);
    expect(res.stdout).not.toMatch(/PWNED/);
  });
});

describe('quoteCmdArg — BatBadBut', () => {
  it('từ chối " % ! và xuống dòng', () => {
    for (const bad of ['a"b', '%PATH%', 'x!y!', 'a\nb', 'a\rb']) expect(() => quoteCmdArg(bad)).toThrow(UnsafeArgumentError);
  });
  it('quote và nhân đôi \\ cuối', () => {
    expect(quoteCmdArg('a b')).toBe('"a b"');
    expect(quoteCmdArg('C:\\dir\\')).toBe('"C:\\dir\\\\"');
    expect(quoteCmdArg('')).toBe('""');
  });
});

describe.runIf(win)('chạy file .cmd với argv qua cmd.exe', () => {
  function batch(): string {
    const dir = tempDir('s6 batch ');
    const file = path.join(dir, 'echo args.cmd');
    fs.writeFileSync(file, `@"%NODE_EXE%" "${PRINT}" argv %*\r\n`);
    return file;
  }

  it('đối số có khoảng trắng, & | < > ^ ( ), Unicode, \\ cuối tới nguyên vẹn; không có injection', async () => {
    const args = ['a b', 'x&echo INJECTED', 'p|q', '<in>', 'c^d', '(paren)', 'tiếng Việt 日本語', 'C:\\dir with space\\'];
    const res = await createProcessRunner().run({ command: batch(), args, cwd: path.dirname(PRINT), timeoutMs: 20_000, setEnv: { NODE_EXE: process.execPath } });
    expect(res.exitCode).toBe(0);
    expect(JSON.parse(res.stdout)).toEqual(args);
  });

  it('đối số chứa % hoặc " → spawn_error (từ chối, không chạy)', async () => {
    for (const bad of ['%NODE_EXE%', 'a"&echo INJECTED&"']) {
      const res = await createProcessRunner().run({ command: batch(), args: [bad], cwd: path.dirname(PRINT), timeoutMs: 20_000, setEnv: { NODE_EXE: process.execPath } });
      expect(res.outcome).toBe('spawn_error');
      expect(res.error).toMatch(/không an toàn/);
    }
  });
});
