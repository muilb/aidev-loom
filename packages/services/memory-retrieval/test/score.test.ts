// `score@1` (F15 R24) — T-15-06. Index giả trả đúng tín hiệu của index thật (T-15-05): `fts` (BM25) + `tags`, `paths`,
// `link` (chiều đi) + `backlink`.
import type { IndexQuery, MemoryIndex, MemoryUnit, RetrievalContext, Selection } from '@aidev/contracts';
import { describe, expect, it } from 'vitest';
import { EPISODE_TAGS } from '../src/context.ts';
import { createScoreStrategy, SCORE_ID, SCORE_WEIGHTS, SCORE_ZONES } from '../src/score.ts';
import { ctx, type Fake, indexes, lookup, unit } from './helpers/score.ts';

const run = (units: MemoryUnit[], c: Partial<RetrievalContext> = {}, fake: Fake = {}) => createScoreStrategy(lookup(units)).retrieve(ctx(c), indexes(units, fake), 10_000);
const brief = (s: Selection) => s.items.map((i) => `${i.unitId}:${i.level}:${i.score}:${i.reason}:${i.signals.map((x) => `${x.name}=${x.value}`).join('+')}`);

describe('score@1 (F15 R24, T-15-06)', () => {
  it('vùng: ≥ 4 chắc chắn (engine), 2 – < 4 không chắc (default, Phase 2 không hỏi Jev), < 2 bỏ; thứ tự điểm giảm dần rồi id', () => {
    const units = [
      unit('auth-token', { paths: ['src/auth/**'], tags: ['refresh'] }), // 3 + 1 = 4
      unit('auth-store', { paths: ['src/auth/**'] }), // 3
      unit('refresh-note'), // fts 2 → 2
      unit('token-misc'), // fts 0,5 → bỏ
    ];
    const sel = run(units, {}, { bm25: { 'refresh-note': 8, 'token-misc': 2 } });
    expect(brief(sel)).toEqual([
      'auth-token:summary:4:engine:paths=3+tags=1',
      'auth-store:summary:3:default:paths=3',
      'refresh-note:summary:2:default:fts=2',
    ]);
    expect(sel.trace).toMatchObject({ strategy: SCORE_ID, files: 1, certain: 1, uncertain: 2, missing: [] });
    expect(SCORE_ZONES).toEqual({ certain: 4, uncertain: 2 });
  });

  it('AC-15-06 (một phần: FTS / tag): BM25 chia cho điểm cao nhất rồi nhân 2; tag khớp từ trong yêu cầu, id workflow, vai trò (kể cả tiếng Nhật); tag của episode không tính', () => {
    // Loại `domain`: không nhận điểm vai trò review.
    const units = [
      unit('refresh-a'), unit('refresh-b', { paths: ['src/**'] }),
      unit('t-wf', { tags: ['implement'] }), unit('t-role', { tags: ['reviewer'] }), unit('t-ja', { tags: ['認証'] }), unit('t-part', { tags: ['ref'] }),
    ].map((u) => ({ ...u, kind: 'domain' }));
    const sel = run(units, { request: 'Sửa lỗi refresh 認証のバグ', role: 'reviewer' }, { bm25: { 'refresh-a': 6, 'refresh-b': 3 } });
    const score = (id: string) => sel.items.find((i) => i.unitId === id)?.signals;
    expect(score('refresh-a')).toEqual([{ name: 'fts', value: 2 }]);
    expect(score('refresh-b')).toEqual([{ name: 'fts', value: 1 }, { name: 'paths', value: 3 }]);
    // Tag +1 là < 2: chỉ có tag thì bỏ; thêm paths thì đủ vùng chắc chắn.
    expect(sel.items.map((i) => i.unitId)).toEqual(['refresh-b', 'refresh-a']);
    const withPaths = units.map((u) => (u.id.startsWith('t-') ? { ...u, paths: ['src/**'] } : { ...u, paths: [] }));
    const sel2 = run(withPaths, { request: 'Sửa lỗi refresh 認証のバグ', role: 'reviewer' }, { bm25: {} });
    expect(brief(sel2)).toEqual(['t-ja:summary:4:engine:paths=3+tags=1', 't-role:summary:4:engine:paths=3+tags=1', 't-wf:summary:4:engine:paths=3+tags=1', 't-part:summary:3:default:paths=3']);
  });

  it('FTS hỏi trên yêu cầu + tiêu đề + tiêu đề finding; MOC có paths khớp vẫn vào cấp map dù điểm dưới 2 (cần xác minh)', () => {
    const units = [unit('race-note'), unit('auth-moc', { kind: 'moc', paths: ['src/auth/**'], needsVerify: { reason: 'đổi' } })];
    const sel = run(units, { request: 'Sửa lỗi', sessionTitle: 'x', findings: [{ title: 'thiếu test race 2 tab', files: [] }] }, { bm25: { 'race-note': 3 } });
    expect(brief(sel)).toEqual(['race-note:summary:2:default:fts=2', 'auth-moc:map:1:engine:needs_verify=-2+paths=3']);
  });

  it('AC-15-05: mục deprecated / superseded không bao giờ là ứng viên, kể cả khi khớp mọi tín hiệu', () => {
    const units = [unit('auth-cu', { paths: ['src/auth/**'], tags: ['refresh'], status: 'superseded' }), unit('auth-bo', { paths: ['src/auth/**'], status: 'deprecated' })];
    expect(run(units, {}, { bm25: { 'auth-cu': 9 } }).items).toEqual([]);
  });

  it('MOC có paths khớp luôn vào ở cấp map; MOC chỉ khớp chữ thì như mục thường', () => {
    const units = [unit('auth-moc', { kind: 'moc', paths: ['src/auth/**'] }), unit('ui-moc', { kind: 'moc', paths: ['apps/**'] }), unit('refresh-moc', { kind: 'moc' })];
    expect(brief(run(units, {}, { bm25: { 'refresh-moc': 5 } }))).toEqual(['auth-moc:map:3:engine:paths=3', 'refresh-moc:summary:2:default:fts=2']);
  });

  it('liên kết: +1 cho unit được một unit vùng chắc chắn liên kết tới (chiều đi, 1 bước); backlink và unit vùng không chắc không tính', () => {
    const units = [
      unit('auth-token', { paths: ['src/auth/**'], tags: ['refresh'], links: ['session-store'] }), // 4 → chắc chắn
      unit('auth-store', { paths: ['src/auth/**'], links: ['cache-x'] }), // 3 → không chắc, link của nó không tính
      unit('session-store', { links: ['deep-x'] }), // chỉ link +1 → bỏ
      unit('cache-x'), unit('deep-x'),
      unit('refresh-api', { links: ['auth-token'] }), // backlink tới mục chắc chắn: không tính
    ];
    const calls: IndexQuery[] = [];
    const sel = createScoreStrategy(lookup(units)).retrieve(ctx(), indexes(units, { bm25: { 'refresh-api': 4 } }, calls), 10_000);
    expect(brief(sel)).toEqual(['auth-token:summary:4:engine:paths=3+tags=1', 'auth-store:summary:3:default:paths=3', 'refresh-api:summary:2:default:fts=2']);
    expect(calls.filter((c) => c.unitIds)).toEqual([{ unitIds: ['auth-token'], limit: 500 }]);
    // Thêm tín hiệu cho session-store tới 1 → link +1 đưa lên vùng không chắc.
    const more = units.map((u) => (u.id === 'session-store' ? { ...u, tags: ['refresh'] } : u));
    expect(brief(run(more))).toContain('session-store:summary:2:default:link=1+tags=1');
  });

  it('vai trò review: convention / pitfall +0,5; vai trò khác không cộng', () => {
    const units = [unit('a-conv', { kind: 'convention', paths: ['src/**'] }), unit('b-dom', { kind: 'domain', paths: ['src/**'] }), unit('c-pit', { paths: ['src/**'] })];
    expect(brief(run(units, { role: 'reviewer' }))).toEqual(['a-conv:summary:3.5:default:paths=3+role=0.5', 'c-pit:summary:3.5:default:paths=3+role=0.5', 'b-dom:summary:3:default:paths=3']);
    expect(run(units, { role: 'implementer' }).items.every((i) => i.score === 3)).toBe(true);
    expect(SCORE_WEIGHTS.role).toBe(0.5);
  });

  it('episode cùng file: +2 khi có finding hay check fail; không có thì bỏ; episode không nhận +3 của paths', () => {
    const ep = (id: string, tags: string[]) => unit(id, { kind: 'episode', tier: 'episodic', scope: 'local', paths: ['src/auth/token.ts'], tags });
    const units = [ep('episode:a', [EPISODE_TAGS.finding]), ep('episode:b', [EPISODE_TAGS.checkFailed]), ep('episode:c', []), { ...ep('episode:d', [EPISODE_TAGS.finding]), paths: ['src/khac.ts'] }];
    expect(brief(run(units))).toEqual(['episode:a:summary:2:default:episode=2', 'episode:b:summary:2:default:episode=2']);
  });

  it('cần xác minh (R42) −2', () => {
    const units = [unit('auth-cu', { paths: ['src/auth/**'], tags: ['refresh'], needsVerify: { reason: 'file đổi' } })];
    expect(brief(run(units))).toEqual(['auth-cu:summary:2:default:needs_verify=-2+paths=3+tags=1']);
  });

  it('AC-15-14 (một phần: chỉ điểm engine): không có lý do `jev`; thiếu index thì chấm bằng phần còn lại; không file → không hỏi paths', () => {
    const units = [unit('auth-token', { paths: ['src/auth/**'], tags: ['refresh'] })];
    const all = indexes(units);
    const onlyPaths = createScoreStrategy(lookup(units)).retrieve(ctx(), { paths: all['paths'] as MemoryIndex }, 10_000);
    expect(brief(onlyPaths)).toEqual(['auth-token:summary:3:default:paths=3']);
    expect(onlyPaths.trace).toMatchObject({ missing: ['fts', 'links'] });
    const calls: IndexQuery[] = [];
    createScoreStrategy(lookup(units)).retrieve(ctx({ diffFiles: [] }), indexes(units, {}, calls), 10_000);
    expect(calls.some((c) => c.paths)).toBe(false);
    expect(run(units).items.every((i) => i.reason !== 'jev')).toBe(true);
  });
});
