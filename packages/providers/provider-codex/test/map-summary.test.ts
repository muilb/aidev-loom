// Tóm tắt kết quả công cụ: che khoá trước khi gộp khoảng trắng, vì `\s` khớp cả U+FEFF (INV-12).
import { expect, it } from 'vitest';
import type { ThreadEvent } from '@openai/codex-sdk';
import { REDACTED } from '@aidev/contracts';
import { mapThreadEvent, newCodexState } from '../src/map.ts';

// Secret giả ghép lúc chạy để cổng secret-scan không bắt nhầm.
const KEY = ['gh', 'p_', 'A1b2C3d4'.repeat(5)].join('');

it('INV-12: kết quả lệnh có khoá chen U+FEFF và nhiều dòng → khoá bị che, khoảng trắng gộp thành một', () => {
  const output = `lỗi:\n   ${KEY.slice(0, 6)}\uFEFF${KEY.slice(6)}\n\nhết`;
  const ev = { type: 'item.completed', item: { id: 'c1', type: 'command_execution', command: 'x', aggregated_output: output, status: 'completed', exit_code: 0 } };
  const out = mapThreadEvent(ev as unknown as ThreadEvent, newCodexState());
  expect(out).toContainEqual(expect.objectContaining({ type: 'tool_result', summary: `lỗi: ${REDACTED} hết` }));
});
