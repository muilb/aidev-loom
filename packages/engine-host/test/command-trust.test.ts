// T-05-14 trên engine thật + git thật (F05 AC-05-20, F12 R2d, INV-21; plan F05 §11.9): file lệnh trong `.claude/commands` mà prompt của
// workflow gọi trực tiếp phải được tin cậy đúng nội dung, và bản vào plugin snapshot là đúng bản đã kiểm.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { type ApiError, type Workflow, type WorkflowTrustInfo, workflowTrustFiles } from '@aidev/contracts';
import { readSnapshot, runtimeOf } from '@aidev/kernel';
import { describe, expect, it, vi } from 'vitest';
import { checkedWorkflowFiles, createPluginStore, pluginSnapshotSlot } from '../src/index.ts';
import { tempHome } from './helpers.ts';
import { boot, commit, DIR, engineGit, git, LOCAL } from './project-engine.ts';

const CMD = '.claude/commands/';
const TIMEOUT = 120_000;
const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
/** Mỗi bước một prompt: chuỗi = viết thẳng, `{file}` = `prompt_file`. */
const flow = (id: string, prompts: (string | { file: string })[], none = false, more = '') => [
  'schema: aidev/workflow@1', `id: ${id}`, `title: ${id}`, `workspace: ${none ? 'none' : 'worktree'}`, 'params: { x: { type: string, default: a } }', 'steps:',
  ...prompts.map((p, i) => `  - { id: s${i}, uses: agent, with: { role: planner, profile: read-only, ${typeof p === 'string' ? `prompt: ${JSON.stringify(p)}` : `prompt_file: ${p.file}`}${more} } }`), '',
].join('\n');
const RAW = '---\ndescription: Quét\nallowed-tools: Bash\n---\nQuét $ARGUMENTS !`date`\n';
const CLEAN = '---\ndescription: Quét\n---\nQuét $ARGUMENTS [aidev: shell nhúng đã bị tắt]\n';
const FILES = {
  [`${DIR}fix.yaml`]: flow('fix', ['/scan {{params.x}}', { file: 'p.md' }]), [`${DIR}p.md`]: '\n/docs:viet xong', [`${CMD}scan.md`]: RAW, [`${CMD}docs/viet.md`]: 'Viết tài liệu', [`${CMD}khac.md`]: 'Không ai gọi',
  [`${DIR}ky.yaml`]: flow('ky', ['làm việc'], false, ', skills: all'), '.claude/skills/ky/SKILL.md': 'Kỹ năng',
  [`${DIR}la.yaml`]: flow('la', ['/scan', { file: 'la.md' }]), [`${DIR}la.md`]: '/khong-co',
};
type Boot = Awaited<ReturnType<typeof boot>>;
const why = (e: ApiError | undefined) => e?.trust?.workflow?.files.map((f) => [f.kind, f.path, f.reason]);
const info = (e: Boot, id = 'fix', at: object = {}) => e.ok<WorkflowTrustInfo>('query', 'workflow.trustInfo', { projectId: e.projectId, id, ...at });
/** File lệnh trong plugin của lượt gọi nó; vắng `name` = mọi `.md` trong plugin của lượt không gọi lệnh. */
async function stored(e: Boot, id: string, name?: string): Promise<string> {
  const { services } = e.engine();
  const h = services.db.prepare('SELECT workflow_snapshot AS h FROM sessions WHERE id = ?').get<{ h: string }>(id)?.h ?? '';
  const plugin = await runtimeOf(services)?.openPlugin?.(readSnapshot(services.db, h).slots.plugin, name?.replace(/\.md$/, ''));
  return name === undefined ? fs.readdirSync(plugin?.path ?? '', { recursive: true }).map(String).filter((f) => f.endsWith('.md')).join() : fs.readFileSync(path.join(plugin?.path ?? '', 'commands', name), 'utf8');
}

describe('tin cậy file lệnh mà prompt gọi (T-05-14)', () => {
  it('AC-05-20, INV-21: chưa tin cậy → trust_required kèm file lệnh, không tạo gì; màn tin cậy hiện bản đã làm sạch; tin cậy xong → bản vào snapshot đúng là bản đó', async () => {
    const e = await boot(FILES);
    const i = await info(e);
    expect(i.commands).toEqual([
      { command: 'scan', status: 'complete', path: `${CMD}scan.md`, sha256: sha256(CLEAN), text: CLEAN, bytes: Buffer.byteLength(CLEAN), sanitized: true, trust: 'new', lastCommit: { sha: e.first, author: 'T <t@example.invalid>' } },
      expect.objectContaining({ command: 'docs:viet', path: `${CMD}docs/viet.md`, text: 'Viết tài liệu', sanitized: false }),
    ]);
    expect(why(await e.blocked())).toEqual([['workflow', `${DIR}fix.yaml`, 'new'], ['prompt', `${DIR}p.md`, 'new'], ['command', `${CMD}scan.md`, 'new'], ['command', `${CMD}docs/viet.md`, 'new']]);
    // Gửi thiếu file lệnh thì không tin cậy được.
    const files = workflowTrustFiles(i) ?? [];
    expect(await e.send('command', 'workflow.trust', { projectId: e.projectId, id: 'fix', configSha: i.configSha, files: files.slice(0, -1) })).toMatchObject({ ok: false, error: { reason: 'workflow_changed' } });
    await e.trust();
    expect((await info(e)).state).toBe('trusted');
    expect((await e.preview()).trust).toBe('trusted');
    // Xem trước: lệnh lạ trong prompt_file cũng báo lỗi đúng trường, như `prompt` viết thẳng.
    expect(await e.send('query', 'workflow.preview', { id: 'la', projectId: e.projectId, params: {} })).toMatchObject({ ok: false, error: { reason: 'workflow_invalid', fieldErrors: { 'steps.1.with.prompt_file': 'unknown_command' } } });
    const id = await e.create('fix', await e.seen());
    expect(await stored(e, id, 'scan.md')).toBe(CLEAN);
    const granted = e.engine().services.db.prepare("SELECT payload_json AS p FROM events WHERE type = 'trust_granted' ORDER BY id DESC").get<{ p: string }>()?.p ?? '{}';
    expect(JSON.parse(granted)).toMatchObject({ workflow: { prompts: 1, commands: 2 } });
  }, TIMEOUT);

  it('đồng đội đổi file lệnh → phải tin cậy lại; chỉ đổi phần bị làm sạch bỏ, hay file không ai gọi → không; session cũ, mở lại app vẫn theo snapshot', async () => {
    const e = await boot(FILES);
    await e.trust();
    const old = await e.create();
    e.push({ [`${CMD}scan.md`]: RAW.replace('allowed-tools: Bash', 'allowed-tools: Read').replace('`date`', '`whoami`'), [`${CMD}khac.md`]: 'Đổi' });
    expect((await info(e)).state).toBe('trusted');
    e.push({ [`${CMD}scan.md`]: 'Nội dung mới' });
    const err = await e.blocked();
    expect(why(err)).toEqual([['command', `${CMD}scan.md`, 'changed']]);
    // Bước bật `skills` mà không gọi lệnh: plugin của lượt không có file lệnh nào, nên file lệnh đổi cũng không vào.
    await e.trust('ky');
    expect(await stored(e, await e.create('ky'))).toBe(path.join('skills', 'ky', 'SKILL.md'));
    // Chat không gọi lệnh của repo nên không bị chặn.
    await e.create('chat', { request: '/scan' });
    await e.trust();
    expect(await stored(e, await e.create(), 'scan.md')).toBe('Nội dung mới');
    e.restart();
    expect(await stored(e, old, 'scan.md')).toBe(CLEAN);
  }, TIMEOUT);

  it('base local, fork, chạy lại, workflow trùng id built-in: cùng phép kiểm, đọc ở đúng commit của session', async () => {
    const e = await boot({ ...FILES, [`${DIR}demo.yaml`]: flow('demo', ['/scan']) });
    expect(why(await e.blocked('demo'))).toContainEqual(['command', `${CMD}scan.md`, 'new']);
    await e.trust('demo');
    const src = await e.create('demo');
    await e.cancel(src);
    await vi.waitFor(() => expect(['cancelled', 'failed']).toContain(e.state(src)));
    const local = commit(e.repo, { [`${CMD}scan.md`]: 'Bản local' });
    expect(why(await e.blocked('demo', { base: LOCAL }))).toEqual([['command', `${CMD}scan.md`, 'changed']]);
    expect((await info(e, 'demo', { base: LOCAL })).configSha).toBe(local);
    await e.trust('demo', { base: LOCAL });
    expect(await stored(e, await e.create('demo', { base: LOCAL }), 'scan.md')).toBe('Bản local');
    // Fork ở commit nguồn: bản cũ vẫn tin cậy được dù repo đã có bản mới; workflow khác ở commit đó thì chưa.
    e.push({ [`${CMD}scan.md`]: 'Bản mới nhất' });
    const fork = async (over: object = {}) => (await e.ok<{ session: { id: string } }>('command', 'session.fork', { sessionId: src, ...over })).session.id;
    expect(await stored(e, await fork(), 'scan.md')).toBe(CLEAN);
    expect(why(await e.blocked('', { sessionId: src, workflowId: 'fix' }, 'session.fork'))).toContainEqual(['command', `${CMD}docs/viet.md`, 'new']);
    // "Chạy lại" là session mới: đọc bản mới nhất.
    expect(why(await e.blocked('demo'))).toEqual([['command', `${CMD}scan.md`, 'changed']]);
  }, TIMEOUT);

  it('không ra đúng một file lệnh dùng được → không tin cậy được, kèm lý do; không tạo gì', async () => {
    const cases: [string, string, string | null][] = [
      ['/{{params.x}}', '{{params.x}}', 'dynamic_name'], ['/ok-{{params.x}} a', 'ok-{{params.x}}', 'dynamic_name'], ['/khong', 'khong', 'missing'], ['/compact', 'compact', 'missing'], ['/OK', 'OK', 'missing'], ['/ky', 'ky', 'missing'],
      ['/khac:ok', 'khac:ok', 'missing'], ['/hai', 'hai', 'ambiguous'], ['/trung', 'trung', 'ambiguous'], ['/hong', 'hong', 'dropped'], ['/lien', 'lien', 'dropped'], ['/lon', 'lon', null], ['/repo:ok', 'repo:ok', ''],
    ];
    const e = await boot({
      [`${CMD}ok.md`]: 'ok', [`${CMD}hai.md`]: 'a', [`${CMD}hai/SKILL.md`]: 'b', [`${CMD}trung.md`]: 'a', '.claude/skills/trung/SKILL.md': 'b', '.claude/skills/ky/SKILL.md': 'b',
      [`${CMD}hong.md`]: '---\nkhông đóng', [`${CMD}lon.md`]: 'x'.repeat(65 * 1024), 'dich.md': 'x',
      // Một workflow gọi mọi lệnh: một commit, một lần đọc.
      [`${DIR}moi.yaml`]: flow('moi', cases.map(([prompt]) => prompt)),
    });
    // Symlink ghi thẳng vào index: Windows không tạo được.
    const oid = git(e.repo, 'rev-parse', 'HEAD:dich.md');
    git(e.repo, 'update-index', '--add', '--cacheinfo', `120000,${oid},${CMD}lien.md`);
    git(e.repo, 'commit', '-q', '-m', 'c');
    const i = await info(e, 'moi', { base: LOCAL });
    expect(i.commands).toMatchObject(cases.map(([, command, problem]) => ({
      command, ...(problem === '' ? { status: 'complete', path: `${CMD}ok.md` } : problem === null ? { status: 'truncated', bytes: 65 * 1024 } : { status: 'unreadable', problem }),
    })));
    expect(workflowTrustFiles(i)).toBeNull();
    expect(why(await e.blocked('moi', { base: LOCAL }))?.slice(1)).toEqual(cases.map(([, command, problem]) => (problem === '' ? ['command', `${CMD}ok.md`, 'new'] : ['command', problem === null ? `${CMD}lon.md` : command, 'unreadable'])));
  }, TIMEOUT);

  it('bản đã kiểm = bản vào snapshot: nội dung ở commit của khe khác bản cổng đã băm, chưa qua cổng, hay chưa nối phép so → không ghi, không tạo', async () => {
    const e = await boot(FILES);
    const next = commit(e.repo, { [`${CMD}scan.md`]: 'Khác' });
    const { db } = e.engine().services;
    const g = engineGit(tempHome(), { skew: 0 });
    const files = checkedWorkflowFiles({ git: g, db });
    const steps = [{ id: 's0', uses: 'agent', with: { role: 'planner', profile: 'read-only', prompt: '/scan a' } }];
    const entry = () => ({ workflow: { schema: 'aidev/workflow@1', id: 'fix', title: 'fix', steps } as Workflow, source: 'project' as const, hash: '', configAt: e.first });
    const checked = entry();
    expect((await files.read({ projectId: e.projectId, entry: checked, sha: e.first })).at(-1)).toEqual({ kind: 'command', path: `${CMD}scan.md`, sha256: sha256(CLEAN) });
    const put: string[] = [];
    const store = createPluginStore(tempHome());
    const deps = { git: g.git, store: { ...store, put: (s: Parameters<typeof store.put>[0]) => (put.push(s.hash), store.put(s)) }, project: () => ({ path: e.repo, remote: null, baseBranch: 'main', lastFetchAt: null }), onError: () => {}, promptFile: files.promptFile };
    const slot = pluginSnapshotSlot({ ...deps, assertCommands: files.assertCommands });
    const scope = (over: object) => ({ projectId: e.projectId, entry: checked, configAt: e.first, ...over });
    const changed = { error: { code: 'conflict', reason: 'workflow_changed' } };
    await expect(slot.build(scope({ configAt: next }))).rejects.toMatchObject(changed);
    await expect(slot.build(scope({ entry: entry() }))).rejects.toMatchObject(changed);
    await expect(pluginSnapshotSlot(deps).build(scope({}))).rejects.toMatchObject({ error: { reason: 'plugin_failed' } });
    expect(put).toEqual([]);
    // Ghi snapshot hỏng: workflow chỉ gọi lệnh qua `prompt_file` cũng không được tạo.
    const viaFile = pluginSnapshotSlot({ ...deps, store: { ...store, put: () => Promise.reject(new Error('đầy đĩa')) }, promptFile: () => Promise.resolve('/scan'), assertCommands: () => {} });
    const w = { ...checked.workflow, steps: [{ id: 's0', uses: 'agent', with: { role: 'planner', profile: 'read-only', prompt_file: 'p.md' } }] } as Workflow;
    await expect(viaFile.build(scope({ entry: { ...checked, workflow: w } }))).rejects.toMatchObject({ error: { reason: 'plugin_failed' } });
    expect(await slot.build(scope({}))).toMatchObject({ configSha: e.first });
  }, TIMEOUT);
});
