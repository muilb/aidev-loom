// Payload `agent_fallback` (02 §7.2, F13 R1): thêm khoá của reviewer trong bước `review` (F07, T-07-05), bản ghi cũ vẫn đọc được.
import { expect, it } from 'vitest';
import { DOMAIN_EVENT_PAYLOAD_SCHEMAS, reviewerKey } from '../src/index.ts';

const ref = (model: string) => ({ provider: 'claude', model });
const base = { role: 'reviewer', from: ref('a'), to: ref('b'), reason: 'quota' };
const ok = (p: object) => DOMAIN_EVENT_PAYLOAD_SCHEMAS.agent_fallback.safeParse(p).success;

it('F07 R5, 02 §7.2: agent_fallback nhận khoá reviewer của bước review; bản ghi không có khoá vẫn hợp lệ', () => {
  expect(ok(base)).toBe(true);
  expect(ok({ ...base, reviewer: reviewerKey('review', 0) })).toBe(true);
  for (const reviewer of ['', 'review', 'review#0', 'review#10', '#1']) expect(ok({ ...base, reviewer })).toBe(false);
  // Khoá không đứng chỗ của vai trò: nhật ký vẫn lọc và hiện theo vai trò thật.
  expect(ok({ ...base, role: 'review#1' })).toBe(false);
});
