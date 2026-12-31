// T-07-07: gộp kết quả các reviewer và so ngưỡng (F07 R2, R4, R5; AC-07-04, AC-07-13, AC-07-20). Kết quả gộp được ghi bằng chính
// `applyFindings` để chắc hai nơi nhận ra cùng một finding.
import type { Finding, ReviewerReply, ReviewReport, ReviewThreshold } from '@aidev/contracts';
import type { ReviewWrite, StepRunRow } from '@aidev/kernel';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createFindingsPort, FAIL_WITHOUT_REASON, mergeReviews, openReviewFindings } from '../src/index.ts';
import { openDb } from './helpers/db.ts';

type Said = ReviewerReply['findings'][number];
const S = 'S1';
const NO_MAJOR: ReviewThreshold = { max_critical: 0, max_major: 0 };

let db: ReturnType<typeof openDb>;
beforeEach(() => (db = openDb()));
afterEach(() => db.close());

let seq = 0;
const said = (message: string, over: Partial<Said> = {}): Said => ({ ref: null, file: 'src/a.ts', line: 10, severity: 'major', message, ...over });
const report = (n: number, findings: Said[], verdict: 'pass' | 'fail' = 'fail'): ReviewReport => ({ reporter: `review#${n}`, verdict, findings });
const merge = (reports: ReviewReport[], threshold = NO_MAJOR, session = S) => mergeReviews(db, session, reports, threshold);
const noEmit = (): never => {
  throw new Error('không phát event');
};
const write = (w: ReviewWrite) => expect(db.tx(() => w(db, noEmit))).toBe('ok');
/** Ghi kết quả gộp như lõi làm khi bước xong. */
function save(reports: ReviewReport[], stepId = 'review', same?: [number, number][]): string[] {
  const id = `r${++seq}`;
  db.prepare("INSERT INTO step_runs (id, session_id, step_id, attempt, iteration, state) VALUES (?, ?, ?, ?, 1, 'failed')").run(id, S, stepId, seq);
  write(createFindingsPort({ db }).applyFindings({ id, sessionId: S, stepId } as StepRunRow, mergeReviews(db, S, reports, NO_MAJOR, same).findings, 'full'));
  return db.prepare('SELECT finding_id AS id FROM finding_occurrences WHERE step_run_id = ? ORDER BY rowid').all<{ id: string }>(id).map((r) => r.id);
}
const mark = (id: string | undefined, state: string, into: string | null = null) => db.prepare('UPDATE findings SET state = ?, merged_into = ? WHERE id = ?').run(state, into, id ?? '');
const all = () => db.prepare('SELECT id, severity, state FROM findings ORDER BY id').all<{ id: string; severity: string; state: string }>();

describe('mergeReviews (F07 R5)', () => {
  it('AC-07-04: hai reviewer báo cùng một lỗi khác mức → một finding ở mức cao hơn, hai lần báo', () => {
    const reports = [report(1, [said('Thiếu kiểm null', { severity: 'minor' })]), report(2, [said('thiếu kiểm  null', { file: './src/a.ts', line: 14 })])];
    const out = merge(reports, { ...NO_MAJOR, max_minor: 0 });
    expect(out.findings.map((f) => [f.reporter, f.source, f.severity])).toEqual([['review#1', 'review', 'minor'], ['review#2', 'review', 'major']]);
    expect([out.verdict, out.unsure]).toEqual(['fail', []]);
    // Tính theo mức cao: cho phép một `major` thì đạt, dù không cho phép `minor` nào.
    expect(merge(reports, { max_critical: 0, max_major: 1, max_minor: 0 }).verdict).toBe('pass');
    expect(new Set(save(reports)).size).toBe(1);
    expect(all()).toMatchObject([{ severity: 'major', state: 'open' }]);
  });

  it('ngưỡng: đếm từng mức trên các finding khác nhau; mức không khai thì không giới hạn', () => {
    const two = [report(1, [said('một', { severity: 'minor' }), said('hai', { severity: 'minor' }), said('ba', { severity: 'info' })])];
    expect(merge(two).verdict).toBe('pass');
    expect(merge(two, { ...NO_MAJOR, max_minor: 1 }).verdict).toBe('fail');
    expect(merge(two, { ...NO_MAJOR, max_minor: 2, max_info: 1 }).verdict).toBe('pass');
    expect(merge([report(1, [said('nặng', { severity: 'critical' })])]).verdict).toBe('fail');
    expect(merge([report(1, [], 'pass')])).toEqual({ findings: [], verdict: 'pass', unsure: [] });
  });

  it('R4: fail mà không nêu finding → thêm một finding major; hai reviewer cùng vậy vẫn là một', () => {
    const reports = [report(1, []), report(2, [])];
    expect(merge(reports).findings).toEqual([1, 2].map((n) => ({ file: null, line: null, severity: 'major', message: FAIL_WITHOUT_REASON, source: 'review', reporter: `review#${n}` })));
    expect(merge(reports, { max_critical: 0, max_major: 1 }).verdict).toBe('pass');
    expect(merge(reports).verdict).toBe('fail');
  });
});

describe('ref tới finding cũ (F07 R2)', () => {
  it('AC-07-20: ref đúng với lời khác → cùng finding cũ, không tạo mới; ref sai thì bỏ', () => {
    const [f1] = save([report(1, [said('Thiếu kiểm null')])]);
    const again = [report(1, [said('Vẫn chưa xử lý trường hợp rỗng', { ref: f1 ?? '' })]), report(2, [said('Thiếu kiểm null')])];
    expect(merge(again).findings.map((f) => f.id)).toEqual([f1, undefined]);
    expect(merge(again, { max_critical: 0, max_major: 1 }).verdict).toBe('pass');
    expect(new Set(save(again))).toEqual(new Set([f1]));
    for (const ref of ['F1', '', '01J0000000000000000000000Z', "' OR 1=1 --"]) expect(merge([report(1, [said('mới', { ref })])]).findings[0]).not.toHaveProperty('id');
    // Finding của session khác không dùng được.
    expect(merge([report(1, [said('mới', { ref: f1 ?? '' })])], NO_MAJOR, 'S2').findings[0]).not.toHaveProperty('id');
  });

  it('AC-07-13, AC-07-20: finding đã bỏ qua mà báo lại, bằng ref hay bằng lời cũ → không tính vào ngưỡng, vẫn đã bỏ qua', () => {
    const [f2] = save([report(1, [said('Tên biến khó hiểu')])]);
    mark(f2, 'dismissed');
    const same = [report(1, [said('Tên biến khó hiểu', { ref: f2 ?? '' })])];
    expect(merge(same).findings[0]).not.toHaveProperty('id');
    expect(merge(same).verdict).toBe('pass');
    save(same);
    expect(all()).toMatchObject([{ id: f2, state: 'dismissed' }]);
    // Lời khác thì là vấn đề mới, dù ref trỏ tới finding đã bỏ qua.
    expect(merge([report(1, [said('Lộ dữ liệu người dùng', { ref: f2 ?? '' })])]).verdict).toBe('fail');
  });

  it('báo lại finding đã gộp → tính chung với finding được giữ', () => {
    const [kept, gone] = save([report(1, [said('giữ'), said('gộp')])]);
    mark(gone, 'merged_into', kept);
    const both = [report(1, [said('giữ')]), report(2, [said('gộp', { ref: gone ?? '' })])];
    expect(merge(both, { max_critical: 0, max_major: 1 }).verdict).toBe('pass');
    mark(kept, 'dismissed');
    expect(merge(both).verdict).toBe('pass');
  });
});

describe('cặp chưa chắc (F07 R5)', () => {
  const unsure = (...findings: Said[]) => merge([report(1, findings)]).unsure;

  it('cùng file, cách nhau tới 10 dòng, lời khác → một cặp; xa hơn, khác file, không có dòng thì không', () => {
    const at = (line: number | null, over: Partial<Said> = {}) => said(`lỗi ${String(over.file)} ${line === null ? 'không dòng' : 'abcdefghijklmnopqrstuvwxyz'[line]}`, { line, ...over });
    expect(unsure(at(10), at(20))).toEqual([[0, 1]]);
    expect(unsure(at(10), at(21))).toEqual([]);
    expect(unsure(at(10), at(11, { file: 'src/b.ts' }))).toEqual([]);
    expect(unsure(at(10), at(11, { file: '.\\src\\a.ts' }))).toEqual([[0, 1]]);
    expect(unsure(at(10), at(null), at(null, { file: null }))).toEqual([]);
  });

  it('hai reviewer cùng báo thì mỗi cặp chỉ hỏi một lần; finding đã bỏ qua không hỏi', () => {
    const [a, b] = [said('null check'), said('missing null guard', { line: 14 })];
    expect(merge([report(1, [a]), report(2, [a, b]), report(3, [b])]).unsure).toEqual([[0, 2]]);
    const [first] = save([report(1, [a])]);
    mark(first, 'dismissed');
    expect(unsure(a, b)).toEqual([]);
  });
});

describe('cặp Jev thấy là một (F07 R5, T-07-18)', () => {
  const into = () => db.prepare('SELECT message, severity, state, merged_into AS m FROM findings ORDER BY id').all<{ message: string; severity: string; state: string; m: string | null }>();
  const [a, b, c] = [said('null check'), said('missing null guard', { line: 14, severity: 'critical' }), said('crash on empty', { line: 12 })];
  const one = (reports: ReviewReport[], same: [number, number][], t: ReviewThreshold) => mergeReviews(db, S, reports, t, same);

  it('AC-07-07: hai finding mới → một finding được giữ ở mức cao hơn với hai lần báo, finding kia merged_into; ngưỡng tính một lần', () => {
    const reports = [report(1, [a]), report(2, [b])];
    expect(one(reports, [], { max_critical: 1, max_major: 0 }).verdict).toBe('fail');
    const out = one(reports, [[0, 1]], { max_critical: 1, max_major: 0 });
    expect([out.verdict, out.unsure, out.findings.map((f) => f.sameAs !== undefined)]).toEqual(['pass', [], [false, true]]);
    const seen = save(reports, 'review', [[0, 1]]);
    expect(new Set(seen).size).toBe(1);
    expect(into()).toEqual([{ message: a.message, severity: 'critical', state: 'open', m: null }, { message: b.message, severity: 'critical', state: 'merged_into', m: seen[0] }]);
    expect(db.prepare('SELECT raw_json AS j FROM finding_occurrences').all<{ j: string }>().some((r) => r.j.includes('sameAs'))).toBe(false);
    // Vòng sau báo lại lời của finding đã gộp → vẫn là finding được giữ, không hỏi lại.
    expect(save([report(1, [b])])).toEqual([seen[0]]);
    expect(into()).toHaveLength(2);
  });

  it('giữ finding đã lưu trước, dù finding mới được báo trước; hai finding cùng đã lưu thì giữ cái cũ hơn, cái kia không bị coi là đã xử lý', () => {
    const [old] = save([report(1, [a])]);
    expect(save([report(1, [b]), report(2, [a])], 'review', [[0, 1]])).toEqual([old, old]);
    expect(into().map((r) => r.m)).toEqual([null, old]);
    const [, other] = save([report(1, [a, c])]);
    save([report(1, [c, a])], 'review', [[0, 1]]);
    expect(all().find((r) => r.id === other)?.state).toBe('merged_into');
    expect(all().find((r) => r.id === old)?.state).toBe('open');
  });

  it('trùng bắc cầu → một finding; cặp có finding đã bỏ qua thì không gộp', () => {
    expect(one([report(1, [a, b, c])], [[1, 2], [0, 1]], { max_critical: 1, max_major: 0 }).verdict).toBe('pass');
    const ids = save([report(1, [a]), report(2, [b]), report(3, [c])], 'review', [[1, 2], [0, 1]]);
    expect(new Set(ids).size).toBe(1);
    expect(into().filter((r) => r.state === 'merged_into')).toHaveLength(2);
    mark(ids[0], 'dismissed');
    const d = said('khác hẳn', { line: 11 });
    expect(one([report(1, [a, d])], [[0, 1]], NO_MAJOR)).toMatchObject({ verdict: 'fail', findings: [{ message: a.message }, { message: d.message }] });
    expect(one([report(1, [a, d])], [[0, 1]], NO_MAJOR).findings.some((f) => f.sameAs !== undefined)).toBe(false);
  });
});

describe('người dùng bỏ qua finding, hay vòng trước có finding nay đã gộp (F07 R5, R6, T-07-18)', () => {
  const [a, b] = [said('null check'), said('missing null guard', { line: 14 })];
  const state = (id: string | undefined) => all().find((r) => r.id === id)?.state;

  it.each([['finding trùng', 1], ['finding được giữ', 0]] as const)('%s bị bỏ qua lúc review đang chạy → không gộp: nó vẫn là dismissed, finding kia còn mở', (_, i) => {
    const ids = save([report(1, [a, b])]);
    const { findings } = mergeReviews(db, S, [report(1, [a, b])], NO_MAJOR, [[0, 1]]);
    expect(findings[1]?.sameAs).toBe(ids[0]);
    mark(ids[i], 'dismissed');
    db.prepare("INSERT INTO step_runs (id, session_id, step_id, attempt, iteration, state) VALUES ('rx', ?, 'review', 9, 1, 'failed')").run(S);
    write(createFindingsPort({ db }).applyFindings({ id: 'rx', sessionId: S, stepId: 'review' } as StepRunRow, findings, 'full'));
    expect([state(ids[i]), state(ids[1 - i])]).toEqual(['dismissed', 'open']);
  });

  it('R6: vòng trước báo hai finding, vòng này gộp lại làm một → vẫn là đúng những lỗi đó: kẹt', () => {
    const stuck = () => {
      db.prepare("UPDATE step_runs SET reason = 'step_failed', ended_at = 1").run();
      return createFindingsPort({ db }).stuck({ id: `r${seq}`, sessionId: S, stepId: 'review' } as StepRunRow);
    };
    save([report(1, [a, b])]);
    save([report(1, [a]), report(2, [b])], 'review', [[0, 1]]);
    expect(stuck()).toBe(true);
    save([report(1, [a, said('lỗi khác', { line: 40 })])]);
    expect(stuck()).toBe(false);
  });
});

it('openReviewFindings (R1): chỉ finding còn mở mà chính bước này đã báo, nặng trước, kèm id; đã bỏ qua hay đã xong thì không có', () => {
  const [minor, major, dismissed, resolved] = save([report(1, [said('nhẹ', { severity: 'minor' }), said('nặng'), said('bỏ qua'), said('xong')])]);
  save([report(1, [said('của bước khác')])], 'review2');
  mark(dismissed, 'dismissed');
  mark(resolved, 'resolved');
  mark(minor, 'reopened');
  expect(openReviewFindings(db, S, 'review')).toEqual([
    { id: major, file: 'src/a.ts', line: 10, severity: 'major', message: 'nặng', source: 'review', state: 'open' },
    { id: minor, file: 'src/a.ts', line: 10, severity: 'minor', message: 'nhẹ', source: 'review', state: 'reopened' },
  ]);
});

it('T-06-65: finding dự phòng của `fail_when` có cờ `fallback`; finding ngoài phạm vi đã xem vẫn mở', () => {
  const port = createFindingsPort({ db });
  const run = (id: string, reported: Finding[], scope: Parameters<typeof port.applyFindings>[2]) => {
    db.prepare("INSERT INTO step_runs (id, session_id, step_id, attempt, iteration, state) VALUES (?, ?, 'soat', 1, 1, 'failed')").run(id, S);
    write(port.applyFindings({ id, sessionId: S, stepId: 'soat' } as StepRunRow, reported, scope));
  };
  const base = { file: null, line: null, severity: 'major', source: 'agent:soat' } as const;
  run('s1', [{ ...base, message: 'cả câu trả lời', fallback: true }, { ...base, message: 'đã xem' }, { ...base, message: 'chưa xem' }], 'full');
  const open = openReviewFindings(db, S, 'soat');
  expect(open.map((f) => [f.message, f.fallback]).sort()).toEqual([['chưa xem', undefined], ['cả câu trả lời', true], ['đã xem', undefined]].sort());
  run('s2', [], { except: open.filter((f) => f.message === 'chưa xem').map((f) => f.id ?? '') });
  expect(openReviewFindings(db, S, 'soat').map((f) => f.message)).toEqual(['chưa xem']);
});
