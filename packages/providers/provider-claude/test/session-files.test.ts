// File phiên Claude trong `<AIDEV_HOME>/claude` (F06 R17, F13 R9, T-06-43 phần Claude): đo và xoá theo session id.
// Phần đầu dựng thư mục giả theo bố cục CLI 2.1.337 đã đo; ca cuối chạy Claude Code thật (bản SDK ghim) với model giả trên
// máy để nâng SDK mà bố cục đổi thì biết.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runTurn } from '@aidev/provider-testkit';
import { afterEach, describe, expect, it, type TestContext } from 'vitest';
import { claudeSessionFiles, claudeSessionPaths, createClaudeProvider } from '../src/index.ts';
import { fakeModel } from './fake-model.ts';

const A = '3f1c2b9a-7d4e-4a6b-9c8d-0e1f2a3b4c5d';
const B = '3f1c2b9a-7d4e-4a6b-9c8d-111111111111';
/** Phiên Claude khác (không có trong `agent_turns`): không được đụng. */
const OTHER = '3f1c2b9a-7d4e-4a6b-9c8d-222222222222';
const MISSING = '3f1c2b9a-7d4e-4a6b-9c8d-999999999999';

const dirs: string[] = [];
afterEach(() => {
  // Windows: process Claude Code vừa xong lượt có thể còn giữ thư mục làm việc tạm một lúc (EBUSY, CI #534) → thử lại; vẫn
  // không được thì chỉ cảnh báo, không che kết quả của ca test (như prompt-text.test.ts, review #235).
  for (const d of dirs.splice(0)) {
    try {
      fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
    } catch (e) {
      console.warn(`không dọn được ${d}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
});

function tmp(prefix: string): string {
  const d = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  dirs.push(d);
  return d;
}

function put(file: string, bytes: number): string {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, 'x'.repeat(bytes));
  return file;
}

/** `<AIDEV_HOME>/claude` giả: A ở hai project (transcript, tool-results, subagents, session-env, file-history), B một transcript. */
function configDir() {
  const root = tmp('aidev-claude-cfg-');
  const p1 = path.join(root, 'projects', '-tmp-wt-1');
  const p2 = path.join(root, 'projects', '-tmp-wt-2');
  const f = {
    a1: put(path.join(p1, `${A}.jsonl`), 300),
    aTool: put(path.join(p1, A, 'tool-results', 'b9eapgtlq.txt'), 120),
    aSub: put(path.join(p1, A, 'subagents', 'agent-1.jsonl'), 80),
    a2: put(path.join(p2, `${A}.jsonl`), 200),
    aEnv: put(path.join(root, 'session-env', A, 'env.sh'), 10),
    aHist: put(path.join(root, 'file-history', A, 'a.txt@v1'), 40),
    b: put(path.join(p1, `${B}.jsonl`), 400),
    other: put(path.join(p1, `${OTHER}.jsonl`), 500),
    otherEnv: put(path.join(root, 'session-env', OTHER, 'env.sh'), 10),
    // Không thuộc phiên nào: sổ tiến trình của CLI, cấu hình, ghi chú có id trong tên.
    procs: put(path.join(root, 'sessions', '2856.json'), 30),
    cfg: put(path.join(root, '.claude.json'), 30),
    note: put(path.join(p1, `notes-${A}.jsonl`), 50),
  };
  fs.mkdirSync(path.join(root, 'session-env', B)); // thư mục rỗng như CLI tạo
  return { root, f };
}

/** Windows chỉ cho tạo liên kết tới file khi có quyền hoặc bật Developer Mode. */
function symlinkOrSkip(ctx: TestContext, target: string, link: string): void {
  try {
    fs.symlinkSync(target, link);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'EPERM') ctx.skip('không có quyền tạo liên kết tới file');
    throw err;
  }
}

describe('file phiên Claude (F06 R17, F13 R9, T-06-43)', () => {
  it('dung lượng: chỉ cộng file của id trong danh sách (mọi project, thư mục con của phiên); id không còn file → 0; id sai dạng bị bỏ', async () => {
    const { root } = configDir();
    const sf = claudeSessionFiles(root);
    await expect(sf.sessionFilesSize([A])).resolves.toEqual({ bytes: 300 + 120 + 80 + 200 + 10 + 40 });
    await expect(sf.sessionFilesSize([B, MISSING])).resolves.toEqual({ bytes: 400 });
    await expect(sf.sessionFilesSize([A.toUpperCase(), A])).resolves.toEqual({ bytes: 750 });
    await expect(sf.sessionFilesSize([MISSING, 'ten-phien', `notes-${A}`, '../-tmp-wt-1', `-tmp-wt-1/${A}`, '', '*'])).resolves.toEqual({ bytes: 0 });
    await expect(sf.sessionFilesSize([])).resolves.toEqual({ bytes: 0 });
  });

  it('thư mục cấu hình chưa có → 0 byte, xoá 0, không lỗi', async () => {
    const sf = claudeSessionFiles(path.join(tmp('aidev-claude-none-'), 'claude'));
    await expect(sf.sessionFilesSize([A])).resolves.toEqual({ bytes: 0 });
    await expect(sf.deleteSessionFiles([A])).resolves.toEqual({ deleted: 0 });
  });

  it('xoá: mọi đường dẫn của id trong danh sách; phiên khác, file không thuộc phiên và thư mục project còn nguyên', async () => {
    const { root, f } = configDir();
    const sf = claudeSessionFiles(root);
    await expect(sf.deleteSessionFiles([A, B, MISSING, 'ten-phien', A])).resolves.toEqual({ deleted: 2 });
    for (const k of ['a1', 'aTool', 'aSub', 'a2', 'aEnv', 'aHist', 'b'] as const) expect(fs.existsSync(f[k]), k).toBe(false);
    for (const p of [path.join(root, 'projects', '-tmp-wt-1', A), path.join(root, 'session-env', A), path.join(root, 'session-env', B), path.join(root, 'file-history', A)]) {
      expect(fs.existsSync(p), p).toBe(false);
    }
    for (const k of ['other', 'otherEnv', 'procs', 'cfg', 'note'] as const) expect(fs.existsSync(f[k]), k).toBe(true);
    expect(fs.existsSync(path.join(root, 'projects', '-tmp-wt-2'))).toBe(true);
    await expect(sf.deleteSessionFiles([A])).resolves.toEqual({ deleted: 0 });
    await expect(sf.sessionFilesSize([OTHER])).resolves.toEqual({ bytes: 510 });
  });

  it('symlink mang tên phiên không bị đi theo khi đo, không xoá đích', async (ctx) => {
    const { root } = configDir();
    const outside = tmp('aidev-claude-outside-');
    const target = put(path.join(outside, 'giu.txt'), 700);
    // Qua `projects/project-link` sẽ thấy file này nếu thư mục project là symlink mà vẫn bị đi theo.
    const viaLink = put(path.join(outside, `${MISSING}.jsonl`), 900);
    symlinkOrSkip(ctx, target, path.join(root, 'projects', '-tmp-wt-1', `${MISSING}.jsonl`));
    fs.symlinkSync(outside, path.join(root, 'session-env', MISSING));
    fs.symlinkSync(outside, path.join(root, 'projects', '-tmp-wt-1', A, 'link'));
    fs.symlinkSync(outside, path.join(root, 'projects', 'project-link'));
    expect(claudeSessionPaths(root, new Set([MISSING])).size).toBe(0);
    const sf = claudeSessionFiles(root);
    await expect(sf.sessionFilesSize([A, MISSING])).resolves.toEqual({ bytes: 750 });
    await expect(sf.deleteSessionFiles([A, MISSING])).resolves.toEqual({ deleted: 1 });
    expect(fs.readFileSync(target, 'utf8')).toHaveLength(700);
    expect(fs.existsSync(viaLink)).toBe(true);
  });

  it('tên file / thư mục phiên viết hoa trên đĩa vẫn khớp id', async () => {
    const root = tmp('aidev-claude-upper-');
    const up = put(path.join(root, 'projects', '-tmp-wt-1', `${A.toUpperCase()}.jsonl`), 60);
    put(path.join(root, 'session-env', A.toUpperCase(), 'env.sh'), 5);
    const sf = claudeSessionFiles(root);
    await expect(sf.sessionFilesSize([A])).resolves.toEqual({ bytes: 65 });
    await expect(sf.deleteSessionFiles([A])).resolves.toEqual({ deleted: 1 });
    expect(fs.existsSync(up)).toBe(false);
    expect(fs.existsSync(path.join(root, 'session-env', A.toUpperCase()))).toBe(false);
  });

  it('thư mục cấp trên (`projects`, `session-env`, `file-history`) là liên kết trỏ ra ngoài → không đo, không xoá gì ở đích; `configDir` là liên kết thì vẫn dùng được', async () => {
    // Windows tạo được junction không cần quyền quản trị; nơi khác dùng symlink thư mục.
    const link = (target: string, at: string): void => fs.symlinkSync(target, at, process.platform === 'win32' ? 'junction' : 'dir');
    // Thư mục của dev (như `~/.claude`) có file phiên cùng id.
    const dev = tmp('aidev-claude-dev-');
    const devFiles = [
      put(path.join(dev, 'projects', '-p', `${A}.jsonl`), 300),
      put(path.join(dev, 'projects', '-p', A, 'tool-results', 'x.txt'), 20),
      put(path.join(dev, 'session-env', A, 'env.sh'), 10),
      put(path.join(dev, 'file-history', A, 'a.txt@v1'), 40),
    ];
    const root = tmp('aidev-claude-linked-');
    for (const d of ['projects', 'session-env', 'file-history']) link(path.join(dev, d), path.join(root, d));
    const sf = claudeSessionFiles(root);
    expect(claudeSessionPaths(root, new Set([A])).size).toBe(0);
    await expect(sf.sessionFilesSize([A])).resolves.toEqual({ bytes: 0 });
    await expect(sf.deleteSessionFiles([A])).resolves.toEqual({ deleted: 0 });
    for (const f of devFiles) expect(fs.existsSync(f), f).toBe(true);
    // Thư mục project bên trong `projects` thật là liên kết ra ngoài → cũng bỏ qua.
    const real = tmp('aidev-claude-real-');
    fs.mkdirSync(path.join(real, 'projects'));
    link(path.join(dev, 'projects', '-p'), path.join(real, 'projects', '-p'));
    await expect(claudeSessionFiles(real).deleteSessionFiles([A])).resolves.toEqual({ deleted: 0 });
    for (const f of devFiles) expect(fs.existsSync(f), f).toBe(true);
    // `configDir` (vd. `<AIDEV_HOME>` đặt qua liên kết) trỏ tới thư mục thật của aidev: chuẩn hoá rồi dọn bình thường.
    const { root: cfg, f } = configDir();
    const alias = path.join(tmp('aidev-claude-alias-'), 'claude');
    link(cfg, alias);
    await expect(claudeSessionFiles(alias).sessionFilesSize([B])).resolves.toEqual({ bytes: 400 });
    await expect(claudeSessionFiles(alias).deleteSessionFiles([B])).resolves.toEqual({ deleted: 1 });
    expect(fs.existsSync(f.b)).toBe(false);
  });

  it('provider chỉ có cổng dọn khi có `configDir` (vắng thì CLI ghi vào `~/.claude` của dev)', async () => {
    const { root, f } = configDir();
    const without = createClaudeProvider({ env: {} });
    expect(without.sessionFilesSize).toBeUndefined();
    expect(without.deleteSessionFiles).toBeUndefined();
    const p = createClaudeProvider({ env: {}, configDir: root });
    await expect(p.sessionFilesSize?.([B])).resolves.toEqual({ bytes: 400 });
    await expect(p.deleteSessionFiles?.([B])).resolves.toEqual({ deleted: 1 });
    expect(fs.existsSync(f.b)).toBe(false);
  });

  it('AC-06-27 (phần dọn): Claude Code thật, model giả — file phiên chỉ nằm trong `configDir`, đo > 0, xoá hết file của phiên đó, phiên kia còn', { timeout: 180_000 }, async () => {
    const root = tmp('aidev-claude-cli-');
    const cwd = path.join(root, 'du-an');
    const home = path.join(root, 'home');
    const config = path.join(root, 'aidev', 'claude');
    fs.mkdirSync(cwd);
    fs.mkdirSync(home);
    const model = await fakeModel();
    try {
      const provider = createClaudeProvider({
        homeDir: home,
        configDir: config,
        env: { ...process.env, HOME: home, USERPROFILE: home, APPDATA: home, LOCALAPPDATA: home, ANTHROPIC_API_KEY: 'x', ANTHROPIC_BASE_URL: model.url, NO_PROXY: '127.0.0.1', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' },
        envAllow: ['ANTHROPIC_BASE_URL', 'NO_PROXY', 'CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC'],
      });
      const ids: string[] = [];
      for (const i of [0, 1]) {
        // Kết quả lệnh lớn → CLI lưu ra `projects/<…>/<id>/tool-results/`.
        model.replies.push([{ type: 'tool_use', id: `big${i}`, name: 'Bash', input: { command: 'node -e "process.stdout.write(\'y\'.repeat(200000))"', description: 'lon' } }]);
        model.replies.push([{ type: 'text', text: 'xong' }]);
        const { events } = await runTurn(provider, { cwd, prompt: 'chay', model: 'claude-haiku-5-5', profile: 'workspace-write', persistSession: true, limits: { maxTurns: 3, timeoutMin: 2 } });
        const last = events.at(-1);
        if (last?.type !== 'done') throw new Error(`lượt không xong: ${JSON.stringify(last)}`);
        ids.push(last.sdkSessionId);
      }
      const [first, second] = ids as [string, string];
      const paths = claudeSessionPaths(config, new Set([first]));
      const kinds = (paths.get(first) ?? []).map((p) => path.relative(config, p).split(path.sep)[0]);
      expect(kinds).toContain('projects');
      const before = await provider.sessionFilesSize?.([first]);
      expect(before?.bytes).toBeGreaterThan(0);
      expect(fs.existsSync(path.join(home, '.claude', 'projects'))).toBe(false);
      await expect(provider.deleteSessionFiles?.([first])).resolves.toEqual({ deleted: 1 });
      // Không còn tệp nào mang id của phiên đã xoá (trừ sổ tiến trình `sessions/` của CLI).
      const left: string[] = [];
      const walk = (d: string): void => {
        for (const e of fs.readdirSync(d, { withFileTypes: true })) {
          const p = path.join(d, e.name);
          if (e.name.includes(first) && path.relative(config, p).split(path.sep)[0] !== 'sessions') left.push(p);
          if (e.isDirectory()) walk(p);
        }
      };
      walk(config);
      expect(left).toEqual([]);
      expect((await provider.sessionFilesSize?.([second]))?.bytes).toBeGreaterThan(0);
    } finally {
      await model.close();
    }
  });
});
