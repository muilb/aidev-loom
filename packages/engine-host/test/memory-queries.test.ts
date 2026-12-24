// T-15-16 (F15 R42–R44, R55, R57; INV-11, INV-12): query `memory.list / get / usage / tryRetrieve` qua router của engine, kho thật
// trên git, DB thật với migration thật. Kết quả nào cũng qua schema của contracts.
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { type ApiOutput, type AuditKeyring, type Db, ENGINE_QUERIES, type QueryName } from '@aidev/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { defaultEngineGit, type Engine, startEngine } from '../src/index.ts';
import { tempHome } from './helpers.ts';

const RING: AuditKeyring = { activeKeyId: 'k1', keys: [{ id: 'k1', keyHex: randomBytes(32).toString('hex') }] };
const DIR = '.aidev/memory/';
const DAY = 86_400_000;
const SECRET = `ghp_${'a1B2'.repeat(9)}`;
/** `id` hợp lệ theo R15 nhưng trông như khoá. */
const KEY_ID = ['sk', 'abcdefghijklmnop'].join('-');
const ulid = (n: number): string => `01ARZ3NDEKTSV4RRFFQ${String(n).padStart(7, '0')}`;

interface Entry { type?: string; title?: string; summary?: string; paths?: string[]; tags?: string[]; status?: string; supersedes?: string[]; sources?: string; body?: string }
const md = (id: string, o: Entry = {}): string => ['---', `id: ${id}`, `title: ${JSON.stringify(o.title ?? `T ${id}`)}`, `summary: ${JSON.stringify(o.summary ?? 's')}`, `type: ${o.type ?? 'pitfall'}`,
  `paths: ${JSON.stringify(o.paths ?? [])}`, `tags: ${JSON.stringify(o.tags ?? [])}`, `status: ${o.status ?? 'active'}`, `supersedes: ${JSON.stringify(o.supersedes ?? [])}`,
  `sources: ${o.sources ?? '[{ pr: 1 }]'}`, '---', o.body ?? '', ''].join('\n');

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

function commit(root: string, files: Record<string, string>): string {
  for (const [f, body] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true });
    fs.writeFileSync(path.join(root, f), body);
  }
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', 'c');
  return git(root, 'rev-parse', 'HEAD');
}

const engines: Engine[] = [];
afterEach(() => engines.splice(0).forEach((e) => e.close()));

type Out<N extends QueryName> = ApiOutput<N>;
type Reply = { ok: boolean; output?: unknown; error?: { code: string; reason?: string } };

async function boot(files: Record<string, string>) {
  const root = path.join(tempHome('aidev queries '), 'dự án');
  fs.mkdirSync(root);
  git(root, 'init', '-q', '-b', 'main');
  commit(root, { 'src/auth/token.ts': '1\n', 'src/ui/theme.ts': '1\n', ...files });
  const errors: string[] = [];
  const onError = (e: unknown) => void errors.push(e instanceof Error ? e.message : String(e));
  const engine = startEngine({ aidevHome: tempHome(), keyring: RING, dbFile: ':memory:', git: defaultEngineGit(tempHome(), onError), workflowsDir: null, onError });
  engines.push(engine);
  const db: Db = engine.services.db;
  let seq = 0;
  const send = async (kind: 'query' | 'command', name: string, input: unknown) => (await engine.dispatch({ apiVersion: 1, id: `c${seq++}`, kind, name, input } as never)) as Reply;
  const { output } = await send('command', 'project.register', { path: root });
  const projectId = (output as { project: { id: string } }).project.id;
  const ask = async <N extends QueryName>(name: N, input: Record<string, unknown> = {}): Promise<Out<N>> => {
    const r = await send('query', name, { projectId, ...input });
    if (!r.ok) throw new Error(JSON.stringify(r.error));
    return ENGINE_QUERIES[name].output.parse(r.output) as Out<N>;
  };
  const refused = async (name: string, input: Record<string, unknown> = {}) => (await send('query', name, { projectId, ...input })).error;
  const list = async (filter?: Record<string, unknown>) => (await ask('memory.list', filter ? { filter } : {})).items.map((i) => i.id);

  let n = 0;
  /** Session + một step run để gắn `memory_usage`. */
  const session = (project = projectId, state = 'running'): { id: string; run: string } => {
    const [id, run] = [ulid(++n), ulid(1000 + n)];
    db.prepare("INSERT OR IGNORE INTO workflow_snapshots (hash, workflow_json, created_at) VALUES ('h', ?, 0)").run(JSON.stringify({ workflow: { id: 'w', title: 'W', steps: [{ id: 'code', uses: 'agent' }] } }));
    db.prepare("INSERT INTO sessions (id, seq, project_id, workflow_snapshot, title, request, params_json, state, created_at, updated_at) VALUES (?, ?, ?, 'h', ?, ?, '{}', ?, 0, 0)")
      .run(id, 100 + n, project, `Sửa ${SECRET}`, `khoá ${SECRET}`, state);
    db.prepare("INSERT INTO step_runs (id, session_id, step_id, attempt, iteration, state) VALUES (?, ?, 'code', 1, 1, 'passed')").run(run, id);
    return { id, run };
  };
  const use = (run: string, unitId: string, o: { kind?: string; mode?: string | null; reason?: string | null; tokens?: number; ago?: number; scope?: string } = {}) =>
    db.prepare("INSERT INTO memory_usage (id, step_run_id, scope, tier, unit_id, kind, strategy, mode, level, reason, tokens_est, created_at) VALUES (?, ?, ?, 'semantic', ?, ?, 'score@1', ?, 'summary', ?, ?, ?)")
      .run(ulid(5000 + ++n), run, o.scope ?? 'team', unitId, o.kind ?? 'injected', o.mode === undefined ? 'active' : o.mode, o.reason === undefined ? 'engine' : o.reason, o.tokens ?? 10, Date.now() - (o.ago ?? 0) * DAY);
  const personal = (id: string, title: string, project: string | null = projectId, body = '') =>
    db.prepare('INSERT INTO personal_memory (id, project_id, title, summary, body, tags_json, paths_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, 0, 0)').run(id, project, title, 'riêng', body, '["auth"]', '["src/auth/**"]');
  return { root, db, projectId, send, ask, refused, list, session, use, personal, errors };
}

const KHO = {
  [`${DIR}auth-moc.md`]: md('auth-moc', { type: 'moc', title: 'Auth', summary: 'Mục lục auth', paths: ['src/auth/**'], body: '[[auth-token]]' }),
  [`${DIR}auth-token.md`]: md('auth-token', { title: 'Refresh token đi qua TokenService', summary: 'Không gọi refresh trực tiếp', paths: ['src/auth/**'], tags: ['Auth'], body: 'Khoá dùng chung' }),
  [`${DIR}cu-a.md`]: md('cu-a', { status: 'superseded', type: 'decision' }),
  [`${DIR}ja-muc.md`]: md('ja-muc', { title: '認証エラーの形式', summary: 'エラーは code と message を返す', type: 'convention', tags: ['auth'] }),
  [`${DIR}mat-file.md`]: md('mat-file', { title: 'Old module', summary: 'plain english', paths: ['src/khong-con/*.ts'] }),
  [`${DIR}trung-a.md`]: md('trung-a', { title: 'Giống nhau', type: 'howto' }),
  [`${DIR}trung-b.md`]: md('trung-b', { title: 'Giống nhau', type: 'howto' }),
  [`${DIR}xau.md`]: md('xau', { sources: '[]' }),
};
const TEAM = ['auth-moc', 'auth-token', 'cu-a', 'ja-muc', 'mat-file', 'trung-a', 'trung-b'];
const [P1, P2] = [`ca-nhan:${ulid(1)}`, `ca-nhan:${ulid(2)}`];

describe('engine-host: memory.list (T-15-16)', () => {
  it('AC-15-04 (engine), F15 R55: mục nhóm + cá nhân ở commit cấu hình; mục sai định dạng không có trong danh sách mà ở memory.lint; working tree không tính', async () => {
    const e = await boot(KHO);
    e.personal(ulid(1), 'Của project');
    e.personal(ulid(2), 'Mọi project', null);
    fs.writeFileSync(path.join(e.root, `${DIR}moi.md`), md('moi'));
    const { items, nextCursor } = await e.ask('memory.list');
    expect([items.map((i) => i.id), nextCursor]).toEqual([[...TEAM, P1, P2], null]);
    expect((await e.ask('memory.lint')).issues.filter((i) => i.severity === 'error').map((i) => [i.code, i.file])).toEqual([['invalid_format', `${DIR}xau.md`]]);
    expect(items[1]).toEqual({
      id: 'auth-token', scope: 'team', tier: 'semantic', kind: 'pitfall', title: 'Refresh token đi qua TokenService', summary: 'Không gọi refresh trực tiếp', tags: ['Auth'], status: 'active',
      needsVerify: null, path: `${DIR}auth-token.md`, injected30d: 0, read30d: 0,
    });
    expect(items.find((i) => i.id === 'mat-file')?.needsVerify).toContain('src/khong-con/*.ts');
    expect(items.at(-1)).toMatchObject({ scope: 'personal', kind: 'domain', path: null });
    expect((await e.ask('memory.get', { id: 'mat-file' })).unit.needsVerify?.reason).toContain('src/khong-con/*.ts');

    // Từng bộ lọc của R55.
    const cases: [Record<string, unknown>, string[]][] = [
      [{ scope: 'team' }, TEAM], [{ scope: 'personal' }, [P1, P2]], [{ scope: 'local' }, []], [{ scope: 'wiki' }, []],
      [{ type: 'howto' }, ['trung-a', 'trung-b']], [{ status: 'superseded' }, ['cu-a']], [{ tag: 'auth' }, ['auth-token', 'ja-muc', P1, P2]],
      [{ needsVerify: true }, ['mat-file']], [{ needsVerify: false, type: 'pitfall' }, ['auth-token']],
      [{ conflicting: true }, ['trung-a', 'trung-b']], [{ conflicting: false, type: 'howto' }, []],
      [{ orphan: true }, ['ja-muc', 'mat-file', 'trung-a', 'trung-b']], [{ orphan: false }, ['auth-moc', 'auth-token', 'cu-a', P1, P2]],
      [{ lang: 'ja' }, ['ja-muc']], [{ lang: 'en', type: 'pitfall' }, ['mat-file']], [{ lang: 'vi', scope: 'team' }, ['auth-moc', 'auth-token', 'trung-a', 'trung-b']],
      [{ text: 'tokenservice KHOA' }, ['auth-token']], [{ text: '認証' }, ['ja-muc']], [{ text: 'khong co tu nay' }, []],
      [{ path: 'src/auth/token.ts' }, ['auth-moc', 'auth-token', P1, P2]], [{ path: 'src/auth/' }, ['auth-moc', 'auth-token', P1, P2]], [{ path: 'src/ui/theme.ts' }, []],
      [{ path: 'src/**' }, ['auth-moc', 'auth-token', 'mat-file', P1, P2]], [{ path: 'src/auth/*.ts', scope: 'team' }, ['auth-moc', 'auth-token']],
      [{ tag: 'auth', scope: 'team', type: 'pitfall' }, ['auth-token']],
    ];
    for (const [filter, want] of cases) expect([filter, await e.list(filter)]).toEqual([filter, want]);
    expect(e.errors.filter((m) => !m.includes('lỗi định dạng'))).toEqual([]);
  }, 90_000);

  it('INV-11: đi hết các trang theo cursor, không sót không trùng, kể cả khi lọc; limit > 500 và cursor lạ bị từ chối', async () => {
    const e = await boot(Object.fromEntries(Array.from({ length: 230 }, (_, i) => [`${DIR}muc-${String(i).padStart(3, '0')}.md`, md(`muc-${String(i).padStart(3, '0')}`, { tags: i % 2 ? ['le'] : [], paths: i % 50 ? [] : ['mat/**'] })])));
    e.personal(ulid(1), 'cuối');
    const walk = async (limit: number, filter?: Record<string, unknown>) => {
      const seen: string[][] = [];
      let cursor: string | null = null;
      do {
        const r: Out<'memory.list'> = await e.ask('memory.list', { limit, ...(filter ? { filter } : {}), ...(cursor === null ? {} : { cursor }) });
        seen.push(r.items.map((i) => i.id));
        cursor = r.nextCursor;
      } while (cursor !== null && seen.length < 50);
      return seen;
    };
    const all = await walk(77);
    expect(all.map((p) => p.length)).toEqual([77, 77, 77]);
    expect([new Set(all.flat()).size, all.flat().at(-1)]).toEqual([231, P1]);
    expect((await walk(23, { tag: 'le' })).map((p) => p.length)).toEqual([23, 23, 23, 23, 23]);
    expect(await walk(2, { needsVerify: true })).toEqual([['muc-000', 'muc-050'], ['muc-100', 'muc-150'], ['muc-200']]);
    expect((await e.ask('memory.list')).items).toHaveLength(100);
    expect(await e.refused('memory.list', { limit: 501 })).toMatchObject({ code: 'invalid_input' });
    for (const name of ['memory.list', 'memory.usage']) expect(await e.refused(name, { cursor: 'khong-phai' })).toMatchObject({ code: 'invalid_input', reason: 'cursor' });
  }, 90_000);

  it('F15 R44, R55: số lần chèn / đọc 30 ngày chỉ của project này, không tính shadow và mục bị cắt; "có thể bỏ" = 90 ngày không ai dùng', async () => {
    const e = await boot(KHO);
    e.db.prepare('INSERT INTO projects (id, name, path, created_at) VALUES (?, ?, ?, 0)').run(ulid(99), 'khác', '/khac');
    const [a, b, other] = [e.session(), e.session(), e.session(ulid(99))];
    e.use(a.run, 'auth-token', { ago: 5 });
    e.use(b.run, 'auth-token', { ago: 2 });
    e.use(a.run, 'auth-token', { kind: 'read', mode: null, reason: null, ago: 1 });
    e.use(other.run, 'auth-token');
    e.use(a.run, 'auth-token', { scope: 'personal' });
    e.use(b.run, 'auth-moc', { mode: 'shadow' });
    e.use(b.run, 'trung-a', { reason: 'budget' });
    e.use(b.run, 'ja-muc', { ago: 31 });
    e.use(b.run, 'mat-file', { ago: 91 });
    const used = (await e.ask('memory.list')).items.filter((i) => i.injected30d + i.read30d > 0).map((i) => [i.id, i.injected30d, i.read30d]);
    expect(used).toEqual([['auth-token', 2, 1]]);
    expect(await e.list({ unused: true })).toEqual(['auth-moc', 'cu-a', 'mat-file', 'trung-a', 'trung-b']);
    expect(await e.list({ unused: false })).toEqual(['auth-token', 'ja-muc']);
    expect(await e.ask('memory.get', { id: 'auth-token' })).toMatchObject({ injected30d: 2, read30d: 1, lastSessionId: a.id });
    expect(await e.ask('memory.get', { id: 'mat-file' })).toMatchObject({ injected30d: 0, lastSessionId: b.id });
    expect(await e.ask('memory.get', { id: 'auth-moc' })).toMatchObject({ lastSessionId: null });

    const usage = await e.ask('memory.usage');
    expect(usage.items.map((i) => [i.unitId, i.scope, i.selected, i.shadowSelected, i.cutByBudget, i.read, i.lastAt === null])).toEqual([
      ['auth-moc', 'team', 0, 1, 0, 0, true], ['auth-token', 'team', 2, 0, 0, 1, false], ['trung-a', 'team', 0, 0, 1, 0, true], ['auth-token', 'personal', 1, 0, 0, 0, false],
    ]);
    expect(usage).toMatchObject({ totals: { injectTokensEst: 30, readTokensEst: 10, consolidateTokens: 0, decisionCalls: 0, decisionTokens: 0 }, nextCursor: null });
    expect((await e.ask('memory.usage', { range: '7d', entryId: 'auth-token' })).items.map((i) => i.scope)).toEqual(['team', 'personal']);
    expect((await e.ask('memory.usage', { range: '90d' })).items.map((i) => i.unitId)).toContain('ja-muc');
    const first = await e.ask('memory.usage', { limit: 3 });
    const rest = await e.ask('memory.usage', { limit: 3, cursor: first.nextCursor });
    expect([...first.items, ...rest.items, rest.nextCursor]).toEqual([...usage.items, null]);
  }, 90_000);

  it('F15 R47: `decisions` điểm memory.* của project vào decisionCalls / decisionTokens, điểm khác thì không', async () => {
    const e = await boot({});
    const s = e.session();
    for (const [i, point, ago] of [[1, 'memory.relevant', 0], [2, 'scope.drift', 0], [3, 'memory.same', 40]] as const) {
      e.db.prepare("INSERT INTO decisions (id, session_id, point, question_hash, question_json, source, input_tokens, output_tokens, created_at) VALUES (?, ?, ?, 'q', '{}', 'jev', 100, 5, ?)").run(ulid(9000 + i), s.id, point, Date.now() - ago * DAY);
    }
    expect((await e.ask('memory.usage')).totals).toMatchObject({ decisionCalls: 1, decisionTokens: 105 });
    expect((await e.ask('memory.usage', { range: '90d' })).totals).toMatchObject({ decisionCalls: 2, decisionTokens: 210 });
  }, 90_000);
});

describe('engine-host: memory.get, che secret, lỗi (T-15-16)', () => {
  it('AC-15-20 (màn Memory, engine), INV-12: mục nhóm, cá nhân, episode chứa khoá → mọi query trả bản đã che', async () => {
    const e = await boot({
      [`${DIR}lo-khoa.md`]: md('lo-khoa', { title: `Khoá ${SECRET}`, summary: `dùng ${SECRET} nhé`, tags: [SECRET, 'auth'], paths: ['src/auth/**', `src/${SECRET}/**`], sources: `[{ doc: "docs/${SECRET}.md" }, { session: "x ${SECRET}" }]`, body: `a\n${SECRET}\u200b\nb [[ban-be]]` }),
      [`${DIR}${SECRET}/ban-be.md`]: md('ban-be', { body: `[[lo-khoa]] [[${KEY_ID}]]` }),
      [`${DIR}${KEY_ID}.md`]: md(KEY_ID, { paths: ['src/auth/**'], tags: ['auth'] }),
    });
    e.personal(ulid(1), `Riêng ${SECRET}`, e.projectId, `token ${SECRET}`);
    const ended = e.session(e.projectId, 'succeeded');
    e.use(ended.run, 'lo-khoa');
    e.use(ended.run, KEY_ID);
    const out: Record<string, unknown> = {
      list: await e.ask('memory.list'), local: await e.ask('memory.list', { filter: { scope: 'local' } }), team: await e.ask('memory.get', { id: 'lo-khoa' }), friend: await e.ask('memory.get', { id: 'ban-be' }),
      personal: await e.ask('memory.get', { id: P1 }), episode: await e.ask('memory.get', { id: `episode:${ended.id}` }), usage: await e.ask('memory.usage'),
      retrieve: await e.ask('memory.tryRetrieve', { request: `sửa ${SECRET} khoá auth`, files: ['src/auth/token.ts'], level: 'deep' }), lint: await e.ask('memory.lint'),
    };
    for (const [name, r] of Object.entries(out)) expect([name, JSON.stringify(r).includes(SECRET), JSON.stringify(r).includes(KEY_ID)]).toEqual([name, false, false]);
    expect((out['list'] as Out<'memory.list'>).items.map((i) => i.id)).toEqual(['[REDACTED]', 'ban-be', 'lo-khoa', P1]);
    expect(out['team']).toMatchObject({ unit: { title: 'Khoá [REDACTED]', body: 'a\n[REDACTED]\nb [[ban-be]]', links: ['ban-be'], tags: ['[REDACTED]', 'auth'] }, backlinks: ['ban-be'], lastSessionId: ended.id });
    expect(out['personal']).toMatchObject({ unit: { scope: 'personal', body: 'token [REDACTED]' }, backlinks: [] });
    expect(out['episode']).toMatchObject({ unit: { scope: 'local', kind: 'episode' } });
    expect((out['local'] as Out<'memory.list'>).items.map((i) => i.id)).toEqual([`episode:${ended.id}`]);
    expect((out['retrieve'] as Out<'memory.tryRetrieve'>).results[0]?.block).toContain('[REDACTED]');
  }, 90_000);

  it('F15 R18: không có project / mục → not_found; mục sai định dạng không mở được; mất object git → lỗi, không trả danh sách rỗng', async () => {
    const e = await boot(KHO);
    for (const [name, input] of [['memory.list', {}], ['memory.get', { id: 'auth-moc' }], ['memory.usage', {}], ['memory.tryRetrieve', { request: 'x', files: [] }]] as const) {
      expect([name, await e.refused(name, { ...input, projectId: ulid(77) })]).toMatchObject([name, { code: 'not_found', reason: 'project_not_found' }]);
    }
    for (const id of ['khong-co', 'xau']) expect(await e.refused('memory.get', { id })).toMatchObject({ code: 'not_found', reason: 'memory_not_found' });
    const sha = commit(e.root, { [`${DIR}moi.md`]: md('moi') });
    const oid = git(e.root, 'rev-parse', `${sha}:${DIR}moi.md`);
    fs.rmSync(path.join(e.root, '.git/objects', oid.slice(0, 2), oid.slice(2)), { force: true });
    for (const [name, input] of [['memory.list', {}], ['memory.get', { id: 'auth-moc' }], ['memory.tryRetrieve', { request: 'x', files: [] }]] as const) {
      expect([name, await e.refused(name, input)]).toMatchObject([name, { code: 'internal', reason: 'memory_unreadable' }]);
    }
  }, 90_000);
});

describe('engine-host: memory.tryRetrieve (T-15-16)', () => {
  const ask = { request: 'Sửa lỗi refresh token auth', files: ['src/auth/token.ts'] };

  it('F15 R57: chiến lược của project cạnh nhau, điểm từng tín hiệu, khối sẽ chèn; không ghi memory_usage, không gọi Jev; mặc định theo .aidev/memory.yaml', async () => {
    const e = await boot({ ...KHO, [`${DIR}cu-token.md`]: md('cu-token', { status: 'deprecated', paths: ['src/auth/**'], tags: ['auth'] }) });
    const r = await e.ask('memory.tryRetrieve', ask);
    expect([r.level, r.capTokens, r.results.map((x) => [x.strategy, x.mode])]).toEqual(['standard', 10_000, [['score@1', 'active'], ['navigate@1', 'shadow']]]);
    const [score, navigate] = r.results;
    expect(score?.items.map((i) => [i.unitId, i.level, i.cut])).toEqual([['auth-token', 'summary', false], ['auth-moc', 'map', false]]);
    expect(score?.items[0]).toMatchObject({ title: 'Refresh token đi qua TokenService', signals: expect.arrayContaining([{ name: 'paths', value: 3 }, { name: 'tags', value: 1 }]) });
    expect(score?.block).toContain('- [auth-token] (pitfall) Không gọi refresh trực tiếp');
    expect(score?.tokensEst).toBeGreaterThan(0);
    expect(navigate?.items.map((i) => i.unitId).sort()).toEqual(['auth-moc', 'auth-token']);
    expect(e.db.prepare('SELECT (SELECT count(*) FROM memory_usage) + (SELECT count(*) FROM decisions) AS n').get()).toEqual({ n: 0 });

    // Mức và chiến lược hỏi rõ; `deep` có toàn văn.
    const deep = await e.ask('memory.tryRetrieve', { ...ask, level: 'deep', strategies: ['navigate@1', 'navigate@1'] });
    expect([deep.level, deep.capTokens, deep.results.map((x) => [x.strategy, x.mode])]).toEqual(['deep', 20_000, [['navigate@1', 'shadow']]]);
    expect(deep.results[0]?.block).toContain('Khoá dùng chung');
    expect(score?.block).not.toContain('Khoá dùng chung');
    expect(await e.ask('memory.tryRetrieve', { request: 'zzz', files: [] })).toMatchObject({ results: [{ items: [], tokensEst: 0, block: null }, { items: [], block: null }] });
    expect(await e.refused('memory.tryRetrieve', { ...ask, strategies: ['la@1'] })).toMatchObject({ code: 'invalid_input', reason: 'strategy_unknown' });

    commit(e.root, { '.aidev/memory.yaml': 'schema: aidev/memory@1\nlevel: lean\nretrieval: { active: navigate@1, shadow: [] }\n' });
    const own = await e.ask('memory.tryRetrieve', ask);
    expect([own.level, own.capTokens, own.results.map((x) => [x.strategy, x.mode])]).toEqual(['lean', 4000, [['navigate@1', 'active']]]);
    expect((await e.ask('memory.tryRetrieve', { ...ask, strategies: ['score@1'] })).results[0]?.mode).toBe('manual');
  }, 90_000);

  it('F15 R42, R46: mục cần xác minh bị trừ điểm và có nhãn trong khối; mục quá trần ghi `cut`', async () => {
    const many = Object.fromEntries(Array.from({ length: 90 }, (_, i) => [`${DIR}nhieu-${i}.md`, md(`nhieu-${i}`, { summary: `${'dài '.repeat(45)}${i}`, paths: ['src/auth/**'] })]));
    const e = await boot({ ...many, [`${DIR}mat-doc.md`]: md('mat-doc', { paths: ['src/auth/**'], tags: ['auth'], summary: 'refresh token', sources: '[{ doc: "docs/mat.md" }]' }) });
    const { results } = await e.ask('memory.tryRetrieve', { ...ask, level: 'lean', strategies: ['score@1'] });
    const cut = results[0]?.items.filter((i) => i.cut) ?? [];
    expect([results[0]?.items.length, cut.length > 0, cut.length < 90]).toEqual([91, true, true]);
    expect(results[0]?.tokensEst).toBeLessThanOrEqual(4000);
    expect(results[0]?.items.find((i) => i.unitId === 'mat-doc')?.signals).toContainEqual({ name: 'needs_verify', value: -2 });
    const all = await e.ask('memory.tryRetrieve', { ...ask, level: 'deep', strategies: ['score@1'] });
    expect(all.results[0]?.block).toContain('- [mat-doc] (pitfall, cần xác minh)');
  }, 90_000);
});
