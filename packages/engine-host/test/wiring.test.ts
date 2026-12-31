// Nối dây đợt 2 (T-04-07): workflow built-in từ YAML, settings / resolveAgent / providers.status thật của kernel.
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { AuditKeyring } from '@aidev/contracts';
import { createProviderRegistry, runtimeOf } from '@aidev/kernel';
import { createFakeProvider } from '@aidev/provider-fake';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { builtInWorkflowsDir, defaultEngineGit, echoScript, type Engine, startEngine, WORKFLOWS_DIR, yamlWorkflowSource } from '../src/index.ts';
import { tempHome } from './helpers.ts';

const RING: AuditKeyring = { activeKeyId: 'k1', keys: [{ id: 'k1', keyHex: randomBytes(32).toString('hex') }] };
const REPO_WORKFLOWS = builtInWorkflowsDir({ isPackaged: false, resourcesPath: '' });
const FAKE_CHAIN = { agents: { roles: { assistant: { chain: [{ provider: 'fake', model: 'fake-large' }] } } } };

const engines: Engine[] = [];
afterEach(() => engines.splice(0).forEach((e) => e.close()));

function boot(opts: Partial<Parameters<typeof startEngine>[0]> = {}) {
  const errors: unknown[] = [];
  const providers = createProviderRegistry();
  providers.register(createFakeProvider({ script: echoScript }));
  const engine = startEngine({ aidevHome: tempHome(), keyring: RING, dbFile: ':memory:', providers, onError: (e) => errors.push(e), ...opts });
  engines.push(engine);
  let seq = 0;
  const call = async (kind: 'query' | 'command', name: string, input: unknown) => {
    const res = await engine.dispatch({ apiVersion: 1, id: `c${seq++}`, kind, name, input } as never);
    return res as { ok: boolean; output?: never; error?: { code: string; reason?: string } };
  };
  return { engine, errors, call };
}

function workflowDir(files: Record<string, string>): string {
  const dir = path.join(tempHome('aidev resources '), WORKFLOWS_DIR);
  fs.mkdirSync(dir);
  for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), text);
  return dir;
}

describe('engine-host nối dây đợt 2 (T-04-07)', () => {
  it('F02 R3: dev tìm workflows/ ở gốc repo, đóng gói đọc <resources>/workflows; YAML lỗi bỏ qua kèm onError', () => {
    expect(REPO_WORKFLOWS && fs.existsSync(path.join(REPO_WORKFLOWS, 'chat.yaml'))).toBe(true);
    expect(builtInWorkflowsDir({ isPackaged: true, resourcesPath: 'C:\\Program Files\\aidev\\resources' }))
      .toBe(path.join('C:\\Program Files\\aidev\\resources', WORKFLOWS_DIR));
    const errors: unknown[] = [];
    const dir = workflowDir({ 'b.yaml': 'id: b\n', 'a lỗi.yml': 'id: [\n', 'ghi chú.md': '# không phải workflow' });
    const files = yamlWorkflowSource(dir, (e) => errors.push(e)).builtIns();
    expect(files).toEqual([{ file: 'b.yaml', data: { id: 'b' }, bytes: 6 }]);
    expect(String(errors[0])).toContain('a lỗi.yml');
    expect(yamlWorkflowSource(path.join(dir, 'không có'), (e) => errors.push(e)).builtIns()).toEqual([]);
    expect(errors).toHaveLength(2);
  });

  it('AC-02-01: workflow.list / get có `chat` built-in; runtime.workflows.get dùng cùng catalog; workflowsDir null → not_configured', async () => {
    const { engine, call, errors } = boot();
    const list = await call('query', 'workflow.list', {});
    expect(list.ok).toBe(true);
    expect((list.output as unknown as { items: { id: string }[] }).items.map((w) => w.id)).toContain('chat');
    const got = await call('query', 'workflow.get', { id: 'chat' });
    expect(got).toMatchObject({ ok: true, output: { source: 'built-in', workflow: { id: 'chat' } } });
    expect(await runtimeOf(engine.services)?.workflows.get('chat', { projectId: null })).toMatchObject({ source: 'built-in', workflow: { id: 'chat' }, hash: (got.output as unknown as { hash: string }).hash });
    expect(await runtimeOf(engine.services)?.workflows.get('không-có', { projectId: null })).toBeUndefined();
    expect(errors).toEqual([]);
    const bare = boot({ workflowsDir: null });
    await expect(bare.call('query', 'workflow.list', {})).resolves.toMatchObject({ ok: false, error: { code: 'unsupported', reason: 'not_configured' } });
    expect(await runtimeOf(bare.engine.services)?.workflows.get('chat', { projectId: null })).toBeUndefined();
  });

  it('F02 R3: file sai schema bị bỏ qua, báo onError, file khác vẫn nạp', async () => {
    const chat = fs.readFileSync(path.join(REPO_WORKFLOWS as string, 'chat.yaml'), 'utf8');
    const { call, errors } = boot({ workflowsDir: workflowDir({ 'chat.yaml': chat, 'hỏng.yaml': 'schema: aidev/workflow@1\nid: hỏng\n' }) });
    const list = await call('query', 'workflow.list', {});
    expect((list.output as unknown as { items: { id: string }[] }).items.map((w) => w.id)).toEqual(['chat']);
    expect(errors.map(String).join('\n')).toContain('hỏng.yaml');
  });

  it('F12 R5–R7: resolveAgent theo settings đọc mỗi lần; providers.status đọc registry của engine', async () => {
    const { engine, call } = boot();
    const rt = runtimeOf(engine.services);
    const before = await rt?.agents.resolve('assistant', { projectId: null });
    // Registry chỉ có fake: chuỗi mặc định (claude / codex) bị bỏ qua hết, thứ tự giữ nguyên.
    expect(before?.ok).toBe(false);
    expect(before?.skipped[0]).toEqual({ ref: { provider: 'claude', model: 'sonnet' }, reason: 'unknown_provider' });
    expect(await call('command', 'settings.update', FAKE_CHAIN)).toMatchObject({ ok: true });
    expect(await rt?.agents.resolve('assistant', { projectId: null })).toEqual({ ok: true, ref: { provider: 'fake', model: 'fake-large' }, skipped: [], rest: [] });
    expect(await rt?.agents.resolve('assistant', { projectId: null, spec: 'fake/fake-small' })).toMatchObject({ ok: true, ref: { model: 'fake-small' } });
    expect(await rt?.agents.resolve('vai-lạ', { projectId: null })).toEqual({ ok: false, skipped: [] });
    const status = await call('query', 'providers.status', {});
    expect(status.ok).toBe(true);
    expect(JSON.stringify(status.output)).toContain('fake');
  });

  it('F12 R13: settings của runtime — ngôn ngữ theo systemLanguages, maxParallel theo cài đặt (đổi có hiệu lực ngay)', async () => {
    const { engine, call } = boot({ systemLanguages: ['ja-JP', 'en-US'] });
    const rt = runtimeOf(engine.services);
    expect(rt?.settings.locale()).toBe('ja');
    expect(rt?.settings.maxParallel()).toBe(2);
    expect(await call('command', 'settings.update', { limits: { maxParallel: 3 } })).toMatchObject({ ok: true });
    expect(rt?.settings.maxParallel()).toBe(3);
    expect(runtimeOf(boot({ systemLanguages: ['vi-VN'] }).engine.services)?.settings.locale()).toBe('vi');
  });

  it('M1: session chat với provider fake chạy hết một lượt → waiting(input), không lỗi engine', async () => {
    const { call, errors } = boot();
    await call('command', 'settings.update', FAKE_CHAIN);
    const created = await call('command', 'session.create', { workflowId: 'chat', request: 'xin chào M1' });
    expect(created).toMatchObject({ ok: true });
    const sessionId = (created.output as unknown as { session: { id: string } }).session.id;
    await vi.waitFor(async () => {
      const s = await call('query', 'session.get', { sessionId });
      expect(s).toMatchObject({ ok: true, output: { state: 'waiting', waitingFor: 'input' } });
    }, { timeout: 10_000, interval: 50 });
    expect(errors).toEqual([]);
  });

  it('T-07-12: session.reviews được đăng ký: session không có bước review → trang rỗng', async () => {
    const { call } = boot();
    await call('command', 'settings.update', FAKE_CHAIN);
    const created = await call('command', 'session.create', { workflowId: 'chat', request: 'xin chào' });
    const sessionId = (created.output as unknown as { session: { id: string } }).session.id;
    await expect(call('query', 'session.reviews', { sessionId })).resolves.toMatchObject({ ok: true, output: { items: [], nextCursor: null } });
  });

  it('T-09-15: session.findings của service-review được đăng ký: session thật → trang rỗng, session lạ → not_found', async () => {
    const { call, errors } = boot();
    await call('command', 'settings.update', FAKE_CHAIN);
    const created = await call('command', 'session.create', { workflowId: 'chat', request: 'xin chào' });
    const sessionId = (created.output as unknown as { session: { id: string } }).session.id;
    await expect(call('query', 'session.findings', { sessionId, states: ['open', 'reopened'] }))
      .resolves.toMatchObject({ ok: true, output: { items: [], nextCursor: null } });
    await expect(call('query', 'session.findings', { sessionId: '01ARZ3NDEKTSV4RRFFQ69G5FAV' }))
      .resolves.toMatchObject({ ok: false, error: { code: 'not_found' } });
    await expect(call('query', 'session.findings', { sessionId, states: ['open', 'open'] }))
      .resolves.toMatchObject({ ok: false, error: { code: 'invalid_input' } });
    expect(errors).toEqual([]);
  });

  it('F12 R2 / INV-21: project.register đọc .aidev ở commit cấu hình (không đọc working tree); YAML lỗi bị bỏ qua', async () => {
    const repo = tempHome('aidev trust ');
    const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { cwd: repo });
    git('init', '-q');
    fs.mkdirSync(path.join(repo, '.aidev'));
    fs.writeFileSync(path.join(repo, '.aidev', 'checks.yaml'), 'checks:\n  kiểm thử:\n    run: pnpm test\n');
    fs.writeFileSync(path.join(repo, '.aidev', 'guards.yaml'), 'guards: [\n');
    git('add', '-A');
    git('commit', '-q', '-m', 'cấu hình');
    fs.writeFileSync(path.join(repo, '.aidev', 'checks.yaml'), 'checks:\n  lén:\n    run: rm -rf .\n');
    const { call, errors } = boot({ git: defaultEngineGit(tempHome(), () => {}) });
    const res = await call('command', 'project.register', { path: repo });
    expect(res).toMatchObject({ ok: true });
    const trust = (res.output as unknown as { trust: { files: string[]; commands: { name: string; run: string }[] } }).trust;
    expect(trust.files.sort()).toEqual(['.aidev/checks.yaml', '.aidev/guards.yaml']);
    expect(trust.commands).toMatchObject([{ kind: 'check.run', name: 'kiểm thử', run: 'pnpm test', file: '.aidev/checks.yaml' }]);
    expect(errors).toEqual([]);
  });

  it('AC-01-06: SessionPort nối module session — rename / pin trả session.get; archive session đang chờ = huỷ rồi lưu trữ', async () => {
    const { call, errors } = boot();
    await call('command', 'settings.update', FAKE_CHAIN);
    const created = await call('command', 'session.create', { workflowId: 'chat', request: 'đổi tên tôi' });
    const sessionId = (created.output as unknown as { session: { id: string } }).session.id;
    await vi.waitFor(async () => {
      expect(await call('query', 'session.get', { sessionId })).toMatchObject({ output: { state: 'waiting' } });
    }, { timeout: 10_000, interval: 50 });
    expect(await call('command', 'session.rename', { sessionId, title: 'Tên mới' })).toMatchObject({ ok: true, output: { session: { title: 'Tên mới' } } });
    expect(await call('command', 'session.pin', { sessionId, pinned: true })).toMatchObject({ ok: true, output: { session: { pinned: true } } });
    expect(await call('command', 'session.archive', { sessionId, archived: true }))
      .toMatchObject({ ok: true, output: { session: { state: 'cancelled', archived: true } } });
    const missing = await call('command', 'session.rename', { sessionId: '01ARZ3NDEKTSV4RRFFQ69G5FAV', title: 'x' });
    expect(missing).toMatchObject({ ok: false, error: { code: 'not_found' } });
    expect(errors).toEqual([]);
  });
});
