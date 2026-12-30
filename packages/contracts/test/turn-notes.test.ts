// T-07-09 (F07 R1b): lời báo của app ở đầu lượt.
import { expect, it } from 'vitest';
import { TranscriptItemSchema, TURN_NOTES } from '../src/index.ts';

const turn = (notes?: unknown) => ({ type: 'turn', agent: { provider: 'claude', model: 'x' }, ...(notes === undefined ? {} : { notes }) });
it('AC-07-16: turn.notes không bắt buộc, có trần số dòng và độ dài', () => {
  expect(TranscriptItemSchema.parse(turn())).toEqual(turn());
  expect(TranscriptItemSchema.parse(turn(['bỏ config/key.pem']))).toEqual(turn(['bỏ config/key.pem']));
  for (const bad of [[], [''], ['x'.repeat(TURN_NOTES.chars + 1)], Array(TURN_NOTES.count + 1).fill('x')]) expect(TranscriptItemSchema.safeParse(turn(bad)).success).toBe(false);
});
