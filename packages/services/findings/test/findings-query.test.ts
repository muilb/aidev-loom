// T-09-15: query `session.findings` (02 §11, F09 R12, F03 R13) trên bảng thật (migration 003).
import { ApiFailure, type Db, type Finding, SessionFindingsInputSchema } from '@aidev/contracts';
import type { FindingsPort, KernelRouter, StepRunRow } from '@aidev/kernel';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFindingsPort, registerFindingsHandlers, sessionFindings } from '../src/index.ts';
import { openDb } from './helpers/db.ts';

const S = '01JF0000000000000000000S01';
const OTHER = '01JF0000000000000000000S02';
let db: Db;
let port: FindingsPort;
let seq = 0;
let clock = 1_000;

beforeEach(() => {
  db = openDb();
  port = createFindingsPort({ db, now: () => ++clock });
  seq = 0;
  for (const [id, n] of [[S, 1], [OTHER, 2]] as const) {
    db.prepare(`INSERT INTO sessions (id, seq, workflow_snapshot, title, params_json, state, created_at, updated_at)
      VALUES (?, ?, '{}', 't', '{}', 'running', 1, 1)`).run(id, n);
  }
});
afterEach(() => db.close());

function report(sessionId: string, iteration: number, findings: Finding[]): StepRunRow {
  const id = `01JF00000000000000000R${String(++seq).padStart(4, '0')}`;
  db.prepare(`INSERT INTO step_runs (id, session_id, step_id, attempt, iteration, state) VALUES (?, ?, 'review', 1, ?, 'running')`)
    .run(id, sessionId, iteration);
  const sr: StepRunRow = { id, sessionId, stepId: 'review', attempt: 1, iteration, cause: null, state: 'running', outputJson: null, reason: null };
  expect(port.applyFindings(sr, findings, 'full')(db, () => {
    throw new Error('không phát event');
  })).toBe('ok');
  return sr;
}

function decision(findingId: string, probability: number | null, createdAt: number, point = 'review.finding_resolved'): void {
  db.prepare(`INSERT INTO decisions (id, session_id, point, question_hash, question_json, probability, source, subject_type, subject_id, created_at)
    VALUES (?, ?, ?, 'h', '{}', ?, 'jev', 'finding', ?, ?)`).run(`01JF0000000000000000D${String(++seq).padStart(5, '0')}`, S, point, probability, findingId, createdAt);
}

const ids = () => db.prepare('SELECT id, message FROM findings WHERE session_id = ? ORDER BY id').all<{ id: string; message: string }>(S);
const idOf = (message: string) => ids().find((r) => r.message === message)?.id as string;
const setState = (id: string, state: string, cols = '') => db.prepare(`UPDATE findings SET state = ?${cols} WHERE id = ?`).run(state, id);
const query = (input: Record<string, unknown>) => sessionFindings(db, SessionFindingsInputSchema.parse({ sessionId: S, ...input }));

function failure(fn: () => unknown): { code: string; reason?: string; message: string } {
  try {
    fn();
  } catch (err) {
    if (err instanceof ApiFailure) return err.error as never;
    throw err;
  }
  throw new Error('không ném lỗi');
}

const a: Finding = { file: 'src/a.ts', line: 10, severity: 'major', message: 'thiếu kiểm null', source: 'review' };
const b: Finding = { file: null, line: null, severity: 'minor', message: 'mô tả chung', source: 'check:lint' };
const c: Finding = { file: 'src/c.ts', line: 2, severity: 'critical', message: 'lỗ hổng', source: 'policy' };

describe('session.findings (T-09-15)', () => {
  it('session không tồn tại → not_found; session không có finding → trang rỗng', () => {
    expect(failure(() => sessionFindings(db, SessionFindingsInputSchema.parse({ sessionId: '01JF0000000000000000000S99' }))))
      .toMatchObject({ code: 'not_found' });
    expect(query({})).toEqual({ items: [], nextCursor: null });
  });

  it('thứ tự tạo; vòng thấy đầu / cuối lấy từ iteration của step run; finding session khác không lẫn vào', () => {
    report(S, 1, [a, b]);
    report(OTHER, 1, [c]);
    report(S, 2, [a, b, c]);
    report(S, 3, [a]);
    const page = query({});
    expect(page.nextCursor).toBeNull();
    expect(page.items.map((f) => [f.message, f.state, f.firstSeenIteration, f.lastSeenIteration])).toEqual([
      ['thiếu kiểm null', 'open', 1, 3],
      ['mô tả chung', 'resolved', 1, 2],
      ['lỗ hổng', 'resolved', 2, 2],
    ]);
    expect(page.items[1]).toMatchObject({ file: null, line: null, severity: 'minor', source: 'check:lint', markedProbability: null, note: null, mergedInto: null });
    expect(page.items[0]?.updatedAt).toBeGreaterThan(1_000);
  });

  it('lọc `states`; trang theo `id` với `limit` + `cursor`', () => {
    report(S, 1, [a, b, c, { ...a, message: 'thứ tư' }, { ...a, message: 'thứ năm' }]);
    setState(idOf('mô tả chung'), 'reopened');
    expect(query({ states: ['reopened'] }).items.map((f) => f.message)).toEqual(['mô tả chung']);
    expect(query({ states: ['open', 'reopened'] }).items).toHaveLength(5);
    expect(query({ states: ['resolved'] }).items).toEqual([]);
    const p1 = query({ limit: 2 });
    expect(p1.items.map((f) => f.message)).toEqual(['thiếu kiểm null', 'mô tả chung']);
    expect(p1.nextCursor).toBe(p1.items[1]?.id);
    const p2 = query({ limit: 2, cursor: p1.nextCursor });
    expect(p2.items.map((f) => f.message)).toEqual(['lỗ hổng', 'thứ tư']);
    const p3 = query({ limit: 2, cursor: p2.nextCursor });
    expect(p3).toEqual({ items: [expect.objectContaining({ message: 'thứ năm' })], nextCursor: null });
    // Trang vừa đủ `limit` mục cuối: không có trang sau.
    expect(query({ limit: 5 }).nextCursor).toBeNull();
  });

  it('marked_resolved: xác suất từ decision `review.finding_resolved` mới nhất có xác suất của đúng finding đó', () => {
    report(S, 1, [a, b]);
    const fa = idOf('thiếu kiểm null');
    const fb = idOf('mô tả chung');
    setState(fa, 'marked_resolved');
    decision(fa, 0.6, 10);
    decision(fa, 0.91, 20);
    decision(fa, null, 30); // Jev lỗi ở vòng sau: không có xác suất, không đổi trạng thái
    decision(fa, 0.2, 40, 'review.scope_drift');
    decision(fb, 0.99, 50);
    const [first, second] = query({}).items;
    expect(first).toMatchObject({ state: 'marked_resolved', markedProbability: 0.91 });
    // Finding không ở marked_resolved không mang xác suất, kể cả khi có decision.
    expect(second).toMatchObject({ state: 'open', markedProbability: null });
  });

  it('dismissed mang `note` = resolution_note; merged_into mang `mergedInto`; cột cũ của trạng thái trước không lộ ra', () => {
    report(S, 1, [a, b, c]);
    const [fa, fb, fc] = [idOf('thiếu kiểm null'), idOf('mô tả chung'), idOf('lỗ hổng')];
    setState(fa, 'dismissed', ", resolution_note = 'đã có test bao phủ'");
    setState(fb, 'merged_into', `, merged_into = '${fa}'`);
    setState(fc, 'reopened', ", resolution_note = 'lý do cũ trước khi mở lại', merged_into = NULL");
    const items = query({}).items;
    expect(items.map((f) => [f.state, f.note, f.mergedInto])).toEqual([
      ['dismissed', 'đã có test bao phủ', null],
      ['merged_into', null, fa],
      ['reopened', null, null],
    ]);
  });

  it('thiếu dữ liệu bắt buộc theo trạng thái → internal `finding_invalid`, không trả mục sai', () => {
    report(S, 1, [a]);
    const fa = idOf('thiếu kiểm null');
    setState(fa, 'marked_resolved');
    expect(failure(() => query({}))).toMatchObject({ code: 'internal', reason: 'finding_invalid', message: expect.stringContaining('markedProbability') });
    decision(fa, null, 10);
    expect(failure(() => query({}))).toMatchObject({ code: 'internal', reason: 'finding_invalid' });
    setState(fa, 'dismissed');
    expect(failure(() => query({}))).toMatchObject({ code: 'internal', reason: 'finding_invalid', message: expect.stringContaining('note') });
    setState(fa, 'merged_into');
    expect(failure(() => query({}))).toMatchObject({ code: 'internal', reason: 'finding_invalid', message: expect.stringContaining('mergedInto') });
    // Step run thấy đầu không còn (khoá ngoại hỏng): không có vòng.
    setState(fa, 'open', ", first_seen_run = 'không-có'");
    expect(failure(() => query({}))).toMatchObject({ code: 'internal', reason: 'finding_invalid', message: expect.stringContaining('firstSeenIteration') });
    // Lọc bỏ được mục hỏng thì trang vẫn trả.
    expect(query({ states: ['resolved'] }).items).toEqual([]);
  });

  it('registerFindingsHandlers đăng ký `session.findings` đọc db của router, không đẩy event', () => {
    report(S, 2, [a]);
    const handlers = new Map<string, (input: unknown) => unknown>();
    const router = { services: { db }, handle: vi.fn((n: string, h: (i: unknown) => unknown) => handlers.set(n, h)), publish: vi.fn() };
    registerFindingsHandlers(router as unknown as KernelRouter);
    expect([...handlers.keys()]).toEqual(['session.findings', 'session.reviews', 'finding.dismiss', 'finding.reopen']);
    const out = handlers.get('session.findings')?.(SessionFindingsInputSchema.parse({ sessionId: S })) as { items: { firstSeenIteration: number }[] };
    expect(out.items).toMatchObject([{ firstSeenIteration: 2, lastSeenIteration: 2 }]);
    expect(router.publish).not.toHaveBeenCalled();
  });
});
