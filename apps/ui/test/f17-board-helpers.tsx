// Mở màn Bảng việc trong app thật với engine giả, dùng chung cho các test F17.
import { DEFAULT_BOARD_SETTINGS, type ApiName, type BoardSnapshot, type UiSettingsPatch } from '@aidev/contracts';
import { act, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { createDevEngine } from '../src/dev/fake-engine.ts';
import { defaultFakeBoard, fakeId } from '../src/screens/board/fake-data.ts';
import type { FakeNotes } from '../src/screens/board/fake-store.ts';
import { createFakeBoard } from '../src/screens/board/fake.ts';
import { toNote } from '../src/screens/board/notes/notes-model.ts';
import { createFakeNotes } from '../src/screens/memory/notes/fake.ts';
import { FAKE_PROJECT_IDS } from '../src/screens/projects/fake.ts';
// Màn nạp lười: nạp sẵn để lần mở đầu tiên không tính vào thời gian chờ của test.
import '../src/screens/board/index.tsx';
import { renderShellApp } from './shell/helpers.tsx';

export const WEB = FAKE_PROJECT_IDS.webShop;

/** `shown`: chữ của một thẻ ở cột đang mở, để biết bảng đã hiện. */
export async function openBoard({ board = defaultFakeBoard(), lng = 'vi', ui = {}, shown = 'Xuất CSV', notes = {} }: { board?: BoardSnapshot; lng?: 'vi' | 'ja'; ui?: UiSettingsPatch; shown?: string; notes?: FakeNotes } = {}) {
  const engine = createDevEngine();
  let paused = false;
  const fake = createFakeBoard({ boards: { [WEB]: board }, notes, emit: (e) => engine.emit('board', e), onPaused: (on) => (paused = on) });
  for (const [name, handler] of Object.entries(fake.handlers)) engine.handle(name as 'board.get', handler as never);
  // Xem trước và tạo PR bài học đọc ghi nhớ trên trạm.
  const station = {
    find: (id: string) => fake.stationNotes().filter((n) => n.id === id).map((n) => toNote(n, WEB))[0],
    made: (ids: readonly string[], prUrl: string | null) => fake.lessonPr(WEB, ids, prUrl),
  };
  for (const [name, handler] of Object.entries(createFakeNotes({ station }).handlers)) engine.handle(name as 'memory.notes', handler as never);
  await engine.call('settings.update', { ui: { selectedProjectId: WEB, ...ui } });
  const settings = await engine.call('settings.get', {});
  engine.handle('settings.get', () => ({ ...settings, board: { ...DEFAULT_BOARD_SETTINGS, ...settings.board, paused } }));
  const { i18n } = await renderShellApp(lng, { engine });
  // `delay: null`: không chờ một nhịp đồng hồ giữa hai phím, trên Windows mỗi nhịp có khi tới 15 ms.
  const user = userEvent.setup({ delay: null });
  await user.keyboard('{Control>}6{/Control}');
  await screen.findByText(shown, undefined, { timeout: 5000 });
  const sent = (name: ApiName) => engine.calls.filter((c) => c.name === name).map((c) => c.input);
  return { engine, fake, user, sent, i18n };
}

/** Người khác đóng Sprint 3 ở máy của họ; `next`: mở luôn sprint sau. */
export async function closeElsewhere({ engine, fake }: Awaited<ReturnType<typeof openBoard>>, next: { name: string; goal: string; startsOn: string; endsOn: string } | null) {
  const { board } = (await engine.call('board.get', { projectId: WEB })) as { board: BoardSnapshot };
  const left = board.cards.filter((c) => c.card.sprintId === fakeId('S', 3) && !['done', 'cancelled'].includes(c.card.state)).map((c) => c.card);
  const stay = (state: string) => state !== 'doing' && state !== 'review';
  // Thẻ đang làm phải sang sprint sau; không mở sprint sau thì cho chúng xong trước.
  for (const c of next ? [] : left.filter((c) => !stay(c.state))) fake.editElsewhere(WEB, c.id, { state: 'done' });
  await act(async () => {
    await engine.call('board.sprint.close', { projectId: WEB, sprintId: fakeId('S', 3), next, toBacklog: left.filter((c) => stay(c.state)).map((c) => c.id), toNext: next ? left.filter((c) => !stay(c.state)).map((c) => c.id) : [] });
  });
}
