// T-05-02 trên engine thật + git thật (F05 R1, R3; 02 §3.9, §3.9b): workflow của project đọc ở commit cấu hình
// (`origin/main` lần fetch gần nhất), không đọc working tree; file hỏng bị bỏ qua; hộp thoại Session mới, xem
// trước và `session.create` cùng một bản (T-05-13: bản của project, sau khi tin cậy).
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { AuditKeyring } from '@aidev/contracts';
import { createProviderRegistry } from '@aidev/kernel';
import { createFakeProvider } from '@aidev/provider-fake';
import { afterEach, describe, expect, it } from 'vitest';
import { defaultEngineGit, echoScript, type Engine, projectWorkflowSource, startEngine } from '../src/index.ts';
import { fixture } from './git-fixture.ts';
import { tempHome } from './helpers.ts';

const RING: AuditKeyring = { activeKeyId: 'k1', keys: [{ id: 'k1', keyHex: randomBytes(32).toString('hex') }] };
const DIR = '.aidev/workflows/';

const yaml = (id: string, title: string, o: { step?: string; schema?: string; write?: boolean } = {}) => `schema: ${o.schema ?? 'aidev/workflow@1'}
id: ${id}
title: ${title}
workspace: ${o.write ? 'worktree' : 'none'}
steps:
  - id: ${o.step ?? 's'}
    uses: agent
    with: { role: ${o.write ? 'implementer' : 'reviewer'}, profile: ${o.write ? 'workspace-write' : 'read-only'}, prompt: "xem" }
`;

const engines: Engine[] = [];
afterEach(() => engines.splice(0).forEach((e) => e.close()));

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

function put(root: string, files: Record<string, string>): void {
  for (const [f, body] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true });
    fs.writeFileSync(path.join(root, f), body);
  }
}

function commit(root: string, files: Record<string, string>): string {
  put(root, files);
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', 'c');
  return git(root, 'rev-parse', 'HEAD');
}

/** `upstream` là remote; `work` là clone đã đăng ký làm project. */
async function boot(files: Record<string, string>) {
  const root = fixture('aidev wf clone ', files, (home) => {
    const up = path.join(home, 'upstream');
    fs.mkdirSync(up);
    git(up, 'init', '-q', '-b', 'main');
    commit(up, { 'a.txt': '1\n', ...files });
    git(home, 'clone', '-q', up, path.join(home, 'dự án'));
  });
  const [upstream, work] = [path.join(root, 'upstream'), path.join(root, 'dự án')];
  const errors: string[] = [];
  const onError = (e: unknown) => void errors.push(e instanceof Error ? e.message : String(e));
  const g = defaultEngineGit(tempHome(), onError);
  if (!g) throw new Error('không có git');
  const workflowsDir = tempHome('aidev wf ');
  put(workflowsDir, { 'demo.yaml': yaml('demo', 'Gốc') });
  const providers = createProviderRegistry();
  providers.register(createFakeProvider({ script: echoScript }));
  const engine = startEngine({ aidevHome: tempHome(), keyring: RING, dbFile: ':memory:', providers, git: g, workflowsDir, onError });
  engines.push(engine);
  let seq = 0;
  const send = (kind: 'query' | 'command', name: string, input: unknown) =>
    engine.dispatch({ apiVersion: 1, id: `c${seq++}`, kind, name, input } as never) as Promise<{ ok: boolean; output?: never; error?: { code: string; reason?: string } }>;
  const ok = async <T>(kind: 'query' | 'command', name: string, input: unknown): Promise<T> => {
    const r = await send(kind, name, input);
    if (!r.ok) throw new Error(`${name}: ${JSON.stringify(r.error)}`);
    return r.output as T;
  };
  const { project } = await ok<{ project: { id: string } }>('command', 'project.register', { path: work });
  const projectId = project.id;
  const rows = async (input: Record<string, unknown> = { includeShadowed: true }) =>
    (await ok<{ items: { source: string; id: string; title: string; overridden: boolean; effective: boolean }[] }>('query', 'workflow.list', { projectId, ...input }))
      .items.map((i) => [i.source, i.id, i.title, i.overridden, i.effective]);
  return { upstream, work, g, engine, errors, projectId, send, ok, rows };
}

const DEMO = ['built-in', 'demo', 'Gốc', false, true];

describe('engine-host: workflow của project ở commit cấu hình (T-05-02)', () => {
  it('AC-05-15 (engine) F05 R3: đọc ở origin/main, không đọc working tree, không đọc commit chưa push; fetch xong commit đổi → nạp lại', async () => {
    const e = await boot({ [`${DIR}demo.yaml`]: yaml('demo', 'Bản nhóm'), [`${DIR}fix.yaml`]: yaml('fix', 'Sửa') });
    const first = [['built-in', 'demo', 'Gốc', true, false], ['project', 'demo', 'Bản nhóm', true, true], ['project', 'fix', 'Sửa', false, true]];
    expect(await e.rows()).toEqual(first);

    // Commit local chưa push, rồi sửa / thêm / xoá chưa commit: không có hiệu lực.
    commit(e.work, { [`${DIR}fix.yaml`]: yaml('fix', 'Commit local') });
    put(e.work, { [`${DIR}fix.yaml`]: yaml('fix', 'Working tree'), [`${DIR}moi.yaml`]: yaml('moi', 'Chưa commit') });
    fs.rmSync(path.join(e.work, `${DIR}demo.yaml`));
    expect(await e.rows()).toEqual(first);
    expect(await e.ok('query', 'workflow.get', { id: 'fix', projectId: e.projectId, source: 'project' })).toMatchObject({ source: 'project', workflow: { title: 'Sửa' } });

    // Đồng đội đẩy bản mới: chưa fetch thì chưa đổi, fetch xong thì đổi.
    commit(e.upstream, { [`${DIR}fix.yaml`]: yaml('fix', 'Sửa bản 2') });
    expect(await e.rows()).toEqual(first);
    await e.ok('command', 'project.fetch', { projectId: e.projectId });
    expect((await e.rows()).at(-1)).toEqual(['project', 'fix', 'Sửa bản 2', false, true]);
    expect(e.errors).toEqual([]);
  });

  it('F05 R1 (02 §3.9b): YAML lỗi, major lạ, quá 64 KB, trùng id, alias lặp vòng → bỏ qua kèm lý do ngắn không trích nội dung file; file tốt vẫn hiện', async () => {
    const e = await boot({
      [`${DIR}a.yaml`]: yaml('fix', 'Sửa'),
      [`${DIR}b.yaml`]: yaml('fix', 'Trùng'),
      [`${DIR}hong.yml`]: yaml('hong', 'Đuôi yml'),
      [`${DIR}hong.yaml`]: 'schema: aidev/workflow@1\nid: x\ntitle: [bi-mat-trong-file\n',
      [`${DIR}lon.yaml`]: `${yaml('lon', 'Lớn')}# ${'x'.repeat(64 * 1024)}\n`,
      [`${DIR}moi.yaml`]: yaml('moi', 'Mới', { schema: 'aidev/workflow@2' }),
      [`${DIR}vong.yaml`]: 'schema: aidev/workflow@1\nid: vong\ntitle: Vòng\nsteps:\n  - id: s\n    uses: x\n    with: &a { x: *a }\n',
      '.aidev/checks.yaml': `# ${'x'.repeat(64 * 1024)}\n`,
    });
    expect(await e.rows()).toEqual([DEMO, ['project', 'fix', 'Sửa', false, true]]);
    const source = projectWorkflowSource({ git: e.g, db: e.engine.services.db });
    const sha = git(e.upstream, 'rev-parse', 'HEAD');
    expect(await source.configSha(e.projectId)).toBe(sha);
    const raw = await source.read(e.projectId, sha);
    expect(raw?.skipped).toEqual([
      { file: `${DIR}lon.yaml`, reason: 'too_large', message: 'File lớn hơn 64 KB' },
      { file: `${DIR}hong.yml`, reason: 'yml_extension', message: 'Có file .yaml cùng tên, app dùng file .yaml' },
      { file: `${DIR}hong.yaml`, reason: 'invalid', message: expect.stringMatching(/^YAML không đọc được \(dòng \d+\)$/) },
    ]);
    const logged = e.errors.filter((m) => m.includes('bị bỏ qua'));
    expect(logged.map((m) => /workflows\/(\w+)\.ya?ml bị bỏ qua: \S/.exec(m)?.[1])).toEqual(['lon', 'hong', 'b', 'moi', 'vong', 'hong']);
    expect(logged.join('\n')).not.toContain('bi-mat');
    expect(await source.configSha('01JF0000000000000000000000')).toBeNull();
  });

  it('AC-05-36: .yml nạp như .yaml; cùng tên khác đuôi → dùng .yaml, .yaml hỏng cũng không dùng .yml; trùng id → file .yaml thắng dù tên đứng sau', async () => {
    const files = { [`${DIR}a.yml`]: yaml('mot', 'A'), [`${DIR}b.yaml`]: yaml('hai', 'B yaml'), [`${DIR}b.yml`]: yaml('hai-yml', 'B yml'), [`${DIR}c.yml`]: yaml('chung', 'C'), [`${DIR}d.yaml`]: yaml('chung', 'D') };
    const e = await boot(files);
    const skipped = async () => (await e.ok<{ skipped: { file: string; reason: string }[] }>('query', 'workflow.list', { projectId: e.projectId, includeShadowed: true })).skipped.map((s) => [s.file.slice(DIR.length), s.reason]);
    const titles = async () => (await e.rows()).slice(1).map((r) => r[2]);
    expect([await titles(), await skipped()]).toEqual([['B yaml', 'D', 'A'], [['c.yml', 'duplicate_id'], ['b.yml', 'yml_extension']]]);
    commit(e.upstream, { [`${DIR}b.yaml`]: 'id: [hong' });
    await e.ok('command', 'project.fetch', { projectId: e.projectId });
    expect([await titles(), await skipped()]).toEqual([['D', 'A'], [['b.yaml', 'invalid'], ['c.yml', 'duplicate_id'], ['b.yml', 'yml_extension']]]);
  });

  it('F05 R1, 02 §3.9b: workflow.list trả file tốt và skipped (major 2, sai schema) qua API thật; sửa, đẩy lên rồi fetch → hết skipped; hộp thoại Session mới không nhận', async () => {
    const e = await boot({
      [`${DIR}fix.yaml`]: yaml('fix', 'Sửa'),
      [`${DIR}moi.yaml`]: yaml('moi', 'Mới', { schema: 'aidev/workflow@2' }),
      [`${DIR}sai.yaml`]: yaml('sai', 'Sai').replace('uses: agent', 'dung: agent'),
    });
    const list = (input: object = { includeShadowed: true }) => e.ok<{ items: { source: string; id: string }[]; skipped?: unknown }>('query', 'workflow.list', { projectId: e.projectId, ...input });
    const out = await list();
    expect(out.items.map((i) => [i.source, i.id])).toEqual([['built-in', 'demo'], ['project', 'fix']]);
    expect(out.skipped).toEqual([
      { file: `${DIR}moi.yaml`, reason: 'unsupported_major', major: 2, message: 'Cần aidev hỗ trợ workflow@2' },
      { file: `${DIR}sai.yaml`, reason: 'invalid', message: expect.stringContaining('steps.0') },
    ]);
    expect(await list({})).not.toHaveProperty('skipped');
    commit(e.upstream, { [`${DIR}moi.yaml`]: yaml('moi', 'Mới'), [`${DIR}sai.yaml`]: yaml('sai', 'Sai') });
    await e.ok('command', 'project.fetch', { projectId: e.projectId });
    const fixed = await list();
    expect(fixed.items.map((i) => i.id)).toEqual(['demo', 'fix', 'moi', 'sai']);
    expect(fixed.skipped).toEqual([]);
  });

  it('T-05-10 F05 R1, 02 §3.8: file ở origin/main sai quy tắc, `id: chat`, khai policy → skipped kèm lý do qua API thật; không che file đúng cùng id hay built-in; chat vẫn là built-in', async () => {
    const steps = (body: string) => `schema: aidev/workflow@1\nid: fix\ntitle: Sai\nsteps:\n${body}`;
    const agent = (id: string, more = '') => `  - { id: ${id}, uses: agent, with: { role: reviewer, profile: read-only, prompt: x }${more} }\n`;
    const e = await boot({
      [`${DIR}a.yaml`]: steps(agent('a', ', on_fail: { goto: b, max_attempts: 1, feedback: none }') + agent('b')),
      [`${DIR}b.yaml`]: steps(`${agent('a')}  - { id: ok, uses: approval, when: steps.a.output.ok, with: { title: Duyệt } }\n`),
      [`${DIR}c.yaml`]: steps('  - { id: t, uses: check, with: { check: [unit] } }\n'),
      [`${DIR}chat.yaml`]: yaml('chat', 'Chat của repo'),
      [`${DIR}demo.yaml`]: `${yaml('demo', 'Bản nhóm')}policy: chat-che\n`,
      [`${DIR}fix.yaml`]: yaml('fix', 'Sửa'),
    });
    const { items, skipped } = await e.ok<{ items: { source: string; id: string; title: string; overridden: boolean; effective: boolean }[]; skipped: { file: string; reason: string; message: string }[] }>(
      'query', 'workflow.list', { projectId: e.projectId, includeShadowed: true });
    expect(items.map((i) => [i.source, i.id, i.title, i.overridden, i.effective])).toEqual([DEMO, ['project', 'fix', 'Sửa', false, true]]);
    expect(skipped.every((s) => s.reason === 'invalid')).toBe(true);
    expect(skipped.map((s) => [s.file.slice(DIR.length), s.message])).toEqual([
      ['a.yaml', 'steps.0.on_fail.goto: bước a: goto "b" không phải bước đứng trước'],
      ['b.yaml', 'steps.1.when: bước ok: when của approval chỉ được tham chiếu params.*'],
      ['c.yaml', expect.stringMatching(/^steps\.0\.with\.checks: bước t: .+; steps\.0\.with: bước t: .*"check"$/)],
      ['chat.yaml', 'id: id "chat" dành riêng cho chat của app, hãy đặt id khác'],
      ['demo.yaml', 'policy: chưa hỗ trợ policy cấp workflow, hãy bỏ trường này'],
    ]);
    expect(await e.send('query', 'workflow.get', { id: 'chat', projectId: e.projectId, source: 'project' })).toMatchObject({ ok: false, error: { reason: 'workflow_invalid', fieldErrors: { id: 'reserved_id' } } });
  });

  it('AC-05-15 (engine): không đọc được commit cấu hình → workflow.list của project lỗi, built-in vẫn đọc được', async () => {
    const e = await boot({ [`${DIR}fix.yaml`]: yaml('fix', 'Sửa') });
    git(e.work, 'update-ref', '-d', 'refs/remotes/origin/main');
    expect(await e.send('query', 'workflow.list', { projectId: e.projectId, includeShadowed: true })).toMatchObject({ ok: false, error: { code: 'not_found', reason: 'config_commit_not_found' } });
    expect(await e.ok('query', 'workflow.list', { includeShadowed: true })).toMatchObject({ items: [{ id: 'demo', source: 'built-in' }] });
  });

  it('F05 R5: xem trước dòng project ở base người chọn → bước của đúng commit base đó', async () => {
    const e = await boot({ [`${DIR}fix.yaml`]: yaml('fix', 'Sửa', { step: 'cu', write: true }) });
    const local = commit(e.work, { [`${DIR}fix.yaml`]: yaml('fix', 'Sửa', { step: 'moi', write: true }) });
    const preview = async (extra: object) => {
      const out = await e.ok<{ steps: { id: string }[]; base: { sha: string } }>('query', 'workflow.preview', { id: 'fix', projectId: e.projectId, source: 'project', ...extra });
      return [out.steps.map((s) => s.id), out.base.sha];
    };
    expect(await preview({})).toEqual([['cu'], git(e.upstream, 'rev-parse', 'HEAD')]);
    expect(await preview({ base: { kind: 'local', branch: 'main' } })).toEqual([['moi'], local]);
  });

  it('F05 R1, F02 R3, AC-05-36 (T-05-13): engine mặc định — hộp thoại và xem trước thấy bản project; chưa tin cậy → trust_required, không tạo gì, không rơi về built-in cùng id', async () => {
    const e = await boot({ [`${DIR}demo.yaml`]: yaml('demo', 'Bản nhóm', { step: 'nhom' }), [`${DIR}fix.yml`]: yaml('fix', 'Sửa') });
    expect((await e.rows({})).map((r) => [r[0], r[1]])).toEqual([['project', 'demo'], ['project', 'fix']]);
    const { steps } = await e.ok<{ steps: { id: string }[] }>('query', 'workflow.preview', { id: 'demo', projectId: e.projectId });
    expect(steps.map((s) => s.id)).toEqual(['nhom']);
    for (const workflowId of ['demo', 'fix']) {
      expect(await e.send('command', 'session.create', { workflowId, projectId: e.projectId, request: 'x' })).toMatchObject({ ok: false, error: { code: 'trust_required', trust: { workflow: { id: workflowId } } } });
    }
    expect(e.engine.services.db.prepare('SELECT COUNT(*) AS n FROM sessions').get()).toEqual({ n: 0 });
  });
});
