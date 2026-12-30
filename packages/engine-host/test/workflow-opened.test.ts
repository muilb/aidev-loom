// T-05-38 trên engine thật (F05 R6, R8): mở file prompt đang có trên đĩa và chỉ ghi đè đúng bản đã mở.
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { ApiError, ApiOutput, AuditKeyring } from '@aidev/contracts';
import { createProviderRegistry } from '@aidev/kernel';
import { createFakeProvider } from '@aidev/provider-fake';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { echoScript, type Engine, startEngine } from '../src/index.ts';
import { tempHome } from './helpers.ts';

const RING: AuditKeyring = { activeKeyId: 'k1', keys: [{ id: 'k1', keyHex: randomBytes(32).toString('hex') }] };
const FILE = 'prompts/a.md';
const flow = (id: string, file = FILE) =>
  `schema: aidev/workflow@1\nid: ${id}\ntitle: T\nworkspace: none\nsteps:\n  - { id: s, uses: agent, with: { role: reviewer, profile: read-only, prompt_file: ${file} } }\n`;

const engines: Engine[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  engines.splice(0).forEach((e) => e.close());
});

function boot() {
  const home = tempHome();
  const dir = path.join(home, 'workflows');
  const providers = createProviderRegistry();
  providers.register(createFakeProvider({ script: echoScript }));
  const engine = startEngine({ aidevHome: home, keyring: RING, dbFile: ':memory:', providers, git: null, onError: () => {} });
  engines.push(engine);
  const send = (kind: 'query' | 'command', name: string, input: unknown) =>
    engine.dispatch({ apiVersion: 1, id: 'c1', kind, name, input } as never) as Promise<{ ok: boolean; output?: never; error?: ApiError }>;
  const open = async (file = FILE): Promise<ApiOutput<'workflow.promptFile'>> => {
    const r = await send('query', 'workflow.promptFile', { path: file });
    if (!r.ok) throw new Error(JSON.stringify(r.error));
    return r.output as unknown as ApiOutput<'workflow.promptFile'>;
  };
  const save = (id: string, text: string, opened?: { path: string; hash: string }[], expectedHash: string | null = null) =>
    send('command', 'workflow.save', { yaml: flow(id), prompts: [{ path: FILE, text }], expectedHash, ...(opened ? { opened } : {}) });
  const put = (f: string, data: string | Buffer) => (fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }), fs.writeFileSync(path.join(dir, f), data));
  const has = (f: string) => fs.existsSync(path.join(dir, f));
  return { dir, send, open, save, put, has, read: (f = FILE) => fs.readFileSync(path.join(dir, f), 'utf8'), openFail: async (f = FILE) => (await send('query', 'workflow.promptFile', { path: f })).error };
}

describe('engine-host: mở file prompt đang có trên đĩa (T-05-38)', () => {
  it('F05 R6: trả đúng chữ, mã và các workflow đang dùng; chưa có thư mục hay file → not_found, không tạo thư mục', async () => {
    const e = boot();
    expect(await e.openFail()).toMatchObject({ code: 'not_found' });
    expect(fs.existsSync(e.dir)).toBe(false);
    e.put(FILE, 'xin chào\r\n');
    expect(await e.open()).toMatchObject({ text: 'xin chào\r\n', usedBy: [] });
    e.put('mot.yaml', flow('mot', 'Prompts/A.md'));
    expect((await e.open()).usedBy).toEqual(['mot']);
    e.put('hong.yaml', 'id: [');
    expect((await e.open()).usedBy).toBeNull();
    expect(await e.openFail('prompts/b.md')).toMatchObject({ code: 'not_found' });
  });

  it('F05 R6: không phải UTF-8, là thư mục, đi qua liên kết, hay tên thật là file workflow → từ chối, không trả nội dung', async () => {
    const e = boot();
    e.put('prompts/x.md', Buffer.from([0xff, 0xfe, 0x00]));
    fs.mkdirSync(path.join(e.dir, 'prompts/thu-muc.md'));
    const other = tempHome();
    fs.writeFileSync(path.join(other, 'a.md'), 'ngoài');
    fs.symlinkSync(other, path.join(e.dir, 'lien-ket'), 'junction');
    for (const f of ['prompts/x.md', 'prompts/thu-muc.md', 'lien-ket/a.md']) expect(await e.openFail(f), f).toMatchObject({ code: 'unsupported' });
    expect(await e.openFail('mot.yaml')).toMatchObject({ code: 'invalid_input' });
    e.put(FILE, 'A');
    const real = fs.realpathSync.native;
    vi.spyOn(fs.realpathSync, 'native').mockImplementation(((p: string) => real(p).replace('a.md', 'w.yaml')) as typeof fs.realpathSync.native);
    expect(await e.openFail()).toMatchObject({ code: 'unsupported' });
  });

  it('F05 R8: chưa mở thì không đè; đã mở thì ghi đúng bản đó; file đổi sau khi mở → workflow_changed, không ghi gì', async () => {
    const e = boot();
    e.put(FILE, 'cũ');
    expect((await e.save('moi', 'sửa')).error).toMatchObject({ code: 'conflict', reason: 'workflow_exists', details: { file: FILE } });
    const { hash } = await e.open();
    e.put(FILE, 'đổi ngoài app');
    expect((await e.save('moi', 'sửa', [{ path: FILE, hash }])).error).toMatchObject({ code: 'conflict', reason: 'workflow_changed', details: { file: FILE } });
    expect([e.read(), e.has('moi.yaml')]).toEqual(['đổi ngoài app', false]);
    const again = await e.open();
    expect((await e.save('moi', 'sửa', [{ path: 'Prompts/A.md', hash: again.hash }])).ok).toBe(true);
    expect([e.read(), e.has('moi.yaml')]).toEqual(['sửa', true]);
    // Mở rồi file bị xoá ngoài app: cũng là đã đổi.
    fs.rmSync(path.join(e.dir, FILE));
    fs.rmSync(path.join(e.dir, 'moi.yaml'));
    expect((await e.save('moi', 'sửa', [{ path: FILE, hash: again.hash }])).error).toMatchObject({ reason: 'workflow_changed' });
  });

  it('F05 R8: workflow khác đang dùng, hay không biết chắc → chỉ nhận nội dung giống hệt', async () => {
    const e = boot();
    e.put(FILE, 'chung');
    e.put('mot.yaml', flow('mot'));
    const opened = [{ path: FILE, hash: (await e.open()).hash }];
    expect((await e.save('hai', 'sửa', opened)).error).toMatchObject({ code: 'conflict', reason: 'prompt_in_use', details: { file: FILE } });
    expect([e.read(), e.has('hai.yaml')]).toEqual(['chung', false]);
    expect((await e.save('hai', 'chung', opened)).ok).toBe(true);
    fs.rmSync(path.join(e.dir, 'mot.yaml'));
    e.put('hong.yaml', 'id: [');
    expect((await e.save('ba', 'sửa', opened)).error).toMatchObject({ reason: 'prompt_in_use' });
    expect(e.read()).toBe('chung');
  });
});
