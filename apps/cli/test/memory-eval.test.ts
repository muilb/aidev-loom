// T-15-15 (F15 R13, R51; AC-15-31): `aidev-cli memory eval` qua engine trong process, kho memory và dataset 20 dòng trên git thật.
// `fetch` bị thay: lệnh không được gọi mạng.
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ArgsError, EXIT_INPUT, EXIT_OK, parseMemoryEvalArgs, runCli, startCliEngine } from '../src/index.ts';

const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const f of cleanups.splice(0).reverse()) await f();
  vi.unstubAllGlobals();
});

function tmp(): string {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'aidev mem eval '));
  cleanups.push(() => fs.rmSync(d, { recursive: true, force: true, maxRetries: 3 }));
  return d;
}

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args], { cwd, stdio: 'ignore' });

const md = (id: string, title: string, paths: string[]) =>
  ['---', `id: ${id}`, `title: ${JSON.stringify(title)}`, 'summary: "s"', 'type: pitfall', `paths: ${JSON.stringify(paths)}`, 'tags: []', 'status: active', 'supersedes: []', 'sources: [{ pr: 1 }]', '---', ''].join('\n');

/** Nội dung riêng của dataset: không được in ra. */
const CONTENT = 'YEU-CAU-NOI-BO';

function repo(): string {
  const root = path.join(tmp(), 'dự án');
  const files: Record<string, string> = {
    'src/auth/token.ts': '1\n',
    '.aidev/memory/auth-token.md': md('auth-token', 'Refresh token đi qua TokenService', ['src/auth/**']),
    '.aidev/memory/ui-theme.md': md('ui-theme', 'Màu lấy từ theme', ['src/ui/**']),
    '.aidev/evals/memory/a.jsonl': Array.from({ length: 20 }, (_, i) => JSON.stringify({ request: `${CONTENT} sửa refresh token ${i}`, files: ['src/auth/token.ts'], expected: ['auth-token'], stale: i % 2 ? ['ui-theme'] : [] })).join('\n'),
  };
  for (const [f, body] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true });
    fs.writeFileSync(path.join(root, f), body);
  }
  git(root, 'init', '-q', '-b', 'main');
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', 'c');
  return root;
}

async function boot() {
  const cli = await startCliEngine({ env: { AIDEV_HOME: tmp(), AIDEV_AUDIT_KEY_HEX: randomBytes(32).toString('hex') }, fakeAgent: false });
  cleanups.push(() => cli.close());
  return {
    db: cli.engine.services.db,
    async run(...argv: string[]) {
      const out: string[] = [];
      const err: string[] = [];
      const code = await runCli(['memory', 'eval', ...argv], cli.api, { out: (l) => out.push(l), err: (l) => err.push(l) });
      expect([...out, ...err].join('\n')).not.toContain(CONTENT);
      return { code, out: out.join('\n'), err: err.join('\n') };
    },
  };
}

describe('aidev-cli memory eval (T-15-15)', () => {
  it('AC-15-31: dataset 20 dòng → bảng recall / precision / stale / token cho score@1 và navigate@1, ghi memory_eval_runs; không gọi mạng', async () => {
    const net = vi.fn(() => Promise.reject(new Error('không được ra mạng')));
    vi.stubGlobal('fetch', net);
    const root = repo();
    const e = await boot();
    const r = await e.run('--strategy', 'score@1,navigate@1', '--project', root);
    expect(r.code).toBe(EXIT_OK);
    expect(r.err).toContain('không gọi mạng');
    expect(r.out).toContain('- Dataset: 20 dòng');
    expect(r.out).toContain('| Chiến lược | Mức | Dòng | Recall | Precision | Chọn trúng stale | Token ước lượng / khối |');
    // score@1 chọn đúng mục theo `paths`, không chọn mục ui (stale) — số cụ thể của kho này.
    expect(r.out).toMatch(/\| score@1 \| standard \| 20 \| 100\.0 % \| 100\.0 % \| 0\.0 % \| \d+ \|/);
    expect(r.out).toMatch(/\| navigate@1 \| standard \| 20 \| \d+\.\d % \| \d+\.\d % \| \d+\.\d % \| \d+ \|/);
    const saved = e.db.prepare('SELECT id, strategies_json FROM memory_eval_runs').all<{ id: string; strategies_json: string }>();
    expect(saved).toHaveLength(1);
    expect(r.out).toContain(`- Lần chạy: ${saved[0]?.id}`);
    expect(saved[0]?.strategies_json).toBe('["score@1","navigate@1"]');
    // Lần hai dùng lại project đã đăng ký, thêm một lần chạy; --level cho mỗi mức một dòng.
    const again = await e.run('--strategy', 'score@1', '--level', 'lean,deep', '--project', root);
    expect(again.code).toBe(EXIT_OK);
    expect(again.out).toMatch(/\| score@1 \| lean \|[^\n]*\n\| score@1 \| deep \|/);
    expect(e.db.prepare('SELECT COUNT(*) AS n FROM memory_eval_runs').get<{ n: number }>()?.n).toBe(2);
    expect(net).not.toHaveBeenCalled();
  });

  it('F15 R51: tham số sai → mã 2 kèm lỗi JSON; mức lạ do engine kiểm theo contract; không có dataset → not_found', async () => {
    const e = await boot();
    const root = repo();
    expect(await e.run('--project', root)).toMatchObject({ code: EXIT_INPUT, err: expect.stringContaining('"error":"invalid_args"') });
    expect((await e.run('--strategy', 'score@1', '--level', 'rat-cao', '--project', root)).err).toContain('"error":"invalid_input"');
    const empty = tmp();
    git(empty, 'init', '-q', '-b', 'main');
    git(empty, 'commit', '-q', '--allow-empty', '-m', 'c');
    const none = await e.run('--strategy', 'score@1', '--project', empty);
    expect(none.err).toContain('"error":"not_found"');
    expect(e.db.prepare('SELECT COUNT(*) AS n FROM memory_eval_runs').get<{ n: number }>()?.n).toBe(0);
  });

  it('parseMemoryEvalArgs: --strategy / --level là danh sách cách nhau bởi dấu phẩy; --project mặc định thư mục hiện tại', () => {
    expect(parseMemoryEvalArgs(['memory', 'eval', '--strategy', 'score@1, navigate@1'])).toEqual({ project: '.', strategies: ['score@1', 'navigate@1'] });
    expect(parseMemoryEvalArgs(['memory', 'eval', '--level', 'lean', '--strategy', 'a@1', '--project', 'p'])).toEqual({ project: 'p', strategies: ['a@1'], levels: ['lean'] });
    for (const bad of [[], ['--strategy'], ['--strategy', 'a@1,'], ['--strategy', 'a@1', 'thua'], ['--yes']]) {
      expect(() => parseMemoryEvalArgs(['memory', 'eval', ...bad])).toThrow(ArgsError);
    }
  });
});
