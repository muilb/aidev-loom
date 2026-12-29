// T-05-12 trên engine thật + git thật + remote bare: `session.create` / `session.fork` chạy workflow của project ở đúng commit base đã
// chốt (F05 AC-05-16 đến AC-05-18 phần engine; 02 §3.9, §13; INV-04, INV-21), và khi cờ `projectInSessions` tắt thì như trước.
import fs from 'node:fs';
import path from 'node:path';
import type { ApiError, SessionBase } from '@aidev/contracts';
import { describe, expect, it, vi } from 'vitest';
import { checkedWorkflowFiles } from '../src/index.ts';
import { tempHome } from './helpers.ts';
import { boot, commit, DIR, engineGit, FIX, flow, git, LOCAL, put, type Reply } from './project-engine.ts';

/** Lần lượt dựng ba lý do của tiền kiểm workspace, mỗi lý do kèm base để chọn; lượt sau bỏ lý do trước. */
async function* missing(e: Awaited<ReturnType<typeof boot>>): AsyncGenerator<[string, SessionBase]> {
  yield ['base_unavailable', { kind: 'local', branch: 'khong-co' }];
  git(e.repo, 'config', 'user.email', '');
  yield ['namespace_missing', LOCAL];
  git(e.repo, 'config', 'user.email', 'dev@example.invalid');
  commit(e.repo, { '.gitattributes': '*.bin filter=lfs diff=lfs merge=lfs -text\n' });
  e.hook.run = (args) => {
    if (args[0] === 'lfs') throw new Error('máy không có git lfs');
  };
  yield ['lfs_missing', LOCAL];
  delete e.hook.run;
}

const CHANGED = { code: 'conflict', reason: 'workflow_changed' };
const why = (e: ApiError | undefined) => e?.trust?.workflow?.files.map((f) => [f.path.slice(DIR.length), f.reason]);

describe('session.create chạy workflow của project (T-05-12, T-05-13: mặc định)', () => {
  it('AC-05-16 (engine), INV-04: chạy đúng bản đã tin cậy ở base vừa chốt, không phải working tree; prompt đúng từng byte; sửa file, đẩy bản mới rồi mở lại app → vẫn theo snapshot', async () => {
    const e = await boot();
    put(e.repo, { [`${DIR}fix.yaml`]: flow('fix', 'Working tree'), [`${DIR}p.md`]: 'khác' });
    await e.trust();
    const id = await e.create('fix', await e.seen());
    const want = { source: 'project', title: 'Bản 1', prompts: { 'p.md': FIX[`${DIR}p.md`] }, base: e.first };
    expect(e.snapshot(id)).toMatchObject(want);
    e.push({ [`${DIR}fix.yaml`]: flow('fix', 'Bản 2') });
    e.restart();
    await e.ok('command', 'project.fetch', { projectId: e.projectId });
    expect(e.snapshot(id)).toMatchObject(want);
    expect((await e.preview()).workflow?.source).toBe('project');
    expect(e.workflowErrors()).toEqual([]);
  }, 90_000);

  it('AC-05-17 (engine), INV-21: chưa tin cậy → trust_required, không tạo gì; tin cậy xong → tạo được; đồng đội đổi prompt → phải tin cậy lại; workflow khác không bị chặn', async () => {
    const e = await boot();
    expect((await e.preview()).trust).toBe('untrusted');
    const err = await e.blocked();
    expect(err).toMatchObject({ code: 'trust_required', trust: { workflow: { id: 'fix', configSha: e.first } } });
    expect(why(err)).toEqual([['fix.yaml', 'new'], ['p.md', 'new']]);
    expect(e.snapshot(await e.create('demo'))).toMatchObject({ source: 'built-in', title: 'Gốc' });
    await e.trust();
    expect((await e.preview()).trust).toBe('trusted');
    await e.create();
    const sha = e.push({ [`${DIR}p.md`]: 'nội dung 2' });
    const again = await e.blocked();
    expect([again?.trust?.workflow?.configSha, why(again)]).toEqual([sha, [['p.md', 'changed']]]);
    await e.trust();
    expect(e.snapshot(await e.create())).toMatchObject({ base: sha, prompts: { 'p.md': 'nội dung 2' } });
  }, 90_000);

  it('AC-05-18 (engine): đồng đội đẩy bản mới giữa xem trước và tạo → workflow_changed, không tạo; xem lại, tin cậy bản mới → tạo được; bản bị xoá cũng là đã đổi', async () => {
    const e = await boot();
    await e.trust();
    const old = await e.seen();
    const sha = e.push({ [`${DIR}fix.yaml`]: flow('fix', 'Bản 2', { prompt: 'p.md' }) });
    expect(await e.blocked('fix', old)).toMatchObject(CHANGED);
    const now = await e.seen();
    expect(now).not.toEqual(old);
    expect(await e.preview()).toMatchObject({ trust: 'untrusted', workflow: { configSha: sha }, base: { sha } });
    await e.trust();
    expect(e.snapshot(await e.create('fix', now))).toMatchObject({ title: 'Bản 2', base: sha });
    e.push({ [`${DIR}fix.yaml`]: '# bỏ' });
    expect(await e.blocked('fix')).toMatchObject(CHANGED);
    expect(await e.blocked('fix', now)).toMatchObject(CHANGED);
    expect(await e.blocked('fix')).toMatchObject({ code: 'not_found' });
  }, 90_000);

  it('02 §3.9: base local và branch khác chạy bản ở đúng commit đó, tin cậy riêng; repo không có remote dùng HEAD của branch local', async () => {
    const e = await boot();
    await e.trust();
    const local = commit(e.repo, { [`${DIR}fix.yaml`]: flow('fix', 'Bản local') });
    expect(why(await e.blocked('fix', { base: LOCAL }))).toEqual([['fix.yaml', 'changed']]);
    expect((await e.preview('fix', { base: LOCAL })).workflow).toMatchObject({ configSha: local });
    await e.trust('fix', { base: LOCAL });
    expect(e.snapshot(await e.create('fix', await e.seen('fix', { base: LOCAL })))).toMatchObject({ title: 'Bản local', base: local });
    // Bản ở base mặc định vẫn dùng được: tin cậy cộng dồn.
    expect(e.snapshot(await e.create())).toMatchObject({ title: 'Bản 1', base: e.first });
    const dev = e.push({ [`${DIR}moi.yaml`]: flow('moi', 'Chỉ ở dev') }, 'dev');
    git(e.repo, 'fetch', '-q', 'origin');
    const base: SessionBase = { kind: 'remote', branch: 'dev' };
    expect(await e.blocked('moi')).toMatchObject({ code: 'not_found' });
    expect((await e.ok<{ items: { id: string }[] }>('query', 'workflow.list', { projectId: e.projectId, base })).items.map((i) => i.id)).toContain('moi');
    await e.trust('moi', { base });
    expect(e.snapshot(await e.create('moi', { base }))).toMatchObject({ title: 'Chỉ ở dev', base: dev });

    const alone = await boot(FIX, { remote: false });
    expect(await alone.blocked()).toMatchObject({ code: 'trust_required' });
    await alone.trust();
    const id = await alone.create('fix', await alone.seen());
    expect(alone.snapshot(id)).toMatchObject({ source: 'project', base: alone.first });
    const next = commit(alone.repo, { 'a.txt': '2' });
    expect(alone.snapshot(await alone.create())).toMatchObject({ base: next });
  }, 120_000);

  it('trùng id built-in → bản project có hiệu lực và phải tin cậy; file project hỏng → built-in, nhưng người đã xem bản project thì bị chặn', async () => {
    const e = await boot({ [`${DIR}demo.yaml`]: flow('demo', 'Bản nhóm') });
    expect((await e.preview('demo')).workflow?.source).toBe('project');
    expect(await e.blocked('demo')).toMatchObject({ code: 'trust_required' });
    await e.trust('demo');
    const seen = await e.seen('demo');
    expect(e.snapshot(await e.create('demo', seen))).toMatchObject({ source: 'project', title: 'Bản nhóm' });
    e.push({ [`${DIR}demo.yaml`]: 'schema: aidev/workflow@1\nid: demo\n' });
    expect(await e.blocked('demo', seen)).toMatchObject(CHANGED);
    expect(e.snapshot(await e.create('demo', await e.seen('demo')))).toMatchObject({ source: 'built-in', title: 'Gốc' });
  }, 90_000);

  it('02 §3.9: `workspace: none` không fetch, dùng commit cấu hình mặc định; chọn base thì đọc ở đó, vẫn không có worktree; chat luôn là built-in', async () => {
    const e = await boot({ [`${DIR}xem.yaml`]: flow('xem', 'Xem 1', { none: true }) });
    await e.trust('xem');
    e.push({ [`${DIR}xem.yaml`]: flow('xem', 'Xem 2', { none: true }) });
    const fetched: string[] = [];
    e.hook.run = (args) => void (args.includes('fetch') && fetched.push(args.join(' ')));
    expect(e.snapshot(await e.create('xem', await e.seen('xem')))).toMatchObject({ source: 'project', title: 'Xem 1', base: null });
    expect(fetched).toEqual([]);
    const local = commit(e.repo, { [`${DIR}xem.yaml`]: flow('xem', 'Xem local', { none: true }) });
    expect(await e.preview('xem', { base: LOCAL })).toMatchObject({ base: null, workflow: { configSha: local } });
    await e.trust('xem', { base: LOCAL });
    expect(e.snapshot(await e.create('xem', { base: LOCAL }))).toMatchObject({ title: 'Xem local', base: null });
    expect(e.snapshot(await e.create('chat', { request: 'hỏi', base: LOCAL }))).toMatchObject({ source: 'built-in', base: null });
  }, 90_000);

  it('`workspace: none` chọn base: không chốt được commit thì bị chặn, thiếu namespace hay git lfs thì vẫn tạo được; workflow có worktree bị chặn ở cả ba', async () => {
    const e = await boot({ [`${DIR}xem.yaml`]: flow('xem', 'Bản nhóm', { none: true }), [`${DIR}fix.yaml`]: flow('fix', 'Có worktree') });
    await e.trust('xem');
    await e.trust('fix');
    for await (const [reason, base] of missing(e)) {
      expect(await e.blocked('fix', { base }), reason).toMatchObject({ reason });
      if (reason === 'base_unavailable') expect(await e.blocked('xem', { base })).toMatchObject({ reason });
      else expect(e.snapshot(await e.create('xem', { base })), reason).toMatchObject({ source: 'project', title: 'Bản nhóm', base: null });
    }
  }, 90_000);

  it('F10 R8, INV-21: fork chạy bản ở commit nguồn, không phải bản mới nhất, và cũng phải tin cậy đúng nội dung đó', async () => {
    const e = await boot({ [`${DIR}demo.yaml`]: flow('demo', 'Bản 1') });
    await e.trust('demo');
    const src = await e.create('demo');
    await e.cancel(src);
    await vi.waitFor(() => expect(e.state(src)).toBe('cancelled'));
    e.push({ [`${DIR}demo.yaml`]: flow('demo', 'Bản 2') });
    await e.ok('command', 'project.fetch', { projectId: e.projectId });
    const forked = async (over: object = {}) => (await e.ok<{ session: { id: string } }>('command', 'session.fork', { sessionId: src, ...over })).session.id;
    expect(e.snapshot(await forked())).toMatchObject({ source: 'project', title: 'Bản 1', base: e.first });
    // Nguồn ở commit có workflow chưa tin cậy.
    const local = commit(e.repo, { [`${DIR}la.yaml`]: flow('la', 'Lạ') });
    const other = await e.create('xem', {});
    expect(await e.blocked('', { sessionId: other }, 'session.fork')).toBeDefined();
    const onLocal = await e.create('demo', { base: LOCAL });
    await e.cancel(onLocal);
    await vi.waitFor(() => expect(e.state(onLocal)).toBe('cancelled'));
    const err = await e.blocked('', { sessionId: onLocal, workflowId: 'la' }, 'session.fork');
    expect(err).toMatchObject({ code: 'trust_required', trust: { workflow: { id: 'la', configSha: local } } });
    await e.trust('la', { forkFrom: onLocal });
    expect((await e.ok<{ session: { id: string } }>('command', 'session.fork', { sessionId: onLocal, workflowId: 'la' })).session).toBeDefined();
  }, 90_000);

  it('S4, AC-02-06: vai trò và `restrict.providers` đọc ở cùng commit với workflow, ở cả Xem trước lẫn session', async () => {
    const roles = (label: string, base = 'planner') => `schema: aidev/roles@1\nroles:\n  docs:\n    base: ${base}\n    label: ${label}\n`;
    const e = await boot();
    e.push({ [`${DIR}fix.yaml`]: flow('fix', 'Vai trò mới', { role: 'docs' }), '.aidev/roles.yaml': roles('Tài liệu') });
    // Commit cấu hình trước khi fetch chưa có vai trò `docs`: vẫn phải thấy nó ở base vừa fetch.
    expect(await e.blocked()).toMatchObject({ code: 'trust_required' });
    await e.trust();
    const id = await e.create('fix', await e.seen());
    const { agents } = await e.preview();
    expect(e.snapshot(id).agents).toMatchObject({ docs: { ref: agents[0]?.selected } });
    // Vai trò chỉ khai ở base local: kiểm và chọn agent theo đúng commit đó.
    commit(e.repo, { [`${DIR}rieng.yaml`]: flow('rieng', 'Riêng', { role: 'rieng' }), '.aidev/roles.yaml': roles('Riêng').replace('docs:', 'rieng:') });
    await e.trust('rieng', { base: LOCAL });
    expect(e.snapshot(await e.create('rieng', { base: LOCAL })).agents).toHaveProperty('rieng');
    // Ở base local, ràng buộc của chính commit đó áp thêm, dù base mặc định không có.
    commit(e.repo, { '.aidev/project.yaml': 'schema: aidev/project@1\nrestrict:\n  providers: [claude]\n' });
    await e.trust('fix', { base: LOCAL });
    await e.create('fix');
    expect(await e.blocked('fix', { base: LOCAL })).toMatchObject({ reason: 'agent_unavailable' });
    expect((await e.preview('fix', { base: LOCAL })).agents[0]).toMatchObject({ selected: null, skipped: [{ reason: 'team_restricted' }] });
  }, 90_000);

  it('không đọc được git → báo lỗi, không chạy bản built-in cùng id; project bị gỡ giữa chừng → not_found; đều không tạo gì', async () => {
    const e = await boot({ [`${DIR}xem.yaml`]: flow('xem', 'Bản nhóm', { none: true }), [`${DIR}demo.yaml`]: flow('demo', 'Bản nhóm') });
    // Mở lại: bộ nhớ chưa có object nào đã kiểm.
    e.restart();
    e.hook.run = (args) => {
      if (args[0] === 'cat-file') throw new Error('git lỗi');
    };
    for (const id of ['xem', 'demo']) expect(await e.blocked(id), id).toMatchObject({ code: 'internal' });
    delete e.hook.run;
    // Object của file workflow mất khỏi repo: tree vẫn liệt kê file.
    const oid = git(e.repo, 'rev-parse', `HEAD:${DIR}xem.yaml`);
    const loose = path.join(e.repo, '.git/objects', oid.slice(0, 2), oid.slice(2));
    const body = fs.readFileSync(loose);
    fs.chmodSync(loose, 0o600);
    fs.rmSync(loose);
    e.restart();
    expect(await e.blocked('xem')).toMatchObject({ code: 'validation_failed', reason: 'base_unavailable', message: expect.stringContaining('git fsck') });
    fs.writeFileSync(loose, body);
    await e.trust('demo');
    // Gỡ project ngay khi engine đọc workflow ở base.
    let gone: Promise<Reply> | undefined;
    e.push({ 'b.txt': '1' });
    e.hook.run = async (args) => {
      if (args[0] === 'cat-file') await (gone ??= e.send('command', 'project.remove', { projectId: e.projectId }));
    };
    expect(await e.blocked('demo')).toMatchObject({ code: 'not_found' });
    expect((await gone)?.ok).toBe(true);
  }, 90_000);

  it('INV-21: prompt chỉ lấy từ lần đọc mà cổng đã kiểm; bản chưa qua cổng → không có nội dung', async () => {
    const e = await boot();
    const files = checkedWorkflowFiles({ git: engineGit(tempHome(), { skew: 0 }), db: e.engine().services.db });
    const entry = () => ({ workflow: { schema: 'aidev/workflow@1' as const, id: 'fix', title: 'x', steps: [{ id: 's', uses: 'agent', with: { role: 'planner', profile: 'read-only', prompt_file: 'p.md' } }] }, source: 'project' as const, hash: '', configAt: e.first });
    const [checked, other] = [entry(), entry()];
    await files.read({ projectId: e.projectId, entry: checked, sha: e.first });
    const read = (x: ReturnType<typeof entry>, file = 'p.md') => files.promptFile({ projectId: e.projectId, entry: x, configAt: e.first }, file);
    expect(await read(checked)).toBe(FIX[`${DIR}p.md`]);
    expect([await read(checked, 'q.md'), await read(other)]).toEqual([null, null]);
  }, 60_000);
});

describe('cờ `projectInSessions` tắt: như trước T-05-12', () => {
  it('F05 R1, F02 R3: hộp thoại, xem trước và session chỉ thấy built-in, kể cả khi bản project đã tin cậy hay chọn base', async () => {
    const e = await boot({ ...FIX, [`${DIR}demo.yaml`]: flow('demo', 'Bản nhóm'), [`${DIR}xem.yaml`]: flow('xem', 'Bản nhóm', { none: true }) }, { on: false });
    await e.trust('demo');
    for (const base of [undefined, LOCAL, { kind: 'remote', branch: 'main' } as const]) {
      const at = base ? { base } : {};
      const { items } = await e.ok<{ items: { id: string; source: string; title: string }[] }>('query', 'workflow.list', { projectId: e.projectId, ...at });
      expect(items.map((i) => [i.source, i.id, i.title])).toEqual([['built-in', 'chat', 'Chat'], ['built-in', 'demo', 'Gốc'], ['built-in', 'xem', 'Gốc xem']]);
      expect(await e.preview('demo', at)).toMatchObject({ trust: 'not_required', workflow: { source: 'built-in' }, base: { sha: e.first } });
      expect(e.snapshot(await e.create('demo', await e.seen('demo', at)))).toMatchObject({ source: 'built-in', title: 'Gốc', base: e.first });
      expect(e.snapshot(await e.create('xem', at))).toMatchObject({ source: 'built-in', title: 'Gốc xem', base: null });
      expect(await e.blocked('fix', at)).toMatchObject({ code: 'not_found' });
    }
    expect(await e.ok('query', 'workflow.get', { id: 'demo', projectId: e.projectId })).toMatchObject({ source: 'built-in' });
    // Màn Workflows vẫn thấy bản project, kèm trạng thái tin cậy.
    expect(await e.preview('demo', { source: 'project' })).toMatchObject({ trust: 'trusted', workflow: { source: 'project', configSha: e.first } });
    expect(e.workflowErrors()).toEqual([]);
  }, 120_000);

  it('built-in `workspace: none` bỏ qua base đã chọn: ba lý do của tiền kiểm workspace không chặn nó, chỉ chặn workflow có worktree', async () => {
    const e = await boot(FIX, { on: false });
    for await (const [reason, base] of missing(e)) {
      expect(e.snapshot(await e.create('xem', { base })), reason).toMatchObject({ source: 'built-in', title: 'Gốc xem', base: null });
      expect(await e.blocked('demo', { base }), reason).toMatchObject({ reason });
    }
  }, 90_000);
});
