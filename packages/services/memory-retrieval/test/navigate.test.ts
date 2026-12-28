// `navigate@1` (F15 R25) và chế độ shadow (R29) — T-15-11. Index giả theo đúng interface contracts (`MemoryIndex`): `paths`
// so glob của unit với file, `links` trả lân cận 1 bước cả hai chiều. Index thật (T-15-05) thay vào ở T-15-10.
import { MemoryUsageRecordSchema, type IndexHit, type IndexQuery, type IndexSet, type MemoryIndex, type MemoryUnit, type RetrievalContext, type RetrievalStrategy, type Selection } from '@aidev/contracts';
import { describe, expect, it, vi } from 'vitest';
import { contextFiles, tagMatcher } from '../src/context.ts';
import { createNavigateStrategy, NAVIGATE_ID } from '../src/navigate.ts';
import { runShadow, SHADOW_BUDGET_MS, shadowUsage } from '../src/shadow.ts';

const unit = (id: string, o: Partial<MemoryUnit> = {}): MemoryUnit => ({
  id, tier: 'semantic', scope: 'team', kind: 'pitfall', title: id, summary: `tóm tắt ${id}`, paths: [], tags: [], links: [], status: 'active',
  provenance: { source: 'team', version: 'v1', path: `.aidev/memory/${id}.md` }, ...o,
});

const UNITS: MemoryUnit[] = [
  unit('auth-moc', { kind: 'moc', paths: ['src/auth/**'], links: ['auth-token-refresh', 'auth-login', 'auth-old', 'api-error-format', 'khong-co', 'ui-moc'] }),
  unit('auth-token-refresh', { paths: ['src/auth/**'], tags: ['auth'], links: ['session-store'] }),
  unit('auth-login', { paths: ['src/auth/login.ts'], tags: ['OAuth'] }),
  unit('auth-old', { paths: ['src/auth/**'], status: 'superseded' }),
  unit('api-error-format', { paths: ['src/api/**'], tags: ['api'] }),
  unit('session-store', { paths: ['src/session/**'] }),
  unit('cache-note', { paths: ['src/cache/**'], links: ['session-store'] }),
  // Khớp `paths` nhưng không MOC nào liệt kê: `navigate@1` chỉ đi qua mục lục, không chọn.
  unit('stray-note', { paths: ['src/auth/**'] }),
  unit('ui-moc', { kind: 'moc', paths: ['apps/ui/**'] }),
];

const globRe = (g: string) => new RegExp(`^${g.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*/g, '§').replace(/\*/g, '[^/]*').replace(/\?/g, '[^/]').replace(/§/g, '.*')}$`);

function indexes(units: readonly MemoryUnit[], o: { shuffle?: boolean } = {}): { set: { paths: MemoryIndex; links: MemoryIndex; fts: MemoryIndex }; calls: Record<string, IndexQuery[]> } {
  const calls: Record<string, IndexQuery[]> = { paths: [], links: [], fts: [] };
  const order = (hits: IndexHit[]) => (o.shuffle ? hits.reverse() : hits);
  const mk = (id: string, query: (q: IndexQuery) => IndexHit[]): MemoryIndex => ({
    id, build: async () => {}, query: (q) => { calls[id]?.push(q); return query(q); },
  });
  const set = {
    paths: mk('paths', (q) => order(units.filter((u) => u.paths.some((g) => (q.paths ?? []).some((f) => globRe(g).test(f)))).map((u) => ({ unitId: u.id, signal: 'paths', raw: 1 })))),
    links: mk('links', (q) => {
      const ids = new Set(q.unitIds ?? []);
      const linked = (u: MemoryUnit) => u.links.some((l) => l !== u.id && ids.has(l)) || [...ids].some((i) => i !== u.id && units.find((x) => x.id === i)?.links.includes(u.id));
      return order(units.filter(linked).map((u) => ({ unitId: u.id, signal: 'link', raw: 1 })));
    }),
    fts: mk('fts', () => { throw new Error('navigate@1 không được dùng FTS'); }),
  };
  return { set, calls };
}
const set = (units: readonly MemoryUnit[], o: { shuffle?: boolean } = {}): IndexSet => indexes(units, o).set;

const lookup = (units: readonly MemoryUnit[]) => (id: string) => units.find((u) => u.id === id);

const ctx = (o: Partial<RetrievalContext> = {}): RetrievalContext => ({
  projectId: 'p1', request: 'Sửa lỗi refresh token khi đăng nhập oauth', sessionTitle: 'Sửa lỗi refresh', stepId: 'implement', role: 'coder',
  workflowId: 'implement', diffFiles: ['src/auth/token.ts'], requestFiles: [], findings: [], level: 'standard', ...o,
});

const brief = (s: Selection) => s.items.map((i) => `${i.unitId}:${i.level}:${i.score}:${i.signals.map((x) => x.name).join('+')}`);

describe('navigate@1 (F15 R25, T-15-11)', () => {
  it('file → MOC khớp paths → mục MOC liệt kê có paths / tags khớp → liên kết 1 bước; thứ tự theo số tín hiệu rồi id', () => {
    const ix = indexes(UNITS);
    const sel = createNavigateStrategy(lookup(UNITS)).retrieve(ctx(), ix.set, 10_000);
    expect(brief(sel)).toEqual([
      // paths + tags ('auth' không phải từ trong yêu cầu; 'oauth' là từ trong yêu cầu).
      'auth-login:summary:1:tags',
      'auth-moc:map:1:moc_paths',
      'auth-token-refresh:summary:1:paths',
      'session-store:summary:1:link',
    ]);
    // `auth-old` superseded, `api-error-format` không khớp, `khong-co` không tồn tại, `ui-moc` là MOC khác không khớp file,
    // `stray-note` không được MOC liệt kê, `cache-note` không liên kết với mục nào đã chọn → không có.
    expect(sel.items.every((i) => i.reason === 'engine')).toBe(true);
    expect(sel.trace).toMatchObject({ strategy: NAVIGATE_ID, files: 1, mocs: ['auth-moc'], missing: [] });
    expect(ix.calls['fts']).toEqual([]);
    expect(ix.calls['links']).toEqual([{ unitIds: ['auth-login', 'auth-token-refresh'], limit: 500 }]);
  });

  it('mục khớp nhiều tín hiệu đứng trước; liên kết tới mục đã chọn cộng thêm tín hiệu `link`', () => {
    const units = UNITS.map((u) => (u.id === 'auth-login' ? { ...u, paths: ['src/auth/**'], links: ['auth-token-refresh'] } : u));
    const sel = createNavigateStrategy(lookup(units)).retrieve(ctx({ request: 'auth: sửa refresh oauth' }), set(units), 10_000);
    expect(brief(sel)).toEqual([
      'auth-login:summary:3:link+paths+tags',
      'auth-token-refresh:summary:3:link+paths+tags',
      'auth-moc:map:1:moc_paths',
      'session-store:summary:1:link',
    ]);
  });

  it('MOC con được MOC cha liệt kê chỉ vào một lần ở cấp `map`, không tính thêm tín hiệu của mục chi tiết', () => {
    const units = [...UNITS.map((u) => (u.id === 'auth-moc' ? { ...u, links: [...u.links, 'auth-api-moc'] } : u)), unit('auth-api-moc', { kind: 'moc', paths: ['src/auth/**'], tags: ['oauth'] })];
    const sel = createNavigateStrategy(lookup(units)).retrieve(ctx(), set(units), 10_000);
    expect(brief(sel).filter((s) => s.startsWith('auth-api-moc') || s.startsWith('auth-moc'))).toEqual(['auth-api-moc:map:1:moc_paths', 'auth-moc:map:1:moc_paths']);
  });

  it('tất định: cùng đầu vào cho cùng kết quả, dù thứ tự file trong ngữ cảnh và thứ tự kết quả của index khác nhau', () => {
    const files = ['src/auth/token.ts', 'src/auth/login.ts'];
    const a = createNavigateStrategy(lookup(UNITS)).retrieve(ctx({ diffFiles: files }), set(UNITS), 10_000);
    const b = createNavigateStrategy(lookup(UNITS)).retrieve(ctx({ diffFiles: [...files].reverse(), requestFiles: ['src/auth/token.ts'] }), set(UNITS, { shuffle: true }), 10_000);
    expect(JSON.stringify(b)).toBe(JSON.stringify(a));
    expect(brief(a)[0]).toBe('auth-login:summary:2:paths+tags');
  });

  it('file của finding đang mở cũng là điểm vào; không có file nào → không chọn gì và không hỏi index', () => {
    const fromFinding = createNavigateStrategy(lookup(UNITS)).retrieve(ctx({ diffFiles: [], findings: [{ title: 'race', files: ['src/auth/a.ts'] }] }), set(UNITS), 10_000);
    expect(brief(fromFinding)).toContain('auth-moc:map:1:moc_paths');
    const ix = indexes(UNITS);
    const none = createNavigateStrategy(lookup(UNITS)).retrieve(ctx({ diffFiles: [] }), ix.set, 10_000);
    expect(none.items).toEqual([]);
    expect(ix.calls['paths']).toEqual([]);
  });

  it('thiếu index `paths` → không chọn gì; thiếu `links` → bỏ bước liên kết, phần còn lại như cũ', () => {
    const { paths, links, fts } = indexes(UNITS).set;
    const noPaths = createNavigateStrategy(lookup(UNITS)).retrieve(ctx(), { links, fts }, 10_000);
    expect(noPaths).toEqual({ items: [], trace: { strategy: NAVIGATE_ID, files: 1, mocs: [], missing: ['paths'] } });
    const noLinks = createNavigateStrategy(lookup(UNITS)).retrieve(ctx(), { paths }, 10_000);
    expect(brief(noLinks)).toEqual(['auth-login:summary:1:tags', 'auth-moc:map:1:moc_paths', 'auth-token-refresh:summary:1:paths']);
    expect(noLinks.trace).toMatchObject({ missing: ['links'] });
  });

  it('mục deprecated / superseded không bao giờ được chọn, kể cả khi là MOC hay là liên kết', () => {
    const units = UNITS.map((u) => (u.id === 'session-store' ? { ...u, status: 'deprecated' as const } : u));
    expect(brief(createNavigateStrategy(lookup(units)).retrieve(ctx(), set(units), 10_000))).not.toContain('session-store:summary:1:link');
    const oldMoc = UNITS.map((u) => (u.id === 'auth-moc' ? { ...u, status: 'superseded' as const } : u));
    expect(createNavigateStrategy(lookup(oldMoc)).retrieve(ctx(), set(oldMoc), 10_000).items).toEqual([]);
  });
});

describe('ngữ cảnh truy xuất dùng chung (R23, R24)', () => {
  it('contextFiles gộp file diff, file trong yêu cầu, file finding; không trùng, có thứ tự', () => {
    expect(contextFiles(ctx({ diffFiles: ['b.ts', 'a.ts'], requestFiles: ['a.ts', ''], findings: [{ title: 't', files: ['c.ts', 'b.ts'] }] }))).toEqual(['a.ts', 'b.ts', 'c.ts']);
  });

  it('tag khớp từ trong yêu cầu, id workflow, vai trò; không phân biệt hoa thường; không khớp một phần của từ; tiếng Nhật so chuỗi con', () => {
    const hit = tagMatcher(ctx({ request: 'Fix OAuth refresh — 認証のバグを直す', workflowId: 'implement', role: 'reviewer' }));
    expect(['oauth', 'OAUTH', 'implement', 'Reviewer', '認証', 'ｏａｕｔｈ'].map(hit)).toEqual([true, true, true, true, true, true]);
    expect(['auth', 'oau', 'バグ修正', '', 'implementation'].map(hit)).toEqual([false, false, false, false, false]);
  });
});

describe('chế độ shadow (F15 R29, T-15-11)', () => {
  const sel = (id: string): Selection => ({ items: [{ unitId: id, level: 'summary', score: 1, signals: [{ name: 'paths', value: 1 }], reason: 'engine' }], trace: null });
  /** Đồng hồ giả: mỗi chiến lược "chạy" đúng số mili giây cho trước. */
  function clocked(costs: Record<string, number>) {
    let t = 1000;
    const strategies = Object.keys(costs).map((id) => ({
      id: id as RetrievalStrategy['id'],
      retrieve: vi.fn(() => {
        t += costs[id] ?? 0;
        if (id.startsWith('loi')) throw new Error('hỏng');
        return sel(`unit-${id}`);
      }),
    }));
    return { strategies, now: () => t };
  }

  it('AC-15-10: tổng shadow quá 200 ms → bỏ kết quả của chiến lược làm vượt trần và không chạy phần còn lại (shadow_skipped)', () => {
    const { strategies, now } = clocked({ 'navigate@1': 50, 'cham@1': 180, 'sau@1': 1 });
    const r = runShadow(strategies, ctx(), {}, 10_000, now);
    expect(r.runs.map((x) => [x.strategy, x.ms])).toEqual([['navigate@1', 50]]);
    expect(r.skipped).toEqual([{ strategy: 'cham@1', reason: 'time' }, { strategy: 'sau@1', reason: 'time' }]);
    expect(strategies[2]?.retrieve).not.toHaveBeenCalled();
    expect(r.ms).toBe(230);
    expect(SHADOW_BUDGET_MS).toBe(200);
  });

  it('AC-15-10: đúng 200 ms vẫn giữ; chiến lược shadow ném lỗi bị bỏ (`error`), các chiến lược khác vẫn chạy', () => {
    const { strategies, now } = clocked({ 'a@1': 120, 'loi@1': 5, 'b@1': 75 });
    const r = runShadow(strategies, ctx(), {}, 10_000, now);
    expect(r.runs.map((x) => x.strategy)).toEqual(['a@1', 'b@1']);
    expect(r.skipped).toEqual([{ strategy: 'loi@1', reason: 'error' }]);
  });

  it('AC-15-09 (một phần: dòng memory_usage): mỗi unit chọn một dòng `mode: shadow`, đúng schema; token là ước lượng, không gọi API', () => {
    const ix = indexes(UNITS);
    const r = runShadow([createNavigateStrategy(lookup(UNITS))], ctx(), ix.set, 10_000);
    expect(r.skipped).toEqual([]);
    const run = r.runs[0];
    const first = run?.selection.items[0];
    if (!run || !first) throw new Error('navigate@1 phải chọn được mục');
    const tokens = vi.fn((_id: string, level: string) => (level === 'map' ? 12.4 : 40));
    const rows = shadowUsage({ ...run, selection: { ...run.selection, items: [...run.selection.items, { ...first, unitId: 'da-xoa' }] } }, lookup(UNITS), tokens);
    expect(rows.map((x) => MemoryUsageRecordSchema.parse(x))).toEqual(rows);
    expect(rows.map((x) => [x.unitId, x.mode, x.strategy, x.level, x.tokensEst, x.decisionId])).toEqual([
      ['auth-login', 'shadow', 'navigate@1', 'summary', 40, null],
      ['auth-moc', 'shadow', 'navigate@1', 'map', 12, null],
      ['auth-token-refresh', 'shadow', 'navigate@1', 'summary', 40, null],
      ['session-store', 'shadow', 'navigate@1', 'summary', 40, null],
    ]);
    expect(rows.every((x) => x.kind === 'injected' && x.scope === 'team' && x.tier === 'semantic')).toBe(true);
    // Shadow không dùng FTS (navigate@1), không nhận decider: ngữ cảnh R23 không có cổng Jev ở Phase 2.
    expect(ix.calls['fts']).toEqual([]);
    expect(Object.keys(ctx())).not.toContain('decider');
  });
});
