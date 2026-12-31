// T-05-19 trên engine thật (F05 R1, INV-04): `<AIDEV_HOME>/workflows/` là nguồn `user`; bản sửa ngoài app phải xác nhận trước (`user-workflow-trust.test.ts`).
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { type AuditKeyring, type WorkflowTrustInfo, workflowTrustFiles } from '@aidev/contracts';
import { createProviderRegistry } from '@aidev/kernel';
import { createFakeProvider } from '@aidev/provider-fake';
import { afterEach, describe, expect, it } from 'vitest';
import { echoScript, type Engine, startEngine } from '../src/index.ts';
import { userWorkflows } from '../src/user-workflows.ts';
import { tempHome } from './helpers.ts';

const RING: AuditKeyring = { activeKeyId: 'k1', keys: [{ id: 'k1', keyHex: randomBytes(32).toString('hex') }] };
const yaml = (id: string, title: string, prompt = 'prompt: "xem"') =>
  `# chú thích\nschema: aidev/workflow@1\nid: ${id}\ntitle: ${title}\nworkspace: none\nsteps:\n  - id: s\n    uses: agent\n    with: { role: reviewer, profile: read-only, ${prompt} }\n`;

function put(root: string, files: Record<string, string>): void {
  for (const [f, body] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true });
    fs.writeFileSync(path.join(root, f), body);
  }
}

const engines: Engine[] = [];
afterEach(() => engines.splice(0).forEach((e) => e.close()));

function boot(files: Record<string, string>) {
  const home = tempHome();
  put(home, files);
  const workflowsDir = tempHome('aidev wf ');
  put(workflowsDir, { 'demo.yaml': yaml('demo', 'Gốc') });
  const providers = createProviderRegistry();
  providers.register(createFakeProvider({ script: echoScript }));
  const errors: string[] = [];
  const engine = startEngine({ aidevHome: home, keyring: RING, dbFile: ':memory:', providers, git: null, workflowsDir, onError: (e) => void errors.push(String(e)) });
  engines.push(engine);
  let seq = 0;
  const send = (kind: 'query' | 'command', name: string, input: unknown) =>
    engine.dispatch({ apiVersion: 1, id: `c${seq++}`, kind, name, input } as never) as Promise<{ ok: boolean; output?: never; error?: { code: string; reason?: string } }>;
  const ok = async <T>(kind: 'query' | 'command', name: string, input: unknown): Promise<T> => {
    const r = await send(kind, name, input);
    if (!r.ok) throw new Error(`${name}: ${JSON.stringify(r.error)}`);
    return r.output as T;
  };
  const list = (input: object = { includeShadowed: true }) =>
    ok<{ items: { source: string; id: string; title: string; overridden: boolean; effective: boolean }[]; skipped?: unknown[] }>('query', 'workflow.list', input);
  const rows = async (input?: object) => (await list(input)).items.map((i) => [i.source, i.id, i.title, i.overridden, i.effective]);
  return { home, engine, errors, send, ok, list, rows };
}

describe('engine-host: workflow của người dùng (T-05-19)', () => {
  it('F05 R1, AC-05-08: đọc thư mục của người dùng, sửa ngoài app thì lần hỏi sau thấy ngay; hộp thoại dùng bản của người dùng', async () => {
    const e = boot({ 'workflows/demo.yaml': yaml('demo', 'Của tôi'), 'workflows/rieng.yml': yaml('rieng', 'Riêng'), 'workflows/ghi-chu.txt': 'x' });
    expect(await e.rows()).toEqual([['built-in', 'demo', 'Gốc', true, false], ['user', 'demo', 'Của tôi', true, true], ['user', 'rieng', 'Riêng', false, true]]);
    expect(await e.rows({})).toEqual([['user', 'demo', 'Của tôi', true, true], ['user', 'rieng', 'Riêng', false, true]]);
    expect(await e.ok('query', 'workflow.get', { id: 'demo' })).toMatchObject({ source: 'user' });
    expect(await e.ok('query', 'workflow.get', { id: 'demo', source: 'built-in' })).toMatchObject({ workflow: { title: 'Gốc' } });
    expect(await e.ok('query', 'workflow.get', { id: 'demo', source: 'user' })).toMatchObject({ source: 'user', workflow: { title: 'Của tôi' } });

    put(e.home, { 'workflows/rieng.yml': yaml('rieng', 'Đã sửa') });
    expect((await e.rows()).at(-1)).toEqual(['user', 'rieng', 'Đã sửa', false, true]);
    expect(e.errors).toEqual([]);
  });

  it('chưa có thư mục → không có dòng user, không tự tạo thư mục', async () => {
    const e = boot({});
    expect(await e.list()).toMatchObject({ items: [{ source: 'built-in' }], skipped: [] });
    expect(fs.existsSync(path.join(e.home, 'workflows'))).toBe(false);
  });

  it('F05 R1 (02 §3.9b): file lỗi, quá lớn, không phải file thường → bỏ qua kèm lý do, không lộ đường dẫn hay nội dung; file tốt vẫn hiện', async () => {
    const e = boot({
      'workflows/hong.yaml': 'id: x\ntitle: [bi-mat\n', 'workflows/lon.yaml': `${yaml('lon', 'Lớn')}# ${'x'.repeat(64 * 1024)}\n`,
      'workflows/thu-muc.yaml/a.txt': 'x', 'workflows/tot.yaml': yaml('tot', 'Tốt'),
    });
    const { items, skipped } = await e.list();
    expect(items.map((i) => i.id)).toEqual(['demo', 'tot']);
    expect(skipped).toEqual([
      { file: 'workflows/hong.yaml', reason: 'invalid', source: 'user', message: expect.stringMatching(/dòng \d+/) as string },
      { file: 'workflows/lon.yaml', reason: 'too_large', source: 'user', message: 'File lớn hơn 64 KB' },
      { file: 'workflows/thu-muc.yaml', reason: 'invalid', source: 'user', message: expect.stringContaining('Không đọc được file') as string },
    ]);
    expect(JSON.stringify(skipped) + e.errors.join()).not.toMatch(/bi-mat|aidev home/);
  });

  it('T-05-59: quá 500 file → 500 file đầu có mặt, file thứ 501 báo over_limit; danh sách bị cắt vì có thêm workflow có sẵn cũng báo', async () => {
    const id = (i: number) => `w${String(i).padStart(3, '0')}`;
    const e = boot(Object.fromEntries(Array.from({ length: 501 }, (_, i) => [`workflows/${id(i)}.yaml`, yaml(id(i), 'W')])));
    const { items, skipped } = await e.list();
    expect(items).toHaveLength(500);
    expect(skipped).toEqual([500, 499].map((i) => ({ file: `workflows/${id(i)}.yaml`, reason: 'over_limit', source: 'user', message: 'Quá 500 workflow' })));
  });

  it('F05 R6: prompt_file chỉ đọc trong thư mục của người dùng và chỉ cho nguồn user', async () => {
    const home = tempHome();
    put(home, { 'workflows/prompts/a.md': 'nội dung', 'ngoai.md': 'x' });
    const { promptFile } = userWorkflows(home);
    const scope = (source: string) => ({ projectId: null, entry: { source } }) as unknown as Parameters<typeof promptFile>[0];
    expect(await promptFile(scope('user'), 'prompts/a.md')).toBe('nội dung');
    for (const bad of ['../ngoai.md', path.join(home, 'ngoai.md'), 'prompts', 'prompts/con.md', 'prompts/khong-co.md']) expect(await promptFile(scope('user'), bad), bad).toBeNull();
    expect(await promptFile(scope('built-in'), 'prompts/a.md')).toBeNull();
  });

  it('AC-05-10, T-05-20: workflow.validate đọc prompt trong thư mục của người dùng, không ghi gì; workflow.schema trả schema cho màn soạn', async () => {
    const e = boot({ 'workflows/prompts/a.md': 'nội dung' });
    const check = (file: string) => e.ok<{ issues: { line: number; code: string }[]; steps: unknown[] }>('query', 'workflow.validate', { yaml: yaml('moi', 'Mới', `prompt_file: ${file}`) });
    expect(await check('prompts/a.md')).toMatchObject({ issues: [], steps: [{ id: 's' }] });
    expect((await check('prompts/khong-co.md')).issues).toMatchObject([{ line: 9, code: 'prompt_not_found' }]);
    expect((await check('../aidev.db')).issues).toMatchObject([{ code: 'prompt_not_found' }]);
    expect(fs.readdirSync(path.join(e.home, 'workflows'))).toEqual(['prompts']);
    expect(Object.keys((await e.ok<{ steps: object }>('query', 'workflow.schema', {})).steps)).toContain('check');
  });

  it('F05 R1, R6: thư mục là liên kết trỏ ra ngoài → không đọc workflow hay prompt nằm sau nó', async () => {
    const outside = tempHome('aidev ngoài ');
    put(outside, { 'an.yaml': yaml('an', 'bi-mat'), 'a.md': 'bi-mat' });
    const e = boot({ 'workflows/tot.yaml': yaml('tot', 'Tốt') });
    const dir = path.join(e.home, 'workflows');
    for (const link of ['prompts', 'lien-ket.yaml']) fs.symlinkSync(outside, path.join(dir, link), 'junction');
    const { items, skipped } = await e.list();
    expect([items.map((i) => i.id), skipped]).toEqual([['demo', 'tot'], [expect.objectContaining({ file: 'workflows/lien-ket.yaml', reason: 'invalid' })]]);
    expect(JSON.stringify(skipped)).not.toMatch(/bi-mat|aidev ngoài/);
    const user = { projectId: null, entry: { source: 'user' } } as unknown as Parameters<ReturnType<typeof userWorkflows>['promptFile']>[0];
    expect(await userWorkflows(e.home).promptFile(user, 'prompts/a.md')).toBeNull();
  });

  it('F05 R1, R6: file là liên kết trỏ ra ngoài → bỏ qua kèm lý do; trỏ tới file khác trong thư mục thì đọc được', async (ctx) => {
    const outside = tempHome('aidev ngoài ');
    put(outside, { 'an.yaml': yaml('an', 'bi-mat'), 'a.md': 'bi-mat' });
    const e = boot({ 'workflows/khac/trong.txt': yaml('trong', 'Trong'), 'workflows/prompts/con.txt': '' });
    const dir = path.join(e.home, 'workflows');
    try {
      fs.symlinkSync(path.join(outside, 'an.yaml'), path.join(dir, 'an.yaml'), 'file');
      fs.symlinkSync(path.join(outside, 'a.md'), path.join(dir, 'prompts', 'a.md'), 'file');
      fs.symlinkSync(path.join(dir, 'khac', 'trong.txt'), path.join(dir, 'trong.yaml'), 'file');
    } catch (err) {
      // Windows chỉ cho tạo liên kết file khi có quyền hoặc bật Developer Mode.
      if ((err as NodeJS.ErrnoException).code === 'EPERM') return ctx.skip('không có quyền tạo liên kết tới file');
      throw err;
    }
    const { items, skipped } = await e.list();
    expect([items.map((i) => i.id), skipped]).toEqual([['demo', 'trong'], [expect.objectContaining({ file: 'workflows/an.yaml', reason: 'invalid' })]]);
    expect(JSON.stringify(skipped)).not.toMatch(/bi-mat|aidev ngoài/);
    const user = { projectId: null, entry: { source: 'user' } } as unknown as Parameters<ReturnType<typeof userWorkflows>['promptFile']>[0];
    expect(await userWorkflows(e.home).promptFile(user, 'prompts/a.md')).toBeNull();
  });

  it('INV-04: session giữ bản lúc tạo; sửa workflow và prompt sau đó không đổi session, bản đã xem mà đổi thì phải xem lại', async () => {
    const e = boot({ 'workflows/rieng.yaml': yaml('rieng', 'Bản 1', 'prompt_file: prompts/a.md'), 'workflows/prompts/a.md': 'prompt bản 1' });
    const CHAIN = { chain: [{ provider: 'fake', model: 'fake-large' }], diversity: 'none' };
    await e.ok('command', 'settings.update', { agents: { roles: { reviewer: CHAIN } } });
    const seen = await e.ok<{ source: string; hash: string }>('query', 'workflow.get', { id: 'rieng' });
    expect(seen.source).toBe('user');
    const expectedWorkflow = { source: seen.source, hash: seen.hash };
    const info = await e.ok<WorkflowTrustInfo>('query', 'workflow.trustInfo', { source: 'user', id: 'rieng' });
    await e.ok('command', 'workflow.trust', { source: 'user', id: 'rieng', configSha: null, files: workflowTrustFiles(info) });
    await e.ok('command', 'session.create', { workflowId: 'rieng', expectedWorkflow });
    const snapshot = () => JSON.stringify(e.engine.services.db.prepare('SELECT * FROM workflow_snapshots').all());
    const before = snapshot();
    expect(before).toContain('Bản 1');
    expect(before).toContain('prompt bản 1');

    put(e.home, { 'workflows/rieng.yaml': yaml('rieng', 'Bản 2', 'prompt_file: prompts/a.md'), 'workflows/prompts/a.md': 'prompt bản 2' });
    expect(snapshot()).toBe(before);
    expect(await e.send('command', 'session.create', { workflowId: 'rieng', expectedWorkflow })).toMatchObject({ ok: false, error: { code: 'conflict', reason: 'workflow_changed' } });
  });
});
