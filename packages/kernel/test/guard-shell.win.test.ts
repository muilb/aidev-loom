// T-06-25 (review #211 lần 3): đường dẫn tên ngắn 8.3 (`C:\Users\dev\SSH~1\id_rsa`) trong lệnh shell vẫn chạm mục
// nhạy cảm. Bộ dò shell chỉ báo đường dẫn; lõi chuẩn hoá bằng realpath thật trên NTFS (chỉ Windows, bỏ qua nếu volume
// tắt 8.3). Bộ dò giả trả đúng đường dẫn mà bộ dò thật trả cho `Get-Content <đường dẫn>` / `rg tok <thư mục>`.
import { execFileSync, type ExecFileSyncOptionsWithStringEncoding } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createToolGuard, type GuardHost, type ShellInspection } from '../src/guard/index.ts';

function shortName(p: string): string {
  const cmd = `/d /c "for %I in ("${p}") do @echo %~sI"`;
  return execFileSync('cmd.exe', [cmd], { encoding: 'utf8', windowsVerbatimArguments: true } as ExecFileSyncOptionsWithStringEncoding).trim();
}

describe.skipIf(process.platform !== 'win32')('T-06-25: lệnh shell dùng tên 8.3 của mục nhạy cảm (NTFS thật)', () => {
  let root = '';
  let home = '';
  let wt = '';
  beforeAll(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'g83-'));
    home = path.join(root, 'home directory long name');
    wt = path.join(root, 'wt');
    fs.mkdirSync(path.join(home, '.ssh'), { recursive: true });
    fs.mkdirSync(wt);
    fs.writeFileSync(path.join(home, '.ssh', 'id_rsa'), 'x');
    fs.writeFileSync(path.join(home, 'notes.txt'), 'x');
  });
  afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

  const guard = (r: ShellInspection) => {
    const host: GuardHost = { home, appData: path.join(home, 'AppData', 'Roaming'), realpath: (p) => fs.realpathSync.native(p) };
    const g = createToolGuard({
      profile: 'workspace-write', worktree: wt, readScope: 'unrestricted', aidevHome: path.join(root, 'aidev'), host,
      shell: { paths: () => r },
    });
    return g({ tool: 'PowerShell', input: { command: 'x' } });
  };
  const ok = (o: Partial<Extract<ShellInspection, { paths: string[] }>>): ShellInspection => ({ paths: [], inlineRead: false, ...o });

  it('Get-Content <tên 8.3>\\id_rsa, rg vào thư mục 8.3, ghi vào thư mục 8.3 → deny nhạy cảm', async () => {
    const ssh = path.join(home, '.ssh');
    const shortSsh = shortName(ssh);
    const shortFile = shortName(path.join(ssh, 'id_rsa'));
    expect(shortSsh).not.toContain('"');
    if (shortSsh.toLowerCase() === ssh.toLowerCase()) return; // volume tắt 8.3
    expect(path.basename(shortSsh)).toMatch(/~\d/);
    for (const p of [path.join(shortSsh, 'id_rsa'), shortFile]) {
      expect(await guard(ok({ paths: [p] }))).toMatchObject({ decision: 'deny', rule: 'sensitive' });
    }
    expect(await guard(ok({ searches: [path.dirname(shortSsh)] }))).toMatchObject({ decision: 'deny', rule: 'sensitive' });
    expect(await guard(ok({ writes: [path.join(shortSsh, 'authorized_keys')] }))).toMatchObject({ decision: 'deny' });
    // Đối chứng: file thường ở home qua tên 8.3 vẫn đọc được (readScope unrestricted).
    expect(await guard(ok({ paths: [path.join(shortName(home), 'notes.txt')] }))).toMatchObject({ decision: 'pass' });
  });
});
