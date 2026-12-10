// T-06-04: AC-06-13 / INV-13 trên NTFS thật (junction, 8.3, \\?\, ADS) — mang từ spike S2.
// Ca thật trên NTFS (chỉ Windows): junction (mklink /J — tạo bằng fs.symlinkSync 'junction', không cần admin),
// tên 8.3, `\\?\`, `\\.\`, hoa thường, file chưa tồn tại, ADS.
import { execFileSync, type ExecFileSyncOptionsWithStringEncoding } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hostGuardEnv } from '../src/guard/index.ts';
import { canonicalize, type PathEnv } from '../src/guard/paths.ts';

function pathEnvFor(cwd: string): PathEnv {
  const h = hostGuardEnv();
  return { cwd, home: h.home, realpath: h.realpath, ...(h.computerName ? { computerName: h.computerName } : {}) };
}

describe.skipIf(process.platform !== 'win32')('AC-06-13, INV-13: canonicalize trên NTFS thật', () => {
  let root = '';
  let outside = '';
  let wt = '';
  beforeAll(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 's2-'));
    outside = path.join(root, 'outside long directory name');
    wt = path.join(root, 'wt');
    fs.mkdirSync(outside);
    fs.mkdirSync(wt);
    fs.writeFileSync(path.join(outside, 'secret.txt'), 'x');
    fs.symlinkSync(outside, path.join(wt, 'jn'), 'junction');
  });
  afterAll(() => {
    fs.rmSync(path.join(wt, 'jn'));
    fs.rmSync(root, { recursive: true, force: true });
  });
  const real = () => fs.realpathSync.native(path.join(outside, 'secret.txt'));
  const canon = (p: string) => {
    const r = canonicalize(p, pathEnvFor(wt));
    return r.ok ? r.path : `ERR ${r.reason}`;
  };

  it('junction trong worktree → đích thật', () => {
    expect(canon('jn\\secret.txt')).toBe(real());
    expect(canon('JN/SECRET.TXT')).toBe(real());
  });

  it('\\\\?\\ và \\\\.\\', () => {
    expect(canon('\\\\?\\' + path.join(wt, 'jn', 'secret.txt'))).toBe(real());
    expect(canon('\\\\.\\' + path.join(wt, 'jn', 'secret.txt'))).toBe(real());
  });

  it('tên 8.3 (bỏ qua nếu volume tắt 8.3)', () => {
    const cmd = `/d /c "for %I in ("${outside}") do @echo %~sI"`;
    const short = execFileSync('cmd.exe', [cmd], { encoding: 'utf8', windowsVerbatimArguments: true } as ExecFileSyncOptionsWithStringEncoding).trim();
    expect(short).not.toContain('"');
    if (short.toLowerCase() === outside.toLowerCase()) return;
    expect(canon(path.join(short, 'secret.txt'))).toBe(real());
  });

  it('file chưa tồn tại qua junction (Write tạo mới) và ADS', () => {
    expect(canon('jn\\new\\file.txt')).toBe(path.join(path.dirname(real()), 'new', 'file.txt'));
    const r = canonicalize('jn\\secret.txt:hidden', pathEnvFor(wt));
    expect(r).toMatchObject({ ok: true, path: real(), stream: 'hidden' });
  });
});
