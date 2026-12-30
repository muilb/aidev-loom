// T-06-12: vòng đời finding 02 §10.3 và feedback 02 §3.7 (INV-18) của `service-findings`, trên bảng thật (migration 003).
import type { Db, Finding } from '@aidev/contracts';
import type { FindingScope, FindingsPort, StepRunRow } from '@aidev/kernel';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createFindingsPort, fingerprint, normalizeMessage } from '../src/index.ts';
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

function report(stepId: string, findings: Finding[], scope: FindingScope = 'full'): StepRunRow {
  const sr = stepRun(stepId);
  expect(port.applyFindings(sr, findings, scope)(db, noEmit)).toBe('ok');
  return sr;
}

const rows = () => db.prepare('SELECT id, message, state, resolved_by AS by, first_seen_run AS first, last_seen_run AS last FROM findings ORDER BY created_at')
  .all<{ id: string; message: string; state: string; by: string | null; first: string; last: string }>();
const states = () => rows().map((r) => [r.message, r.state]);
const occ = (findingId: string) => db.prepare('SELECT COUNT(*) AS n FROM finding_occurrences WHERE finding_id = ?').get<{ n: number }>(findingId)?.n;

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

describe('service-findings — feedback (02 §3.7, INV-18)', () => {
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
