// Tóm tắt kết quả công cụ: che khoá trước khi gộp khoảng trắng, vì `\s` khớp cả U+FEFF (INV-12).
import { expect, it } from 'vitest';
import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import { REDACTED } from '@aidev/contracts';
import { mapMessage, newTurnState } from '../src/map.ts';

// Secret giả ghép lúc chạy để cổng secret-scan không bắt nhầm.
const KEY = ['gh', 'p_', 'A1b2C3d4'.repeat(5)].join('');

it('INV-12: kết quả công cụ có khoá chen U+FEFF và nhiều dòng → khoá bị che, khoảng trắng gộp thành một', () => {
  const content = [{ type: 'text', text: `lỗi:\n   ${KEY.slice(0, 6)}\uFEFF${KEY.slice(6)}\n\nhết` }];
  const msg = { type: 'user', parent_tool_use_id: null, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content }] } };
  const out = mapMessage(msg as unknown as SDKMessage, newTurnState(false));
  expect(out).toContainEqual(expect.objectContaining({ type: 'tool_result', summary: `lỗi: ${REDACTED} hết` }));
});
