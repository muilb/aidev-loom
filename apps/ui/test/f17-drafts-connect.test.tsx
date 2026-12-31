// @vitest-environment jsdom
// Soạn thẻ khi chưa nối trạm, nối và ghép xong quay lại chat thì tạo được (F17 R44, AC-17-57), trên màn chat thật và engine giả.
import { DRAFT_FENCE, type DraftCard, draftMessage, type Project, type TranscriptEntry } from '@aidev/contracts';
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import { createFakeEngine } from '../src/dev/fake-engine.ts';
import { fakeId as boardId } from '../src/screens/board/fake-data.ts';
import { createFakeBoard } from '../src/screens/board/fake.ts';
import { FAKE_PROJECT_IDS } from '../src/screens/projects/fake.ts';
import { StationLink } from '../src/screens/projects/StationLink.tsx';
import { FAKE_FIX_TICKET_WORKFLOW } from '../src/dialogs/new-session/fake.ts';
import { ChatPane } from '../src/screens/sessions/chat/ChatView.tsx';
import { fakeSession } from '../src/screens/sessions/fake/sessions.ts';
import { fakeId, registerFakeTranscript } from '../src/screens/sessions/fake/transcript.ts';
import { installFakeLayout, renderWithEngine } from '../src/screens/sessions/test-utils.tsx';
import { ScreenScope, ShellContext, type ShellApi } from '../src/shell/context.tsx';

beforeAll(() => installFakeLayout());
afterEach(cleanup);

const PROJECT = FAKE_PROJECT_IDS.webShop;
const session = { ...fakeSession({ chat: true, state: 'waiting', waitingFor: 'input' }), projectId: PROJECT };
const card = (title: string): DraftCard => ({ title, request: `Làm ${title}`, criteria: ['chạy được'], size: 'S', sizeReason: 'nhỏ', workflow: FAKE_FIX_TICKET_WORKFLOW.id, after: [], from: 'chat' });
const said: TranscriptEntry[] = [
  { type: 'user' as const, text: draftMessage({ text: 'chia việc', workflows: [], openCards: [], projectKey: 'WEB' }).text },
  { type: 'text' as const, text: `Xong.\n\n\`\`\`${DRAFT_FENCE}\n${JSON.stringify({ cards: [card('Một'), card('Hai')] })}\n\`\`\`` },
].map((item, i) => ({ id: `e:0000000${i + 1}`, stepRunId: fakeId(1, '01S'), turn: 1, ts: i, item }));

function mount() {
  const engine = createFakeEngine();
  const fake = createFakeBoard({ boards: {}, status: { connection: 'not_joined' }, stationProjects: [{ id: boardId('P', 7), key: 'WEB', name: 'web', repoUrl: null }], emit: (events) => engine.emit('board', events) });
  for (const [name, handler] of Object.entries(fake.handlers)) engine.handle(name as 'board.get', handler as never);
  engine.handle('session.get', () => session);
  engine.handle('workflow.list', () => ({ items: [FAKE_FIX_TICKET_WORKFLOW] }));
  registerFakeTranscript(engine, new Map([[session.id, said]]));
  const shell = { windowKind: 'main', windowProjectId: null, navigate: vi.fn() } as unknown as ShellApi;
  const chat = (at: string) => <ShellContext.Provider value={shell}><ChatPane key={at} sessionId={session.id} /></ShellContext.Provider>;
  const user = userEvent.setup({ delay: null });
  const { rerender } = renderWithEngine(chat('trước'), { engine });
  const open = async () => user.click(await screen.findByRole('button', { name: 'Xem và tạo' }));
  const create = () => screen.findByRole<HTMLButtonElement>('button', { name: 'Đưa 2 thẻ vào Backlog' });
  return { engine, fake, user, open, create, chat, rerender, shell };
}

it('AC-17-57: chưa nối trạm vẫn mở và sửa thẻ nháp; nối rồi ghép project xong, quay lại chat đó thì tạo được, đúng chữ đã sửa', async () => {
  const { engine, user, open, create, chat, rerender, shell } = mount();
  await open();
  await screen.findByText(/Máy này chưa nối trạm\./);
  expect((await create()).disabled).toBe(true);
  await user.click(screen.getAllByRole('button', { name: 'Sửa' })[0] as HTMLElement);
  fireEvent.change(screen.getByLabelText('Tiêu đề'), { target: { value: 'Một mới' } });

  // Người dùng rời chat sang Settings › Trạm rồi sang Projects.
  rerender(<ShellContext.Provider value={shell}><ScreenScope screen="projects" sidebarTarget={null}><StationLink project={{ id: PROJECT, name: 'web' } as Project} /></ScreenScope></ShellContext.Provider>);
  await screen.findByText(/chưa nối trạm/);
  await act(() => engine.call('board.confirmCert', { address: 'https://tram:7443', fingerprint: 'ab12'.repeat(16) }));
  await act(() => engine.call('board.join', { code: 'A1'.repeat(13), deviceName: 'Máy A' }));
  await act(() => engine.call('board.linkProject', { projectId: PROJECT, target: { stationProjectId: boardId('P', 7) } }));

  rerender(chat('sau'));
  await open();
  await waitFor(async () => expect((await create()).disabled).toBe(false));
  expect(screen.queryByText(/chưa nối trạm/)).toBeNull();
  await user.click(await create());
  await screen.findByText('Đã tạo 2 thẻ.', { selector: 'p:not(.visually-hidden)' });
  const { board } = await engine.call('board.get', { projectId: PROJECT });
  expect(board?.cards.map((c) => [c.card.title, c.card.state])).toEqual([['Một mới', 'backlog'], ['Hai', 'backlog']]);
});


it('AC-17-57: mất nối lúc đang xem thẻ nháp, về chat rồi trạm nối lại → mở lại thẻ nháp thì tạo được', async () => {
  const { engine, fake, user, open, create } = mount();
  fake.setStatus({ connection: 'online' });
  await engine.call('board.linkProject', { projectId: PROJECT, target: { stationProjectId: boardId('P', 7) } });
  await open();
  await waitFor(async () => expect((await create()).disabled).toBe(false));
  act(() => fake.setStatus({ connection: 'offline' }));
  await screen.findByText(/Đang mất kết nối tới trạm\./);
  await user.click(screen.getByRole('button', { name: 'Quay lại chat' }));
  act(() => fake.setStatus({ connection: 'online' }));
  await open();
  await waitFor(async () => expect((await create()).disabled).toBe(false));
});

it('AC-17-57: mất nối, về chat, trạm nối lại rồi project bị gỡ ghép → mở lại thẻ nháp thì nút tắt và nói chưa ghép', async () => {
  const { engine, fake, user, open, create } = mount();
  fake.setStatus({ connection: 'online' });
  await engine.call('board.linkProject', { projectId: PROJECT, target: { stationProjectId: boardId('P', 7) } });
  await open();
  await waitFor(async () => expect((await create()).disabled).toBe(false));
  act(() => fake.setStatus({ connection: 'offline' }));
  await screen.findByText(/Đang mất kết nối tới trạm\./);
  await user.click(screen.getByRole('button', { name: 'Quay lại chat' }));
  act(() => fake.setStatus({ connection: 'online' }));
  await act(() => engine.call('board.linkProject', { projectId: PROJECT, target: null }));
  await open();
  await screen.findByText(/Project này chưa ghép với project nào trên trạm\./);
  expect((await create()).disabled).toBe(true);
});
