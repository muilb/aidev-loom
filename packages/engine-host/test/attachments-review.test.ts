// Đính kèm của yêu cầu ở bước `review` (F18 R12, R16): engine, git, kho file thật, provider giả. Bước `agent`: `attachments-request.test.ts`;
// nhiều reviewer: `steps/test/review-step.test.ts`.
import { expect, it } from 'vitest';
import { agentStep, commitStep, scenario } from './check-scenario.ts';

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 3, 0, 0, 0, 2]);
const FILE = /<data source="attachment" name="loi\.txt">\ndòng lỗi 42\n<\/data>\n1 ảnh do người dùng đính kèm/;
const PASS = { verdict: 'pass', findings: [] };
const FAIL = { verdict: 'fail', findings: [{ ref: null, file: 'a.ts', line: 1, severity: 'major', message: 'thiếu kiểm số âm' }] };

it('AC-18-09, AC-18-12: reviewer nhận đủ file chữ và ảnh, vòng sau nhận lại; hỏi lại vì sai khuôn thì tiếp phiên cũ nên không gửi lại ảnh', { timeout: 180_000 }, async () => {
  // Vòng đầu: sai khuôn, hỏi lại thì trượt. Vòng hai: đạt.
  const replies = [{ verdict: 'sai khuôn' }, FAIL, PASS];
  const s = await scenario({
    files: () => ({}),
    workflows: { soat: [agentStep(), commitStep(), { id: 'soat', uses: 'review', with: { diversity: 'none' }, on_fail: { goto: 'code', max_attempts: 2, feedback: 'findings' } }] },
    agent: (t) => (t.step === 'code' ? { 'a.ts': `export const a = ${t.attempt + 1};\n` } : undefined),
    say: (t) => (t.step === 'soat' ? { text: '', structured: replies.shift() } : undefined),
  });
  const add = async (name: string, data: Uint8Array) => (await s.call<{ attachment: { id: string } }>('command', 'attachment.add', { name, data })).attachment.id;
  const x = await s.create('soat', { attachments: [await add('loi.txt', new TextEncoder().encode('dòng lỗi 42')), await add('a.png', PNG)] });
  expect(await x.settled(), s.errors.join('; ')).toBe('succeeded');

  const turns = s.turns.filter((t) => t.step === 'soat');
  expect(turns.map((t) => [t.attempt, t.images, FILE.test(t.prompt)])).toEqual([[1, 1, true], [1, 0, false], [2, 1, true]]);
  expect(x.events('attachments_sent').map((e) => (e['items'] as { kind: string }[]).map((i) => i.kind))).toEqual([['text', 'image'], ['text', 'image']]);
  // Bước `code` ở đây không đọc yêu cầu.
  expect(s.turns.filter((t) => t.step === 'code').map((t) => t.images)).toEqual([0, 0]);
});
