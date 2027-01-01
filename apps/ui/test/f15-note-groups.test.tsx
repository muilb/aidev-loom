// @vitest-environment jsdom
// T-15-44: "Nhờ AI gom nhóm" ở màn chọn bài học (F15 R38, R41; AC-15-37 phần màn hình) trong khung thật với engine giả. Không gọi AI thật.
import { AGENT_ERROR_CODES, ApiFailure, apiError, type MemoryNoteContent } from '@aidev/contracts';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, beforeAll, expect, it } from 'vitest';
import { groupError } from '../src/components/notes/useGrouping.ts';
import { createFakeEngine, type FakeHandlers } from '../src/dev/fake-engine.ts';
import { createFakeMemory } from '../src/screens/memory/fake.ts';
import { createFakeNotes, fakeNote, fakeNoteId as id, type FakeNotesOptions } from '../src/screens/memory/notes/fake.ts';
import { createFakeProjects, FAKE_PROJECT_IDS } from '../src/screens/projects/fake.ts';
import { createFakeAgents, fakeResolution } from '../src/screens/settings/fake-agents.ts';
import { createFakeSettings, defaultFakeSettings } from '../src/screens/settings/fake.ts';
import { fakeNode } from '../src/screens/sessions/fake/tree.ts';
import vi from '../src/locales/vi/f15.json' with { type: 'json' };
import { installDomStubs, renderShellApp } from './shell/helpers.tsx';

beforeAll(installDomStubs);
afterEach(cleanup);

const button = (name: string | RegExp) => screen.getByRole<HTMLButtonElement>('button', { name });
const find = (name: string) => screen.findByRole<HTMLButtonElement>('button', { name });
const box = (n: number) => screen.queryByRole<HTMLInputElement>('checkbox', { name: `Chọn làm bài học: Bài ${n}` });
const note = (n: number, o: Parameters<typeof fakeNote>[1] = {}) => fakeNote(id(n), { createdAt: 100 - n, ...o, content: { title: `Bài ${n}`, what: `Chuyện ${n}`, ...o.content } });
const merged: MemoryNoteContent = { outcome: 'success', title: 'Bài gộp', what: 'Chuyện gộp', why: 'vì', next: 'tiếp', paths: [], tags: [] };
const group = (...ns: number[]) => ({ noteIds: ns.map(id), content: merged });
const fail = (reason: string, details?: Record<string, string>) => new ApiFailure(apiError('conflict', 'x', { reason, ...(details ? { details } : {}) }));
const ASK = 'Nhờ AI gom nhóm';

async function open(o: FakeNotesOptions = {}, over: FakeHandlers = {}) {
  const base = defaultFakeSettings();
  const settings = createFakeSettings({ ...base, ui: { ...base.ui, lastScreen: 'memory', selectedProjectId: FAKE_PROJECT_IDS.webShop } });
  const fake = createFakeNotes({ notes: [note(1), note(2), note(3)], ...o });
  const engine = createFakeEngine({ handlers: { ...createFakeProjects().handlers, ...settings.handlers, ...createFakeMemory().handlers, ...createFakeAgents().handlers, ...fake.handlers, ...over } });
  await renderShellApp('vi', { engine });
  const user = userEvent.setup();
  await user.click(await screen.findByRole('button', { name: 'Ghi nhớ tạm' }, { timeout: 5000 }));
  const start = await find('Chọn bài học');
  const sent = (name: string) => engine.calls.filter((c) => c.name === name).map((c) => c.input as Record<string, unknown>);
  const before = screen.queryByRole('button', { name: ASK });
  await user.click(start);
  return { engine, user, fake, sent, before, at: (n: number) => fake.notes().find((x) => x.id === id(n)) };
}
const ready = () => waitFor(() => expect(button(ASK).disabled).toBe(false));

it('AC-15-37: nói gửi gì, cho AI nào trước khi bấm; chưa bấm thì chưa gửi; gửi đúng tên AI đó', async () => {
  const t = await open({ group: () => [] });
  expect(t.before).toBeNull();
  await ready();
  expect(screen.getByText(/^Gửi loại, tiêu đề và ba ô chữ của 3 ghi nhớ cho claude \/ claude-sonnet-5-5/)).toBeTruthy();
  expect(t.sent('memory.lessons.group')).toEqual([]);
  await t.user.click(button(ASK));
  expect(await screen.findByText('AI không thấy ghi nhớ nào trùng nhau.')).toBeTruthy();
  expect(t.sent('memory.lessons.group')).toEqual([{ projectId: FAKE_PROJECT_IDS.webShop, noteIds: [id(1), id(2), id(3)], agent: { provider: 'claude', model: 'claude-sonnet-5-5' } }]);
});

it('R38: chỉ có một ghi nhớ thì không có nút; không có AI dùng được thì nút tắt và nói vì sao', async () => {
  const one = await open({ notes: [note(1)] });
  expect([screen.queryByRole('button', { name: ASK }), one.sent('memory.lessons.group')]).toEqual([null, []]);
  cleanup();
  await open({}, { 'agents.resolve': () => ({ roles: [fakeResolution('assistant', { selected: null })] }) });
  expect(await screen.findByText(/^Chưa có AI nào dùng được/)).toBeTruthy();
  expect(button(ASK).disabled).toBe(true);
});

it('R38: đang chạy thì có nút Dừng; dừng xong không có gợi ý và bấm lại được; rời màn chọn giữa lượt thì cũng dừng', async () => {
  const t = await open({ group: () => new Promise(() => {}) });
  await ready();
  await t.user.click(button(ASK));
  expect(await screen.findByText('AI đang gom nhóm…')).toBeTruthy();
  expect(screen.queryByRole('button', { name: ASK })).toBeNull();
  await t.user.click(button('Dừng'));
  expect(await screen.findByText('Đã dừng. Không ghi nhớ nào thay đổi.')).toBeTruthy();
  await t.user.click(button(ASK));
  await find('Dừng');
  await t.user.click(button('Thôi chọn'));
  await waitFor(() => expect(t.sent('memory.lessons.groupStop')).toHaveLength(2));
  await t.user.click(await find('Chọn bài học'));
  await ready(); // lượt cũ không để lại gì
  expect(screen.queryByText(/^Đã dừng/)).toBeNull();
});

it('R38: gợi ý không tự gộp; Nhận thì chữ gộp vào một ghi nhớ và cái kia nằm trong đó; Tách ra thì chữ, dấu chọn và cái đã gộp trước đó về như cũ', async () => {
  const t = await open({ notes: [note(1), note(2), note(3), note(4)], group: () => [group(1, 2)] });
  await ready();
  // Bài 3 đã gộp tay vào Bài 2 trước khi hỏi: không gửi riêng nữa.
  await t.user.click(button(/^Bài 3/));
  await t.user.selectOptions(screen.getByRole('combobox', { name: /^Gộp vào/ }), id(2));
  await waitFor(() => expect(box(3)).toBeNull());
  await t.user.click(button(ASK));
  await t.user.click(await find('Xem gợi ý'));
  expect(t.sent('memory.lessons.group')[0]?.['noteIds']).toEqual([id(1), id(2), id(4)]);
  const area = screen.getByRole('article', { name: 'Gợi ý gom nhóm' });
  expect(['Chuyện 1', 'Chuyện 2', 'Chuyện gộp'].map((x) => within(area).getByText(x).textContent)).toHaveLength(3);
  expect([t.sent('memory.note.save'), box(1)?.checked, box(2)?.checked]).toEqual([[], false, true]);
  expect(within(area).getByText(/rời màn này thì không lấy lại chữ cũ được nữa/)).toBeTruthy();
  await t.user.click(within(area).getByRole('button', { name: 'Nhận' }));
  expect(await within(area).findByText('Đã nhận')).toBeTruthy();
  expect([t.at(2)?.content, t.at(1)?.content.what]).toEqual([merged, 'Chuyện 1']);
  expect([box(1), box(3)]).toEqual([null, null]);
  expect(within(area).getByText('Chuyện 2')).toBeTruthy(); // bản gốc vẫn xem được
  await t.user.click(within(area).getByRole('button', { name: 'Tách ra' }));
  await waitFor(() => expect(box(1)?.checked).toBe(false));
  expect([t.at(2)?.content.what, box(2)?.checked, box(3)]).toEqual(['Chuyện 2', true, null]);
  expect([screen.queryByRole('button', { name: 'Xem gợi ý' }), screen.queryByText(/^AI không thấy/)]).toEqual([null, null]);
});

it('R38: nhận rồi sửa tiếp thì Tách ra giữ chữ vừa sửa; ghi nhớ app tự ghi trả lại đúng câu của app', async () => {
  const stop = { stepId: 'test', reason: 'budget_exceeded', loops: 0 } as const;
  const t = await open({ notes: [note(1, { origin: 'engine', stop, content: { outcome: 'failure', title: '', what: '', why: '', next: '' } }), note(2), note(3), note(4)], group: () => [group(1, 2), group(3, 4)] });
  await ready();
  await t.user.click(button(ASK));
  await t.user.click(await find('Xem gợi ý'));
  for (const n of [0, 0]) await act(async () => t.user.click(screen.getAllByRole('button', { name: 'Nhận' })[n] as HTMLElement));
  await waitFor(() => expect(screen.getAllByText('Đã nhận')).toHaveLength(2));
  await act(() => t.engine.call('memory.note.save', { projectId: FAKE_PROJECT_IDS.webShop, noteId: id(3), rev: 2, content: { ...merged, what: 'Sửa tiếp' } }));
  const reads = t.sent('memory.notes').length;
  act(() => t.engine.emit('sessions', [{ type: 'session_upsert', projectId: FAKE_PROJECT_IDS.webShop, parentId: null, node: fakeNode(1) }]));
  await waitFor(() => expect(t.sent('memory.notes').length).toBeGreaterThan(reads), { timeout: 4000 });
  await t.user.click(screen.getAllByRole('button', { name: 'Tách ra' })[0] as HTMLElement);
  await waitFor(() => expect(t.at(1)?.content.what).not.toBe('Chuyện gộp'));
  expect(t.at(1)?.content.what).not.toBe('');
  await t.user.click(screen.getAllByRole('button', { name: 'Tách ra' })[0] as HTMLElement);
  await waitFor(() => expect(box(4)).toBeTruthy());
  expect(t.at(3)?.content.what).toBe('Sửa tiếp');
});

it('R38: ghi nhớ trong gợi ý vừa đổi chữ thì gợi ý đó mất và màn nói ra; Bỏ qua thì không đổi gì', async () => {
  const t = await open({ notes: [note(1), note(2), note(3), note(4)], group: () => [group(1, 2), group(3, 4)] });
  await ready();
  await t.user.click(button(ASK));
  expect(await screen.findByText('Có 2 gợi ý.')).toBeTruthy();
  await t.user.click(button(/^Bài 1/));
  await t.user.click(button('Sửa'));
  const what = screen.getByRole('textbox', { name: /^Chuyện gì/ });
  await t.user.type(what, ' thêm');
  await t.user.click(button('Lưu'));
  expect(await screen.findByText('Có 1 gợi ý.')).toBeTruthy();
  await t.user.click(button('Xem gợi ý'));
  expect(screen.getByText('Đã bỏ 1 gợi ý vì ghi nhớ trong đó vừa đổi.')).toBeTruthy();
  await t.user.click(button('Bỏ qua'));
  expect(t.sent('memory.note.save')).toHaveLength(1);
  expect([box(3)?.checked, box(4)?.checked]).toEqual([false, false]);
  await waitFor(() => expect(document.activeElement?.className).toContain('nt-detail')); // gợi ý cuối mất thì con trỏ về khung bên phải
});

it('R38: AI đổi sau khi màn đã nói thì không gửi, màn đọc lại tên AI mới', async () => {
  let model = 'claude-sonnet-5-5';
  const t = await open({ group: () => { model = 'claude-haiku-5-5'; throw fail('agent_changed'); } }, { 'agents.resolve': () => ({ roles: [fakeResolution('assistant', { selected: { provider: 'claude', model } })] }) });
  await ready();
  await t.user.click(button(ASK));
  expect((await screen.findByRole('alert')).textContent).toBe(vi.notes.ai.error.agentChanged);
  expect(await screen.findByText(/claude \/ claude-haiku-5-5/)).toBeTruthy();
});

it('R38: mỗi lỗi một câu; lỗi chưa biết thì kèm mã', async () => {
  const kinds = (xs: unknown[]) => xs.map((e) => groupError(e).kind);
  expect(kinds(['busy', 'no_agent', 'agent_changed', 'closing', 'state'].map((r) => fail(r)))).toEqual(['busy', 'noAgent', 'agentChanged', 'closing', 'notes']);
  expect(groupError(new ApiFailure(apiError('not_found', 'x'))).kind).toBe('notes');
  expect(Object.fromEntries([...AGENT_ERROR_CODES, 'tool_used'].map((code) => [code, groupError(fail('agent_failed', { code })).kind]))).toEqual({
    auth: 'auth', quota: 'quota', rate_limited: 'rateLimited', model_unavailable: 'model', timeout: 'timeout', max_turns: 'badAnswer', schema: 'badAnswer', tool_used: 'badAnswer',
    transient: 'other', aborted: 'other', session_not_found: 'other', internal: 'other',
  });
  const t = await open({ group: () => { throw fail('agent_failed', { code: 'internal' }); } });
  await ready();
  await t.user.click(button(ASK));
  expect((await screen.findByRole('alert')).textContent).toBe('Không gom nhóm được (internal). Bấm lại để thử.');
  expect(button(ASK).disabled).toBe(false);
});
