// Nhãn "cần xác minh" (F15 R42, R45, R24, R26) — T-15-07. Danh sách file ở commit base và cổng git là giả; bản git thật ở
// `engine-host/test/memory-verify.test.ts`.
import type { IndexHit, IndexQuery, IndexSet, MemoryIndex, MemoryUnit, RetrievalContext, SourceRef } from '@aidev/contracts';
import { describe, expect, it } from 'vitest';
import { packMemory } from '../src/packer.ts';
import { createScoreStrategy, SCORE_WEIGHTS } from '../src/score.ts';
import { createVerifyMarker, retrieveVerified, VERIFY_LIMITS, type VerifyGit, withVerify } from '../src/verify.ts';

const unit = (id: string, o: Partial<MemoryUnit> = {}, sources?: SourceRef[]): MemoryUnit => Object.freeze<MemoryUnit>({
  id, tier: 'semantic', scope: 'team', kind: 'pitfall', title: id, summary: `tóm tắt ${id}`, paths: [], tags: [], links: [], status: 'active',
  provenance: { source: 'team', version: 'v1', ...(sources ? { sources } : {}) }, ...o,
});
const REF = { root: '/repo', configSha: 'b'.repeat(40) };
const OLD = 'a'.repeat(40);

function setup(files: string[], ratio = 0, newest: string | null = OLD) {
  const calls = { files: 0, asks: 0, newest: [] as string[][], ratio: [] as string[][] };
  const errors: unknown[] = [];
  let fail = false;
  const git: VerifyGit = {
    changedSince: async (_root, to, items) => {
      calls.asks++;
      return items.map(({ shas, globs }) => {
        calls.newest.push([...shas]);
        if (newest === null || newest === to) return newest === null ? null : { from: newest, ratio: 0 };
        calls.ratio.push([newest, to, ...globs]);
        return fail || globs.includes('src/hong.ts') ? new Error('git hỏng') : { from: newest, ratio };
      });
    },
  };
  const mark = createVerifyMarker({ files: async () => (calls.files++, files), git, onError: (e) => errors.push(e) });
  return { mark, calls, errors, breakGit: (v: boolean) => (fail = v) };
}
const reasons = (m: ReadonlyMap<string, { reason: string }>) => Object.fromEntries([...m].map(([id, r]) => [id, r.reason]));

describe('cần xác minh (F15 R42, T-15-07)', () => {
  it('điều kiện 1: glob trong `paths` không khớp file nào ở commit base (file xoá / đổi tên); còn khớp thì không nhãn', async () => {
    const { mark, calls } = setup(['src/auth/session.ts', 'src/[id].ts']);
    const m = await mark(REF, [
      unit('token-mat', { paths: ['src/auth/token.ts', 'src/auth/**'] }),
      unit('auth-con', { paths: ['src/auth/**', 'src/[id].ts'] }),
      unit('nhieu', { paths: ['a/1.ts', 'a/2.ts', 'a/3.ts', 'a/4.ts', 'a/5.ts'] }),
    ]);
    expect(reasons(m)).toEqual({
      'token-mat': 'Không còn file nào khớp `paths` ở commit base: src/auth/token.ts',
      nhieu: 'Không còn file nào khớp `paths` ở commit base: a/1.ts, a/2.ts, a/3.ts và 2 mục khác',
    });
    // Mục chưa có `sources[].sha` thì không hỏi git; danh sách file đọc một lần cho cả lượt.
    expect([calls.files, calls.newest.length]).toEqual([1, 0]);
  });

  it('điều kiện 3: nguồn `doc` không còn ở commit base', async () => {
    const { mark } = setup(['src/a.ts', 'docs/adr/001.md']);
    const m = await mark(REF, [
      unit('doc-mat', { paths: ['src/a.ts'] }, [{ pr: 3 }, { doc: 'docs/adr/009.md' }]),
      unit('doc-con', { paths: ['src/a.ts'] }, [{ doc: './docs/adr/001.md' }]),
    ]);
    expect(reasons(m)).toEqual({ 'doc-mat': 'Tài liệu nguồn không còn ở commit base: docs/adr/009.md' });
  });

  it('điều kiện 2: đổi > 50 % số dòng từ `sources[].sha` mới nhất (đúng 50 % chưa tính); điều kiện trước đã đúng thì không hỏi git', async () => {
    const files = ['src/a.ts'];
    const s = setup(files, 0.62);
    const m = await s.mark(REF, [unit('doi-nhieu', { paths: ['src/**'] }, [{ sha: '1234567' }, { pr: 9 }, { sha: 'abcdef0' }]), unit('mat', { paths: ['src/x.ts'] }, [{ sha: '1234567' }])]);
    expect(reasons(m)).toEqual({ 'doi-nhieu': `File trong \`paths\` đổi 62 % số dòng từ ${OLD.slice(0, 7)}`, mat: 'Không còn file nào khớp `paths` ở commit base: src/x.ts' });
    expect(s.calls.newest).toEqual([['1234567', 'abcdef0']]);
    expect(s.calls.ratio).toEqual([[OLD, REF.configSha, 'src/**']]);
    expect((await setup(files, VERIFY_LIMITS.changedRatio).mark(REF, [unit('vua-nua', { paths: ['src/**'] }, [{ sha: '1234567' }])])).size).toBe(0);
    // Không còn sha nào ở repo, hay sha mới nhất là chính commit base: không đo.
    for (const newest of [null, REF.configSha]) {
      const t = setup(files, 0.9, newest);
      expect((await t.mark(REF, [unit('x', { paths: ['src/**'] }, [{ sha: '1234567' }])])).size).toBe(0);
      expect(t.calls.ratio).toEqual([]);
    }
  });

  it('chỉ mục active, không phải episode; lỗi git không nhãn và không nhớ, lần sau kiểm lại; kết quả đúng được nhớ theo commit base', async () => {
    const s = setup(['src/a.ts'], 0.9);
    const units = [
      unit('ep', { kind: 'episode', tier: 'episodic', scope: 'local', paths: ['src/mat.ts'] }),
      unit('cu', { status: 'deprecated', paths: ['src/mat.ts'] }),
      unit('doi', { paths: ['src/a.ts'] }, [{ sha: '1234567' }]),
    ];
    s.breakGit(true);
    expect((await s.mark(REF, units)).size).toBe(0);
    expect(s.errors).toHaveLength(1);
    s.breakGit(false);
    expect(reasons(await s.mark(REF, units))).toEqual({ doi: `File trong \`paths\` đổi 90 % số dòng từ ${OLD.slice(0, 7)}` });
    await s.mark(REF, units);
    expect([s.calls.files, s.calls.ratio.length]).toEqual([1, 2]);
    await s.mark({ ...REF, configSha: 'c'.repeat(40) }, units);
    expect([s.calls.files, s.calls.ratio.length]).toEqual([2, 3]);
  });

  it('mục có `sources[].sha` mà không có `paths` (ví dụ `decision` chỉ trích commit): không hỏi git, không đo trên cả repo', async () => {
    const s = setup(['src/a.ts'], 0.9);
    expect((await s.mark(REF, [unit('chi-commit', { kind: 'decision' }, [{ sha: '1234567' }])])).size).toBe(0);
    expect([s.calls.newest.length, s.calls.ratio.length]).toEqual([0, 0]);
  });

  it(`bộ nhớ kết quả giữ tối đa ${VERIFY_LIMITS.cache} dòng: dòng cũ nhất bị bỏ và kiểm lại, dòng mới vẫn dùng lại`, async () => {
    const s = setup(['src/a.ts'], 0.1);
    const units = Array.from({ length: VERIFY_LIMITS.cache + 1 }, (_, i) => unit(`muc-${i}`, { paths: ['src/a.ts'] }, [{ sha: '1234567' }]));
    await s.mark(REF, units);
    expect(s.calls.ratio).toHaveLength(VERIFY_LIMITS.cache + 1);
    await s.mark(REF, [units.at(-1) as MemoryUnit]);
    expect(s.calls.ratio).toHaveLength(VERIFY_LIMITS.cache + 1);
    await s.mark(REF, [units[0] as MemoryUnit]);
    expect(s.calls.ratio).toHaveLength(VERIFY_LIMITS.cache + 2);
  });

  it('T-15-24: nhiều mục hỏi git đúng một lượt; mục lỗi chỉ mình nó mất nhãn và được hỏi lại; cả lượt lỗi thì báo cho từng mục, không ném', async () => {
    const s = setup(['src/a.ts', 'src/hong.ts'], 0.9);
    const units = [
      ...Array.from({ length: 20 }, (_, i) => unit(`doi-${i}`, { paths: ['src/a.ts'] }, [{ sha: '1234567' }])),
      unit('hong', { paths: ['src/hong.ts'] }, [{ sha: '1234567' }]),
      unit('mat', { paths: ['src/x.ts'] }),
    ];
    const m = await s.mark(REF, units);
    expect([s.calls.asks, s.calls.ratio.length]).toEqual([1, 21]);
    // Thứ tự nhãn theo thứ tự mục đưa vào, không theo lượt hỏi.
    expect([...m.keys()]).toEqual([...units.slice(0, 20).map((u) => u.id), 'mat']);
    expect(s.errors.map(String)).toEqual([expect.stringContaining('cho hong')]);
    await s.mark(REF, units);
    expect([s.calls.asks, s.calls.ratio.length]).toEqual([2, 22]);

    const errors: unknown[] = [];
    const broken = createVerifyMarker({ files: async () => ['src/a.ts'], git: { changedSince: () => Promise.reject(new Error('git chết')) }, onError: (e) => errors.push(e) });
    expect([...(await broken(REF, units)).keys()]).toEqual(['hong', 'mat']);
    expect(errors).toHaveLength(20);
  });

  it('danh sách file ở commit base đọc lỗi: không nhãn, lần sau đọc lại', async () => {
    let n = 0;
    const errors: unknown[] = [];
    const git: VerifyGit = { changedSince: async (_root, _to, items) => items.map(() => null) };
    const mark = createVerifyMarker({ files: async () => (n++ === 0 ? Promise.reject(new Error('ls-tree hỏng')) : []), git, onError: (e) => errors.push(e) });
    expect((await mark(REF, [unit('a', { paths: ['src/a.ts'] })])).size).toBe(0);
    expect(errors).toHaveLength(1);
    expect((await mark(REF, [unit('a', { paths: ['src/a.ts'] })])).size).toBe(1);
  });
});

// Index giả như `score.test.ts`: `paths` khớp theo glob, `fts` chỉ trả tín hiệu `tags`.
const globRe = (g: string) => new RegExp(`^${g.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*/g, '§').replace(/\*/g, '[^/]*').replace(/§/g, '.*')}$`);
function indexes(units: readonly MemoryUnit[]): IndexSet {
  const mk = (id: string, q: (x: IndexQuery) => IndexHit[]): MemoryIndex => ({ id, build: async () => {}, query: q });
  return {
    fts: mk('fts', ({ text = '' }) => units.filter((u) => u.tags.some((t) => text.includes(t))).map((u) => ({ unitId: u.id, signal: 'tags', raw: 1 }))),
    paths: mk('paths', ({ paths = [] }) => units.filter((u) => u.paths.some((g) => paths.some((f) => globRe(g).test(f)))).map((u) => ({ unitId: u.id, signal: 'paths', raw: 1 }))),
    links: mk('links', ({ unitIds = [] }) => units.filter((u) => units.some((s) => unitIds.includes(s.id) && s.links.includes(u.id))).map((u) => ({ unitId: u.id, signal: 'link', raw: 1 }))),
  };
}
const ctx: RetrievalContext = {
  projectId: 'p', request: 'Sửa lỗi refresh token', sessionTitle: 'Sửa lỗi refresh', stepId: 'implement', role: 'implementer', workflowId: 'implement',
  diffFiles: ['src/auth/client.ts'], requestFiles: [], findings: [], level: 'standard',
};

describe('cần xác minh khi chọn và chèn (F15 R24, R26, R45, T-15-07)', () => {
  it('AC-15-22: xoá src/auth/token.ts ở base → auth-token-refresh có nhãn "cần xác minh", bị trừ 2 điểm, khối hiện nhãn; unit gốc không đổi', async () => {
    const units = [
      unit('auth-token-refresh', { paths: ['src/auth/token.ts', 'src/auth/client.ts'], tags: ['refresh'], links: ['api-retry'] }),
      unit('auth-client', { paths: ['src/auth/client.ts'], links: ['api-retry'] }),
      unit('api-retry', { paths: ['src/api/**'] }),
      unit('khong-lien-quan', { paths: ['src/mat.ts'] }),
    ];
    const lookup = (id: string) => units.find((u) => u.id === id);
    const s = setup(['src/auth/client.ts', 'src/api/retry.ts']);
    const checked: string[] = [];
    const mark = (us: readonly MemoryUnit[]) => (checked.push(...us.map((u) => u.id)), s.mark(REF, us));
    const { selection, units: marked } = await retrieveVerified(createScoreStrategy, lookup, mark, ctx, indexes(units), 10_000);

    const scores = Object.fromEntries(selection.items.map((i) => [i.unitId, [i.score, i.signals.map((x) => x.name).join('+')]]));
    expect(scores).toEqual({ 'auth-client': [3, 'paths'], 'auth-token-refresh': [4 + SCORE_WEIGHTS.needsVerify, 'needs_verify+paths+tags'] });
    // Chỉ kiểm mục có thể được chọn ở lần đầu (`khong-lien-quan` không khớp gì nên không kiểm dù `paths` đã mất).
    expect(checked.sort()).toEqual(['auth-client', 'auth-token-refresh']);
    expect(marked('auth-token-refresh')?.needsVerify).toEqual({ reason: 'Không còn file nào khớp `paths` ở commit base: src/auth/token.ts' });
    expect(lookup('auth-token-refresh')?.needsVerify).toBeUndefined();

    const block = packMemory(selection, marked, 10_000, 'standard').text ?? '';
    expect(block).toContain('- [auth-token-refresh] (pitfall, cần xác minh) tóm tắt auth-token-refresh');
    expect(block).toContain('- [auth-client] (pitfall) tóm tắt auth-client');
  });

  it('mục chắc chắn bị trừ điểm thì unit nó liên kết tới cũng mất +1 (lần chạy lại tính lại vùng); không có nhãn thì dùng nguyên lần đầu', async () => {
    const units = [unit('chinh', { paths: ['src/auth/**'], tags: ['refresh'], links: ['lan-can'] }), unit('lan-can', { paths: ['src/auth/**'] })];
    const lookup = (id: string) => units.find((u) => u.id === id);
    const plain = await retrieveVerified(createScoreStrategy, lookup, async () => new Map(), { ...ctx, request: 'refresh' }, indexes(units), 10_000);
    expect(plain.units).toBe(lookup);
    expect(plain.selection.items.map((i) => `${i.unitId}:${i.score}`)).toEqual(['chinh:4', 'lan-can:4']);

    const marks = new Map([['chinh', { reason: 'đổi' }]]);
    const r = await retrieveVerified(createScoreStrategy, lookup, async () => marks, { ...ctx, request: 'refresh' }, indexes(units), 10_000);
    expect(r.selection.items.map((i) => `${i.unitId}:${i.score}`)).toEqual(['lan-can:3', 'chinh:2']);
    expect(withVerify(lookup, marks)('lan-can')).toBe(units[1]);
  });
});
