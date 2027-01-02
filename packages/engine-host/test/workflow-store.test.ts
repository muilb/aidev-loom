// T-05-22 trên engine thật (F05 R2, R8, R9; AC-05-01, AC-05-04, AC-05-12): mở, lưu, xoá workflow của người dùng.
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { type ApiError, type AuditKeyring, workflowDraftHashInput } from '@aidev/contracts';
import { createProviderRegistry } from '@aidev/kernel';
import { createFakeProvider } from '@aidev/provider-fake';
import { afterEach, describe, expect, it } from 'vitest';
import { echoScript, type Engine, startEngine } from '../src/index.ts';
import { tempHome } from './helpers.ts';

const RING: AuditKeyring = { activeKeyId: 'k1', keys: [{ id: 'k1', keyHex: randomBytes(32).toString('hex') }] };
const flow = (id: string, title: string, prompt = 'prompt_file: prompts/a.md') =>
  `# chú thích của tôi\nschema: aidev/workflow@1\nid: ${id}\ntitle: ${title}\nworkspace: none\nsteps:\n  - { id: s, uses: agent, with: { role: reviewer, profile: read-only, ${prompt} } }\n`;
const A = [{ path: 'prompts/a.md', text: 'nội dung A' }];
interface Source { yaml: string; hash: string; prompts: { path: string; text: string }[] }

const engines: Engine[] = [];
afterEach(() => engines.splice(0).forEach((e) => e.close()));

async function boot() {
  const home = tempHome();
  const dir = path.join(home, 'workflows');
  const workflowsDir = tempHome('aidev wf ');
  fs.mkdirSync(path.join(workflowsDir, 'prompts'));
  fs.writeFileSync(path.join(workflowsDir, 'demo.yaml'), flow('demo', 'Gốc'));
  fs.writeFileSync(path.join(workflowsDir, 'prompts', 'a.md'), 'prompt gốc');
  const providers = createProviderRegistry();
  providers.register(createFakeProvider({ script: echoScript }));
  const engine = startEngine({ aidevHome: home, keyring: RING, dbFile: ':memory:', providers, git: null, workflowsDir, onError: () => {} });
  engines.push(engine);
  let seq = 0;
  const send = (kind: 'query' | 'command', name: string, input: unknown) =>
    engine.dispatch({ apiVersion: 1, id: `c${seq++}`, kind, name, input } as never) as Promise<{ ok: boolean; output?: never; error?: ApiError }>;
  const ok = async <T>(kind: 'query' | 'command', name: string, input: unknown): Promise<T> => {
    const r = await send(kind, name, input);
    if (!r.ok) throw new Error(`${name}: ${JSON.stringify(r.error)}`);
    return r.output as T;
  };
  await ok('command', 'settings.update', { agents: { roles: { reviewer: { chain: [{ provider: 'fake', model: 'fake-large' }], diversity: 'none' } } } });
  const save = (yaml: string, prompts: object[] = A, expectedHash: string | null = null) => ok<{ id: string; hash: string }>('command', 'workflow.save', { yaml, prompts, expectedHash });
  const fail = async (name: string, input: object) => (await send('command', name, input)).error;
  const failSave = (yaml: string, prompts: object[] = A, expectedHash: string | null = null) => fail('workflow.save', { yaml, prompts, expectedHash });
  const source = (id: string, from = 'user') => ok<Source>('query', 'workflow.source', { id, source: from });
  const create = (workflowId: string) => send('command', 'session.create', { workflowId, request: 'x' });
  const events = (type: string) => engine.services.db.prepare('SELECT payload_json AS p FROM events WHERE type = ? ORDER BY rowid').all<{ p: string }>(type).map((r) => JSON.parse(r.p) as unknown);
  const files = () => (fs.existsSync(dir) ? fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => e.name).sort() : []);
  const put = (f: string, text: string) => (fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }), fs.writeFileSync(path.join(dir, f), text));
  return { engine, dir, put, files, send, ok, save, fail, failSave, source, create, events, read: (f: string) => fs.readFileSync(path.join(dir, f), 'utf8') };
}

describe('engine-host: lưu và xoá workflow của người dùng (T-05-22)', () => {
  it('AC-05-01, F05 R2: mở bản có sẵn, đổi id, lưu → có trong danh sách, giữ nguyên chữ, chạy được ngay không phải xác nhận', async () => {
    const e = await boot();
    const from = await e.source('demo', 'built-in');
    expect(from).toMatchObject({ yaml: flow('demo', 'Gốc'), prompts: [{ path: 'prompts/a.md', text: 'prompt gốc' }] });
    const yaml = from.yaml.replace('id: demo', 'id: cua-toi');
    const saved = await e.save(yaml, from.prompts);
    expect(saved.id).toBe('cua-toi');
    expect(e.read('cua-toi.yaml')).toBe(yaml);
    expect(e.files()).toEqual(['a.md', 'cua-toi.yaml']);
    expect((await e.ok<{ items: { source: string; id: string }[] }>('query', 'workflow.list', {})).items).toContainEqual(expect.objectContaining({ source: 'user', id: 'cua-toi' }));
    expect(await e.source('cua-toi')).toEqual({ yaml, prompts: from.prompts, hash: saved.hash });
    expect(e.events('workflow_saved')).toEqual([{ id: 'cua-toi', hash: saved.hash, cause: 'editor' }]);
    expect(await e.create('cua-toi')).toMatchObject({ ok: true });
    // Sửa ngoài app sau đó thì phải xác nhận (F05 R2b).
    e.put('prompts/a.md', 'bị đổi');
    expect((await e.create('cua-toi')).error?.code).toBe('trust_required');
  });

  it('AC-05-21, F05 R12: bỏ bước duyệt trước `git.pr` rồi lưu → vẫn lưu được, kèm lưu ý pr_without_approval', async () => {
    const e = await boot();
    const duyet = '  - { id: duyet, uses: approval, with: { title: Duyệt } }\n';
    const yaml = `${flow('co-pr', 'Có PR').replace('workspace: none', 'workspace: worktree')}  - { id: kiem, uses: check, with: { checks: [unit] } }\n${duyet}  - { id: pr, uses: git.pr }\n`;
    const v1 = await e.save(yaml);
    const bare = yaml.replace(duyet, '');
    const v2 = await e.save(bare, A, v1.hash);
    expect(e.read('co-pr.yaml')).toBe(bare);
    expect(await e.source('co-pr')).toMatchObject({ yaml: bare, hash: v2.hash });
    const notes = async (text: string) => (await e.ok<{ issues: { severity: string; code: string }[] }>('query', 'workflow.validate', { yaml: text, prompts: A })).issues.filter((i) => i.code === 'pr_without_approval');
    expect([await notes(yaml), await notes(bare)]).toMatchObject([[], [{ severity: 'warning' }]]);
  });

  it('AC-05-04, F05 R8: lưu đè bản đã mở; session đã tạo giữ bản cũ; hash cũ không lưu được nữa', async () => {
    const e = await boot();
    const v1 = await e.save(flow('sua', 'Một'));
    const session = (await e.create('sua')) as unknown as { output: { session: { id: string } } };
    const v2 = await e.save(flow('sua', 'Hai'), [{ path: 'prompts/a.md', text: 'mới' }], v1.hash);
    expect(v2.hash).not.toBe(v1.hash);
    expect([e.read('sua.yaml'), e.read('prompts/a.md')]).toEqual([flow('sua', 'Hai'), 'mới']);
    const snapshot = e.engine.services.db.prepare('SELECT w.* FROM workflow_snapshots w JOIN sessions s ON s.workflow_snapshot = w.hash WHERE s.id = ?').get<Record<string, unknown>>(session.output.session.id);
    expect(JSON.stringify(snapshot)).toContain('Một');
    expect(JSON.stringify(snapshot)).not.toContain('Hai');
    expect(await e.failSave(flow('sua', 'Ba'), A, v1.hash)).toMatchObject({ code: 'conflict', reason: 'workflow_changed' });
    // Chỉ prompt đổi trên đĩa cũng là bản khác.
    e.put('prompts/a.md', 'sửa ngoài app');
    expect(await e.failSave(flow('sua', 'Ba'), A, v2.hash)).toMatchObject({ code: 'conflict', reason: 'workflow_changed' });
    expect([e.read('sua.yaml'), e.read('prompts/a.md')]).toEqual([flow('sua', 'Hai'), 'sửa ngoài app']);
  });

  it('F05 R8: tạo mới không đè file đã có, kể cả file hỏng, id đã dùng ở file khác tên, và prompt của workflow khác', async () => {
    const e = await boot();
    e.put('hong.yaml', 'id: [');
    e.put('ten-khac.yml', flow('co-roi', 'Có rồi', 'prompt: x'));
    e.put('prompts/a.md', 'của workflow khác');
    const inline = (id: string) => flow(id, 'Mới', 'prompt: x');
    for (const [yaml, prompts] of [[inline('hong'), []], [inline('co-roi'), []], [flow('moi', 'Mới'), A]] as const) {
      expect(await e.failSave(yaml, [...prompts]), yaml).toMatchObject({ code: 'conflict', reason: 'workflow_exists' });
    }
    expect(e.files()).toEqual(['a.md', 'hong.yaml', 'ten-khac.yml']);
    expect(e.read('prompts/a.md')).toBe('của workflow khác');
    expect(e.events('workflow_saved')).toEqual([]);
    // File khác tên của chính người dùng: lưu vào đúng file đó. Đổi `id` lúc sửa thì không.
    const { hash } = await e.source('co-roi');
    expect(await e.failSave(inline('doi-ten'), [], hash)).toMatchObject({ code: 'conflict', reason: 'workflow_changed' });
    await e.save(inline('co-roi'), [], hash);
    expect(e.read('ten-khac.yml')).toBe(inline('co-roi'));
  });

  it('F05 R8: còn lỗi, thiếu hay thừa prompt, id là tên Windows cấm → không ghi gì', async () => {
    const e = await boot();
    expect(await e.failSave(flow('x1', 'X').replace('uses: agent', 'uses: agnt'))).toMatchObject({ code: 'validation_failed', reason: 'workflow_invalid' });
    expect(await e.failSave('id: [', [])).toMatchObject({ code: 'validation_failed', reason: 'workflow_invalid' });
    expect(await e.failSave(flow('x1', 'X'), [])).toMatchObject({ reason: 'prompts_mismatch', details: { missing: 'prompts/a.md' } });
    expect(await e.failSave(flow('x1', 'X'), [...A, { path: 'prompts/b.md', text: '' }])).toMatchObject({ reason: 'prompts_mismatch', details: { extra: 'prompts/b.md' } });
    expect(await e.failSave(flow('con', 'X'))).toMatchObject({ reason: 'workflow_invalid', fieldErrors: { id: 'reserved_id' } });
    // `chat` là của app; `policy` cấp workflow thì app chưa làm theo, nên không nhận để người dùng khỏi tưởng nó có tác dụng.
    expect(await e.failSave(flow('chat', 'X'))).toMatchObject({ code: 'validation_failed', reason: 'workflow_invalid', message: expect.stringContaining('dành riêng') as string });
    expect(await e.failSave(flow('x1', 'X').replace('steps:', 'policy: nghiem\nsteps:'))).toMatchObject({ code: 'validation_failed', reason: 'workflow_invalid', message: expect.stringContaining('policy') as string });
    expect(e.files()).toEqual([]);
  });

  it('AC-05-12, F05 R9: xoá đúng bản đã mở; prompt workflow khác còn dùng thì giữ; session cũ vẫn mở được', async () => {
    const e = await boot();
    const two = (id: string) => flow(id, id).replace(/ {2}- .*\n/, (s) => s + s.replace('id: s', 'id: t').replace('a.md', `${id}.md`));
    const prompts = (id: string) => [...A, { path: `prompts/${id}.md`, text: id }];
    const w1 = await e.save(two('mot'), prompts('mot'));
    await e.save(two('hai'), prompts('hai'));
    const { output } = (await e.create('mot')) as unknown as { output: { session: { id: string } } };
    expect(await e.fail('workflow.delete', { id: 'mot', expectedHash: '0'.repeat(64) })).toMatchObject({ code: 'conflict', reason: 'workflow_changed' });
    await e.ok('command', 'workflow.delete', { id: 'mot', expectedHash: w1.hash });
    expect(e.files()).toEqual(['a.md', 'hai.md', 'hai.yaml']);
    expect(e.events('workflow_deleted')).toEqual([{ id: 'mot', hash: w1.hash }]);
    expect(await e.send('query', 'session.get', { sessionId: output.session.id })).toMatchObject({ ok: true });
    // Đặt lại đúng file cũ từ ngoài app: phải xác nhận như file mới.
    e.put('mot.yaml', two('mot'));
    e.put('prompts/mot.md', 'mot');
    expect((await e.create('mot')).error?.code).toBe('trust_required');
  });

  it('F05 R9: còn file workflow không đọc được → giữ mọi prompt, vì không biết file đó dùng gì', async () => {
    const e = await boot();
    const { hash } = await e.save(flow('mot', 'Một'));
    e.put('hong.yaml', 'id: [');
    await e.ok('command', 'workflow.delete', { id: 'mot', expectedHash: hash });
    expect(e.files()).toEqual(['a.md', 'hong.yaml']);
  });

  it('F05 R8: prompt trên đĩa không phải UTF-8 → không đưa bản méo, lưu cũng không đè', async () => {
    const e = await boot();
    e.put('mot.yaml', flow('mot', 'Một'));
    e.put('prompts/a.md', '');
    fs.writeFileSync(path.join(e.dir, 'prompts', 'a.md'), Buffer.from([0x61, 0xff]));
    const s = await e.source('mot');
    expect(s.prompts).toEqual([]);
    expect(await e.failSave(s.yaml, A, s.hash)).toMatchObject({ reason: 'workflow_exists', details: { file: 'prompts/a.md' } });
  });

  it('F05 R8: prompts là liên kết ra ngoài → không ghi', async () => {
    const e = await boot();
    const other = tempHome();
    fs.mkdirSync(e.dir);
    fs.symlinkSync(other, path.join(e.dir, 'prompts'), 'junction');
    const err = await e.failSave(flow('mot', 'Một'));
    expect(err).toMatchObject({ code: 'unsupported' });
    expect(JSON.stringify(err)).not.toContain('aidev home');
    expect([fs.readdirSync(other), e.files()]).toEqual([[], []]);
  });

  it('hash của lệnh soạn là SHA-256 của chuỗi trong contracts', async () => {
    const e = await boot();
    const { createHash } = await import('node:crypto');
    const { hash } = await e.save(flow('mot', 'Một'));
    expect(hash).toBe(createHash('sha256').update(workflowDraftHashInput({ yaml: flow('mot', 'Một'), prompts: A })).digest('hex'));
  });

  it('AC-05-07 (T-05-24): xuất YAML kèm prompt đúng chữ vào thư mục đã chọn; đã có một file → không ghi gì', async () => {
    const e = await boot();
    await e.save(flow('mot', 'Một'));
    const out = tempHome();
    const run = (targetDir: string, id = 'mot', source = 'user') => e.send('command', 'workflow.export', { id, source, targetDir });
    expect(await run(out)).toMatchObject({ ok: true, output: { files: ['prompts/a.md', 'mot.yaml'] } });
    expect([fs.readFileSync(path.join(out, 'mot.yaml'), 'utf8'), fs.readFileSync(path.join(out, 'prompts', 'a.md'), 'utf8')]).toEqual([flow('mot', 'Một'), A[0]?.text]);
    // Giống hệt cũng là đã có.
    fs.rmSync(path.join(out, 'mot.yaml'));
    expect((await run(out)).error).toMatchObject({ code: 'conflict', reason: 'export_file_exists', details: { file: 'prompts/a.md' } });
    expect(fs.existsSync(path.join(out, 'mot.yaml'))).toBe(false);
    // AC-05-36: cùng tên khác đuôi cũng là đã có.
    const yml = tempHome();
    fs.writeFileSync(path.join(yml, 'mot.yml'), 'cu');
    expect((await run(yml)).error).toMatchObject({ code: 'conflict', reason: 'export_file_exists', details: { file: 'mot.yml' } });
    expect(fs.readdirSync(yml)).toEqual(['mot.yml']);
    const other = tempHome();
    expect(await run(other, 'demo', 'built-in')).toMatchObject({ ok: true });
    expect(fs.readFileSync(path.join(other, 'demo.yaml'), 'utf8')).toBe(flow('demo', 'Gốc'));
  });

  it('AC-05-07 (T-05-24): thư mục không có, không đầy đủ, hay có liên kết ở chỗ prompt → không ghi; thiếu prompt → không xuất nửa chừng', async () => {
    const e = await boot();
    await e.save(flow('mot', 'Một'));
    const run = async (targetDir: string) => (await e.send('command', 'workflow.export', { id: 'mot', source: 'user', targetDir })).error;
    for (const bad of ['xuat', path.join(tempHome(), 'chua-co'), '//may-khong-co.invalid/chung']) expect(await run(bad), bad).toMatchObject({ code: 'unsupported' });
    const [out, other] = [tempHome(), tempHome()];
    fs.symlinkSync(other, path.join(out, 'prompts'), 'junction');
    expect(await run(out)).toMatchObject({ code: 'unsupported' });
    expect([fs.readdirSync(other), fs.readdirSync(out)]).toEqual([[], ['prompts']]);
    fs.rmSync(path.join(e.dir, 'prompts', 'a.md'));
    expect(await run(other)).toMatchObject({ code: 'validation_failed', reason: 'prompts_mismatch' });
    expect(fs.readdirSync(other)).toEqual([]);
  });
});
