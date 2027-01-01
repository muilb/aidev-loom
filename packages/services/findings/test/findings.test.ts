// T-06-12: vòng đời finding 02 §10.3 và feedback 02 §3.7 (INV-18) của `service-findings`, trên bảng thật (migration 003).
import type { Db, Finding } from '@aidev/contracts';
import type { FindingScope, FindingsPort, StepRunRow } from '@aidev/kernel';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createFindingsPort, fingerprint, normalizeMessage, type ReportedFinding } from '../src/index.ts';
import { openDb } from './helpers/db.ts';

const S = '01JF0000000000000000000S01';
let db: Db;
let port: FindingsPort;
let seq = 0;
let clock = 1_000;
const noEmit = (): never => {
  throw new Error('vòng đời finding không phát event');
};

beforeEach(() => {
  db = openDb();
  port = createFindingsPort({ db, now: () => ++clock });
  seq = 0;
});
afterEach(() => db.close());

function stepRun(stepId: string): StepRunRow {
  const id = `01JF00000000000000000R${String(++seq).padStart(4, '0')}`;
  db.prepare(`INSERT INTO step_runs (id, session_id, step_id, attempt, iteration, state) VALUES (?, ?, ?, 1, 1, 'running')`).run(id, S, stepId);
  return { id, sessionId: S, stepId, attempt: 1, iteration: 1, cause: null, state: 'running', outputJson: null, reason: null };
}

function report(stepId: string, findings: ReportedFinding[], scope: FindingScope = 'full'): StepRunRow {
  const sr = stepRun(stepId);
  expect(port.applyFindings(sr, findings, scope)(db, noEmit)).toBe('ok');
  return sr;
}

const rows = () => db.prepare('SELECT id, message, state, resolved_by AS by, first_seen_run AS first, last_seen_run AS last FROM findings ORDER BY created_at')
  .all<{ id: string; message: string; state: string; by: string | null; first: string; last: string }>();
const states = () => rows().map((r) => [r.message, r.state]);
const occ = (findingId: string) => db.prepare('SELECT COUNT(*) AS n FROM finding_occurrences WHERE finding_id = ?').get<{ n: number }>(findingId)?.n;

/** Các lần báo của một finding trong một step run: [reviewer, mức], theo tên reviewer. */
const byReporter = (findingId: string, run: StepRunRow) => db.prepare('SELECT reporter, severity FROM finding_occurrences WHERE finding_id = ? AND step_run_id = ? ORDER BY reporter')
  .all<{ reporter: string; severity: string }>(findingId, run.id).map((r) => [r.reporter, r.severity]);
const finding = (id: string) => db.prepare('SELECT severity, line, state, last_seen_run AS last FROM findings WHERE id = ?').get<{ severity: string; line: number | null; state: string; last: string }>(id);
const by = (reporter: string, f: Finding): ReportedFinding => ({ ...f, reporter });

const a: Finding = { file: 'src/a.ts', line: 10, severity: 'major', message: 'Thiếu kiểm null ở dòng 10', source: 'review' };
const b: Finding = { file: 'src/b.ts', line: 3, severity: 'minor', message: 'tên biến khó hiểu', source: 'review' };
const lint: Finding = { file: 'src/a.ts', line: 1, severity: 'critical', message: 'no-unused-vars', source: 'check:lint' };

describe('service-findings — fingerprint (02 §10.3)', () => {
  it('message chuẩn hoá: chữ thường, bỏ số dòng, gộp khoảng trắng; số dòng / dấu \\ của file không đổi fingerprint', () => {
    expect(normalizeMessage('  Thiếu  kiểm NULL ở dòng 10  (a.ts:10:5) line 7 ')).toBe('thiếu kiểm null ở (a.ts )');
    expect(fingerprint('review', 'src\\a.ts', 'Lỗi tại line 3')).toBe(fingerprint('review', './src/a.ts', 'lỗi  tại line 99'));
    expect(fingerprint('review', 'src/a.ts', 'x')).not.toBe(fingerprint('check:lint', 'src/a.ts', 'x'));
    expect(fingerprint('review', 'src/a.ts', 'x')).not.toBe(fingerprint('review', 'src/b.ts', 'x'));
  });
});

describe('service-findings — vòng đời finding (T-06-12)', () => {
  it('báo lần đầu → open; báo lại (dòng khác, reviewer khác) → cùng finding, thêm occurrence, cập nhật last_seen_run', () => {
    const r1 = report('review', [a]);
    const r2 = report('review', [{ ...a, line: 14, message: 'thiếu kiểm NULL ở dòng 14' }]);
    const [row] = rows();
    expect(rows()).toHaveLength(1);
    expect(row).toMatchObject({ state: 'open', first: r1.id, last: r2.id });
    expect(occ(row?.id ?? '')).toBe(2);
  });

  it('cùng nguồn không báo lại ở lần chạy đủ phạm vi → resolved (resolved_by reviewer / check); báo lại sau đó → reopened', () => {
    report('review', [a, b]);
    report('check', [lint]);
    const r2 = report('review', [b]);
    expect(states()).toEqual([['Thiếu kiểm null ở dòng 10', 'resolved'], ['tên biến khó hiểu', 'open'], ['no-unused-vars', 'open']]);
    expect(db.prepare('SELECT resolved_in_run AS r, resolved_by AS by FROM findings WHERE message = ?').get(a.message)).toEqual({ r: r2.id, by: 'reviewer' });
    report('check', []);
    expect(rows().find((r) => r.message === lint.message)?.by).toBe('check');
    report('review', [a, b]);
    expect(states()).toEqual([['Thiếu kiểm null ở dòng 10', 'reopened'], ['tên biến khó hiểu', 'open'], ['no-unused-vars', 'resolved']]);
    expect(rows()[0]?.by).toBeNull();
  });

  it('bước chạy không đủ phạm vi (partial) → không resolved; chỉ ghi finding báo ra', () => {
    report('review', [a, b]);
    report('review', [b], 'partial');
    expect(states()).toEqual([['Thiếu kiểm null ở dòng 10', 'open'], ['tên biến khó hiểu', 'open']]);
  });

  it('F08 R2: bước chỉ chạy hết một số nguồn ({ covered }) → chỉ finding của nguồn đó được resolved', () => {
    const test: Finding = { file: 'src/a.test.ts', line: 4, severity: 'major', message: 'expected 1 to be 2', source: 'check:test' };
    report('check', [lint, test]);
    // `lint` fail lại với lỗi khác, `test` không chạy (dừng sớm): finding `check:test` giữ nguyên.
    const other: Finding = { ...lint, message: 'no-explicit-any' };
    const r2 = report('check', [other], { covered: ['check:lint'] });
    expect(states()).toEqual([['no-unused-vars', 'resolved'], ['expected 1 to be 2', 'open'], ['no-explicit-any', 'open']]);
    expect(db.prepare('SELECT resolved_in_run AS r, resolved_by AS by FROM findings WHERE message = ?').get(lint.message)).toEqual({ r: r2.id, by: 'check' });
    // Danh sách rỗng: không nguồn nào chạy hết → không resolved gì.
    report('check', [], { covered: [] });
    expect(states().map(([, s]) => s)).toEqual(['resolved', 'open', 'open']);
    // Cả hai nguồn chạy hết, không báo gì → mọi finding còn sống của bước được resolved.
    report('check', [], { covered: ['check:lint', 'check:test'] });
    expect(states().map(([, s]) => s)).toEqual(['resolved', 'resolved', 'resolved']);
  });

  it('marked_resolved: báo lại → reopened; không báo lại → resolved', () => {
    report('review', [a, b]);
    db.prepare("UPDATE findings SET state = 'marked_resolved'").run();
    report('review', [a]);
    expect(states()).toEqual([['Thiếu kiểm null ở dòng 10', 'reopened'], ['tên biến khó hiểu', 'resolved']]);
  });

  it('T-07-17, AC-07-08: Jev thấy đã xử lý ở đầu lần chạy → reviewer báo lại thì reopened, không báo thì resolved; bước không xong thì finding giữ nguyên', () => {
    const mark = (sr: StepRunRow, message: string, o: { label?: string; cause?: string; point?: string } = {}) =>
      db.prepare(`INSERT INTO decisions (id, session_id, step_run_id, point, question_hash, question_json, label, cause, source, subject_type, subject_id, created_at)
        VALUES (?, ?, ?, ?, 'h', '{}', ?, ?, 'jev', 'finding', ?, 1)`).run(`D${++seq}`, S, sr.id, o.point ?? 'review.finding_resolved', o.label ?? 'yes', o.cause ?? null, rows().find((r) => r.message === message)?.id);
    const run = (found: ReportedFinding[], scope: FindingScope, marks: (sr: StepRunRow) => void) => {
      const sr = stepRun('review');
      marks(sr);
      expect(port.applyFindings(sr, found, scope)(db, noEmit)).toBe('ok');
    };
    report('review', [a, b]);
    // Không chắc, chỉ ghi lại, hay điểm khác: không đánh dấu, nên báo lại vẫn là open.
    run([a, b], 'full', (sr) => (mark(sr, a.message, { label: 'no' }), mark(sr, a.message, { cause: 'shadow' }), mark(sr, b.message, { point: 'review.same_finding' })));
    expect(states()).toEqual([[a.message, 'open'], [b.message, 'open']]);
    // Reviewer không xong: chưa ai chốt, finding phải còn mở để vào prompt lần sau.
    run([], 'partial', (sr) => (mark(sr, a.message), mark(sr, b.message)));
    expect(states()).toEqual([[a.message, 'open'], [b.message, 'open']]);
    // Câu trả lời của lần chạy trước không tính cho lần này: `a` được báo lại vẫn là open.
    report('review', [a]);
    expect(states()).toEqual([[a.message, 'open'], [b.message, 'resolved']]);
    // Đánh dấu rồi chốt ngay trong cùng một lần chạy đủ phạm vi.
    report('review', [a, b, { ...b, message: 'lỗi ba' }]);
    run([{ ...b, message: 'lỗi ba' }], 'full', (sr) => (mark(sr, 'lỗi ba'), mark(sr, a.message)));
    expect(states()).toEqual([[a.message, 'resolved'], [b.message, 'resolved'], ['lỗi ba', 'reopened']]);
  });

  it('dismissed / merged_into là trạng thái cuối: báo lại chỉ thêm occurrence; không bị resolved', () => {
    report('review', [a, b]);
    db.prepare("UPDATE findings SET state = 'dismissed' WHERE message = ?").run(a.message);
    db.prepare("UPDATE findings SET state = 'merged_into' WHERE message = ?").run(b.message);
    report('review', [a]);
    report('review', []);
    expect(states()).toEqual([['Thiếu kiểm null ở dòng 10', 'dismissed'], ['tên biến khó hiểu', 'merged_into']]);
    expect(occ(rows()[0]?.id ?? '')).toBe(2);
  });

  it('finding báo kèm id (ref) → dùng finding đó dù message đổi; id của session khác → theo fingerprint', () => {
    report('review', [a]);
    const id = rows()[0]?.id ?? '';
    report('review', [{ ...a, id, message: 'vẫn thiếu kiểm null (đã viết lại)' }]);
    expect(rows()).toHaveLength(1);
    report('review', [{ ...b, id: '01JF0000000000000000000XXX' }]);
    expect(rows()).toHaveLength(2);
  });

  it('AC-07-20: ref trỏ tới finding dismissed / merged_into → bỏ ref, xử lý theo fingerprint (vấn đề mới thành finding open)', () => {
    report('review', [a, b]);
    const [ida, idb] = rows().map((r) => r.id);
    db.prepare("UPDATE findings SET state = 'dismissed' WHERE id = ?").run(ida);
    db.prepare("UPDATE findings SET state = 'merged_into' WHERE id = ?").run(idb);
    report('review', [{ ...a, id: ida, message: 'lỗi khác hẳn ở hàm parse' }, { ...b, id: idb, message: 'vấn đề mới ở b' }]);
    expect(states()).toEqual([
      ['Thiếu kiểm null ở dòng 10', 'dismissed'], ['tên biến khó hiểu', 'merged_into'],
      ['lỗi khác hẳn ở hàm parse', 'open'], ['vấn đề mới ở b', 'open'],
    ]);
    expect(occ(ida ?? '')).toBe(1);
  });

  it('cùng finding báo hai lần trong một lần chạy → một occurrence', () => {
    report('review', [a, { ...a, line: 99 }]);
    expect(occ(rows()[0]?.id ?? '')).toBe(1);
  });
});

describe('service-findings — nhiều reviewer trong một bước (T-07-04, F07 R5)', () => {
  it.each([['minor', 'critical'], ['critical', 'minor']] as const)('AC-07-04: hai reviewer báo cùng một lỗi, mức %s rồi %s → một finding, giữ mức cao hơn, hai lần báo', (first, second) => {
    const run = report('review', [by('review#1', { ...a, severity: first, line: 10 }), by('review#2', { ...a, severity: second, line: 12 })]);
    expect(rows()).toHaveLength(1);
    const id = rows()[0]?.id ?? '';
    expect(finding(id)).toMatchObject({ severity: 'critical', line: first === 'critical' ? 10 : 12, state: 'open' });
    expect(byReporter(id, run)).toEqual([['review#1', first], ['review#2', second]]);
  });

  it('một reviewer báo cùng lỗi hai lần, lần sau nặng hơn → một lần báo, ghi mức nặng hơn; lần sau nhẹ hơn thì không hạ', () => {
    const run = report('review', [by('review#1', { ...a, severity: 'minor' }), by('review#1', { ...a, severity: 'major' }), by('review#1', { ...a, severity: 'info' })]);
    const id = rows()[0]?.id ?? '';
    expect(byReporter(id, run)).toEqual([['review#1', 'major']]);
    expect(finding(id)?.severity).toBe('major');
  });

  it('vòng sau mọi reviewer hạ mức → theo mức của vòng sau, không giữ mức cũ', () => {
    report('review', [by('review#1', { ...a, severity: 'critical' })]);
    report('review', [by('review#1', { ...a, severity: 'minor' }), by('review#2', { ...a, severity: 'info' })]);
    expect(finding(rows()[0]?.id ?? '')?.severity).toBe('minor');
  });

  it('AC-07-12: vòng 2 code dịch từ dòng 10 xuống dòng 14, báo lại cùng nội dung → vẫn finding đó, hai lần báo, open', () => {
    report('review', [by('review#1', a)]);
    const r2 = report('review', [by('review#1', { ...a, line: 14 })]);
    expect(rows()).toHaveLength(1);
    const id = rows()[0]?.id ?? '';
    expect(finding(id)).toMatchObject({ line: 14, state: 'open', last: r2.id });
    expect(occ(id)).toBe(2);
  });

  /** `a` là finding được giữ, `b` đã gộp vào `a`. */
  function mergedPair(): { kept: string; merged: string } {
    report('review', [a, b]);
    const [kept = '', merged = ''] = rows().map((r) => r.id);
    db.prepare("UPDATE findings SET state = 'merged_into', merged_into = ? WHERE id = ?").run(kept, merged);
    return { kept, merged };
  }

  it('báo lại finding đã gộp → tính cho finding được giữ: còn mở, có lần báo, vào feedback', () => {
    const { kept, merged } = mergedPair();
    const r2 = report('review', [by('review#1', b)]);
    expect(finding(kept)).toMatchObject({ state: 'open', last: r2.id });
    expect(byReporter(kept, r2)).toEqual([['review#1', 'minor']]);
    expect(byReporter(merged, r2)).toEqual([]);
    const target = stepRun('code');
    port.selectFeedback(r2, target.id)(db, noEmit);
    expect(port.feedback(target.id).map((f) => f.id)).toEqual([kept]);

    // ref trỏ tới finding đã gộp bị bỏ (R2): cùng nội dung vẫn về finding được giữ, nội dung khác là finding mới.
    const r3 = report('review', [{ ...b, id: merged }]);
    expect(rows()).toHaveLength(2);
    expect(finding(kept)).toMatchObject({ state: 'open', last: r3.id });
    report('review', [{ ...b, id: merged, message: 'một lỗi khác' }]);
    expect(states().at(-1)).toEqual(['một lỗi khác', 'open']);
  });

  it('finding được giữ đã xử lý xong mà finding gộp vào nó bị báo lại → mở lại finding được giữ', () => {
    const { kept } = mergedPair();
    report('review', []);
    expect(finding(kept)?.state).toBe('resolved');
    report('review', [b]);
    expect(finding(kept)?.state).toBe('reopened');
  });

  it('finding được giữ đã bị người bỏ qua: báo lại nội dung của finding gộp → vẫn bỏ qua', () => {
    const { kept, merged } = mergedPair();
    db.prepare("UPDATE findings SET state = 'dismissed' WHERE id = ?").run(kept);
    report('review', [{ ...b, id: merged }]);
    expect(finding(kept)?.state).toBe('dismissed');
    expect(rows()).toHaveLength(2);
  });

  it('gộp nhiều tầng → đi tới finding cuối; dữ liệu trỏ vòng → không treo, tính cho chính finding đó', () => {
    const c: Finding = { ...a, message: 'lỗi thứ ba' };
    report('review', [a, b, c]);
    const [ia = '', ib = '', ic = ''] = rows().map((r) => r.id);
    const into = (id: string, to: string) => db.prepare("UPDATE findings SET state = 'merged_into', merged_into = ? WHERE id = ?").run(to, id);
    into(ib, ia);
    into(ic, ib);
    const r2 = report('review', [c]);
    expect(finding(ia)?.last).toBe(r2.id);
    into(ia, ic);
    const r3 = report('review', [c]);
    expect(finding(ic)).toMatchObject({ state: 'merged_into', last: r3.id });
  });
});

describe('service-findings — phát hiện kẹt (T-07-11, F07 R6)', () => {
  /** Một lần review vừa trượt: ghi finding, hỏi kẹt trước khi step run kết thúc như lõi, rồi kết thúc nó. */
  function round(findings: ReportedFinding[], o: { state?: string; reason?: string | null; scope?: FindingScope } = {}): boolean {
    const sr = report('review', findings, o.scope);
    const stuck = port.stuck(sr);
    const reason = o.reason === undefined ? 'step_failed' : o.reason;
    db.prepare('UPDATE step_runs SET state = ?, reason = ?, ended_at = ? WHERE id = ?').run(o.state ?? 'failed', reason, ++clock, sr.id);
    return stuck;
  }
  const human = (id: string, type: 'finding_dismissed' | 'finding_reopened') => {
    db.prepare('UPDATE findings SET state = ? WHERE id = ?').run(type === 'finding_dismissed' ? 'dismissed' : 'reopened', id);
    db.prepare("INSERT INTO events (ts, session_id, type, actor, payload_json, key_id, hash_prev, hash, mac) VALUES (?, ?, ?, 'user', ?, 'k', '', '', '')")
      .run(++clock, S, type, JSON.stringify({ findingId: id }));
  };
  const idOf = (f: Finding) => rows().find((r) => r.message === f.message)?.id ?? '';

  it('AC-07-05: hai lần trượt liên tiếp cùng tập finding (dòng và mức có đổi) → kẹt', () => {
    expect(round([a, b])).toBe(false);
    expect(round([{ ...b, severity: 'major' }, { ...a, line: 40 }])).toBe(true);
  });

  it.each([['bớt một finding', [a]], ['thêm một finding', [a, b, { ...a, message: 'lỗi mới' }]], ['đổi một finding', [a, { ...b, message: 'lỗi khác' }]]])('%s → chưa kẹt', (_n, second) => {
    round([a, b]);
    expect(round(second)).toBe(false);
  });

  it('nhiều reviewer: tập finding như nhau dù reviewer khác báo → kẹt', () => {
    round([by('review#1', a), by('review#2', a), by('review#2', b)]);
    expect(round([by('review#1', b), by('review#2', a)])).toBe(true);
  });

  it('giữa hai lần có một lần đạt → chưa kẹt; lần giữa không cho ra kết quả hoặc bị huỷ → so với lần trước nữa', () => {
    round([a]);
    round([], { state: 'passed', reason: null });
    expect(round([a])).toBe(false);
    round([], { reason: 'review_invalid', scope: 'partial' });
    round([], { state: 'cancelled', reason: null, scope: 'partial' });
    expect(round([a])).toBe(true);
  });

  it('chạy tiếp sau khi kẹt mà vẫn đúng tập đó → lại kẹt', () => {
    round([a]);
    round([a], { reason: 'stuck' });
    expect(round([a])).toBe(true);
  });

  it('F07 R3b: lần giữa trượt mà không báo gì (reviewer hết giờ) → so với lần trước nữa', () => {
    round([a]);
    round([], { scope: 'partial' });
    expect(round([a])).toBe(true);
  });

  it('người dùng bỏ qua một finding rồi chạy lại review → chưa kẹt, dù reviewer vẫn báo cả hai; lần sau nữa thì kẹt', () => {
    round([a, b]);
    round([a, b], { reason: 'stuck' });
    human(idOf(b), 'finding_dismissed');
    expect(round([a, b])).toBe(false);
    expect(round([a, b])).toBe(true);
    // Finding đã bỏ qua từ trước, có lần báo có lần không: không làm tập đổi.
    expect(round([a])).toBe(true);
  });

  it('người dùng mở lại một finding → chưa kẹt; bỏ qua finding của bước khác → không ảnh hưởng', () => {
    report('check', [lint]);
    round([a, b]);
    human(idOf(b), 'finding_dismissed');
    round([a, b]);
    human(idOf(b), 'finding_reopened');
    expect(round([a, b])).toBe(false);
    human(idOf(lint), 'finding_dismissed');
    expect(round([a, b])).toBe(true);
  });

  it('chỉ còn finding đã bỏ qua, hoặc không có finding nào → không phải kẹt', () => {
    round([a]);
    human(idOf(a), 'finding_dismissed');
    round([a]);
    expect(round([a])).toBe(false);
    round([]);
    expect(round([])).toBe(false);
  });

  it('bước review khác trong cùng session không bị so lẫn', () => {
    round([a]);
    expect(port.stuck(report('review-2', [a]))).toBe(false);
  });
});

describe('service-findings — feedback (02 §3.7, INV-18)', () => {
  it('nhiều reviewer báo cùng finding → không chiếm mất chỗ của finding khác trong trần feedback', () => {
    const many = Array.from({ length: 60 }, (_, i): Finding => ({ ...a, message: `lỗi thứ ${'abcdefghij'[Math.floor(i / 10)]}${'abcdefghij'[i % 10]}` }));
    const fail = report('review', many.flatMap((f) => [by('review#1', f), by('review#2', f)]));
    const target = stepRun('code');
    port.selectFeedback(fail, target.id)(db, noEmit);
    expect(port.feedback(target.id)).toHaveLength(60);
  });

  it('selectFeedback ghi finding open / reopened của step run fail; feedback đọc lại, nặng trước, không bao giờ dismissed', () => {
    report('review', [b]);
    db.prepare("UPDATE findings SET state = 'resolved'").run();
    const fail = report('review', [b, a, { ...lint, source: 'review', message: 'đã bỏ qua' }]);
    db.prepare("UPDATE findings SET state = 'dismissed' WHERE message = 'đã bỏ qua'").run();
    const target = stepRun('code');
    expect(port.selectFeedback(fail, target.id)(db, noEmit)).toBe('ok');
    expect(db.prepare('SELECT COUNT(*) AS n FROM step_run_feedback WHERE step_run_id = ?').get<{ n: number }>(target.id)?.n).toBe(2);
    expect(port.feedback(target.id).map((f) => [f.message, f.severity, f.state, typeof f.id])).toEqual([
      ['Thiếu kiểm null ở dòng 10', 'major', 'open', 'string'], ['tên biến khó hiểu', 'minor', 'reopened', 'string'],
    ]);
    // Người bỏ qua sau khi đã ghi feedback → lúc chạy bước đích không còn đưa vào (INV-18).
    db.prepare("UPDATE findings SET state = 'dismissed' WHERE message = ?").run(a.message);
    expect(port.feedback(target.id).map((f) => f.message)).toEqual(['tên biến khó hiểu']);
    expect(port.feedback(stepRun('code').id)).toEqual([]);
  });

  it('gọi lại selectFeedback (resume) không nhân đôi dòng', () => {
    const fail = report('review', [a]);
    const target = stepRun('code');
    port.selectFeedback(fail, target.id)(db, noEmit);
    port.selectFeedback(fail, target.id)(db, noEmit);
    expect(port.feedback(target.id)).toHaveLength(1);
  });
});
