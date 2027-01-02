// T-05-52 trên engine thật + git thật (F05 R14; AC-05-25 đến AC-05-29, INV-21): kiểm cả kit, chép dòng được chọn, không coi là tin cậy.
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { type ApiError, type ApiOutput, type AuditKeyring, type WorkflowKitCheckOutput, WorkflowKitCheckOutputSchema, type WorkflowKitImportOutput, WorkflowKitImportOutputSchema, type WorkflowTrustInfo, workflowTrustFiles } from '@aidev/contracts';
import { createProviderRegistry } from '@aidev/kernel';
import { createFakeProvider } from '@aidev/provider-fake';
import { afterEach, describe, expect, it } from 'vitest';
import { defaultEngineGit, echoScript, type Engine, startEngine } from '../src/index.ts';
import { tempHome } from './helpers.ts';
import { boot as bootProject, commit, DIR, put as write, git as gitIn } from './project-engine.ts';

const RING: AuditKeyring = { activeKeyId: 'k1', keys: [{ id: 'k1', keyHex: randomBytes(32).toString('hex') }] };
const HEAD = (id: string) => `# của nhóm\nschema: aidev/workflow@1\nid: ${id} # tên\ntitle: ${id}\nworkspace: none\nsteps:\n`;
const step = (body = 'prompt_file: prompts/a.md', role = 'reviewer', id = 's') => `  - { id: ${id}, uses: agent, with: { role: ${role}, profile: read-only, ${body} } }\n`;
const flow = (id: string, body?: string, role?: string) => HEAD(id) + step(body, role);

function put(root: string, files: Record<string, string | Buffer>): string {
  for (const [f, body] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true });
    fs.writeFileSync(path.join(root, f), body);
  }
  return root;
}
const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=An', '-c', 'user.email=an@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

const engines: Engine[] = [];
afterEach(() => engines.splice(0).forEach((e) => e.close()));

async function boot(repo?: Record<string, string>) {
  const home = tempHome();
  const mine = path.join(home, 'workflows');
  const workflowsDir = put(tempHome('aidev wf '), { 'implement.yaml': flow('implement', 'prompt: gốc') });
  const providers = createProviderRegistry();
  let turns = 0;
  providers.register(createFakeProvider({ script: (input) => (turns++, echoScript(input)) }));
  const errors: string[] = [];
  const onError = (e: unknown) => void errors.push(e instanceof Error ? (e.stack ?? "") : String(e));
  const engine = startEngine({ aidevHome: home, keyring: RING, dbFile: ':memory:', providers, git: repo ? defaultEngineGit(tempHome(), onError) : null, workflowsDir, onError });
  engines.push(engine);
  let seq = 0;
  const send = (kind: 'query' | 'command', name: string, input: unknown) =>
    engine.dispatch({ apiVersion: 1, id: `c${seq++}`, kind, name, input } as never) as Promise<{ ok: boolean; output?: unknown; error?: ApiError }>;
  const ok = async <T>(kind: 'query' | 'command', name: string, input: unknown): Promise<T> => {
    const r = await send(kind, name, input);
    if (!r.ok) throw new Error(`${name}: ${JSON.stringify(r.error)} ${errors.join('\n')}`);
    return r.output as T;
  };
  await ok('command', 'settings.update', { agents: { roles: { reviewer: { chain: [{ provider: 'fake', model: 'fake-large' }], diversity: 'none' } } } });
  let projectId: string | undefined;
  if (repo) {
    const work = put(tempHome('aidev clone '), { 'a.txt': '1', ...repo });
    git(work, 'init', '-q', '-b', 'main');
    git(work, 'add', '-A');
    git(work, 'commit', '-q', '-m', 'c');
    projectId = (await ok<{ project: { id: string } }>('command', 'project.register', { path: work })).project.id;
  }
  const check = async (dir: string): Promise<WorkflowKitCheckOutput> => WorkflowKitCheckOutputSchema.parse(await ok('query', 'workflow.kitCheck', { dir, ...(projectId ? { projectId } : {}) }));
  const load = async (dir: string, items: [path: string, id: string][], hash?: string): Promise<WorkflowKitImportOutput> =>
    WorkflowKitImportOutputSchema.parse(await ok('command', 'workflow.kitImport', { dir, hash: hash ?? (await check(dir)).hash, items: items.map(([p, id]) => ({ path: p, id })) }));
  const files = () => (fs.existsSync(mine) ? fs.readdirSync(mine, { recursive: true, encoding: 'utf8' }).filter((f) => fs.statSync(path.join(mine, f)).isFile()).map((f) => f.replaceAll('\\', '/')).sort() : []);
  const read = (f: string) => fs.readFileSync(path.join(mine, f), 'utf8');
  return { home, mine, engine, errors, send, ok, check, load, files, read, turns: () => turns, create: (workflowId: string) => send('command', 'session.create', { workflowId, request: 'x' }) };
}
const kit = (files: Record<string, string | Buffer>) => put(tempHome('aidev kit '), files);
const brief = (r: WorkflowKitCheckOutput) => r.items.map((i) => [i.path, i.id, i.issues.map((x) => [x.line, x.severity, x.code]), i.needs.map((x) => [x.line, x.severity, x.code]), i.clashes]);

describe('workflow.kitCheck', () => {
  it('AC-05-25: vai trò chưa khai báo và goto sai được nêu trước khi chép; chép cái hợp lệ thì chỉ có file của nó, không lượt agent nào chạy', async () => {
    const e = await boot();
    const dir = kit({
      'dung.yaml': flow('dung'), 'vai-tro.yaml': flow('vai-tro', undefined, 'docs'), 'prompts/a.md': 'xem', 'README.md': 'x', 'prompts/thua.md': 'không ai dùng',
      'goto.yaml': `${HEAD('sai-goto')}${step().replace('} }', '}, on_fail: { goto: sau, max_attempts: 2, feedback: none } }')}${step(undefined, undefined, 'sau')}`,
    });
    const r = await e.check(dir);
    expect(brief(r)).toEqual([
      ['dung.yaml', 'dung', [], [], []],
      ['goto.yaml', 'sai-goto', [[7, 'error', 'goto_not_before']], [], []],
      ['vai-tro.yaml', 'vai-tro', [], [[7, 'warning', 'role_undeclared']], []],
    ]);
    expect([r.left, r.existing, e.files()]).toEqual([0, 0, []]);
    expect(await e.load(dir, [['dung.yaml', 'dung'], ['goto.yaml', 'sai-goto']])).toEqual({ imported: [{ path: 'dung.yaml', id: 'dung' }], skipped: [{ path: 'goto.yaml', id: 'sai-goto', reason: 'invalid' }] });
    expect([e.files(), e.read('dung.yaml'), e.turns(), e.errors]).toEqual([['dung.yaml', 'prompts/a.md'], flow('dung'), 0, []]);
  });

  it('F05 R14: những thứ project chưa có là thông tin, không chặn chép; project có đủ thì không báo gì', async () => {
    const e = await boot({
      '.claude/commands/soat.md': 'soát', '.claude/skills/viet/SKILL.md': '---\nname: viet\ndescription: d\n---\nx',
      '.aidev/roles.yaml': 'schema: aidev/roles@1\nroles:\n  docs:\n    base: assistant\n    label: Docs\n',
    });
    const dir = kit({
      'du.yaml': flow('du', 'skills: [viet, "repo:viet"], prompt_file: goi.md', 'docs'), 'goi.md': '/soat đi',
      'thieu.yaml': `${HEAD('thieu')}${step('skills: [viet, khac], agent: la/x, prompt: /mat')}  - { id: t, uses: check, with: { checks: [lint] } }\n`,
    });
    const r = await e.check(dir);
    expect(brief(r)).toEqual([
      ['du.yaml', 'du', [], [], []],
      ['thieu.yaml', 'thieu', [], expect.arrayContaining(['unknown_provider', 'unknown_command', 'unknown_skill'].map((c) => [7, 'error', c])), []],
    ]);
    expect(r.items[1]?.needs.map((n) => n.code).sort()).toEqual(['checks_missing', 'unknown_command', 'unknown_provider', 'unknown_skill']);
    expect((await e.load(dir, [['thieu.yaml', 'thieu']])).imported).toHaveLength(1);
  });

  it('F05 R11, R14: chưa chọn project thì lệnh, skill, provider chỉ là cảnh báo', async () => {
    const e = await boot();
    const r = await e.check(kit({ 'a.yaml': flow('a1', 'agent: la/x, prompt: /mat') }));
    expect(r.items[0]?.needs.map((n) => [n.severity, n.code]).sort()).toEqual([['warning', 'agent_needs_project'], ['warning', 'plugin_needs_project'], ['warning', 'unknown_provider']]);
  });

  it('F05 R14: file hỏng, thiếu prompt, prompt không phải UTF-8 hay quá lớn, prompt trỏ tới file YAML → lỗi của đúng dòng đó', async () => {
    const e = await boot();
    const dir = kit({
      'cu-phap.yml': 'id: [', 'latin.yaml': Buffer.from([0x69, 0xff]), 'thieu.yaml': flow('thieu', 'prompt_file: prompts/khong-co.md'), 'ra-ngoai.yaml': flow('ra-ngoai', 'prompt_file: ../bi-mat.md'),
      'nhi-phan.yaml': flow('nhi-phan', 'prompt_file: p.bin'), 'p.bin': Buffer.from([0xff, 0xfe]), 'to.yaml': flow('to-qua', 'prompt_file: to.md'), 'to.md': 'x'.repeat(65 * 1024),
      'yaml.yaml': flow('yaml-1', 'prompt_file: thieu.yaml'), 'khac.yaml': 'version: 3\n', 'khong-id.yaml': flow('Sai Tên', 'prompt: x'),
    });
    const r = await e.check(dir);
    const codes = Object.fromEntries(r.items.map((i) => [i.path, [i.id, i.issues[0]?.code]]));
    expect(codes).toMatchObject({
      'cu-phap.yml': [null, 'yaml_syntax'], 'latin.yaml': [null, 'file_unreadable'], 'thieu.yaml': ['thieu', 'prompt_not_found'], 'nhi-phan.yaml': ['nhi-phan', 'prompt_not_found'],
      'to.yaml': ['to-qua', 'prompt_too_large'], 'yaml.yaml': ['yaml-1', 'prompt_is_workflow_file'],
    });
    expect(r.items.every((i) => i.issues.some((x) => x.severity === 'error'))).toBe(true);
    expect([codes['khac.yaml']?.[0], codes['khong-id.yaml']?.[0]]).toEqual([null, null]);
    const got = await e.load(dir, r.items.map((i, n) => [i.path, i.id ?? `moi-${n}`]));
    expect([got.imported, new Set(got.skipped.map((s) => s.reason)), e.files()]).toEqual([[], new Set(['invalid']), []]);
  });

  it('F05 R14: thư mục con, tên file không dùng được, quá 500 file, số workflow đang có', async () => {
    const e = await boot();
    const many = Object.fromEntries(Array.from({ length: 501 }, (_, i) => [`z${i}.yaml`, 'x']));
    const r = await e.check(kit({ ...many, 'bo/b.yaml': flow('b1'), 'bo/prompts/a.md': 'của bộ b', '.git/x.yaml': 'x', 'node_modules/y.yaml': 'x', 'con.yaml': 'x' }));
    expect([r.items.length, r.left, r.items[0]?.path, r.items[0]?.issues]).toEqual([500, 3, 'bo/b.yaml', []]);
    put(e.mine, { 'co.yaml': flow('co', 'prompt: x'), 'hong.yml': '[', 'ghi-chu.md': 'x' });
    expect((await e.check(kit({}))).existing).toBe(2);
  });

  it('F05 R14: không có thư mục, đường dẫn không đầy đủ → unsupported / kit_unreadable', async () => {
    const e = await boot();
    for (const dir of [path.join(tempHome(), 'mat'), 'kit', '//may/chia-se']) expect((await e.send('query', 'workflow.kitCheck', { dir })).error, dir).toMatchObject({ code: 'unsupported', reason: 'kit_unreadable' });
  });
});

describe('workflow.kitImport', () => {
  it('AC-05-27: trùng id trong kit và trùng workflow có sẵn; đổi tên thì chép được, đường dẫn prompt đúng, chú thích giữ nguyên', async () => {
    const e = await boot();
    const dir = kit({ 'a.yaml': flow('doi'), 'b.yaml': flow('doi', 'prompt_file: "prompts/bo/b.md"'), 'c.yaml': flow('implement', "prompt_file: 'prompts/a.md'"), 'prompts/a.md': 'A', 'prompts/bo/b.md': 'B' });
    expect((await e.check(dir)).items.map((i) => i.clashes)).toEqual([['kit'], ['kit'], ['built_in']]);
    expect((await e.load(dir, [['c.yaml', 'implement']])).skipped).toEqual([{ path: 'c.yaml', id: 'implement', reason: 'built_in' }]);
    expect((await e.load(dir, [['a.yaml', 'doi'], ['b.yaml', 'doi-2'], ['c.yaml', 'true']])).skipped).toEqual([]);
    expect(e.files()).toEqual(['doi-2.yaml', 'doi.yaml', 'prompts/a.md', 'prompts/doi-2/b.md', 'prompts/true/a.md', 'true.yaml']);
    expect(e.read('doi-2.yaml')).toBe(flow('doi', 'prompt_file: prompts/doi-2/b.md').replace('id: doi #', 'id: doi-2 #'));
    expect(e.read('true.yaml')).toContain('id: "true" # tên');
    expect([e.read('prompts/doi-2/b.md'), e.read('prompts/true/a.md')]).toEqual(['B', 'A']);
    const list = await e.ok<{ items: { id: string; source: string; overridden: boolean }[] }>('query', 'workflow.list', {});
    expect(list.items.filter((i) => i.id === 'implement')).toEqual([expect.objectContaining({ source: 'built-in', overridden: false })]);
  });

  it('AC-05-27: đổi tên khi đường dẫn viết bằng neo, bằng khối chữ, hay cùng file ở hai bước; đường dẫn có ký tự lạ', async () => {
    const e = await boot();
    const steps = (a: string, b: string) => `steps:\n  - id: s\n    uses: agent\n    with:\n      role: reviewer\n      profile: read-only\n      prompt_file: ${a}\n  - id: t\n    uses: agent\n    with:\n      role: reviewer\n      profile: read-only\n      prompt_file: ${b}\n`;
    const head = (id: string) => HEAD(id).replace('steps:\n', '');
    const dir = kit({
      'neo.yaml': head('neo') + steps('&p a.md', '*p'), 'khoi.yaml': head('khoi') + steps('>-\n        a.md', 'P/A.md'), 'la.yaml': HEAD('la') + step(`prompt_file: "P/tên, 'lạ'.md"`), 'a.md': 'A', 'P/A.md': 'hoa', "P/tên, 'lạ'.md": 'lạ',
    });
    expect((await e.load(dir, [['neo.yaml', 'neo-2'], ['khoi.yaml', 'khoi-2'], ['la.yaml', 'la-2']])).skipped).toEqual([]);
    expect(e.read('neo-2.yaml')).toBe(head('neo').replace('id: neo', 'id: neo-2') + steps('&p prompts/neo-2/a.md', '*p'));
    expect(e.files()).toEqual(['khoi-2.yaml', 'la-2.yaml', 'neo-2.yaml', 'prompts/khoi-2/P/A.md', 'prompts/khoi-2/a.md', "prompts/la-2/tên, 'lạ'.md", 'prompts/neo-2/a.md']);
  });

  it('AC-05-27: prompt giống hệt thì dùng chung; khác nội dung thì bỏ qua, đổi tên thì chép được; không ghi đè file nào', async () => {
    const e = await boot();
    const dir = kit({ 'x.yaml': flow('x1'), 'y.yaml': flow('y1'), 'prompts/a.md': 'chung\r\n' });
    expect((await e.load(dir, [['x.yaml', 'x1'], ['y.yaml', 'y1']])).imported).toHaveLength(2);
    expect(e.files()).toEqual(['prompts/a.md', 'x1.yaml', 'y1.yaml']);
    const other = kit({ 'z.yaml': flow('z1'), 'x.yml': flow('x1', 'prompt: khác'), 'prompts/a.md': 'chung\n' });
    expect((await e.check(other)).items.map((i) => i.clashes)).toEqual([['user'], ['prompt']]);
    expect((await e.load(other, [['x.yml', 'x1'], ['z.yaml', 'z1']])).skipped.map((s) => s.reason)).toEqual(['user', 'prompt']);
    put(e.mine, { 'prompts/z2/cu.md': 'cũ' });
    expect((await e.load(other, [['z.yaml', 'z2']])).imported).toHaveLength(1);
    expect([e.read('prompts/a.md'), e.read('prompts/z2-2/a.md'), e.read('prompts/z2/cu.md'), e.read('x1.yaml')]).toEqual(['chung\r\n', 'chung\n', 'cũ', flow('x1')]);
  });

  it('F05 R14: hai thư mục trong kit có prompt cùng tên khác nội dung → báo trùng; tên file của người dùng trùng `id` cũng tính là trùng', async () => {
    const e = await boot();
    put(e.mine, { 'HONG.yml': '[' });
    const dir = kit({ 'a/x.yaml': flow('x1'), 'a/prompts/a.md': '1', 'b/y.yaml': flow('y1'), 'b/prompts/a.md': '2', 'hong.yaml': flow('hong', 'prompt: x') });
    expect((await e.check(dir)).items.map((i) => i.clashes)).toEqual([['prompt'], ['prompt'], ['user']]);
    expect(await e.load(dir, [['a/x.yaml', 'x1'], ['b/y.yaml', 'y1']])).toEqual({ imported: [{ path: 'a/x.yaml', id: 'x1' }], skipped: [{ path: 'b/y.yaml', id: 'y1', reason: 'prompt' }] });
  });

  it('AC-05-27: `id` đã có trong một file mang tên khác, kể cả file sai luật → trùng; `id` được chỗ khác trong file dùng lại → không đổi tên được', async () => {
    const e = await boot();
    put(e.mine, { 'ten-khac.yaml': flow('x1', 'prompt: x'), 'sai.yaml': 'id: y1\n' });
    const dir = kit({ 'x.yaml': flow('x1', 'prompt: khác'), 'y.yaml': flow('y1', 'prompt: khác'), 'neo.yaml': flow('neo', 'prompt: x').replace('id: neo', 'id: &n neo').replace('title: neo', 'title: *n') });
    expect((await e.check(dir)).items.map((i) => [i.id, i.clashes])).toEqual([['neo', []], ['x1', ['user']], ['y1', ['user']]]);
    expect((await e.load(dir, [['x.yaml', 'x1'], ['y.yaml', 'y1'], ['neo.yaml', 'neo-2']])).skipped.map((s) => s.reason)).toEqual(['user', 'user', 'invalid']);
    expect(e.files()).toEqual(['sai.yaml', 'ten-khac.yaml']);
  });

  it('AC-05-28: thêm file, sửa workflow, sửa prompt giữa lúc kiểm và lúc chép → conflict / kit_changed, không chép gì', async () => {
    const e = await boot();
    const start = { 'a.yaml': flow('a1'), 'prompts/a.md': 'xem' };
    const edits: Record<string, string>[] = [{ 'them.yaml': 'x' }, { 'a.yaml': `${flow('a1')}\n` }, { 'prompts/a.md': 'khác' }];
    for (const edit of edits) {
      const dir = kit(start);
      const { hash } = await e.check(dir);
      put(dir, edit);
      expect((await e.send('command', 'workflow.kitImport', { dir, hash, items: [{ path: 'a.yaml', id: 'a1' }] })).error, JSON.stringify(edit)).toMatchObject({ code: 'conflict', reason: 'kit_changed' });
    }
    expect(e.files()).toEqual([]);
  });

  it('AC-05-26, INV-21: vừa nhập thì cái nào cũng phải xác nhận; xác nhận một cái chỉ mở cái đó', async () => {
    const e = await boot();
    const dir = kit({ 'a.yaml': flow('a1'), 'b.yaml': flow('b1'), 'prompts/a.md': 'xem' });
    await e.load(dir, [['a.yaml', 'a1'], ['b.yaml', 'b1']]);
    expect([(await e.create('a1')).error?.code, (await e.create('b1')).error?.code]).toEqual(['trust_required', 'trust_required']);
    const info = await e.ok<WorkflowTrustInfo>('query', 'workflow.trustInfo', { source: 'user', id: 'a1' });
    await e.ok('command', 'workflow.trust', { source: 'user', id: 'a1', configSha: info.configSha, files: workflowTrustFiles(info) });
    expect([(await e.create('a1')).ok, (await e.create('b1')).error?.code]).toEqual([true, 'trust_required']);
  });

  it('F05 R14: một dòng không ghi được đĩa → write_failed, các dòng khác vẫn chép', async () => {
    const e = await boot();
    // `prompts/x` là file nên không tạo được thư mục con ở đó.
    put(e.mine, { 'prompts/x': 'file' });
    const dir = kit({ 'a.yaml': flow('a1', 'prompt_file: prompts/x/a.md'), 'b.yaml': flow('b1', 'prompt: x'), 'prompts/x/a.md': 'xem' });
    expect((await e.check(dir)).items[0]?.clashes).toEqual(['prompt']);
    const r = await e.load(dir, [['a.yaml', 'a1'], ['b.yaml', 'b1']]);
    expect([r.imported.map((i) => i.id), r.skipped.map((s) => s.reason), e.files(), e.errors.length]).toEqual([['b1'], ['write_failed'], ['b1.yaml', 'prompts/x'], 1]);
  });
});

describe('kit đặt trong `.aidev/workflows/` của project', () => {
  it('AC-05-29, INV-21: chưa commit, hay ở branch khác thì không thấy; ở branch base và đã Fetch thì thấy đủ; tin cậy từng cái mới tạo được session', async () => {
    const e = await bootProject({});
    const inDir = { [`${DIR}soat.yaml`]: flow('soat').replaceAll('role: reviewer', 'role: planner'), [`${DIR}don.yaml`]: flow('don').replaceAll('role: reviewer', 'role: planner'), [`${DIR}prompts/a.md`]: 'xem' };
    const seen = async () => (await e.ok<ApiOutput<'workflow.list'>>('query', 'workflow.list', { projectId: e.projectId })).items.filter((w) => w.source === 'project').map((w) => w.id).sort();
    const fetched = async () => (await e.ok('command', 'project.fetch', { projectId: e.projectId }), seen());

    write(e.repo, inDir);
    expect(await seen()).toEqual([]);
    gitIn(e.repo, 'checkout', '-q', '-b', 'thu-kit');
    commit(e.repo, inDir);
    gitIn(e.repo, 'push', '-q', 'origin', 'thu-kit');
    expect(await fetched()).toEqual([]);

    e.push(inDir);
    expect(await seen()).toEqual([]);
    expect(await fetched()).toEqual(['don', 'soat']);
    for (const id of ['soat', 'don']) expect((await e.blocked(id))?.code, id).toBe('trust_required');
    await e.trust('soat');
    expect((await e.blocked('don'))?.code).toBe('trust_required');
    expect(e.snapshot(await e.create('soat'))).toMatchObject({ source: 'project', title: 'soat' });
  }, 60_000);
});
