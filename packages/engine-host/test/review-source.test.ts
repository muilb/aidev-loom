// T-07-06: phần đọc git của `ctx.review` với git thật, DB thật (F07 R1, R1b; AC-07-14, AC-07-16 phần chạy): đúng commit chứ không phải
// thư mục làm việc, diff vòng này, file theo mẫu, file nhạy cảm, trần ký tự.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { MEMORY_DB, openStore } from '@aidev/adapter-store';
import type { WorkspaceInfo, WorkspacePin } from '@aidev/contracts';
import { beforeAll, describe, expect, it } from 'vitest';
import { defaultEngineGit, sessionWorktreePort } from '../src/index.ts';
import { reviewGateway, reviewSource } from '../src/review-source.ts';
import { tempHome } from './helpers.ts';

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args], { cwd, encoding: 'utf8' }).trim();
const write = (cwd: string, files: Record<string, string | Buffer>): void => {
  for (const [f, data] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(cwd, f)), { recursive: true });
    fs.writeFileSync(path.join(cwd, f), data);
  }
};
const commit = (cwd: string, files: Record<string, string | Buffer>, msg: string): string => {
  write(cwd, files);
  git(cwd, 'add', '-A', '-f');
  git(cwd, 'commit', '-q', '-m', msg);
  return git(cwd, 'rev-parse', 'HEAD');
};
const TOKEN = `ghp_${'a1B2'.repeat(9)}`;

async function setup() {
  const dir = path.join(tempHome('aidev review repo '), 'dự án');
  fs.mkdirSync(dir, { recursive: true });
  git(dir, 'init', '-q', '-b', 'main');
  const base = commit(dir, { 'docs/plan.md': 'bản đầu\n', 'src/a.ts': 'export const a = 1;\n' }, 'một');
  const home = tempHome('aidev review home ');
  const g = defaultEngineGit(home, () => {});
  if (!g?.workspace) throw new Error('không có git');
  const pin: WorkspacePin = { user: 't', baseSha: base, baseBranch: 'main', baseRef: 'main', lfs: false, submodules: false, projectBase: false };
  const wt = await sessionWorktreePort({ git: g.git, workspace: g.workspace, aidevHome: home }).create({ repo: dir, sessionId: 'S1', seq: 1, title: 'x', workflowId: 'w', pin, signal: new AbortController().signal });
  const info: WorkspaceInfo = { path: wt.path, gitDir: wt.gitDir, branch: wt.branch, baseSha: base, baseBranch: 'main', baseRef: 'main', lfs: false, submodules: false };
  const db = openStore(MEMORY_DB);
  db.exec("INSERT INTO workflow_snapshots (hash, workflow_json, created_at) VALUES ('h1', '{}', 0)");
  db.prepare("INSERT INTO sessions (id, seq, workflow_snapshot, title, params_json, state, created_at, updated_at, workspace_json) VALUES ('S1', 1, 'h1', 'x', '{}', 'running', 0, 0, ?)").run(JSON.stringify(info));
  const run = (id: string, stepId: string, attempt: number, sha: string | null): void =>
    void db.prepare("INSERT INTO step_runs (id, session_id, step_id, attempt, iteration, state, checked_sha) VALUES (?, 'S1', ?, ?, 1, 'failed', ?)").run(id, stepId, attempt, sha);
  return { base, db, run, wt: wt.path, source: (stepRunId = 'r1') => reviewSource(db, g.git, { sessionId: 'S1', stepRunId }), gateway: (stepRunId: string) => reviewGateway(db, g.git, { sessionId: 'S1', stepRunId }) };
}

describe('engine-host/review-source (T-07-06)', () => {
  let t: Awaited<ReturnType<typeof setup>>;
  let head: string;
  beforeAll(async () => {
    t = await setup();
    head = commit(t.wt, {
      'docs/plan.md': 'bản đã commit\n', 'docs/z-dài.md': `${'ă'.repeat(300)}\n`, 'docs/zz.md': 'ngắn\n', 'docs/anh.png': Buffer.from([0x89, 0x50, 0, 1, 2]), 'docs/latin.md': Buffer.from([0x63, 0xe9, 0x0a]),
      'config/app.yaml': `token: ${TOKEN}\n`, 'config/key.pem': 'khoá riêng\n', 'config/.env.example': 'PORT=1\n', 'src/a.ts': 'export const a = 2;\n',
    }, 'hai');
    t.run('r1', 'review', 1, null);
  }, 60_000);

  it('AC-07-14: file và diff đọc ở checkedSha; sửa chưa commit và file mới trong worktree không lọt vào', async () => {
    write(t.wt, { 'docs/plan.md': 'đang sửa dở\n', 'docs/moi.md': 'chưa commit\n', 'src/a.ts': 'export const a = 99;\n' });
    const s = t.source();
    expect(await s.target()).toEqual({ checkedSha: head, baseSha: t.base, changed: true, round: null });
    expect(await s.files(head, ['docs/plan.md', './docs\\moi.md'], 1000)).toEqual({ files: [{ path: 'docs/plan.md', text: 'bản đã commit\n', chars: 14 }], dropped: [] });
    const { text, truncated } = await s.diff(t.base, head, 200_000);
    expect(text).toContain('+export const a = 2;');
    expect(text).not.toMatch(/99|dở|moi\.md/);
    expect(truncated).toBe(false);
  });

  it('AC-07-16: mẫu khớp file nhạy cảm → chỉ báo tên, các file khác vẫn có nội dung, khoá đã che; file mẫu `.env.example` dùng được', async () => {
    const got = await t.source().files(head, ['config/**'], 1000);
    expect(got.dropped).toEqual(['config/key.pem']);
    expect(got.files.map((f) => [f.path, f.text])).toEqual([['config/.env.example', 'PORT=1\n'], ['config/app.yaml', 'token: [REDACTED]\n']]);
    const { text } = await t.source().diff(t.base, head, 200_000);
    expect(text).toContain('config/key.pem');
    expect(text).not.toContain('khoá riêng');
    expect(text).not.toContain(TOKEN);
  });

  it('hết chỗ → file không vừa chỉ có tên, không bị cắt giữa chừng, file nhỏ phía sau vẫn vào; ảnh và chữ sai UTF-8 không có nội dung', async () => {
    const { files } = await t.source().files(head, ['docs/zz.md', 'docs/**'], 60);
    expect(files.map((f) => [f.path, f.text === null])).toEqual([
      // Thứ tự theo mẫu trước, rồi theo đường dẫn; khớp hai mẫu thì chỉ một lần.
      ['docs/zz.md', false], ['docs/anh.png', true], ['docs/latin.md', true], ['docs/plan.md', false], ['docs/z-dài.md', true],
    ]);
    expect((await t.source().files(head, ['khong/**'], 60))).toEqual({ files: [], dropped: [] });
  });

  it('R1: diff vòng này đi từ commit mà lần review trước đã xem, gồm mọi commit sửa ở giữa; chưa có commit mới → không có', async () => {
    t.db.prepare("UPDATE step_runs SET checked_sha = ? WHERE id = 'r1'").run(head);
    t.run('r2', 'review', 2, null);
    expect((await t.source('r2').target()).round).toBeNull();
    git(t.wt, 'checkout', '-q', '--', '.');
    commit(t.wt, { 'src/b.ts': 'export const b = 1;\n' }, 'sửa theo review');
    const now = commit(t.wt, { 'src/c.ts': 'export const c = 1;\n' }, 'sửa vì test trượt');
    // Lần chạy của bước khác không phải mốc.
    t.run('t1', 'test', 1, now);
    t.run('r3', 'review', 3, null);
    const target = await t.source('r3').target();
    expect(target).toEqual({ checkedSha: now, baseSha: t.base, changed: true, round: { from: head, to: now } });
    const { text } = await t.source('r3').diff(head, now, 60_000);
    expect(text).toMatch(/b\.ts[\s\S]*c\.ts/);
    expect(text).not.toContain('src/a.ts');
  });

  it('T-06-63: `seen` = commit lần chạy trước của chính bước đã đưa vào prompt; lần không có output và bước khác không phải mốc', () => {
    const out = (id: string, step: string, attempt: number, json: string | null): void => {
      t.run(id, step, attempt, null);
      t.db.prepare('UPDATE step_runs SET output_json = ? WHERE id = ?').run(json, id);
    };
    out('s1', 'soat', 1, '{"changes":{"from":"x","to":"c1"}}');
    expect(t.source('s1').seen()).toBeNull();
    out('s2', 'soat', 2, '{"changes":{"from":"c1","to":"c2"}}');
    out('s3', 'soat', 3, null);
    // Agent tự đặt khoá `changes` trong câu trả lời có khuôn thì không thành mốc.
    out('s4', 'soat', 4, '{"structured":{"changes":{"to":"giả"}}}');
    out('k1', 'khac', 1, '{"changes":{"from":"x","to":"c9"}}');
    out('s5', 'soat', 5, null);
    expect(t.source('s5').seen()).toBe('c2');
  });

  it('T-07-09: `ctx.review` nối finding còn mở của đúng bước và phép gộp của service-findings', () => {
    const f = '01JF0000000000000000000F01';
    t.db.prepare(`INSERT INTO findings (id, session_id, fingerprint, source, severity, message, state, first_seen_run, last_seen_run, created_at, updated_at) VALUES (?, 'S1', 'fp', 'review', 'major', 'cũ', 'open', 'r1', 'r1', 0, 0)`).run(f);
    t.db.prepare("INSERT INTO finding_occurrences (finding_id, step_run_id, reporter, severity, raw_json) VALUES (?, 'r1', 'review#1', 'major', '{}')").run(f);
    expect(t.gateway('r3').open().map((x) => x.id)).toEqual([f]);
    expect(t.gateway('t1').open()).toEqual([]);
    const merged = t.gateway('r3').merge([{ reporter: 'review#1', verdict: 'fail', findings: [{ ref: f, file: null, line: null, severity: 'major', message: 'cũ' }] }], { max_critical: 0, max_major: 0 });
    expect(merged).toMatchObject({ verdict: 'fail', findings: [{ id: f, reporter: 'review#1' }] });
  });

  it('diff dài hơn trần → cắt ở cuối dòng và báo đã cắt; huỷ thì dừng đọc', async () => {
    const full = await t.source().diff(t.base, head, 200_000);
    const cut = await t.source().diff(t.base, head, 300);
    expect([cut.truncated, cut.text.length <= 300, full.text.startsWith(cut.text), full.text[cut.text.length]]).toEqual([true, true, true, '\n']);
    await expect(t.source().files(head, ['docs/**'], 60, AbortSignal.abort())).rejects.toThrow();
  });

  it('T-10-61 (F10 R20): diff bị cắt → nêu đúng file chưa đưa trọn trên tổng số file đổi; file nhạy cảm và nhị phân không tính; đủ thì không có', async () => {
    const s = t.source();
    expect((await s.diff(t.base, head, 200_000)).unseen).toBeUndefined();
    const cut = await s.diff(t.base, head, 300);
    // 9 file đổi: `anh.png` là nhị phân, `key.pem` và `.env.example` chỉ có tên.
    expect(cut.unseen).toEqual({ count: 6, total: 9, files: ['config/app.yaml', 'docs/latin.md', 'docs/plan.md', 'docs/z-dài.md', 'docs/zz.md', 'src/a.ts'] });
    const full = (await s.diff(t.base, head, 200_000)).text;
    // Cắt giữa khối của `z-dài.md`: các khối trước đó đã trọn.
    const some = await s.diff(t.base, head, full.indexOf('ăăă') + 5);
    expect(some.unseen?.files).toEqual(['docs/z-dài.md', 'docs/zz.md', 'src/a.ts']);
  });

  it('T-10-61: file đổi quá nhiều dòng chỉ có tên trong diff nên tính là chưa đưa trọn', async () => {
    const from = git(t.wt, 'rev-parse', 'HEAD');
    const to = commit(t.wt, { 'src/lon.ts': 'x\n'.repeat(2001), 'src/nho.ts': 'y\n' }, 'file lớn');
    expect(await t.source().diff(from, to, 200_000)).toMatchObject({ truncated: true, unseen: { count: 1, total: 2, files: ['src/lon.ts'] } });
  });

  it('T-07-24: diff của file ở LFS chỉ có câu báo, không có chữ của file trỏ', async () => {
    const from = git(t.wt, 'rev-parse', 'HEAD');
    const to = commit(t.wt, { 'data/lon.bin': `version https://git-lfs.github.com/spec/v1\noid sha256:${'b'.repeat(64)}\nsize 52428800\n`, 'src/d.ts': 'export const d = 1;\n' }, 'lfs');
    const { text, truncated } = await t.source().diff(from, to, 60_000);
    expect(text).toMatch(/lon\.bin\n\[file stored in Git LFS, content not available; after: 52428800 bytes\]/);
    expect(text).toContain('+export const d = 1;');
    expect(text).not.toMatch(/oid sha256/);
    expect(truncated).toBe(false);
  });

  it('symlink trong repo không được đi theo', async () => {
    // Ghi thẳng vào commit (mode 120000): Windows không cần quyền tạo symlink trên đĩa.
    const target = execFileSync('git', ['hash-object', '-w', '--stdin'], { cwd: t.wt, encoding: 'utf8', input: '../config/key.pem' }).trim();
    git(t.wt, 'update-index', '--add', '--cacheinfo', `120000,${target},docs/lien-ket.md`);
    git(t.wt, 'commit', '-q', '-m', 'liên kết');
    const sha = git(t.wt, 'rev-parse', 'HEAD');
    expect(git(t.wt, 'ls-tree', sha, 'docs/lien-ket.md')).toMatch(/^120000 /);
    expect((await t.source().files(sha, ['docs/lien-ket.md', 'docs/plan.md'], 1000)).files).toMatchObject([{ path: 'docs/plan.md', text: 'bản đã commit\n' }]);
  });
});
