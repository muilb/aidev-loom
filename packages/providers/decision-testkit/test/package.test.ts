import { describe, expect, it } from 'vitest';
import { DECISION_ERROR_CODES } from '@aidev/contracts';
import { CONTRACT_REQUEST, describeResolveDecision, EXPECTED_CODE, PACKAGE_NAME, RESOLVE_CASES } from '../src/index.ts';

describe('@aidev/decision-testkit', () => {
  it('exposes its package name', () => {
    expect(PACKAGE_NAME).toBe('@aidev/decision-testkit');
  });
  it('bảng mã lỗi chỉ dùng mã của 02 §5b', () => {
    for (const code of Object.values(EXPECTED_CODE)) expect(DECISION_ERROR_CODES).toContain(code);
  });
  it('request chuẩn có đủ 3 loại câu hỏi', () => {
    expect(Object.values(CONTRACT_REQUEST.questions).map((q) => q.type).sort()).toEqual(['choice', 'noul', 'score']);
    expect(RESOLVE_CASES.length).toBeGreaterThan(10);
  });
});

describeResolveDecision();
