// `MemoryService.select` (F15 R22, R27, R29, R31, R54; T-15-10) trên DB thật với migration thật: snapshot, index (T-15-05),
// `score@1` / `navigate@1`, `Packer`, `memory_usage`. Nguồn giả (không git). Package `service-memory` không import được
// adapter store nên test nằm ở engine-host.
import { openStore } from '@aidev/adapter-store';
import { MemoryUsageRecordSchema, type Db, type MemorySelectRequest, type MemorySource, type MemoryUnit, type ModelInfo } from '@aidev/contracts';
import { createMemoryGateway, type MemoryBlockStore, requestFiles, type StoredBlock } from '@aidev/service-memory';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMemoryIndexes, estimateMemoryTokens, type VerifyMarker } from '@aidev/service-memory-retrieval';
import { defaultEngineGit } from '../src/index.ts';
import { attachMemory, fileBlockStore } from '../src/memory-tree.ts';
import { UNSUPPORTED_STEP_GATEWAYS } from '../src/step-gateways.ts';
import { tempHome } from './helpers.ts';

const closers: (() => void)[] = [];
afterEach(() => closers.splice(0).forEach((c) => c()));

const CONFIG_SHA = 'c'.repeat(40);
const WORKFLOW = { workflow: { id: 'implement', title: 'Implement', steps: [{ id: 'code', uses: 'agent' }] } };
const unit = (s: Partial<MemoryUnit> & { id: string }): MemoryUnit => ({
  tier: 'semantic', scope: 'team', kind: 'pitfall', title: s.id, summary: `tóm tắt ${s.id}`, body: `thân ${s.id}`, paths: [], tags: [], links: [], status: 'active',
  provenance: { source: 'team', version: 't1' }, ...s,
});
const TEAM = [
  unit({ id: 'auth-moc', kind: 'moc', summary: 'Auth: token, session', paths: ['src/auth/**'], links: ['auth-token-refresh', 'auth-login'] }),
  unit({ id: 'auth-token-refresh', summary: 'Không gọi /oauth/refresh trực tiếp', paths: ['src/auth/**'], tags: ['refresh'] }),
  unit({ id: 'auth-login', summary: 'Đăng nhập qua LoginService', paths: ['src/auth/login.ts'], tags: ['login'] }),
  unit({ id: 'ui-theme', summary: 'Màu lấy từ token thiết kế', paths: ['apps/ui/**'] }),
];

function source(id: string, version: string, units: MemoryUnit[] = []): MemorySource {
  return { id, tier: 'semantic', version: vi.fn(async () => version), load: vi.fn(async () => units.map((u) => ({ ...u, provenance: { ...u.provenance, source: id, version } }))) };
}

const MODEL: ModelInfo = { id: 'fake-large', family: 'fake', capabilities: { structuredOutput: true, effort: [], contextTokens: 200_000 }, costTier: 'mid' };
const req = (o: Partial<MemorySelectRequest> = {}): MemorySelectRequest => ({ stepRunId: 'x', stepId: 'code', role: 'implementer', profile: 'workspace-write' as MemorySelectRequest['profile'], model: MODEL, config: undefined, ...o });

interface SessionSeed { config?: unknown; versions?: unknown; project?: string | null; title?: string; request?: string; files?: string[]; findings?: { message: string; state: string }[] }

function setup(team: MemoryUnit[] = TEAM, o: { shadowClock?: () => number; failWrite?: boolean; verify?: VerifyMarker } = {}) {
  const db: Db = openStore(':memory:');
  closers.push(() => db.close());
  db.prepare('INSERT INTO projects (id, name, path, created_at) VALUES (?, ?, ?, 0)').run('p1', 'p1', '/p1');
  const sources = { team: source('team', 't1', team), episodes: source('episodes', 'e1'), personal: source('personal', 'pe1') };
  const store = new Map<string, StoredBlock>();
  const blocks: MemoryBlockStore = {
    read: (s, r) => store.get(`${s}/${r}`) ?? null,
    write: (s, r, b) => {
      if (o.failWrite) throw new Error('đĩa đầy');
      store.set(`${s}/${r}`, b);
    },
  };
  let n = 0;
  const errors: string[] = [];
  const gateway = createMemoryGateway({
    db, indexes: createMemoryIndexes({ db }), sources, blocks, now: () => 1, newId: () => `u${String(++n).padStart(5, '0')}`, onError: (e) => void errors.push(String(e)),
    ...(o.shadowClock ? { shadowClock: o.shadowClock } : {}),
    ...(o.verify ? { verify: o.verify } : {}),
  });
  let seq = 0;
  const session = (id: string, s: SessionSeed = {}) => {
    const hash = `h-${id}`;
    const config = s.config === undefined ? { level: 'standard', retrieval: { active: 'score@1', shadow: ['navigate@1'] }, consolidate: 'session_end@1', types: [], sources: { episodes: true }, holdout: 0, enabled: true, configSha: CONFIG_SHA, memoryHoldout: false } : s.config;
    const versions = s.versions === undefined ? { team: 't1', episodes: 'e1', personal: 'pe1' } : s.versions;
    db.prepare('INSERT INTO workflow_snapshots (hash, workflow_json, memory_config_json, memory_versions_json, created_at) VALUES (?, ?, ?, ?, 0)')
      .run(hash, JSON.stringify(WORKFLOW), config === null ? null : JSON.stringify(config), versions === null ? null : JSON.stringify(versions));
    db.prepare(`INSERT INTO sessions (id, seq, project_id, workflow_snapshot, title, request, params_json, state, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, '{}', 'running', 0, 0)`)
      .run(id, ++seq, s.project === undefined ? 'p1' : s.project, hash, s.title ?? 'Sửa lỗi refresh', s.request ?? 'Sửa lỗi refresh token');
    const run = (runId: string, output: unknown = null) =>
      db.prepare("INSERT INTO step_runs (id, session_id, step_id, attempt, iteration, state, output_json) VALUES (?, ?, 'code', 1, 1, 'passed', ?)").run(runId, id, output === null ? null : JSON.stringify(output));
    run(`${id}-r0`, { filesChanged: s.files ?? ['src/auth/token.ts'] });
    for (const [i, f] of (s.findings ?? []).entries()) {
      db.prepare(`INSERT INTO findings (id, session_id, fingerprint, file, line, severity, message, source, state, first_seen_run, last_seen_run, created_at, updated_at)
        VALUES (?, ?, ?, NULL, NULL, 'major', ?, 'review', ?, ?, ?, 0, 0)`).run(`${id}-f${i}`, id, `${id}-f${i}`, f.message, f.state, `${id}-r0`, `${id}-r0`);
    }
    return {
      select: async (runId: string, r: Partial<MemorySelectRequest> = {}) => {
        if (!db.prepare('SELECT 1 FROM step_runs WHERE id = ?').get(runId)) run(runId);
        return gateway({ sessionId: id, stepRunId: runId, projectId: 'p1' }).select(req({ stepRunId: runId, ...r }));
      },
      usage: (runId: string) => db.prepare('SELECT kind, unit_id AS unitId, scope, tier, tokens_est AS tokensEst, decision_id AS decisionId, strategy, mode, level, score, signals_json AS s, reason, bytes_read AS bytesRead FROM memory_usage WHERE step_run_id = ? ORDER BY id')
        .all<Record<string, unknown> & { s: string }>(runId).map(({ s: sig, ...r }) => MemoryUsageRecordSchema.parse({ ...r, signals: JSON.parse(sig) as unknown })),
    };
  };
  return { db, session, sources, store, errors };
}

describe('MemoryService.select (F15 R22, T-15-10)', () => {
  it('R22, R31: chọn bằng chiến lược active trên phiên bản trong snapshot, đóng khối, ghi memory_usage cho active và shadow', async () => {
    const h = setup();
    const s = h.session('s1');
    const r = await s.select('s1-r1');
    expect(r.block).toContain('<project-memory note=');
    expect(r.block).toContain('- [[auth-moc]] Auth: token, session (2 mục)');
    expect(r.block).toContain('- [auth-token-refresh] (pitfall) Không gọi /oauth/refresh trực tiếp');
    expect(r.block).not.toContain('ui-theme');
    expect(r.blockHash).toMatch(/^[0-9a-f]{64}$/);
    const rows = s.usage('s1-r1');
    expect(rows.filter((x) => x.mode === 'active').map((x) => [x.unitId, x.strategy, x.level, x.reason])).toEqual([
      ['auth-token-refresh', 'score@1', 'summary', 'engine'],
      ['auth-moc', 'score@1', 'map', 'engine'],
    ]);
    expect(rows.filter((x) => x.mode === 'shadow').map((x) => x.strategy)).toEqual(expect.arrayContaining(['navigate@1']));
    // Đúng phiên bản trong snapshot: không hỏi version hiện tại của nguồn khi index đã có.
    expect(h.sources.team.load).toHaveBeenCalledTimes(1);
    expect(h.errors).toEqual([]);
  });

  it('AC-15-22 (T-15-07): mục cần xác minh ở commit base bị trừ 2 điểm, khối có nhãn, memory_usage có tín hiệu; chỉ kiểm mục có thể được chọn', async () => {
    const asked: { ref: unknown; ids: string[] }[] = [];
    const verify: VerifyMarker = async (ref, units) => {
      asked.push({ ref, ids: units.map((u) => u.id).sort() });
      return new Map(units.filter((u) => u.id === 'auth-token-refresh').map((u) => [u.id, { reason: 'Không còn file nào khớp `paths` ở commit base: src/auth/token.ts' }]));
    };
    const h = setup(TEAM, { verify });
    const s = h.session('s1');
    const r = await s.select('s1-r1');
    expect(r.block).toContain('- [auth-token-refresh] (pitfall, cần xác minh) Không gọi /oauth/refresh trực tiếp');
    expect(asked).toEqual([{ ref: { projectId: 'p1', root: '/p1', configSha: CONFIG_SHA }, ids: ['auth-moc', 'auth-token-refresh'] }]);
    const row = s.usage('s1-r1').find((x) => x.mode === 'active' && x.unitId === 'auth-token-refresh');
    // paths 3 + fts 2 + tags 1, trừ 2 vì cần xác minh.
    expect(row?.signals.map((x) => `${x.name}=${x.value}`).sort()).toEqual(['fts=2', 'needs_verify=-2', 'paths=3', 'tags=1']);
    expect(row?.score).toBe(4);
    expect(h.errors).toEqual([]);
  });

  it('AC-15-11: vòng sửa 2 của cùng bước, cùng tập unit → khối giống hệt từng byte, không đóng khối lại', async () => {
    const h = setup();
    const s = h.session('s1');
    const first = await s.select('s1-r1');
    const second = await s.select('s1-r2');
    expect(second).toEqual(first);
    expect(h.store.get('s1/s1-r2')).toMatchObject({ unitsHash: h.store.get('s1/s1-r1')?.unitsHash, text: first.block });
    expect(s.usage('s1-r2').filter((x) => x.mode === 'active')).toHaveLength(2);
  });

  it('R27: vòng sau dùng lại khối theo tập unit, kể cả khi trần đổi (context của model cập nhật sau lượt đầu)', async () => {
    const h = setup();
    const s = h.session('s1');
    const first = await s.select('s1-r1', { model: { ...MODEL, capabilities: { ...MODEL.capabilities, contextTokens: 1_000_000 } } });
    const small = { ...MODEL, capabilities: { ...MODEL.capabilities, contextTokens: 1_500 } };
    expect(await s.select('s1-r2', { model: small })).toEqual(first);
    // Session khác không dùng lại: trần 1 500 × 5 % = 75 token → khối khác (hay không có khối).
    expect(await h.session('s2').select('s2-r1', { model: small })).not.toEqual(first);
  });

  it('episode thứ 4 trở đi không có dòng trong khối: không ghi memory_usage active cho nó, cũng không tính là cắt vì trần', async () => {
    const h = setup([]);
    const eps = Array.from({ length: 4 }, (_, i) => unit({ id: `episode:e${i}`, kind: 'episode', tier: 'episodic', scope: 'local', paths: ['src/auth/token.ts'], tags: ['episode:finding'], summary: `session ${i} sửa src/auth/token.ts` }));
    h.sources.episodes = source('episodes', 'e1', eps);
    const s = h.session('s1');
    await s.select('s1-r1');
    const rows = s.usage('s1-r1').filter((x) => x.mode === 'active');
    expect(rows.map((x) => x.unitId)).toEqual(['episode:e0', 'episode:e1', 'episode:e2']);
    expect(rows.every((x) => x.reason !== 'budget')).toBe(true);
    // Vòng 2 dùng lại khối (R27): ghi đúng như khối, không thêm episode thứ 4.
    await s.select('s1-r2');
    expect(s.usage('s1-r2').filter((x) => x.mode === 'active').map((x) => [x.unitId, x.level, x.reason])).toEqual(rows.map((x) => [x.unitId, x.level, x.reason]));
  });

  it('AC-15-25: resume cùng step run → đúng khối đã lưu, không chọn lại, không ghi thêm memory_usage', async () => {
    const h = setup();
    const s = h.session('s1');
    const first = await s.select('s1-r1');
    const n = s.usage('s1-r1').length;
    h.db.prepare("UPDATE workflow_snapshots SET memory_config_json = NULL WHERE hash = 'h-s1'").run();
    expect(await s.select('s1-r1')).toEqual(first);
    expect(s.usage('s1-r1')).toHaveLength(n);
  });

  it('AC-15-25 (T-15-23): resume mở step run mới (`cause: resume`) → khối của lần chạy trước, kể cả khi lần giữa dừng trước lúc chọn hay lần trước không có mục nào; `goto` và session khác thì chọn mới', async () => {
    const h = setup();
    const s = h.session('s1');
    const next = (id: string, cause: string, from: string) =>
      h.db.prepare("INSERT INTO step_runs (id, session_id, step_id, attempt, iteration, state, cause, cause_step_run_id) VALUES (?, 's1', 'code', 1, 1, 'running', ?, ?)").run(id, cause, from);
    const first = await s.select('s1-r1');
    // Tập mục nay đã khác: không còn file nào trong ngữ cảnh.
    h.db.prepare("UPDATE step_runs SET output_json = NULL").run();
    h.db.prepare("UPDATE sessions SET title = 'x', request = 'y'").run();
    next('s1-r2', 'resume', 's1-r1');
    next('s1-r3', 'resume', 's1-r2');
    expect(await s.select('s1-r3')).toEqual(first);
    const brief = (r: string) => s.usage(r).filter((x) => x.mode === 'active').map(({ unitId, level, score, reason, tokensEst, signals }) => ({ unitId, level, score, reason, tokensEst, signals })).sort((a, b) => (a.unitId < b.unitId ? -1 : 1));
    expect(brief('s1-r3')).toEqual(brief('s1-r1'));
    expect(s.usage('s1-r3').some((x) => x.mode === 'shadow')).toBe(false);
    expect(s.usage('s1-r2')).toEqual([]);
    // Gọi lại cùng step run: không ghi thêm lần nữa.
    await s.select('s1-r3');
    expect(brief('s1-r3')).toEqual(brief('s1-r1'));
    next('s1-r4', 'goto', 's1-r3');
    expect(await s.select('s1-r4')).toEqual({ block: null, blockHash: null });
    // Lần trước đã chọn và không có mục nào: giữ nguyên, dù chọn lại nay sẽ có.
    h.db.prepare("UPDATE sessions SET title = 'Sửa lỗi refresh', request = 'Sửa src/auth/token.ts'").run();
    next('s1-r5', 'resume', 's1-r4');
    expect(await s.select('s1-r5')).toEqual({ block: null, blockHash: null });
    next('s1-r6', 'goto', 's1-r5');
    expect((await s.select('s1-r6')).block).toContain('auth-token-refresh');
  });

  it('AC-15-09: bật / tắt shadow → khối giống hệt từng byte; shadow ghi `mode: shadow`, không chèn', async () => {
    const h = setup();
    const on = await h.session('s-on').select('s-on-r1');
    const base = { level: 'standard', consolidate: 'off', types: [], sources: { episodes: true }, holdout: 0, enabled: true, configSha: CONFIG_SHA, memoryHoldout: false };
    const offSession = h.session('s-off', { config: { ...base, retrieval: { active: 'score@1', shadow: [] } } });
    const off = await offSession.select('s-off-r1');
    expect(off.block).toBe(on.block);
    expect(offSession.usage('s-off-r1').every((x) => x.mode === 'active')).toBe(true);
  });

  it('AC-15-10: shadow quá 200 ms → bỏ, ghi shadow_skipped; bước vẫn nhận khối của chiến lược active', async () => {
    let t = 0;
    const h = setup(TEAM, { shadowClock: () => (t += 150) });
    const s = h.session('s1');
    const r = await s.select('s1-r1');
    expect(r.block).toContain('auth-token-refresh');
    expect(s.usage('s1-r1').some((x) => x.mode === 'shadow')).toBe(false);
    expect(h.store.get('s1/s1-r1')?.shadowSkipped).toEqual([{ strategy: 'navigate@1', reason: 'time' }]);
    expect(h.errors).toEqual([expect.stringContaining('shadow_skipped navigate@1 (time)')]);
  });

  it('không chèn: bước `memory: off`, project tắt memory, session không project, snapshot không có memory; không có mục nào → khối null cũng được lưu cho resume (R32)', async () => {
    const h = setup();
    expect(await h.session('a').select('a-r1', { config: 'off' })).toEqual({ block: null, blockHash: null });
    expect(await h.session('b', { config: { enabled: false } }).select('b-r1')).toEqual({ block: null, blockHash: null });
    expect(await h.session('c', { project: null }).select('c-r1')).toEqual({ block: null, blockHash: null });
    expect(await h.session('d', { config: null }).select('d-r1')).toEqual({ block: null, blockHash: null });
    const e = h.session('e', { files: ['README.md'], title: 'Tài liệu', request: 'Viết tài liệu' });
    expect(await e.select('e-r1')).toEqual({ block: null, blockHash: null });
    expect(h.store.get('e/e-r1')).toMatchObject({ text: null, hash: null });
    expect(h.db.prepare("SELECT count(*) AS n FROM memory_usage WHERE step_run_id IN ('a-r1', 'b-r1', 'c-r1', 'd-r1')").get()).toEqual({ n: 0 });
  });

  it('mức của bước thắng mức project; deep thêm toàn văn lấy từ nguồn; trần nhỏ → mục bị cắt ghi `reason: budget`', async () => {
    const h = setup();
    const deep = await h.session('s1').select('s1-r1', { config: { level: 'deep' } });
    expect(deep.block).toContain('## Toàn văn\n### [auth-token-refresh]\nthân auth-token-refresh');
    const long = TEAM.map((u) => (u.kind === 'moc' ? u : { ...u, summary: 'x'.repeat(900), paths: ['src/auth/**'] }));
    const h2 = setup(long);
    const s = h2.session('s2');
    await s.select('s2-r1', { model: { ...MODEL, capabilities: { ...MODEL.capabilities, contextTokens: 8_000 } } });
    const rows = s.usage('s2-r1').filter((x) => x.mode === 'active');
    expect(rows.some((x) => x.reason === 'budget' && x.tokensEst === 0)).toBe(true);
    expect(rows.some((x) => x.reason !== 'budget')).toBe(true);
    // Vòng 2 dùng lại khối: mục bị cắt vẫn ghi `budget`, cấp và token như vòng 1; mức deep ghi cấp `full`.
    await s.select('s2-r2', { model: { ...MODEL, capabilities: { ...MODEL.capabilities, contextTokens: 8_000 } } });
    const brief = (r: typeof rows) => r.map((x) => [x.unitId, x.level, x.reason, x.tokensEst]);
    expect(brief(s.usage('s2-r2').filter((x) => x.mode === 'active'))).toEqual(brief(rows));
    const d = h.session('s3');
    await d.select('s3-r1', { config: { level: 'deep' } });
    await d.select('s3-r2', { config: { level: 'deep' } });
    const full = (r: string) => d.usage(r).filter((x) => x.mode === 'active' && x.level === 'full').map((x) => x.unitId);
    expect(full('s3-r1')).toContain('auth-token-refresh');
    expect(full('s3-r2')).toEqual(full('s3-r1'));
    // T-15-25 (R31): mục toàn văn ghi token của cả dòng tóm tắt lẫn thân, ở lần chọn đầu và khi dùng lại khối.
    const tokens = (r: string) => d.usage(r).find((x) => x.mode === 'active' && x.unitId === 'auth-token-refresh')?.tokensEst;
    const line = '- [auth-token-refresh] (pitfall) Không gọi /oauth/refresh trực tiếp\n### [auth-token-refresh]\nthân auth-token-refresh\n';
    expect([tokens('s3-r1'), tokens('s3-r2')]).toEqual([estimateMemoryTokens(line), estimateMemoryTokens(line)]);
  });

  it('ghi file khối lỗi → memory_usage lùi lại cùng (không có dòng mồ côi), lần gọi sau chọn lại từ đầu', async () => {
    const h = setup(TEAM, { failWrite: true });
    const s = h.session('s1');
    await expect(s.select('s1-r1')).rejects.toThrow('đĩa đầy');
    expect(s.usage('s1-r1')).toEqual([]);
  });

  it('finding đã đóng không vào ngữ cảnh; snapshot thiếu một nguồn (tạo trước khi bật nguồn đó) thì không mở nguồn đó', async () => {
    const h = setup([unit({ id: 'race-note', summary: 'Race khi hai tab' })]);
    const quiet = { title: 'x', request: 'y', files: ['README.md'] };
    const closed = await h.session('c', { ...quiet, findings: [{ message: 'thiếu test race', state: 'resolved' }] }).select('c-r1');
    expect(closed.block).toBeNull();
    const open = await h.session('o', { ...quiet, findings: [{ message: 'thiếu test race', state: 'open' }] }).select('o-r1');
    expect(open.block).toContain('race-note');
    const noEp = h.session('n', { versions: { team: 't1', personal: 'pe1' } });
    vi.mocked(h.sources.episodes.version).mockClear();
    vi.mocked(h.sources.episodes.load).mockClear();
    await noEp.select('n-r1');
    expect(h.sources.episodes.version).not.toHaveBeenCalled();
    expect(h.sources.episodes.load).not.toHaveBeenCalled();
  });

  it('file nhắc trong yêu cầu (R23): đường dẫn có `/` hoặc đuôi file; bỏ đường dẫn tuyệt đối, `..`, số phiên bản', () => {
    expect(requestFiles('Sửa `src/auth/token.ts` và ./lib/x.js, xem README.md (bản 1.2.3), bỏ /etc/passwd và ../ngoai.ts')).toEqual(['README.md', 'lib/x.js', 'src/auth/token.ts']);
  });

  it('kho khối trên đĩa: ghi rồi đọc lại đúng; file hỏng → null kèm log; id lạ (`..`, `/`) bị từ chối', () => {
    const home = tempHome();
    const errors: unknown[] = [];
    const store = fileBlockStore(home, (e) => errors.push(e));
    const block: StoredBlock = { text: 'khối', hash: 'a'.repeat(64), stepId: 'code', unitsHash: 'b'.repeat(64), placed: [{ unitId: 'x', level: 'summary' }], cut: [], shadowSkipped: [] };
    expect(store.read('s1', 'r1')).toBeNull();
    store.write('s1', 'r1', block);
    expect(store.read('s1', 'r1')).toEqual(block);
    expect(fs.readdirSync(path.join(home, 'sessions', 's1', 'memory'))).toEqual(['r1.json']);
    fs.writeFileSync(path.join(home, 'sessions', 's1', 'memory', 'r2.json'), '{hỏng');
    expect(store.read('s1', 'r2')).toBeNull();
    expect(errors).toHaveLength(1);
    expect(() => store.write('..', 'r1', block)).toThrow();
    expect(() => store.read('s1', 'a/b')).toThrow();
  });

  it('engine-host gắn cổng `ctx.memory` vào gateway của mọi step run, giữ nguyên các gateway khác', async () => {
    const db: Db = openStore(':memory:');
    closers.push(() => db.close());
    const g = defaultEngineGit(tempHome(), () => {});
    // Không có git (máy Linux của CI nhẹ): cổng git chỉ cần khi nạp nguồn `team`, test này không nạp.
    const git = g?.git ?? ({} as never);
    const runtime = { snapshotSlots: undefined as undefined | unknown[], stepGateways: (_at: unknown) => UNSUPPORTED_STEP_GATEWAYS };
    attachMemory(runtime as never, { git, db, aidevHome: tempHome() });
    const gw = runtime.stepGateways({ sessionId: 'khong-co', stepRunId: 'r1', projectId: null });
    expect(gw.checks).toBe(UNSUPPORTED_STEP_GATEWAYS.checks);
    expect(await gw.memory.select(req())).toEqual({ block: null, blockHash: null });
    expect(runtime.snapshotSlots?.map((x) => (x as { key: string }).key)).toEqual(['memoryVersions', 'memoryConfig']);
  });
});
