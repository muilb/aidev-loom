// T-15-15 (F15 R13, R50, R51 phần truy xuất; AC-15-31): command `memory.eval.run` qua router của engine, kho memory và dataset thật trên
// git, DB thật với migration thật. Chỉ số so với kết quả `memory.tryRetrieve` của từng dòng, đếm riêng trong test. Không ra mạng.
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { type ApiOutput, type AuditKeyring, ENGINE_COMMANDS, ENGINE_QUERIES, type MemoryEvalRow } from '@aidev/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { defaultEngineGit, type Engine, startEngine } from '../src/index.ts';
import { tempHome } from './helpers.ts';

const RING: AuditKeyring = { activeKeyId: 'k1', keys: [{ id: 'k1', keyHex: randomBytes(32).toString('hex') }] };
const MEM = '.aidev/memory/';
const EVALS = '.aidev/evals/memory/';

const md = (id: string, o: { type?: string; title?: string; summary?: string; paths?: string[]; tags?: string[]; body?: string } = {}): string =>
  ['---', `id: ${id}`, `title: ${JSON.stringify(o.title ?? `T ${id}`)}`, `summary: ${JSON.stringify(o.summary ?? 's')}`, `type: ${o.type ?? 'pitfall'}`, `paths: ${JSON.stringify(o.paths ?? [])}`,
    `tags: ${JSON.stringify(o.tags ?? [])}`, 'status: active', 'supersedes: []', 'sources: [{ pr: 1 }]', '---', o.body ?? '', ''].join('\n');

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', '-c', 'maintenance.auto=false', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

function write(root: string, files: Record<string, string>): void {
  for (const [f, body] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true });
    fs.writeFileSync(path.join(root, f), body);
  }
}

const KHO = {
  [`${MEM}auth-moc.md`]: md('auth-moc', { type: 'moc', title: 'Auth', summary: 'Mục lục auth', paths: ['src/auth/**'], body: '[[auth-token]]' }),
  [`${MEM}auth-token.md`]: md('auth-token', { title: 'Refresh token đi qua TokenService', summary: 'Không gọi refresh trực tiếp', paths: ['src/auth/**'], tags: ['auth'] }),
  [`${MEM}ui-theme.md`]: md('ui-theme', { type: 'convention', title: 'Màu lấy từ theme', summary: 'Không viết mã màu trong component', paths: ['src/ui/**'], tags: ['ui'] }),
  [`${MEM}cu-auth.md`]: md('cu-auth', { title: 'Token cũ lưu trong cookie', summary: 'Cách cũ của refresh token', paths: ['src/auth/**'] }),
  [`${MEM}deploy.md`]: md('deploy', { type: 'howto', title: 'Deploy bằng script', summary: 'Chạy script deploy' }),
};

/** 20 dòng (AC-15-31): yêu cầu chạm auth, ui hoặc không chạm gì; nhãn `expected` / `stale` theo chủ đề. */
const ROWS: MemoryEvalRow[] = Array.from({ length: 20 }, (_, i): MemoryEvalRow => {
  if (i % 3 === 0) return { request: `Sửa lỗi refresh token lần ${i}`, files: ['src/auth/token.ts'], expected: ['auth-token'], stale: ['cu-auth'] };
  if (i % 3 === 1) return { request: `Đổi màu nút ${i}`, files: ['src/ui/theme.ts'], expected: ['ui-theme'], findings: ['Màu viết cứng trong component'] };
  return { request: `Viết tài liệu ${i}`, files: [], expected: [], note: 'không cần memory' };
});
const jsonl = (rows: readonly MemoryEvalRow[]) => `${rows.map((r) => JSON.stringify(r)).join('\n')}\n`;

const engines: Engine[] = [];
afterEach(() => {
  engines.splice(0).forEach((e) => e.close());
  vi.unstubAllGlobals();
});

type Reply = { ok: boolean; output?: unknown; error?: { code: string; reason?: string; message: string } };
type EvalOut = ApiOutput<'memory.eval.run'>;

async function boot(files: Record<string, string>) {
  const root = path.join(tempHome('aidev eval '), 'dự án');
  fs.mkdirSync(root);
  git(root, 'init', '-q', '-b', 'main');
  write(root, { 'src/auth/token.ts': '1\n', 'src/ui/theme.ts': '1\n', ...files });
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', 'c');
  const onError = () => {};
  const engine = startEngine({ aidevHome: tempHome(), keyring: RING, dbFile: ':memory:', git: defaultEngineGit(tempHome(), onError), workflowsDir: null, onError });
  engines.push(engine);
  let seq = 0;
  const send = async (kind: 'query' | 'command', name: string, input: unknown) => (await engine.dispatch({ apiVersion: 1, id: `c${seq++}`, kind, name, input } as never)) as Reply;
  const projectId = ((await send('command', 'project.register', { path: root })).output as { project: { id: string } }).project.id;
  const run = async (input: Record<string, unknown>): Promise<EvalOut> => {
    const r = await send('command', 'memory.eval.run', { projectId, ...input });
    if (!r.ok) throw new Error(JSON.stringify(r.error));
    return ENGINE_COMMANDS['memory.eval.run'].output.parse(r.output);
  };
  const refused = async (input: Record<string, unknown>) => (await send('command', 'memory.eval.run', { projectId, ...input })).error;
  const tryRetrieve = async (input: Record<string, unknown>) =>
    ENGINE_QUERIES['memory.tryRetrieve'].output.parse((await send('query', 'memory.tryRetrieve', { projectId, ...input })).output);
  const saved = () => engine.services.db.prepare('SELECT * FROM memory_eval_runs ORDER BY created_at').all<Record<string, string | number>>();
  return { root, projectId, run, refused, tryRetrieve, saved };
}

type Booted = Awaited<ReturnType<typeof boot>>;

/** Chỉ số tính riêng từ `memory.tryRetrieve` của từng dòng (micro, như R51 ở plan F15). */
async function expectedMetrics(e: Booted, rows: readonly MemoryEvalRow[], strategies: string[], level?: string) {
  const sums = new Map<string, { hit: number; exp: number; sel: number; sh: number; st: number; tok: number; level: string }>();
  for (const r of rows) {
    const out = await e.tryRetrieve({ request: [r.request, ...(r.findings ?? [])].join('\n'), files: r.files, strategies, ...(level ? { level } : {}) });
    for (const s of out.results) {
      const chosen = s.items.filter((i) => !i.cut).map((i) => i.unitId);
      const t = sums.get(s.strategy) ?? { hit: 0, exp: 0, sel: 0, sh: 0, st: 0, tok: 0, level: out.level };
      t.hit += chosen.filter((id) => r.expected.includes(id)).length;
      t.exp += r.expected.length;
      t.sel += chosen.length;
      t.sh += chosen.filter((id) => r.stale?.includes(id)).length;
      t.st += r.stale?.length ?? 0;
      t.tok += s.tokensEst;
      sums.set(s.strategy, t);
    }
  }
  const r4 = (v: number) => Math.round(v * 10_000) / 10_000;
  return [...sums].map(([strategy, t]) => ({
    strategy, level: t.level, rows: rows.length,
    recall: r4(t.exp === 0 ? 1 : t.hit / t.exp), precision: r4(t.sel === 0 ? 0 : t.hit / t.sel), staleRate: r4(t.st === 0 ? 0 : t.sh / t.st), tokensEst: r4(t.tok / rows.length),
  }));
}

describe('engine-host: memory.eval.run (T-15-15)', () => {
  it('AC-15-31: dataset 20 dòng, score@1 + navigate@1 → recall / precision / stale / token cho từng chiến lược, ghi memory_eval_runs; không gọi mạng', async () => {
    const net = vi.fn(() => Promise.reject(new Error('không được ra mạng')));
    vi.stubGlobal('fetch', net);
    const e = await boot({ ...KHO, [`${EVALS}a.jsonl`]: jsonl(ROWS) });
    const out = await e.run({ strategies: ['score@1', 'navigate@1'] });
    expect(out.rows).toBe(20);
    expect(out.metrics.map((m) => [m.strategy, m.level, m.rows])).toEqual([['score@1', 'standard', 20], ['navigate@1', 'standard', 20]]);
    expect(out.metrics).toEqual(await expectedMetrics(e, ROWS, ['score@1', 'navigate@1']));
    // Kho này đủ để score@1 tìm thấy mục đúng: số không tầm thường.
    const score = out.metrics[0];
    expect(score?.recall).toBeGreaterThan(0);
    expect(score?.tokensEst).toBeGreaterThan(0);
    expect(e.saved()).toEqual([{
      id: out.runId, project_id: e.projectId, strategies_json: '["score@1","navigate@1"]', dataset_hash: out.datasetHash, metrics_json: JSON.stringify(out.metrics), created_at: expect.any(Number),
    }]);
    expect(net).not.toHaveBeenCalled();
  });

  it('F15 R51: --level → một dòng chỉ số cho mỗi chiến lược × mức; chiến lược trùng chỉ chạy một lần; cùng dataset → cùng mã băm', async () => {
    const e = await boot({ ...KHO, [`${EVALS}a.jsonl`]: jsonl(ROWS.slice(0, 6)) });
    const out = await e.run({ strategies: ['score@1', 'score@1'], levels: ['lean', 'deep'] });
    expect(out.metrics.map((m) => [m.strategy, m.level])).toEqual([['score@1', 'lean'], ['score@1', 'deep']]);
    expect(out.metrics[0]).toEqual((await expectedMetrics(e, ROWS.slice(0, 6), ['score@1'], 'lean'))[0]);
    expect(out.metrics[1]).toEqual((await expectedMetrics(e, ROWS.slice(0, 6), ['score@1'], 'deep'))[0]);
    const again = await e.run({ strategies: ['navigate@1'] });
    expect(again.datasetHash).toBe(out.datasetHash);
    expect(e.saved().map((r) => r['strategies_json'])).toEqual(['["score@1"]', '["navigate@1"]']);
  });

  it('F15 R51: mục bị cắt vì hết trần không tính là đã chọn (đúng những mục vào khối)', async () => {
    // Trần mức `lean` = 2 % của 200 000 token. Mỗi mục là một file và một object git phải ghi, chậm trên máy Windows bận, nên mỗi dòng của
    // khối được làm dài hết cỡ (mã mục, tóm tắt chữ Nhật): khoảng 30 mục là chạm trần. Giữ N chỉ lớn hơn vừa đủ.
    const N = 40;
    const ids = Array.from({ length: N }, (_, i) => `auth-${i}-`.padEnd(60, 'refresh-token-'));
    const summary = 'refresh token '.padEnd(200, '認証情報の更新');
    const many = Object.fromEntries(ids.map((id, i) => [`${MEM}${id}.md`, md(id, { title: `Refresh token ${i}`, summary, paths: ['src/auth/**'], tags: ['auth'] })]));
    const rows: MemoryEvalRow[] = [{ request: 'Sửa lỗi refresh token', files: ['src/auth/token.ts'], expected: ids }];
    const e = await boot({ ...many, [`${EVALS}a.jsonl`]: jsonl(rows) });
    const items = (await e.tryRetrieve({ request: rows[0]?.request, files: rows[0]?.files, strategies: ['score@1'], level: 'lean' })).results[0]?.items ?? [];
    expect(items.some((i) => i.cut) && items.some((i) => !i.cut)).toBe(true);
    const [m] = (await e.run({ strategies: ['score@1'], levels: ['lean'] })).metrics;
    expect(m).toEqual((await expectedMetrics(e, rows, ['score@1'], 'lean'))[0]);
    expect(m?.recall).toBe(Math.round((items.filter((i) => !i.cut).length / N) * 10_000) / 10_000);
  });

  it('F15 R50: dataset ở commit cấu hình + file chỉ có trên máy; file đã commit thắng bản sửa trên máy cùng tên', async () => {
    const e = await boot({ ...KHO, [`${EVALS}a.jsonl`]: jsonl(ROWS.slice(0, 2)) });
    write(e.root, { [`${EVALS}a.jsonl`]: jsonl(ROWS), [`${EVALS}local.jsonl`]: jsonl(ROWS.slice(0, 3)), [`${EVALS}ghi-chu.txt`]: 'x', [`${EVALS}sub/b.jsonl`]: jsonl(ROWS) });
    expect((await e.run({ strategies: ['score@1'] })).rows).toBe(5);
  });

  it('F15 R50: thư mục dataset trên máy là symlink ra ngoài repo → không đọc', async () => {
    const e = await boot(KHO);
    const outside = tempHome('aidev ngoai ');
    write(outside, { 'x.jsonl': jsonl(ROWS) });
    fs.mkdirSync(path.join(e.root, '.aidev/evals'), { recursive: true });
    fs.symlinkSync(outside, path.join(e.root, EVALS.slice(0, -1)), 'junction');
    expect(await e.refused({ strategies: ['score@1'] })).toMatchObject({ code: 'not_found', reason: 'dataset_not_found' });
  });

  it('F15 R50, R51: không có dataset → not_found; dòng sai → invalid_input kèm file, dòng; chiến lược lạ → invalid_input; lỗi thì không ghi gì', async () => {
    expect(await (await boot(KHO)).refused({ strategies: ['score@1'] })).toMatchObject({ code: 'not_found', reason: 'dataset_not_found' });
    const bad = await boot({ ...KHO, [`${EVALS}a.jsonl`]: `${JSON.stringify(ROWS[0])}\n{"request": "x"}\n` });
    const err = await bad.refused({ strategies: ['score@1'] });
    expect(err).toMatchObject({ code: 'invalid_input', reason: 'dataset_invalid' });
    expect(err?.message).toContain(`${EVALS}a.jsonl dòng 2`);
    const e = await boot({ ...KHO, [`${EVALS}a.jsonl`]: jsonl(ROWS.slice(0, 1)) });
    expect(await e.refused({ strategies: ['khong_co@1'] })).toMatchObject({ code: 'invalid_input', reason: 'strategy_unknown' });
    expect([bad.saved(), e.saved()]).toEqual([[], []]);
  });
});
