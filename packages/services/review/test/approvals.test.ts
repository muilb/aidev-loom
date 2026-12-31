// T-09-03: `ReviewPort` của `service-review` trên bảng `approvals` thật (migration): payload theo loại, `expiresAt`, cờ
// thông báo OS (R1: bật cho workflow, tắt cho chat), `outcome` từ bản ghi đã quyết, `pending`. Luồng quyết định qua
// engine (applyHuman, conflict, kiểm theo loại) ở `engine-host/test/review-approvals.test.ts`.
import type { Db } from '@aidev/contracts';
import type { EventInput, KernelServices } from '@aidev/kernel';
import { afterEach, describe, expect, it } from 'vitest';
import { createReviewPort } from '../src/index.ts';
import { openDb } from './helpers/db.ts';

const NOW = 1_800_000_000_000;
let db: Db | undefined;
afterEach(() => db?.close());

function setup(workflowId: string) {
  db = openDb();
  db.prepare(`INSERT INTO workflow_snapshots (hash, workflow_json, created_at) VALUES ('h1', ?, 0)`).run(JSON.stringify({ workflow: { id: workflowId } }));
  db.prepare(`INSERT INTO sessions (id, seq, workflow_snapshot, title, params_json, state, created_at, updated_at)
              VALUES ('S1', 1, 'h1', 't', '{}', 'running', 0, 0)`).run();
  db.prepare(`INSERT INTO step_runs (id, session_id, step_id, attempt, iteration, state) VALUES ('R1', 'S1', 'approve', 1, 1, 'running')`).run();
  const port = createReviewPort({ services: { db, now: () => NOW } as unknown as KernelServices });
  const emitted: EventInput[] = [];
  const run = (write: ReturnType<typeof port.newApproval>['write']) => write(db as Db, (e) => (emitted.push(e), e as never));
  return { db, port, emitted, run };
}

const at = { sessionId: 'S1', stepRunId: 'R1' };
const reviewPayload = { show: ['diff'], headSha: null, baseStatus: null, scopeDrift: null };

describe('createReviewPort (T-09-03)', () => {
  it('INV-12: khoá trong câu hỏi của bước bị che ở tiêu đề của event approval_requested', () => {
    const { port, emitted, run } = setup('implement');
    // Khoá giả dựng lúc chạy để secret-scan không báo nhầm.
    const { write } = port.newApproval(at, { type: 'input', question: `Dùng ghp_${'a1B2'.repeat(9)} được không?`, schema: { scope: { type: 'enum', values: ['a'] } } });
    expect(run(write)).toBe('ok');
    expect(emitted[0]?.payload).toMatchObject({ title: 'Dùng [REDACTED] được không?' });
  });

  it('INV-12: khoá nằm đúng chỗ cắt tiêu đề → không để lại nửa khoá', () => {
    const { port, emitted, run } = setup('implement');
    const question = `${'ý '.repeat(95)}ghp_${'a1B2'.repeat(9)}`;
    run(port.newApproval(at, { type: 'input', question, schema: { scope: { type: 'enum', values: ['a'] } } }).write);
    expect(JSON.stringify(emitted[0]?.payload)).not.toContain('ghp_');
  });

  it('R1: approval của workflow → pending, payload có expiresAt = now + expires_in, event approval_requested notify', () => {
    const { db, port, emitted, run } = setup('implement');
    const { approvalId, write } = port.newApproval(at, {
      type: 'approval', kind: 'changes', title: 'Duyệt', payload: reviewPayload, expiresInMs: 3_600_000, onChanges: 'code',
    });
    expect(db.prepare('SELECT COUNT(*) AS n FROM approvals').get<{ n: number }>()?.n).toBe(0);
    expect(port.pending()).toBe(0);
    expect(run(write)).toBe('ok');
    const row = db.prepare('SELECT kind, state, payload_json AS p FROM approvals WHERE id = ?').get<{ kind: string; state: string; p: string }>(approvalId);
    expect(row).toMatchObject({ kind: 'changes', state: 'pending' });
    expect(JSON.parse(row?.p ?? '{}')).toEqual({ kind: 'changes', title: 'Duyệt', expiresAt: NOW + 3_600_000, onChanges: 'code', ...reviewPayload });
    expect(emitted).toEqual([{
      type: 'approval_requested', actor: 'system', sessionId: 'S1',
      payload: { approvalId, kind: 'changes', stepId: 'approve', title: 'Duyệt', expiresAt: NOW + 3_600_000, notify: true },
    }]);
    expect(port.pending()).toBe(1);
    expect(port.outcome(approvalId)).toBeNull();
  });

  it('R1: session chat → không gửi thông báo OS (notify false)', () => {
    const { port, emitted, run } = setup('chat');
    run(port.newApproval(at, { type: 'input', question: 'Chọn', schema: { scope: { type: 'enum', values: ['a'] } } }).write);
    expect(emitted[0]?.payload).toMatchObject({ kind: 'input', title: 'Chọn', expiresAt: null, notify: false });
  });

  it('payload sai schema của loại → ném ngay khi bước gửi yêu cầu, không ghi gì', () => {
    const { port } = setup('implement');
    expect(() => port.newApproval(at, { type: 'approval', kind: 'changes', title: 'Duyệt', payload: { show: ['diff'] } })).toThrow();
    expect(() => port.newApproval(at, { type: 'approval', kind: 'nope', title: 'Duyệt', payload: reviewPayload })).toThrow();
    expect(() => port.newApproval(at, { type: 'input', question: 'Chọn', schema: {} })).toThrow();
    expect(port.pending()).toBe(0);
  });

  it('outcome đọc quyết định đã ghi: override → reason, request_changes / reject → comment, submit → values; expired → null', () => {
    const { db, port } = setup('implement');
    const ins = (id: string, state: string, decision: string | null, comment: string | null) =>
      db.prepare(`INSERT INTO approvals (id, session_id, step_run_id, kind, state, payload_json, decision, comment) VALUES (?, 'S1', 'R1', 'changes', ?, '{}', ?, ?)`)
        .run(id, state, decision, comment);
    ins('A1', 'decided', 'approve', null);
    ins('A2', 'decided', 'override', 'lý do đủ dài');
    ins('A3', 'decided', 'request_changes', 'thiếu test');
    ins('A4', 'decided', 'reject', 'sai');
    ins('A5', 'decided', 'submit', '{"scope":"full"}');
    ins('A6', 'expired', null, null);
    ins('A7', 'pending', null, null);
    expect(port.outcome('A1')).toEqual({ decision: 'approve' });
    expect(port.outcome('A2')).toEqual({ decision: 'override', reason: 'lý do đủ dài' });
    expect(port.outcome('A3')).toEqual({ decision: 'request_changes', comment: 'thiếu test' });
    expect(port.outcome('A4')).toEqual({ decision: 'reject', comment: 'sai' });
    expect(port.outcome('A5')).toEqual({ decision: 'submit', values: { scope: 'full' } });
    expect(port.outcome('A6')).toBeNull();
    expect(port.outcome('A7')).toBeNull();
    expect(port.outcome('KHONG')).toBeNull();
    expect(port.pending()).toBe(1);
  });
});
