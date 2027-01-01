// F10 R1: tên branch `aidev/<user>/<seq>-<slug>`, namespace của dev, chống trùng local + remote (T-10-02).
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { ProcessResult, ProcessRunRequest, ProcessRunner } from '@aidev/contracts';
import { AIDEV_BRANCH_RE, slugify } from '@aidev/contracts';
import { type GitClient, WorkspaceError, createGhClient, ghLogin, namespaceTaken, resolveNamespace, sessionSlug } from '../src/index.ts';
import { initRepo, makeKit, repoWithRemote, tmp } from './helpers.ts';

const result = (exitCode: number, stdout = ''): ProcessResult => ({
  outcome: 'exited',
  exitCode,
  stdout,
  stderr: '',
  truncated: false,
  durationMs: 1,
  treeKill: 'job-object',
});

/** Login `gh` giả: tên cố định, hoặc null khi chưa đăng nhập. */
const as = (login: string | null) => async () => login;

describe('slugify / sessionSlug (F10 R1)', () => {
  it('bỏ dấu tiếng Việt, đ → d, chữ thường, gộp -, bỏ - ở hai đầu, cắt ≤ 40 không để - cuối', () => {
    expect(slugify('  Đổi  màu nút — Đăng nhập!! ', 40)).toBe('doi-mau-nut-dang-nhap');
    expect(slugify('Sửa lỗi #12: API/đơn hàng (v2)', 40)).toBe('sua-loi-12-api-don-hang-v2');
    const long = sessionSlug('Thêm kiểm tra định dạng email cho form đăng ký tài khoản mới', 'implement');
    expect(long.length).toBeLessThanOrEqual(40);
    expect(long).toBe('them-kiem-tra-dinh-dang-email-cho-form-d');
    expect(slugify('abc def', 4)).toBe('abc');
  });

  it('tiêu đề không còn ký tự nào (toàn tiếng Nhật) → id workflow', () => {
    expect(sessionSlug('メール検証', 'implement')).toBe('implement');
    expect(sessionSlug('', 'fix_bug')).toBe('fix-bug');
  });

  it('INV-12: khoá dán trong tiêu đề bị che trước khi rút gọn, không lọt vào tên branch', () => {
    // Khoá giả dựng lúc chạy để secret-scan không báo nhầm.
    const key = `ghp_${'a1B2'.repeat(9)}`;
    expect(sessionSlug(`Sửa lỗi ${key} hết hạn`, 'implement')).toBe('sua-loi-redacted-het-han');
    expect(sessionSlug(key, 'implement')).toBe('redacted');
  });
});

describe('branchName (F10 R1)', { timeout: 60_000 }, () => {
  it('AC-10-10: "Thêm validate email", seq 12 → aidev/<user>/12-them-validate-email; "メール検証" → <seq>-implement', async () => {
    const { git, ws } = makeKit();
    const repo = path.join(tmp(), 'repo tên branch');
    await initRepo(git, repo);
    const a = await ws.branchName({ repo, user: 'mui', seq: 12, title: 'Thêm validate email', workflowId: 'implement' });
    expect(a).toBe('aidev/mui/12-them-validate-email');
    const b = await ws.branchName({ repo, user: 'mui', seq: 13, title: 'メール検証', workflowId: 'implement' });
    expect(b).toBe('aidev/mui/13-implement');
    for (const br of [a, b]) {
      expect(br).toMatch(AIDEV_BRANCH_RE);
      await git.run(repo, ['check-ref-format', `refs/heads/${br}`]);
    }
  });

  it('AC-10-13 (adapter): trùng ở local → -2; trùng trên remote (máy khác cùng seq) → hậu tố kế tiếp còn trống', async () => {
    const { git, ws } = makeKit();
    const { repo } = await repoWithRemote(git);
    const req = { repo, user: 'mui', seq: 7, title: 'Sửa đăng nhập', workflowId: 'implement' };
    expect(await ws.branchName(req)).toBe('aidev/mui/7-sua-dang-nhap');
    await git.run(repo, ['branch', 'aidev/mui/7-sua-dang-nhap']);
    expect(await ws.branchName(req)).toBe('aidev/mui/7-sua-dang-nhap-2');
    // Bản app thứ hai (AIDEV_HOME khác) đã đẩy -2 lên remote; local không có → vẫn phải thấy qua ls-remote.
    await git.run(repo, ['push', '-q', 'origin', 'HEAD:refs/heads/aidev/mui/7-sua-dang-nhap-2']);
    await git.run(repo, ['push', '-q', 'origin', 'HEAD:refs/heads/aidev/mui/7-sua-dang-nhap-20']);
    expect(await ws.branchName(req)).toBe('aidev/mui/7-sua-dang-nhap-3');
    // Branch khác seq / khác slug không tính là trùng.
    expect(await ws.branchName({ ...req, seq: 70 })).toBe('aidev/mui/70-sua-dang-nhap');
  });

  it('T-10-47: branch tên đúng `aidev/<user>` hoặc `aidev` chặn mọi branch bên dưới → trả tên branch đó; branch cùng tiền tố thì không', async () => {
    const { git } = makeKit();
    const { repo } = await repoWithRemote(git);
    await git.run(repo, ['branch', 'aidev/mui-2']);
    await git.run(repo, ['branch', 'aidev/mui/7-x']);
    expect(await namespaceTaken(git, repo, 'mui')).toBeNull();
    await git.run(repo, ['branch', '-D', 'aidev/mui/7-x']);
    await git.run(repo, ['branch', 'aidev/mui']);
    await expect(git.run(repo, ['branch', 'aidev/mui/8-y'])).rejects.toThrow();
    expect(await namespaceTaken(git, repo, 'mui')).toEqual({ branch: 'aidev/mui', remote: false });
    await git.run(repo, ['branch', '-D', 'aidev/mui', 'aidev/mui-2']);
    await git.run(repo, ['branch', 'aidev']);
    expect(await namespaceTaken(git, repo, 'mui')).toEqual({ branch: 'aidev', remote: false });
    // Chỉ có trên remote: tạo được ở local nhưng không đẩy được.
    await git.run(repo, ['push', '-q', 'origin', 'HEAD:refs/heads/aidev/mui', 'HEAD:refs/heads/x/aidev']);
    await git.run(repo, ['branch', '-D', 'aidev']);
    expect(await namespaceTaken(git, repo, 'mui')).toEqual({ branch: 'aidev/mui', remote: true });
    expect(await namespaceTaken(git, repo, 'khac')).toBeNull();
    await git.run(repo, ['remote', 'set-url', 'origin', path.join(tmp(), 'khong-co.git')]);
    expect(await namespaceTaken(git, repo, 'mui')).toBeNull();
  });

  it('T-10-47: `origin` trả lời chậm → chờ đúng 5 giây rồi coi như không có branch chiếm chỗ', async () => {
    vi.useFakeTimers();
    try {
      const run: GitClient['run'] = (_dir, args, opts) =>
        args[0] === 'ls-remote'
          ? new Promise((_, reject) => setTimeout(() => reject(new Error('quá giờ')), opts?.timeoutMs))
          : Promise.resolve(result(args[0] === 'config' ? 0 : 1, 'url'));
      const slow: GitClient = { run, out: async (...a) => (await run(...a)).stdout };
      let got: unknown = 'đang chờ';
      void namespaceTaken(slow, '/r', 'mui').then((v) => (got = v));
      await vi.advanceTimersByTimeAsync(4_999);
      expect(got).toBe('đang chờ');
      await vi.advanceTimersByTimeAsync(1);
      expect(got).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('INV-19, T-10-47: tên còn file `.lock` (git bị ngắt, hoặc đang chạy) → lấy hậu tố kế tiếp, tạo được branch, không xoá file; branch khác không bị ảnh hưởng', async () => {
    const { git, ws } = makeKit();
    const { repo } = await repoWithRemote(git);
    const req = { repo, user: 'mui', seq: 7, title: 'Sửa đăng nhập', workflowId: 'implement' };
    const lock = path.join(repo, '.git', 'refs', 'heads', 'aidev', 'mui', '7-sua-dang-nhap.lock');
    fs.mkdirSync(path.dirname(lock), { recursive: true });
    fs.writeFileSync(lock, '');
    const name = await ws.branchName(req);
    expect(name).toBe('aidev/mui/7-sua-dang-nhap-2');
    await git.run(repo, ['branch', name]);
    expect(await ws.branchName(req)).toBe('aidev/mui/7-sua-dang-nhap-3');
    expect(fs.existsSync(lock)).toBe(true);
    expect(await ws.branchName({ ...req, seq: 8 })).toBe('aidev/mui/8-sua-dang-nhap');
  });

  it('AC-10-14 (tên branch): dev A, B khác user.email, cùng seq 7, cùng tiêu đề → aidev/a/7-…, aidev/b/7-…', async () => {
    const { git, ws } = makeKit();
    const { repo } = await repoWithRemote(git);
    const names: string[] = [];
    for (const email of ['a@example.invalid', 'b@example.invalid']) {
      await git.run(repo, ['config', 'user.email', email]);
      const ns = await resolveNamespace(git, { repo, configured: null, login: null });
      names.push(await ws.branchName({ repo, user: ns?.user ?? '', seq: 7, title: 'Thêm cache', workflowId: 'implement' }));
    }
    expect(names).toEqual(['aidev/a/7-them-cache', 'aidev/b/7-them-cache']);
  });

  it('namespace / seq không hợp lệ → lỗi, không tạo tên', async () => {
    const { git, ws } = makeKit();
    const repo = path.join(tmp(), 'repo sai');
    await initRepo(git, repo);
    await expect(ws.branchName({ repo, user: 'Mui', seq: 1, title: 'x', workflowId: 'w' })).rejects.toMatchObject({
      reason: 'namespace_violation',
    });
    await expect(ws.branchName({ repo, user: 'mui', seq: 0, title: 'x', workflowId: 'w' })).rejects.toBeInstanceOf(WorkspaceError);
  });
});

describe('resolveNamespace (F10 R1)', { timeout: 60_000 }, () => {
  it('giá trị dev đặt → login gh → phần trước @ của user.email; slug ≤ 20; không xác định → null', async () => {
    const { git } = makeKit();
    const repo = path.join(tmp(), 'repo namespace');
    await initRepo(git, repo);
    await git.run(repo, ['config', 'user.email', 'Nguyen.Van_An+work@example.invalid']);
    expect(await resolveNamespace(git, { repo, configured: 'mui', login: as('octo') })).toEqual({ user: 'mui', source: 'setting' });
    expect(await resolveNamespace(git, { repo, configured: null, login: as('Mui_LB') })).toEqual({ user: 'mui-lb', source: 'gh' });
    expect(await resolveNamespace(git, { repo, configured: null, login: as(null) })).toEqual({ user: 'nguyen-van-an-work', source: 'email' });
    await git.run(repo, ['config', 'user.email', 'mot-ten-rat-rat-dai-qua-hai-muoi@example.invalid']);
    expect((await resolveNamespace(git, { repo }))?.user).toBe('mot-ten-rat-rat-dai');
    await git.run(repo, ['config', 'user.email', 'メール@example.invalid']);
    expect(await resolveNamespace(git, { repo, login: as(null) })).toBeNull();
    // Không hỏi được login (process `gh` lỗi) → như chưa đăng nhập.
    expect(await resolveNamespace(git, { repo, login: () => Promise.reject(new Error('gh')) })).toBeNull();
  });

  it('ghLogin: gọi `gh api user --jq .login` bằng đường dẫn tuyệt đối, chưa đăng nhập → null', async () => {
    const calls: ProcessRunRequest[] = [];
    const runner: ProcessRunner = {
      run: async (req) => {
        calls.push(req);
        return result(calls.length === 1 ? 0 : 4, calls.length === 1 ? 'octo\n' : '');
      },
      runShell: async () => result(1),
    };
    const gh = createGhClient({ runner, ghPath: path.join(tmp(), 'gh.exe'), passEnv: ['GH_TOKEN'] });
    expect(await ghLogin(gh, 'C:\\repo')).toBe('octo');
    expect(await ghLogin(gh, 'C:\\repo')).toBeNull();
    expect(calls[0]).toMatchObject({ args: ['api', 'user', '--jq', '.login'], cwd: 'C:\\repo', passEnv: ['GH_TOKEN'] });
    expect(path.isAbsolute(calls[0]?.command ?? '')).toBe(true);
  });
});
