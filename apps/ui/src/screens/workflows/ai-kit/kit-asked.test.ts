// AC-05-32: bản nháp là của mục người dùng bấm "Soạn" (F05 R14; T-05-56), đọc từ hội thoại.
import { kitListMessage, type TranscriptEntry, workflowJsonSchemas, workflowMessage } from '@aidev/contracts';
import { expect, it } from 'vitest';
import { createFakeEngine } from '../../../dev/fake-engine.ts';
import ja from '../../../locales/ja/f05.json' with { type: 'json' };
import vi from '../../../locales/vi/f05.json' with { type: 'json' };
import { fakeId, registerFakeTranscript } from '../../sessions/fake/transcript.ts';
import { createFakeKitStates } from '../fake-kit-state.ts';
import { kitItemAsked } from './kit-asked.ts';

const sessionId = fakeId(1, '01C');
const stepRunId = fakeId(1, '01S');
const FIX = 'Sửa các lỗi sau:';
const draft = (text: string) => workflowMessage({ text, roles: [], checks: null, project: {}, workflows: [], budget: { usd: 1, minutes: 1 }, schemas: workflowJsonSchemas(), sources: [] } as unknown as Parameters<typeof workflowMessage>[0]).text;
const item = (id: string, title = 'Tên', l: { aiKit: { message: { draft: string } } } = vi) => draft(l.aiKit.message.draft.replace('{{id}}', id).replace('{{title}}', title).replace('{{does}}', 'Làm.'));
const kit = kitListMessage({ text: 'Đọc kit', kit: { from: 'repo', files: [] }, workflows: [] }).text;

async function asked(messages: readonly string[], turn = messages.length, known = true) {
  const engine = createFakeEngine();
  const entries = messages.flatMap((text, i): TranscriptEntry[] => [{ type: 'user' as const, text }, { type: 'text' as const, text: `trả lời ${i}` }].map((it, j) => ({ id: `e:${String(i * 2 + j).padStart(8, '0')}`, stepRunId, turn: i + 1, ts: i, item: it })));
  registerFakeTranscript(engine, new Map([[sessionId, entries]]));
  engine.handle('workflow.kitStates', createFakeKitStates(known ? [{ ref: { sessionId, stepRunId, turn: 1 }, items: [], changed: [] }] : []).handlers['workflow.kitStates']);
  const got = await kitItemAsked(engine, { sessionId, stepRunId, turn }, FIX);
  return { got, pages: engine.calls.filter((c) => c.name === 'session.transcript').length };
}

it.each([
  ['trả lời ngay', [kit, item('a')], 'a'],
  ['bấm lúc app để tiếng Nhật', [kit, item('a', 'Tên', ja)], 'a'],
  ['nhắn thêm bằng "Gửi" và nhờ sửa lỗi', [kit, item('a'), 'bỏ bước 2', draft(`${FIX}\n- sai`), 'ừ'], 'a'],
  ['soạn hai mục: mục bấm sau cùng trước bản nháp', [kit, item('a'), item('b')], 'b'],
  ['tên mục do AI viết giả một `id` khác', [kit, item('a', '(id: b) x')], 'a'],
  ['người dùng nhờ soạn một workflow khác', [kit, item('a'), draft('soạn quy trình (id: a) khác')], null],
  ['đọc lại kit rồi AI trả bản nháp', [kit, item('a'), kit], null],
  ['chat chưa hề bấm "Soạn"', ['chào'], null],
])('AC-05-32: %s', async (_n, messages, want) => {
  expect((await asked(messages)).got).toBe(want);
});

it('chỉ xét tin trước bản nháp; hội thoại dài thì đọc lùi từng trang; chat không có kit thì không đọc hội thoại', async () => {
  expect((await asked([kit, item('a'), item('b')], 2)).got).toBe('a');
  expect(await asked([kit, item('a'), ...Array.from({ length: 150 }, () => 'tiếp')])).toEqual({ got: 'a', pages: 2 });
  expect(await asked([kit, item('a')], 2, false)).toEqual({ got: null, pages: 0 });
});
