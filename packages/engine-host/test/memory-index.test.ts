// Index memory (F15 R9, T-15-05) trên DB thật với migration thật. Package `service-memory` không import được adapter store nên test
// nằm ở engine-host. Phần git thật (AC-15-03) ở `memory-tree.test.ts`.
import fs from 'node:fs';
import path from 'node:path';
import { openStore } from '@aidev/adapter-store';
import type { Db, MemorySource, MemoryUnit } from '@aidev/contracts';
import { createEpisodeSource, createPersonalSource, createTeamSource, NO_STORE_VERSION } from '@aidev/service-memory';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMemoryIndexes, INDEX_LIMITS, type MemoryIndexDb, type MemoryView } from '@aidev/service-memory-retrieval';
import { tempHome } from './helpers.ts';

const closers: (() => void)[] = [];
afterEach(() => closers.splice(0).forEach((c) => c()));

const REF = { projectId: 'p1', root: '/khong-doc', configSha: 'c'.repeat(40) };
type Seed = Partial<MemoryUnit> & { id: string };

function openDb(file = ':memory:'): Db {
  const db = openStore(file);
  closers.push(() => db.close());
  for (const p of ['p1', 'p2']) db.prepare('INSERT OR IGNORE INTO projects (id, name, path, created_at) VALUES (?, ?, ?, 0)').run(p, p, `/${p}`);
  return db;
}

const unit = (version: string, s: Seed, source = 'team'): MemoryUnit => ({
  tier: 'semantic', scope: 'team', kind: 'pitfall', title: s.id, summary: '', body: '', paths: [], tags: [], links: [], status: 'active', provenance: { source, version }, ...s,
});
/** Nguồn giả: nội dung và version đổi được giữa các lần mở. */
function fake(version: string, seeds: Seed[], id = 'team') {
  const at = { version, seeds };
  const source = {
    id, tier: 'semantic' as const,
    version: vi.fn(() => Promise.resolve(at.version)),
    load: vi.fn(() => Promise.resolve(at.seeds.map((s) => unit(at.version, s, id)))),
  } satisfies MemorySource;
  return { source, set: (v: string, next: Seed[]) => void Object.assign(at, { version: v, seeds: next }) };
}

const rows = (db: Db, where = '1') => db.prepare(`SELECT u.rowid AS rid, u.project_id AS project, u.source, u.version, u.id FROM memory_units u WHERE ${where} ORDER BY u.id`)
  .all<{ rid: number; project: string; source: string; version: string; id: string }>();
const count = (db: Db, table: string): number => db.prepare(`SELECT count(*) AS n FROM ${table}`).get<{ n: number }>()?.n ?? -1;
/** Mỗi unit đúng một hàng FTS, không có hàng thừa ở FTS và links. */
function consistent(db: Db): void {
  expect(db.prepare('SELECT rowid AS r FROM memory_fts ORDER BY rowid').all()).toEqual(db.prepare('SELECT rowid AS r FROM memory_units ORDER BY rowid').all());
  expect(db.prepare('SELECT count(*) AS n FROM memory_links l WHERE NOT EXISTS (SELECT 1 FROM memory_units u WHERE (u.project_id, u.source, u.version, u.id) = (l.project_id, l.source, l.version, l.from_id))').get()).toEqual({ n: 0 });
  db.prepare("INSERT INTO memory_fts (memory_fts) VALUES ('integrity-check')").run();
}
const ids = (v: MemoryView, text: string, signal = 'fts') => v.indexes.fts.query({ text }).filter((h) => h.signal === signal).map((h) => h.unitId);
/** Mở index với một nguồn cố định rồi hỏi. */
async function ask<T>(seeds: Seed[], use: (v: MemoryView) => T, db = openDb()): Promise<T> {
  return createMemoryIndexes({ db }).open({ ref: REF, sources: [fake('v1', seeds).source] }, use);
}

describe('service-memory — cache index theo (project, source, version) (T-15-05)', () => {
  it('AC-15-26 (cache): version không đổi → không nạp lại nguồn, không ghi DB; mở lại DB vẫn dùng được; project khác dựng riêng', async () => {
    const file = path.join(tempHome(), 'aidev.db');
    const { source } = fake('v1', [{ id: 'muc-a', title: 'khoá refresh' }]);
    const db = openDb(file);
    const ix = createMemoryIndexes({ db });
    expect(await ix.open({ ref: REF, sources: [source] }, (v) => v.sources)).toEqual({ team: { state: 'built', version: 'v1' } });
    const before = db.prepare('SELECT total_changes() AS n').get();
    expect(await ix.open({ ref: REF, sources: [source] }, (v) => [v.sources, ids(v, 'khoa')])).toEqual([{ team: { state: 'reused', version: 'v1' } }, ['muc-a']]);
    expect(db.prepare('SELECT total_changes() AS n').get()).toEqual(before);
    const again = openDb(file);
    expect(await createMemoryIndexes({ db: again }).open({ ref: REF, sources: [source] }, (v) => ids(v, 'khoa'))).toEqual(['muc-a']);
    expect(source.load).toHaveBeenCalledTimes(1);
    expect(await ix.open({ ref: { ...REF, projectId: 'p2' }, sources: [source] }, (v) => v.sources)).toEqual({ team: { state: 'built', version: 'v1' } });
    expect(rows(db).map((r) => [r.project, r.id])).toEqual([['p1', 'muc-a'], ['p2', 'muc-a']]);
  });

  it('version đổi → chỉ mục đổi ghi lại, mục giữ nguyên giữ hàng cũ; kết quả giống hệt dựng mới từ đầu', async () => {
    const first: Seed[] = [
      { id: 'giu', title: 'giữ nguyên', tags: ['auth'], links: ['sua', 'xoa'], paths: ['src/**'] }, { id: 'sua', body: 'bản cũ' }, { id: 'xoa', body: 'sắp xoá' }, { id: 'lien-ket', links: ['giu'] },
      { id: 'nhan', title: 'nhãn' },
    ];
    const next: Seed[] = [
      { id: 'moi', body: 'thêm sau', links: ['giu'] }, { id: 'giu', title: 'giữ nguyên', tags: ['auth'], links: ['sua', 'moi'], paths: ['src/**'] }, { id: 'sua', body: 'bản hai' }, { id: 'lien-ket' },
      { id: 'nhan', title: 'nhãn', needsVerify: { reason: 'file mất' } },
    ];
    const [db, clean] = [openDb(), openDb()];
    const f = fake('v1', first);
    const ix = createMemoryIndexes({ db });
    await ix.open({ ref: REF, sources: [f.source] }, () => {});
    const old = new Map(rows(db).map((r) => [r.id, r.rid]));
    f.set('v2', next);
    const look = (v: MemoryView) => [
      ...['giu nguyen', 'ban', 'sap xoa', 'them sau'].map((text) => v.indexes.fts.query({ text })), v.indexes.links.query({ unitIds: ['giu'] }), v.indexes.links.query({ unitIds: ['lien-ket'] }),
      v.indexes.paths.query({ paths: ['src/a.ts'] }), ...next.map((s) => v.unit(s.id)), v.unit('xoa'),
    ];
    const got = await ix.open({ ref: REF, sources: [f.source] }, look);
    expect(got).toEqual(await createMemoryIndexes({ db: clean }).open({ ref: REF, sources: [f.source] }, look));
    expect(got.at(-1)).toBeUndefined();
    const now = rows(db);
    expect(now.map((r) => [r.id, r.version])).toEqual([['giu', 'v2'], ['lien-ket', 'v2'], ['moi', 'v2'], ['nhan', 'v2'], ['sua', 'v2']]);
    expect(now.filter((r) => old.get(r.id) === r.rid).map((r) => r.id)).toEqual(['giu', 'lien-ket']);
    consistent(db);
  });

  it('unit đọc lại từ index đúng bằng unit của nguồn, trừ `body`; mục deprecated vẫn có trong index để chiến lược loại (AC-15-05)', async () => {
    const full = unit('v1', {
      id: 'day-du', tier: 'procedural', kind: 'howto', title: 'Đường "x"', summary: 'tóm\ttắt', body: 'thân', paths: ['src/**'], tags: ['Đăng nhập'], links: ['khac'], status: 'superseded', needsVerify: { reason: 'vì sao' },
      provenance: { source: 'team', version: 'v1', path: '.aidev/memory/day-du.md', sources: [{ pr: 1, doc: 'a.md' }] },
    });
    const { body, ...rest } = full;
    expect(body).toBe('thân');
    expect(await ask([full, { id: 'khac' }], (v) => [v.unit('day-du'), v.unit('khong-co')])).toEqual([rest, undefined]);
  });

  it('index lưu bằng cách gộp chữ cũ (FORMAT khác) → dựng lại dù version không đổi', async () => {
    const db = openDb();
    const f = fake('v1', [{ id: 'muc-a' }]);
    const ix = createMemoryIndexes({ db });
    await ix.open({ ref: REF, sources: [f.source] }, () => {});
    db.exec(`UPDATE memory_units SET provenance_json = '{"format":0}', title = 'cũ'`);
    expect(await ix.open({ ref: REF, sources: [f.source] }, (v) => [v.sources.team?.state, v.unit('muc-a')?.title])).toEqual(['built', 'muc-a']);
    consistent(db);
  });

  it('kho thành rỗng thật → index của nguồn rỗng, không còn chữ cũ trong DB; nguồn khác không đổi', async () => {
    const db = openDb();
    const [team, own] = [fake('v1', [{ id: 'muc-a', body: 'bi mat' }]), fake('c1', [{ id: 'ca-nhan:1' }], 'personal')];
    const ix = createMemoryIndexes({ db });
    await ix.open({ ref: REF, sources: [team.source, own.source] }, () => {});
    team.set(NO_STORE_VERSION, []);
    expect(await ix.open({ ref: REF, sources: [team.source, own.source] }, (v) => [v.sources, ids(v, 'bi mat')])).toEqual([{ team: { state: 'built', version: NO_STORE_VERSION }, personal: { state: 'reused', version: 'c1' } }, []]);
    expect(rows(db).map((r) => r.id)).toEqual(['ca-nhan:1']);
    consistent(db);
  });
});

describe('service-memory — dựng index không để lại trạng thái nửa chừng (T-15-05)', () => {
  /** DB thật, chạy `hook` ngay trước lần ghi link thứ `at`: lúc đó mục đã xoá, đã đổi version và đã ghi mới, chưa commit. */
  const midway = (db: Db, at: number, hook: () => void): MemoryIndexDb => {
    let n = 0;
    return {
      tx: (fn) => db.tx(fn),
      prepare(sql) {
        const st = db.prepare(sql);
        if (!sql.startsWith('INSERT INTO memory_links')) return st;
        return { ...st, run: (...a) => (++n === at && hook(), st.run(...a)), get: st.get.bind(st), all: st.all.bind(st), iterate: st.iterate.bind(st) };
      },
    };
  };
  const V1: Seed[] = [{ id: 'muc-a', body: 'bản một', links: ['muc-b'] }, { id: 'muc-b' }];
  const V2: Seed[] = [{ id: 'muc-a', body: 'bản hai', links: ['muc-c'] }, { id: 'muc-b', links: ['muc-c'] }, { id: 'muc-c' }];

  it('lỗi giữa chừng → index cũ còn nguyên, nguồn báo failed, lần sau dựng được', async () => {
    const db = openDb();
    const f = fake('v1', V1);
    await createMemoryIndexes({ db }).open({ ref: REF, sources: [f.source] }, () => {});
    const dump = () => [rows(db), db.prepare('SELECT * FROM memory_links').all(), db.prepare('SELECT rowid AS r, * FROM memory_fts').all()];
    const before = dump();
    f.set('v2', V2);
    const boom = new Error('đĩa đầy');
    const onError = vi.fn();
    const broken = createMemoryIndexes({ db: midway(db, 2, () => { throw boom; }), onError });
    expect(await broken.open({ ref: REF, sources: [f.source] }, (v) => [v.sources, ids(v, 'ban')])).toEqual([{ team: { state: 'failed', error: boom } }, []]);
    expect(onError).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ cause: boom }));
    expect(dump()).toEqual(before);
    // Hai unit trùng `id` là lỗi của nguồn: không lưu một nửa.
    f.set('v3', [{ id: 'muc-a' }, { id: 'muc-a' }]);
    expect(await createMemoryIndexes({ db }).open({ ref: REF, sources: [f.source] }, (v) => v.sources.team?.state)).toBe('failed');
    expect(dump()).toEqual(before);
    f.set('v2', V2);
    expect(await createMemoryIndexes({ db }).open({ ref: REF, sources: [f.source] }, (v) => ids(v, 'ban hai'))).toEqual(['muc-a']);
    consistent(db);
  });

  it('engine dừng giữa transaction → mở lại DB thấy đủ bản cũ, rồi dựng tiếp được', async () => {
    const dir = tempHome();
    const file = path.join(dir, 'a.db');
    const db = openDb(file);
    const f = fake('v1', V1);
    await createMemoryIndexes({ db }).open({ ref: REF, sources: [f.source] }, () => {});
    f.set('v2', V2);
    // Bản chụp file DB + WAL lúc transaction chưa commit: đúng thứ còn trên đĩa khi tiến trình chết.
    const crashed = path.join(dir, 'b.db');
    const copy = () => ['', '-wal'].forEach((s) => fs.copyFileSync(file + s, crashed + s));
    await createMemoryIndexes({ db: midway(db, 2, copy) }).open({ ref: REF, sources: [f.source] }, () => {});
    const back = openDb(crashed);
    expect(rows(back).map((r) => [r.id, r.version])).toEqual([['muc-a', 'v1'], ['muc-b', 'v1']]);
    consistent(back);
    expect(await createMemoryIndexes({ db: back }).open({ ref: REF, sources: [f.source] }, (v) => [v.sources.team?.state, ids(v, 'ban hai')])).toEqual(['built', ['muc-a']]);
    consistent(back);
  });

  it('hai lần mở đồng thời cùng version → một lần dựng, cả hai thấy đủ; khác version → mỗi bên thấy đúng bản của mình', async () => {
    const db = openDb();
    const ix = createMemoryIndexes({ db });
    const [a, b] = [fake('v1', V1), fake('v1', V1)];
    const states = await Promise.all([a, b].map(({ source }) => ix.open({ ref: REF, sources: [source] }, (v) => [v.sources.team?.state, ids(v, 'mot')])));
    expect(states).toEqual([['built', ['muc-a']], ['reused', ['muc-a']]]);
    expect(count(db, 'memory_units')).toBe(2);

    b.set('v2', V2);
    const look = async (source: MemorySource) => ix.open({ ref: REF, sources: [source] }, async (v) => {
      await new Promise((r) => setTimeout(r, 20));
      return [ids(v, 'mot'), ids(v, 'hai'), v.unit('muc-c')?.id];
    });
    expect(await Promise.all([look(a.source), look(b.source), look(a.source)])).toEqual([[['muc-a'], [], undefined], [[], ['muc-a'], 'muc-c'], [['muc-a'], [], undefined]]);
    expect(new Set(rows(db).map((r) => r.version))).toEqual(new Set(['v1', 'v2']));
    // Không còn ai dùng: lần dựng sau dọn cả hai.
    b.set('v3', V1);
    await ix.open({ ref: REF, sources: [b.source] }, () => {});
    expect(new Set(rows(db).map((r) => r.version))).toEqual(new Set(['v3']));
    consistent(db);
  });

  it('hai version dựng cùng lúc trên index trống → mỗi lần mở vẫn thấy đủ bản của mình', async () => {
    const db = openDb();
    const ix = createMemoryIndexes({ db });
    const look = (version: string, seeds: Seed[]) => ix.open({ ref: REF, sources: [fake(version, seeds).source] }, (v) => [v.sources.team, ids(v, 'mot'), ids(v, 'hai')]);
    expect(await Promise.all([look('v1', V1), look('v2', V2)])).toEqual([[{ state: 'built', version: 'v1' }, ['muc-a'], []], [{ state: 'built', version: 'v2' }, [], ['muc-a']]]);
    consistent(db);
  });

  it('version đang mở không bị lần dựng khác xoá, và hết giữ khi hàm dùng ném lỗi', async () => {
    const db = openDb();
    const ix = createMemoryIndexes({ db });
    const [a, b] = [fake('v1', V1), fake('v2', V2)];
    await expect(ix.open({ ref: REF, sources: [a.source] }, async (v) => {
      await ix.open({ ref: REF, sources: [a.source] }, () => {});
      await ix.open({ ref: REF, sources: [b.source] }, () => {});
      expect(ids(v, 'mot')).toEqual(['muc-a']);
      throw new Error('hỏng');
    })).rejects.toThrow('hỏng');
    b.set('v3', V2);
    await ix.open({ ref: REF, sources: [b.source] }, () => {});
    expect(new Set(rows(db).map((r) => r.version))).toEqual(new Set(['v3']));
  });

  it('T-15-16: version đang mở cũng không bị bộ index khác trên cùng DB xoá ("thử truy xuất" chạy cạnh bước chọn memory)', async () => {
    const db = openDb();
    const [step, query] = [createMemoryIndexes({ db }), createMemoryIndexes({ db })];
    await step.open({ ref: REF, sources: [fake('v1', V1).source] }, async (v) => {
      await query.open({ ref: REF, sources: [fake('v2', V2).source] }, () => {});
      expect(ids(v, 'mot')).toEqual(['muc-a']);
    });
  });
});

describe('service-memory — version cũ mà session còn cần (T-15-05, F15 R54, 02 §3.10)', () => {
  it('session chưa kết thúc hoặc resume được giữ version trong snapshot; session đã xong thì không; mở theo version đó không hỏi nguồn', async () => {
    const db = openDb();
    const f = fake('v0', [{ id: 'muc-a', body: 'bản v0' }], 'episodes');
    const ix = createMemoryIndexes({ db });
    const session = (id: string, project: string, state: string, resumable: number, versions: unknown) => {
      db.prepare('INSERT OR IGNORE INTO workflow_snapshots (hash, workflow_json, memory_versions_json, created_at) VALUES (?, ?, ?, 0)').run(`h-${id}`, '{}', typeof versions === 'string' ? versions : JSON.stringify(versions));
      db.prepare("INSERT INTO sessions (id, seq, project_id, workflow_snapshot, title, params_json, state, resumable, created_at, updated_at) VALUES (?, ?, ?, ?, 't', '{}', ?, ?, 0, 0)")
        .run(id, count(db, 'sessions') + 1, project, `h-${id}`, state, resumable);
    };
    const cases = [['running', 0], ['queued', 0], ['waiting', 0], ['paused', 1], ['failed', 1], ['paused', 0], ['failed', 0], ['succeeded', 0], ['cancelled', 0]] as const;
    for (const [i, [state, resumable]] of cases.entries()) {
      session(`S${i}`, 'p1', state, resumable, i % 2 ? { episodes: `v${i}` } : { versions: { team: 'khac', episodes: `v${i}` } });
      f.set(`v${i}`, [{ id: 'muc-a', body: `bản v${i}` }]);
      await ix.open({ ref: REF, sources: [f.source] }, () => {});
    }
    session('S-hong', 'p1', 'running', 0, '{hỏng');
    session('S-p2', 'p2', 'running', 0, { episodes: 'v8' });
    f.set('v9', [{ id: 'muc-a', body: 'bản v9' }]);
    await ix.open({ ref: REF, sources: [f.source] }, () => {});
    expect(rows(db).map((r) => r.version).sort()).toEqual(['v0', 'v1', 'v2', 'v3', 'v4', 'v5', 'v9']);
    consistent(db);

    f.source.version.mockClear();
    f.source.load.mockClear();
    const open = (versions: Record<string, string>) => ix.open({ ref: REF, sources: [f.source], versions }, (v) => [v.sources.episodes, ids(v, 'v1'), ids(v, 'v9')]);
    expect(await open({ episodes: 'v1' })).toEqual([{ state: 'reused', version: 'v1' }, ['muc-a'], []]);
    expect(f.source.version).not.toHaveBeenCalled();
    // Version đã bị dọn: rơi về bản hiện tại và nói rõ version thật.
    expect(await open({ episodes: 'v6' })).toEqual([{ state: 'reused', version: 'v9' }, [], ['muc-a']]);
    expect(f.source.load).not.toHaveBeenCalled();
    // Version đang được giữ nhưng lưu bằng FORMAT cũ: thay tại chỗ, không trùng khoá.
    f.set('v1', [{ id: 'muc-a', body: 'bản v1' }]);
    db.exec(`UPDATE memory_units SET provenance_json = '{"format":0}' WHERE version = 'v1'`);
    expect(await open({ episodes: 'v1' })).toEqual([{ state: 'built', version: 'v1' }, ['muc-a'], []]);
    consistent(db);
  });
});

describe('service-memory — nguồn hỏng khác kho rỗng (T-15-05, F15 R18)', () => {
  const HASH = 'a'.repeat(40);
  const md = '---\nid: goc\ntitle: khoá goc\nsummary: s\ntype: pitfall\nsources: [{ pr: 1 }]\n---\nthân\n';

  it('kho nhóm vượt trần, `ls-tree` lỗi, hay không đọc được commit → failed, index đang có giữ nguyên, nguồn khác vẫn dùng được', async () => {
    const db = openDb();
    const reader = { treeHash: vi.fn(() => Promise.resolve<string | null>(HASH)), read: vi.fn(() => Promise.resolve<unknown>({ files: [{ path: '.aidev/memory/goc.md', text: md }], skipped: [] })) };
    const own = fake('c1', [{ id: 'ca-nhan:1', title: 'riêng' }], 'personal');
    const errors: string[] = [];
    const ix = createMemoryIndexes({ db, onError: (e) => void errors.push(String((e as Error).message)) });
    const open = () => ix.open({ ref: REF, sources: [createTeamSource({ reader: reader as never }), own.source] }, (v) => ({ team: v.sources.team, goc: v.unit('goc')?.id, own: ids(v, 'rieng') }));
    expect(await open()).toMatchObject({ team: { state: 'built' }, goc: 'goc', own: ['ca-nhan:1'] });
    const before = rows(db);

    reader.treeHash.mockResolvedValue('b'.repeat(40));
    const failures: [() => void, RegExp][] = [
      [() => void reader.read.mockResolvedValue({ tooLarge: { files: 9999, bytes: 1 } }), /Kho có 9999 file/],
      [() => void reader.read.mockRejectedValue(new Error('git_failed')), /git_failed/],
      [() => void reader.treeHash.mockRejectedValue(new Error('không có commit')), /không có commit/],
    ];
    for (const [arrange, why] of failures) {
      arrange();
      const got = await open();
      expect(got).toEqual({ team: { state: 'failed', error: expect.objectContaining({ message: expect.stringMatching(why) }) }, goc: undefined, own: ['ca-nhan:1'] });
      expect(rows(db)).toEqual(before);
    }
    expect(errors).toHaveLength(3);
    // Hết lỗi, version cũ: dùng lại ngay.
    reader.treeHash.mockResolvedValue(HASH);
    expect(await open()).toMatchObject({ team: { state: 'reused' }, goc: 'goc' });
  });

  it('nguồn trả unit của hai version hay nguồn khác → failed; version đổi giữa `version` và `load` → dùng version ghi trên unit', async () => {
    const db = openDb();
    const ix = createMemoryIndexes({ db });
    const bad = (units: MemoryUnit[]): MemorySource => ({ id: 'team', tier: 'semantic', version: () => Promise.resolve('v1'), load: () => Promise.resolve(units) });
    const state = (units: MemoryUnit[]) => ix.open({ ref: REF, sources: [bad(units)] }, (v) => v.sources.team);
    expect(await state([unit('v1', { id: 'muc-a' }), unit('v2', { id: 'muc-b' })])).toMatchObject({ state: 'failed' });
    expect(await state([unit('v1', { id: 'muc-a' }, 'personal')])).toMatchObject({ state: 'failed' });
    expect(rows(db)).toEqual([]);
    expect(await state([unit('v2', { id: 'muc-a' })])).toEqual({ state: 'built', version: 'v2' });
  });

  it('contract `MemoryIndex.build`: dựng qua một index là đủ cho cả ba; sai version thì ném; mảng rỗng không đổi gì', async () => {
    const db = openDb();
    await createMemoryIndexes({ db }).open({ ref: REF, sources: [] }, async ({ indexes, unit: get }) => {
      expect(Object.entries(indexes).map(([k, i]) => [k, i.id])).toEqual([['fts', 'fts'], ['paths', 'paths'], ['links', 'links']]);
      await indexes.links.build([unit('v1', { id: 'muc-a', title: 'khoá', links: ['muc-b'], paths: ['a/*'] }), unit('v1', { id: 'muc-b' })], 'v1');
      expect([indexes.fts.query({ text: 'khoa' })[0]?.unitId, indexes.paths.query({ paths: ['a/b'] })[0]?.unitId, indexes.links.query({ unitIds: ['muc-a'] })[0]?.unitId]).toEqual(['muc-a', 'muc-a', 'muc-b']);
      await indexes.fts.build([], 'v2');
      await expect(indexes.fts.build([unit('v3', { id: 'muc-c' })], 'v2')).rejects.toThrow('không thuộc phiên bản v2');
      expect([get('muc-a')?.id, get('muc-c')]).toEqual(['muc-a', undefined]);
      await indexes.paths.build([unit('v2', { id: 'muc-c', title: 'khoá' })], 'v2');
      expect(indexes.fts.query({ text: 'khoa' })).toEqual([{ unitId: 'muc-c', signal: 'fts', raw: expect.closeTo(Math.log(1 + 0.5 / 1.5)) }]);
      expect([get('muc-a'), get('muc-c')?.id]).toEqual([undefined, 'muc-c']);
    });
    // `build` lần sau thả version trước đó: chỉ còn bản vừa thay và bản mới.
    await createMemoryIndexes({ db }).open({ ref: REF, sources: [] }, async ({ indexes }) => {
      for (const v of ['v3', 'v4', 'v5']) await indexes.fts.build([unit(v, { id: 'muc-d' })], v);
    });
    expect(rows(db).map((r) => r.version).sort()).toEqual(['v4', 'v5']);
  });
});

describe('service-memory — truy vấn index (T-15-05, F15 R9)', () => {
  const STORE: Seed[] = [
    { id: 'vi-dang-nhap', title: 'Đăng nhập phải qua TokenService', summary: 'Không gọi đường /oauth trực tiếp', tags: ['đăng nhập'] },
    { id: 'ja-ninsho', title: '認証処理の注意', summary: 'リフレッシュは一度だけ', body: 'エラーは必ず記録する', tags: ['auth'], paths: ['src/auth/**'] },
    { id: 'en-build', title: 'Build pipeline guide', body: 'Use 100%_safe flags', tags: ['ci'] },
  ];

  it('AC-15-06 (một phần: FTS): gõ không dấu, có dấu, HOA, NFD, `d` thay `đ` đều ra; tiếng Nhật 2 ký tự qua LIKE; tìm trong summary, thân, tag', async () => {
    const got = await ask(STORE, (v) => ['dang nhap', 'ĐĂNG NHẬP', 'đăng nhập'.normalize('NFD'), 'dăng', 'duong', '認証', '認証処理を修正', 'ﾘﾌﾚｯｼｭ', '記録', 'pipeline', 'khôngcó'].map((q) => ids(v, q)));
    expect(got).toEqual([['vi-dang-nhap'], ['vi-dang-nhap'], ['vi-dang-nhap'], ['vi-dang-nhap'], ['vi-dang-nhap'], ['ja-ninsho'], ['ja-ninsho'], ['ja-ninsho'], ['ja-ninsho'], ['en-build'], []]);
  });

  it('AC-15-06 (một phần: tag, paths): yêu cầu tiếng Việt, mục tiếng Nhật có tag `auth` và `paths` khớp → có cả hai tín hiệu', async () => {
    expect(await ask(STORE, (v) => [...v.indexes.fts.query({ text: 'Sửa lỗi auth khi refresh' }), ...v.indexes.paths.query({ paths: ['src/auth/token.ts', 'README.md'] })].filter((h) => h.unitId === 'ja-ninsho'))).toEqual(
      [{ unitId: 'ja-ninsho', signal: 'fts', raw: expect.any(Number) }, { unitId: 'ja-ninsho', signal: 'tags', raw: 1 }, { unitId: 'ja-ninsho', signal: 'paths', raw: 1 }],
    );
  });

  it('tag chỉ khớp cả từ, kể cả tag nhiều từ có dấu; tag của episode không tính', async () => {
    const seeds: Seed[] = [...STORE, { id: 'episode:1', tier: 'episodic', kind: 'episode', tags: ['episode:finding', 'auth'] }];
    expect(await ask(seeds, (v) => ['lỗi đăng nhập', 'author sửa', 'oauth', 'episode:finding', 'AUTH-flow, CI', 'decide'].map((q) => ids(v, q, 'tags')))).toEqual(
      [['vi-dang-nhap'], [], [], [], ['en-build', 'ja-ninsho'], []],
    );
  });

  it('đầu vào lạ không phá MATCH, LIKE hay SQL, và không bị hiểu thành cú pháp', async () => {
    const db = openDb();
    const evil = ['"', '""" OR "', 'title:Build', 'NEAR(build guide)', 'build*', '-build', '^build', '{title}: x', "'; DROP TABLE memory_units; --", 'a\u0000b', '\\', '%', '_', '%%', '__', '字%', '\ud800', '(((', 'AND OR NOT', '🎉🎉', ' ', '\u202e'];
    const got = await ask(STORE, (v) => evil.map((q) => ids(v, q)), db);
    // Ký tự đại diện của LIKE là chữ thường: `%`, `_` không khớp mọi mục.
    for (const q of ['%', '_', '%%', '__', '\\', '"', ' ', '字%', '🎉🎉', '(((']) expect(got[evil.indexOf(q)]).toEqual([]);
    expect(got[evil.indexOf('title:Build')]).toEqual(['en-build']);
    expect(got[evil.indexOf('-build')]).toEqual(['en-build']);
    expect(count(db, 'memory_units')).toBe(3);
    expect(await ask([{ id: 'muc-a', title: 'a_ x' }, { id: 'muc-b', title: 'ab x' }], (v) => ids(v, 'a_'), openDb())).toEqual(['muc-a']);
  });

  it('mục có NUL, xuống dòng, ký tự ẩn vẫn tìm được phần sau; `ui` không khớp giữa từ', async () => {
    const got = await ask([{ id: 'muc-a', body: 'đầu\u0000 cuốicùng\nto\u200bken' }, { id: 'muc-b', title: 'build guide' }, { id: 'muc-c', title: 'ui-kit' }], (v) => ['cuoicung', 'token', 'UI'].map((q) => ids(v, q)));
    expect(got).toEqual([['muc-a'], ['muc-a'], ['muc-c']]);
  });

  it('điểm FTS: khớp nhiều từ hiếm đứng trước, bằng điểm theo id; không đổi khi project khác, version khác hay cách dựng khác đi', async () => {
    const seeds: Seed[] = [
      { id: 'muc-c', title: 'refresh token khoá' }, { id: 'muc-b', title: 'refresh' }, { id: 'muc-a', title: 'refresh' }, { id: 'muc-0', title: `refresh ${'đệm '.repeat(200)}` }, { id: 'muc-e', title: 'khác' },
    ];
    const text = 'refresh token';
    const alone = await ask(seeds, (v) => v.indexes.fts.query({ text }));
    expect(alone.map((h) => h.unitId)).toEqual(['muc-c', 'muc-a', 'muc-b', 'muc-0']);
    // Cùng độ dài: lặp từ nhiều hơn thì điểm cao hơn.
    expect(await ask([{ id: 'muc-a', body: 'token xxxxx' }, { id: 'muc-b', body: 'token token' }], (v) => ids(v, 'token'))).toEqual(['muc-b', 'muc-a']);
    // Một mục có từ, trong 5 mục: BM25 còn đúng phần IDF.
    expect(await ask(seeds, (v) => v.indexes.fts.query({ text: 'token' }))).toEqual([{ unitId: 'muc-c', signal: 'fts', raw: expect.closeTo(Math.log(4)) }]);
    expect(await ask(seeds, (v) => v.indexes.fts.query({ text, limit: 2 }))).toEqual(alone.slice(0, 2));

    const db = openDb();
    const ix = createMemoryIndexes({ db });
    const noise = fake('n1', Array.from({ length: 50 }, (_, i) => ({ id: `nhieu-${i}`, title: 'refresh token' })));
    await ix.open({ ref: { ...REF, projectId: 'p2' }, sources: [noise.source] }, () => {});
    const f = fake('v0', [...seeds].reverse().map((s) => (s.id === 'muc-a' ? { ...s, body: 'token token' } : s)));
    await ix.open({ ref: REF, sources: [f.source] }, async () => {
      f.set('v1', seeds);
      expect(await ix.open({ ref: REF, sources: [f.source] }, (v) => v.indexes.fts.query({ text }))).toEqual(alone);
    });
  });

  it('cùng version ở hai project: chỉ thấy mục, từ khoá ngắn và liên kết của project mình', async () => {
    const db = openDb();
    const ix = createMemoryIndexes({ db });
    const look = (projectId: string, id: string) => ix.open({ ref: { ...REF, projectId }, sources: [fake('v1', [{ id, title: 'khoá 認証', links: ['chung'] }]).source] }, (v) => [ids(v, 'khoá'), ids(v, '認証'), v.unit('muc-1')?.id, v.unit('muc-2')?.id, v.indexes.links.query({ unitIds: ['chung'] }).map((h) => h.unitId)]);
    expect(await look('p1', 'muc-1')).toEqual([['muc-1'], ['muc-1'], 'muc-1', undefined, ['muc-1']]);
    expect(await look('p2', 'muc-2')).toEqual([['muc-2'], ['muc-2'], undefined, 'muc-2', ['muc-2']]);
    expect(await look('p1', 'muc-1')).toEqual([['muc-1'], ['muc-1'], 'muc-1', undefined, ['muc-1']]);
  });

  it('LIKE có LIMIT nhưng từ hiếm không bị từ phổ biến đẩy mất; `limit` lạ không làm hỏng', async () => {
    const seeds: Seed[] = [...Array.from({ length: 1200 }, (_, i) => ({ id: `muc-${String(i).padStart(4, '0')}`, title: '設定' })), { id: 'zz-cuoi', title: '設定 認証' }];
    const got = await ask(seeds, (v) => ({
      both: v.indexes.fts.query({ text: '認証 設定' }), one: v.indexes.fts.query({ text: '設定', limit: 10_000 }).length,
      odd: [0, -5, Number.NaN, 2.9, Number.POSITIVE_INFINITY].map((limit) => v.indexes.fts.query({ text: '設定', limit }).length),
    }));
    expect(got.both[0]?.unitId).toBe('zz-cuoi');
    expect([got.both.length, got.one]).toEqual([501, 500]);
    expect(got.odd).toEqual([1, 1, 1, 2, 500]);
    expect(INDEX_LIMITS.max).toBe(5000);
  });

  it('paths: số file khớp, mỗi file đếm một lần; `paths` của episode là tên file thật, không phải glob', async () => {
    const seeds: Seed[] = [
      { id: 'hai-glob', paths: ['src/**', 'src/a.ts'] }, { id: 'mot', paths: ['src/a.ts'] }, { id: 'khong', paths: ['docs/*.md'] },
      { id: 'episode:1', tier: 'episodic', kind: 'episode', paths: ['src/a.ts', 'src/[id]/*.ts'] }, { id: 'episode:2', tier: 'episodic', kind: 'episode', paths: ['src/*'] },
    ];
    const got = await ask(seeds, (v) => [v.indexes.paths.query({ paths: ['src/a.ts', 'src/b.ts', 'src/b.ts'] }).map((h) => [h.unitId, h.raw]), v.indexes.paths.query({ paths: ['src/[id]/*.ts'] }).map((h) => h.unitId), v.indexes.paths.query({}), v.indexes.fts.query({}), v.indexes.links.query({})]);
    expect(got).toEqual([[['hai-glob', 2], ['episode:1', 1], ['mot', 1]], ['episode:1', 'hai-glob'], [], [], []]);
  });

  it('links: liên kết đi và backlink một bước, đếm số unit nối tới, link lặp tính một', async () => {
    const seeds: Seed[] = [{ id: 'moc', kind: 'moc', links: ['muc-a', 'muc-b', 'muc-a'] }, { id: 'muc-a', links: ['muc-b'] }, { id: 'muc-b', links: ['muc-c'] }, { id: 'muc-c' }];
    const of = (v: MemoryView, unitIds: string[]) => v.indexes.links.query({ unitIds }).map((h) => `${h.signal} ${h.unitId} ${h.raw}`);
    expect(await ask(seeds, (v) => [of(v, ['moc', 'muc-a', 'moc']), of(v, ['muc-b']), of(v, ['khong-co'])])).toEqual([
      ['link muc-b 2', 'link muc-a 1', 'backlink moc 1'], ['link muc-c 1', 'backlink moc 1', 'backlink muc-a 1'], [],
    ]);
  });
});

describe('service-memory — index với nguồn thật (T-15-05)', () => {
  it('ba nguồn cùng một view: episodes và personal từ DB; thêm mục cá nhân → chỉ nguồn đó dựng lại', async () => {
    const db = openDb();
    db.prepare("INSERT INTO workflow_snapshots (hash, workflow_json, created_at) VALUES ('h', ?, 0)").run(JSON.stringify({ workflow: { id: 'implement', title: 'Implement', steps: [{ id: 'code', uses: 'agent' }] } }));
    db.prepare("INSERT INTO sessions (id, seq, project_id, workflow_snapshot, title, request, params_json, state, created_at, updated_at, ended_at) VALUES ('S1', 1, 'p1', 'h', 'Sửa đường refresh', 'x', '{}', 'succeeded', 0, 0, 1)").run();
    db.prepare("INSERT INTO step_runs (id, session_id, step_id, attempt, iteration, state, ended_at, output_json) VALUES ('r1', 'S1', 'code', 1, 1, 'passed', 1, ?)").run(JSON.stringify({ filesChanged: ['src/auth/token.ts'] }));
    const personal = (id: number, title: string) => db.prepare("INSERT INTO personal_memory (id, project_id, title, summary, body, tags_json, paths_json, created_at, updated_at) VALUES (?, NULL, ?, '', '', '[]', '[]', 0, 0)").run(String(id), title);
    personal(1, 'refresh của tôi');
    const ix = createMemoryIndexes({ db });
    const sources = [fake('v1', [{ id: 'auth-refresh', title: 'refresh' }]).source, createEpisodeSource({ db }), createPersonalSource({ db })];
    const open = () => ix.open({ ref: REF, sources }, (v) => ({ states: Object.values(v.sources).map((s) => s.state), fts: ids(v, 'refresh').sort(), paths: v.indexes.paths.query({ paths: ['src/auth/token.ts'] }).map((h) => h.unitId), scope: v.unit('episode:S1')?.scope }));
    expect(await open()).toEqual({ states: ['built', 'built', 'built'], fts: ['auth-refresh', 'ca-nhan:1', 'episode:S1'], paths: ['episode:S1'], scope: 'local' });
    personal(2, 'refresh nữa');
    expect(await open()).toMatchObject({ states: ['reused', 'reused', 'built'], fts: ['auth-refresh', 'ca-nhan:1', 'ca-nhan:2', 'episode:S1'] });
  });

  it('AC-15-26 (dựng lần đầu): 1 000 mục VI / JA / EN gần đầy 2 KB, tính cả đọc frontmatter → < 3 s; mở lại dùng cache', async () => {
    const langs = ['Không gọi thẳng đường refresh vì gây race khi hai tab cùng đăng nhập. ', '認証処理はトークンサービス経由で行う。直接呼び出すと競合が発生する。', 'Never call the refresh endpoint directly; TokenService owns the lock. '];
    const files = Array.from({ length: 1000 }, (_, i) => {
      const lang = langs[i % 3] ?? '';
      const body = `Mục ${i}. [[muc-${(i + 1) % 1000}]] ${lang.repeat(Math.floor(1950 / Buffer.byteLength(lang)))}`;
      return { path: `.aidev/memory/m${i % 20}/muc-${i}.md`, text: `---\nid: muc-${i}\ntitle: "${lang.slice(0, 40)} ${i}"\nsummary: "${lang.trim()}"\ntype: pitfall\npaths: [src/m${i % 50}/**, "src/**/f${i}.ts"]\ntags: [auth, t${i % 30}]\nsources: [{ pr: ${i + 1} }]\n---\n${body}\n` };
    });
    const reader = { treeHash: () => Promise.resolve('d'.repeat(40)), read: () => Promise.resolve({ files, skipped: [] }) };
    const db = openDb(path.join(tempHome(), 'aidev.db'));
    const ix = createMemoryIndexes({ db });
    const time = async <T>(run: () => Promise<T>): Promise<[number, T]> => {
      const start = performance.now();
      const out = await run();
      return [performance.now() - start, out];
    };
    const [build, n] = await time(() => ix.open({ ref: REF, sources: [createTeamSource({ reader })] }, () => count(db, 'memory_units')));
    const [query, hits] = await time(() => ix.open({ ref: REF, sources: [createTeamSource({ reader })] }, (v) => {
      expect(v.sources.team?.state).toBe('reused');
      return [
        ...v.indexes.fts.query({ text: 'Sửa lỗi refresh token khi hai tab cùng đăng nhập, xem TokenService và 認証処理 ở UI' }),
        ...v.indexes.paths.query({ paths: Array.from({ length: 50 }, (_, i) => `src/m${i}/a/f${i}.ts`) }), ...v.indexes.links.query({ unitIds: ['muc-1', 'muc-2'] }),
      ];
    }));
    console.info(`AC-15-26: dựng ${n} mục ${build.toFixed(0)} ms, mở lại và hỏi ${query.toFixed(0)} ms (${hits.length} kết quả)`);
    expect(n).toBe(1000);
    expect(build).toBeLessThan(3000);
    // Trần 100 ms là của T-15-06 trên máy rảnh; ở đây chỉ chặn chậm bất thường.
    expect(query).toBeLessThan(1000);
  }, 30_000);
});
