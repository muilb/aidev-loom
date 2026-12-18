// `approval.get` (F09 §5, F03 R3, F09 R8): dữ liệu đủ để vẽ thẻ duyệt; Owner chốt thêm query 2026-12-17
// (`approvals.pending` chỉ có tóm tắt).
import { describe, expect, it } from 'vitest';
import { APPROVAL_STATES, ApprovalGetInputSchema, ApprovalViewSchema, apiKind } from '../src/index.ts';

const ID = '01J0000000000000000000ABCD';
const summary = {
  id: ID,
  sessionId: ID,
  sessionTitle: 'Sửa lỗi đăng nhập',
  projectId: null,
  kind: 'changes',
  title: 'Duyệt thay đổi',
  createdAt: 1_765_000_000_000,
  expiresAt: null,
};
const payload = {
  kind: 'changes',
  title: 'Duyệt thay đổi',
  expiresAt: null,
  show: ['diff', 'checks'],
  onChanges: 'implement',
  headSha: 'a'.repeat(40),
  baseStatus: { aheadBy: 2, conflicts: ['a.ts'] },
  scopeDrift: { decisionId: ID, probability: 0.9 },
};
const pending = { approval: summary, stepRunId: ID, state: 'pending', payload, decision: null };

describe('T-09-12 contracts `approval.get` (F09 §5)', () => {
  it('là query; input chỉ approvalId', () => {
    expect(apiKind('approval.get')).toBe('query');
    expect(ApprovalGetInputSchema.safeParse({ approvalId: ID }).success).toBe(true);
    expect(ApprovalGetInputSchema.safeParse({ approvalId: ID, sessionId: ID }).success).toBe(false);
  });

  it('approval đang chờ: payload theo loại, không có quyết định; trạng thái chỉ bốn giá trị', () => {
    expect(ApprovalViewSchema.safeParse(pending).success).toBe(true);
    expect(APPROVAL_STATES).toEqual(['pending', 'decided', 'expired', 'cancelled']);
    expect(ApprovalViewSchema.safeParse({ ...pending, state: 'approved' }).success).toBe(false);
  });

  it('R8: đã quyết → có decision (kèm comment, thời điểm); decision có khi và chỉ khi state = decided', () => {
    const decision = { decision: 'request_changes', comment: 'Thêm test', decidedAt: 1_765_000_100_000 };
    expect(ApprovalViewSchema.safeParse({ ...pending, state: 'decided', decision }).success).toBe(true);
    expect(ApprovalViewSchema.safeParse({ ...pending, state: 'decided', decision: { ...decision, decision: 'submit', comment: null } }).success).toBe(true);
    expect(ApprovalViewSchema.safeParse({ ...pending, state: 'decided' }).success).toBe(false);
    expect(ApprovalViewSchema.safeParse({ ...pending, decision }).success).toBe(false);
    expect(ApprovalViewSchema.safeParse({ ...pending, state: 'expired' }).success).toBe(true);
  });

  it('kind của payload phải trùng kind của tóm tắt', () => {
    expect(ApprovalViewSchema.safeParse({ ...pending, approval: { ...summary, kind: 'plan' } }).success).toBe(false);
  });
});
