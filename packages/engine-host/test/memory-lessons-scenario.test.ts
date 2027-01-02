// T-15-37: xem trước và tạo PR bài học trên engine thật + git thật (F15 R39, R40). `gh` và host là giả.
import fs from 'node:fs';
import path from 'node:path';
import type { ApiError, ApiOutput, MemoryLesson } from '@aidev/contracts';
import { describe, expect, it } from 'vitest';
import { agentStep, commit, commitStep, git, PR_URL, put, readLog, scenario, type ScenarioOptions } from './check-scenario.ts';

type Preview = ApiOutput<'memory.lessons.preview'>;
type Made = ApiOutput<'memory.lessons.createPr'>;
const OPTS = { timeout: 90_000 };
const MOC = '.aidev/memory/auth-moc.md';
const entry = (id: string, type: string, body: string, extra = '') => `---\nid: ${id}\ntitle: ${id}\nsummary: tóm tắt ${id}\ntype: ${type}\n${extra}status: active\ncreated: 2026-01-01\nsources:\n  - doc: a.ts\n---\n${body}\n`;
const KHO = { [MOC]: entry('auth-moc', 'moc', '- [[cach-cu]] — mục cũ', 'paths: [src/auth/**]\n'), '.aidev/memory/cach-cu.md': entry('cach-cu', 'howto', 'Cách cũ'), 'src/auth/x.ts': '1\n' };
const NOTE = (title: string, extra: object = {}) => ({ outcome: 'failure', title, what: `chuyện ${title}`, why: 'vì thế', next: `làm ${title}`, paths: ['src/auth/**'], tags: ['auth'], ...extra });

async function setup(o: Partial<ScenarioOptions> & { kho?: Record<string, string>; ten?: string } = {}) {
  const s = await scenario({ files: () => ({ ...KHO, ...o.kho }), remote: true, agent: () => ({ 'b.ts': '1\n' }), ...o });
  git(s.repo, 'config', 'user.name', o.ten ?? 'Lê Bá');
  await s.call('command', 'settings.update', { general: { language: 'vi' } });
  const add = async (title: string, extra: object = {}) =>
    (await s.call<{ note: { id: string } }>('command', 'memory.note.save', { projectId: s.projectId, content: NOTE(title, extra) })).note.id;
  const see = (...lessons: MemoryLesson[]) => s.call<Preview>('command', 'memory.lessons.preview', { projectId: s.projectId, lessons });
  const send = (p: Preview) => s.send('command', 'memory.lessons.createPr', { projectId: s.projectId, batchId: p.batchId, contentHash: p.contentHash }) as Promise<{ ok: boolean; output?: Made; error?: ApiError }>;
  const make = async (p: Preview): Promise<Made> => {
    const r = await send(p);
    if (!r.output) throw new Error(JSON.stringify(r.error));
    return r.output;
  };
  const unfinished = async () => (await s.call<ApiOutput<'memory.lessons.unfinished'>>('query', 'memory.lessons.unfinished', { projectId: s.projectId })).items;
  const noteState = (id: string) => s.db.prepare('SELECT state FROM memory_notes WHERE id = ?').get<{ state: string }>(id)?.state;
  /** Người khác đẩy thẳng lên branch base của remote; repo đang mở không đổi. */
  const teammate = (files: Record<string, string>) => {
    const other = path.join(s.root, `may-khac-${Date.now()}`);
    git(s.root, 'clone', '-q', path.join(s.root, 'remote.git'), other);
    commit(other, files);
    git(other, 'push', '-q', 'origin', 'HEAD:main');
  };
  /** Lần fetch trong 60 giây dùng lại kết quả cũ: bỏ qua bằng cách fetch tay. */
  const fetched = () => git(s.repo, 'fetch', '-q', 'origin', '+refs/heads/main:refs/remotes/origin/main');
  const branches = () => git(s.repo, 'for-each-ref', '--format=%(refname:short)', 'refs/heads/aidev').split('\n').filter(Boolean);
  return { ...s, add, see, sendPr: send, make, unfinished, noteState, teammate, fetched, branches };
}

describe('PR bài học (R39)', () => {
  it('AC-15-17: hai ghi nhớ → một commit chỉ chạm kho, đúng từng byte bản xem trước, dòng cuối ghi người chốt; thư mục đang mở và branch của session không đổi', OPTS, async () => {
    const s = await setup({ workflows: { rieng: [agentStep(), commitStep()] } });
    const x = await s.create('rieng');
    expect(await x.settled(), s.errors.join('; ')).toBe('succeeded');
    const ids = [await s.add('token hết hạn'), await s.add('トークン', { outcome: 'success' })];
    put(s.repo, { 'a.ts': 'đang sửa dở\n' });
    const look = () => [git(s.repo, 'status', '--porcelain=v2', '--branch'), git(s.repo, 'rev-parse', x.workspace().branch), git(x.workspace().path, 'status', '--porcelain=v2', '--branch')];
    const before = look();
    const p = await s.see(...ids.map((noteId) => ({ noteId })));
    expect(p.problems).toEqual([]);
    expect(p.files.map((f) => [f.change, f.noteIds.length])).toEqual(expect.arrayContaining([['modified', 0], ['added', 1], ['added', 1]]));
    expect(p.files.map((f) => f.path)).toEqual([MOC, expect.stringMatching(/lesson-[\d-]+\.md$/), '.aidev/memory/token-het-han.md']);
    expect(s.noteState(ids[0] ?? '')).toBe('open');
    const made = await s.make(p);
    expect(made).toEqual({ branch: 'aidev/dev-a/memory-1', commitSha: s.remoteRef('aidev/dev-a/memory-1'), prUrl: PR_URL });
    expect(git(s.repo, 'rev-list', '--count', `${p.baseSha}..${made.commitSha}`)).toBe('1');
    expect(git(s.repo, 'diff', '--name-only', p.baseSha, made.commitSha).split('\n')).toEqual(p.files.map((f) => f.path));
    for (const f of p.files) expect(git(s.repo, 'cat-file', 'blob', `${made.commitSha}:${f.path}`)).toBe(f.text.trim());
    expect(p.files[2]?.text.trimEnd().split('\n').pop()).toMatch(/^Chốt: Lê Bá, \d{4}-\d\d-\d\d\.$/);
    expect(look()).toEqual(before);
    expect(ids.map(s.noteState)).toEqual(['chosen', 'chosen']);
    expect(s.db.prepare('SELECT session_id AS sid, batch_id AS bid, entry_ids_json AS ids FROM memory_commits').all()).toEqual([{ sid: null, bid: p.batchId, ids: JSON.stringify(p.files.map((f) => path.basename(f.path, '.md'))) }]);
    const events = s.db.prepare("SELECT type, actor FROM events WHERE type LIKE 'memory_lessons%' OR type = 'memory_committed' ORDER BY id").all();
    expect(events).toEqual([{ type: 'memory_lessons_chosen', actor: 'user' }, { type: 'memory_committed', actor: 'user' }]);
    // Bấm lại: cùng kết quả, không commit hay PR thứ hai.
    expect(await s.make(p)).toEqual(made);
    expect([s.prCreates.length, s.branches().filter((b) => b.includes('memory'))]).toEqual([1, ['aidev/dev-a/memory-1']]);
  });

  it('AC-15-42, T-15-43: thêm ghi nhớ bằng tay kèm nguồn → xem trước được ngay, file ghi đúng nguồn đó; không kèm nguồn thì báo thiếu', OPTS, async () => {
    const s = await setup();
    const save = async (title: string, more: object = {}) =>
      (await s.call<{ note: { id: string } }>('command', 'memory.note.save', { projectId: s.projectId, content: NOTE(title, { paths: [], tags: [] }), ...more })).note.id;
    const [co, khong] = [await save('có nguồn', { lesson: { source: 'src/auth/x.ts' } }), await save('không nguồn')];
    const p = await s.see({ noteId: co }, { noteId: khong });
    expect(p.problems).toEqual([{ noteId: khong, code: 'missing_source' }]);
    expect(p.files.find((f) => f.noteIds.includes(co))?.text).toContain('doc: src/auth/x.ts');
  });

  it('bấm hai lần liền nhau → một commit, một PR', OPTS, async () => {
    const s = await setup();
    const p = await s.see({ noteId: await s.add('một') });
    const [a, b] = await Promise.all([s.make(p), s.make(p)]);
    expect(a).toEqual(b);
    expect([s.prCreates.length, s.branches()]).toEqual([1, ['aidev/dev-a/memory-1']]);
  });

  it('AC-15-34: không có remote → commit nằm ở branch riêng, trả tên branch; ghi nhớ bỏ lấy lại được; người chốt không bao giờ là email', OPTS, async () => {
    const s = await setup({ remote: false, ten: 'dev@example.invalid' });
    const [a, b, c] = [await s.add('một'), await s.add('hai'), await s.add('ba')];
    for (const noteId of [b, c]) await s.call('command', 'memory.note.drop', { projectId: s.projectId, noteId });
    const p = await s.see({ noteId: a });
    expect(JSON.stringify(p)).not.toContain('example.invalid');
    expect(p.files.at(-1)?.text).toContain('Chốt: dev-a, ');
    const made = await s.make(p);
    expect(made).toEqual({ branch: 'aidev/dev-a/memory-1', commitSha: git(s.repo, 'rev-parse', 'aidev/dev-a/memory-1'), prUrl: null });
    // Commit là kết quả cuối, không phải làm dở.
    expect(await s.unfinished()).toEqual([]);
    expect(s.db.prepare('SELECT state, decided_by AS who, branch FROM memory_batches').all()).toEqual([{ state: 'committed', who: 'dev-a', branch: made.branch }]);
    await s.call('command', 'memory.note.restore', { projectId: s.projectId, noteId: b });
    expect([a, b, c].map(s.noteState)).toEqual(['chosen', 'open', 'dropped']);
    expect((await s.sendPr(await s.see({ noteId: b }))).output?.branch).toBe('aidev/dev-a/memory-2');
  });

  it('gộp ghi nhớ: chữ của ghi nhớ gốc, đường dẫn và tag của cả hai; cả hai thành đã chọn', OPTS, async () => {
    const s = await setup({ remote: false });
    const [a, b] = [await s.add('gốc'), await s.add('phụ', { paths: ['b/**'], tags: ['them'] })];
    const p = await s.see({ noteId: a, merged: [b], edit: { id: 'bai-gop' } });
    expect(p.files.map((f) => [path.basename(f.path), f.noteIds])).toEqual([['auth-moc.md', []], ['bai-gop.md', [a, b]]]);
    expect(p.files[1]?.text).toMatch(/b\/\*\*[\s\S]*them[\s\S]*chuyện gốc/);
    expect(p.files[1]?.text).not.toContain('chuyện phụ');
    await s.make(p);
    expect([a, b].map(s.noteState)).toEqual(['chosen', 'chosen']);
  });

  it('bài học thiếu ô thì báo đúng bài đó, bài khác vẫn dựng; không dựng được bài nào → không có mã lần xem', OPTS, async () => {
    const s = await setup({ remote: false });
    const [ok, thieu] = [await s.add('đủ'), await s.add('thiếu', { why: '', next: '' })];
    const p = await s.see({ noteId: ok }, { noteId: thieu });
    expect(p.problems).toEqual(expect.arrayContaining([{ noteId: thieu, code: 'missing_why' }, { noteId: thieu, code: 'missing_next' }]));
    await s.make(p);
    expect([ok, thieu].map(s.noteState)).toEqual(['chosen', 'open']);
    expect(await s.see({ noteId: thieu })).toMatchObject({ batchId: null, contentHash: null, files: [] });
  });
});

describe('AC-15-39: đã đổi từ lúc xem trước → không tạo, mời xem lại', () => {
  const CHANGED = { ok: false, error: { code: 'conflict', reason: 'lessons_changed' } };
  it('ghi nhớ bị sửa hay bỏ; mã băm khác; quá 24 giờ', OPTS, async () => {
    const s = await setup({ remote: false });
    const id = await s.add('một');
    const p = await s.see({ noteId: id });
    expect(await s.sendPr({ ...p, contentHash: 'a'.repeat(64) })).toMatchObject(CHANGED);
    const edited = await s.call<{ note: { rev: number } }>('command', 'memory.note.save', { projectId: s.projectId, noteId: id, rev: 1, content: NOTE('một', { why: 'khác' }) });
    expect(await s.sendPr(p)).toMatchObject(CHANGED);
    const q = await s.see({ noteId: id });
    await s.call('command', 'memory.note.save', { projectId: s.projectId, noteId: id, rev: edited.note.rev, content: NOTE('một', { why: 'khác' }), lesson: { summary: 'tóm tắt người khác sửa' } });
    expect(await s.sendPr(q)).toMatchObject(CHANGED);
    const r = await s.see({ noteId: id });
    await s.call('command', 'memory.note.drop', { projectId: s.projectId, noteId: id });
    expect(await s.sendPr(r)).toMatchObject(CHANGED);
    await s.call('command', 'memory.note.restore', { projectId: s.projectId, noteId: id });
    s.db.prepare('UPDATE memory_batches SET created_at = created_at - 90000000 WHERE id = ?').run(r.batchId);
    expect(await s.sendPr(r)).toMatchObject(CHANGED);
    await s.see({ noteId: id });
    expect(s.db.prepare('SELECT COUNT(*) AS n FROM memory_batches WHERE id = ?').get(r.batchId)).toEqual({ n: 0 });
    expect(s.branches()).toEqual([]);
  });

  it('base đổi trang mục lục, hay đổi mục sắp bị thay toàn bộ → từ chối; base đổi file khác → vẫn tạo, trên base mới', OPTS, async () => {
    const s = await setup();
    const p = await s.see({ noteId: await s.add('một') });
    s.teammate({ [MOC]: `${KHO[MOC] ?? ''}- [[moi]] — của người khác\n` });
    s.fetched();
    expect(await s.sendPr(p)).toMatchObject(CHANGED);
    const q = await s.see({ noteId: await s.add('hai'), edit: { target: { action: 'update', id: 'cach-cu' } } });
    expect(q.files).toMatchObject([{ path: '.aidev/memory/cach-cu.md', change: 'modified' }]);
    expect(q.files[0]?.text).not.toContain('Cách cũ');
    s.teammate({ '.aidev/memory/cach-cu.md': entry('cach-cu', 'howto', 'Cách người khác vừa sửa') });
    s.fetched();
    expect(await s.sendPr(q)).toMatchObject(CHANGED);
    const r = await s.see({ noteId: await s.add('ba') });
    s.teammate({ 'src/khac.ts': '1\n' });
    s.fetched();
    const made = await s.make(r);
    expect(git(s.repo, 'rev-parse', `${made.commitSha}^`)).toBe(git(s.repo, 'rev-parse', 'origin/main'));
    expect(git(s.repo, 'rev-parse', 'origin/main')).not.toBe(r.baseSha);
  });

  it('chữ có ký tự đổi hướng → file có dấu để màn hình không chọn sẵn', OPTS, async () => {
    const s = await setup({ remote: false });
    const p = await s.see({ noteId: await s.add('ẩn', { what: 'a\u202Eb' }) });
    expect(p.files.find((f) => f.path !== MOC)).toMatchObject({ hidden: true });
  });
});

it('cập nhật mục đã đủ tag → vẫn dựng, báo bỏ bao nhiêu tag cũ', OPTS, async () => {
  const day = entry('mot-muc', 'howto', 'Cũ', `tags: [${Array.from({ length: 10 }, (_, i) => `t${i}`).join(', ')}]\n`);
  const s = await setup({ remote: false, kho: { '.aidev/memory/nhom/mot-muc.md': day } });
  const noteId = await s.add('một');
  const p = await s.see({ noteId, edit: { target: { action: 'update', id: 'mot-muc' } } });
  expect(p).toMatchObject({ problems: [], cuts: [{ noteId, field: 'tags', count: 2 }] });
  expect(p.files.map((f) => f.path)).toContain('.aidev/memory/nhom/mot-muc.md');
  expect((await s.make(p)).branch).toBe('aidev/dev-a/memory-1');
});

describe('những gì chặn hoặc làm dở', () => {
  it('R40: policy của base chặn → không có branch nào, ghi nhớ còn nguyên', OPTS, async () => {
    const s = await setup({ kho: { '.aidev/policy.yaml': JSON.stringify({ schema: 'aidev/policy@1', max_diff_lines: 2 }) } });
    const id = await s.add('một');
    expect(await s.sendPr(await s.see({ noteId: id }))).toMatchObject({ ok: false, error: { code: 'validation_failed', reason: 'policy_violation' } });
    expect([s.branches(), s.noteState(id), s.prCreates]).toEqual([[], 'open', []]);
  });

  it('`project.yaml` ở base sai khuôn → không tạo, không rơi về `gh`', OPTS, async () => {
    const s = await setup({ kho: { '.aidev/project.yaml': JSON.stringify({ schema: 'aidev/project@1', pr: { create: ['node', '{branch}'] } }) } });
    const id = await s.add('một');
    expect(await s.sendPr(await s.see({ noteId: id }))).toMatchObject({ ok: false, error: { code: 'validation_failed', reason: 'constraints_invalid' } });
    expect([s.branches(), s.noteState(id), s.prCreates]).toEqual([[], 'open', []]);
  });

  it('kho là liên kết tới nơi khác → báo ngay lúc xem trước', OPTS, async () => {
    const s = await setup({ remote: false });
    const oid = git(s.repo, 'rev-parse', 'HEAD:a.ts');
    git(s.repo, 'rm', '-rq', '--cached', '.aidev');
    git(s.repo, 'update-index', '--add', '--cacheinfo', `120000,${oid},.aidev`);
    git(s.repo, 'commit', '-q', '-m', 'liên kết');
    expect(await s.send('command', 'memory.lessons.preview', { projectId: s.projectId, lessons: [{ noteId: await s.add('một') }] })).toMatchObject({ ok: false, error: { reason: 'memory_store_unreadable' } });
  });

  it('không đẩy được → báo tên branch, giữ commit; bấm lại thì đẩy đúng commit đó', OPTS, async () => {
    const s = await setup();
    const noteId = await s.add('một');
    const p = await s.see({ noteId });
    expect(await s.unfinished()).toEqual([]);
    const hook = path.join(s.root, 'remote.git', 'hooks', 'pre-receive');
    fs.writeFileSync(hook, '#!/bin/sh\necho x >> da-day\nexit 1\n', { mode: 0o755 });
    const refused = await s.sendPr(p);
    // Lỗi đến từ lệnh đẩy: remote đã nhận đúng một lần đẩy rồi từ chối.
    expect(fs.readFileSync(path.join(s.root, 'remote.git', 'da-day'), 'utf8')).toBe('x\n');
    expect(refused).toMatchObject({ ok: false, error: { code: 'conflict', reason: 'push_failed', details: { branch: 'aidev/dev-a/memory-1' } } });
    expect(refused.error?.details).not.toHaveProperty('cause');
    const sha = git(s.repo, 'rev-parse', 'aidev/dev-a/memory-1');
    expect(await s.unfinished()).toEqual([{ batchId: p.batchId, contentHash: p.contentHash, sprintId: null, branch: 'aidev/dev-a/memory-1', commitSha: sha, step: 'push', noteIds: [noteId], decidedAt: expect.any(Number) as number }]);
    fs.rmSync(hook);
    expect(await s.make(p)).toEqual({ branch: 'aidev/dev-a/memory-1', commitSha: sha, prUrl: PR_URL });
    expect([s.remoteRef('aidev/dev-a/memory-1'), s.branches().length]).toEqual([sha, 1]);
  });

  it('`gh` hỏng → có branch và lý do; bấm lại khi `gh` chạy được → chỉ thêm PR', OPTS, async () => {
    let broken = true;
    const s = await setup({ gh: (args) => (args[1] === 'create' && broken ? 'không có link\n' : undefined) });
    const p = await s.see({ noteId: await s.add('một') });
    const first = await s.make(p);
    expect(first).toMatchObject({ prUrl: null, fallbackReason: 'gh_failed' });
    expect((await s.unfinished()).map((b) => [b.step, b.branch])).toEqual([['pr', first.branch]]);
    // Quá 30 ngày thì thôi nhắc; commit, branch và việc làm tiếp vẫn còn.
    s.db.prepare('UPDATE memory_batches SET decided_at = decided_at - ?').run(31 * 86_400_000);
    expect(await s.unfinished()).toEqual([]);
    broken = false;
    expect(await s.make(p)).toMatchObject({ branch: first.branch, commitSha: first.commitSha, prUrl: PR_URL });
    expect(await s.unfinished()).toEqual([]);
  });

  it('app tắt ngay sau khi host đã tạo PR → bấm lại thì tìm thấy PR đó, không tạo PR thứ hai', OPTS, async () => {
    const s = await setup({ originUrl: 'https://github.example/o/r.git', gh: (args) => (args[1] === 'create' ? 'không có link\n' : undefined) });
    const p = await s.see({ noteId: await s.add('một') });
    const first = await s.make(p);
    expect(first).toMatchObject({ prUrl: null, compareUrl: expect.stringContaining('https://github.example/o/r/') as string });
    // Host giữ một ref cho mỗi PR.
    git(path.join(s.root, 'remote.git'), 'update-ref', 'refs/pull/31/head', first.commitSha);
    expect(await s.make(p)).toEqual({ branch: first.branch, commitSha: first.commitSha, prUrl: 'https://github.example/o/r/pull/31' });
    expect(s.prCreates).toHaveLength(1);
  });
});

describe('lệnh tạo PR của project (F10 R6e)', () => {
  const MR = 'https://git.example.test/team/app/-/merge_requests/12';
  const script = (log: string) => `import fs from 'node:fs'; import { execFileSync } from 'node:child_process';
fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify({ args: process.argv.slice(2), cwd: process.cwd(), head: execFileSync('git', ['rev-parse', 'HEAD']).toString().trim() }) + '\\n');
console.log('${MR}');\n`;
  const boot = async (trusted: boolean) => {
    let log = '';
    const s = await setup({
      originUrl: 'git@git.example.test:team/app.git',
      files: (root) => ((log = path.join(root, 'log.jsonl')), {
        ...KHO, 'pr.mjs': script(log), '.aidev/project.yaml': JSON.stringify({ schema: 'aidev/project@1', pr: { host: 'gitlab', create: ['node', 'pr.mjs', '--b={branch}', '--t={base}', '--title={title}'] } }),
      }),
    });
    if (!trusted) s.teammate({ '.aidev/project.yaml': JSON.stringify({ schema: 'aidev/project@1', pr: { host: 'gitlab', create: ['node', 'pr.mjs', 'khac'] } }) });
    return { s, log: () => readLog<{ args: string[]; cwd: string; head: string }>(log) };
  };

  it('đã tin cậy → chạy trong bản sạch ở đúng commit, không phải thư mục đang mở; không gọi gh', OPTS, async () => {
    const { s, log } = await boot(true);
    const made = await s.make(await s.see({ noteId: await s.add('một') }));
    expect(log()).toEqual([{ args: [`--b=${made.branch}`, '--t=main', expect.stringMatching(/^--title=Bài học của nhóm \d{4}-/)], cwd: expect.stringContaining('pr-command') as string, head: made.commitSha }]);
    expect(log()[0]?.cwd).not.toContain(s.repo);
    // Repo thử không có địa chỉ web nên link của lệnh không được nhận (R6e).
    expect(s.prCreates).toEqual([]);
  });

  it('`origin` có thêm địa chỉ của repo khác → không đẩy gì lên repo nào, không chạy lệnh, báo cách sửa', OPTS, async () => {
    let log = '';
    const s = await setup({
      files: (root) => ((log = path.join(root, 'log.jsonl')), {
        ...KHO, 'pr.mjs': script(log), '.aidev/project.yaml': JSON.stringify({ schema: 'aidev/project@1', pr: { host: 'gitlab', create: ['node', 'pr.mjs'], env: ['NHOM_PR_TOKEN'] } }),
      }),
    });
    const khac = path.join(s.root, 'khac.git');
    git(s.root, 'init', '-q', '--bare', khac);
    git(s.repo, 'config', '--add', 'remote.origin.url', khac);
    const r = await s.sendPr(await s.see({ noteId: await s.add('một') }));
    expect(r.error).toMatchObject({ reason: 'push_failed', details: { cause: 'remote_changed' }, message: expect.stringMatching(/origin.*khác địa chỉ app đã ghi nhận.*xác nhận địa chỉ mới ở trang project/) as string });
    expect([git(khac, 'for-each-ref'), git(s.root, 'ls-remote', path.join(s.root, 'remote.git'), 'refs/heads/aidev/*')]).toEqual(['', '']);
    expect(readLog(log)).toEqual([]);
  });

  it('INV-21: lệnh ở base khác lệnh đã tin cậy → không chạy', OPTS, async () => {
    const { s, log } = await boot(false);
    expect(await s.make(await s.see({ noteId: await s.add('một') }))).toMatchObject({ prUrl: null, fallbackReason: 'untrusted_command' });
    expect([log(), s.prCreates]).toEqual([[], []]);
  });
});
