// @vitest-environment jsdom
// Góp ý trên PR ở thẻ và chi tiết thẻ, mở thẳng một thẻ (F17 R23c; T-10-41), trong app thật với engine giả.
import { cleanup, act, screen, within } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { NavigateTarget } from '../src/engine/transport.ts';
import { defaultFakeBoard, FAKE_MEMBERS, fakeCard } from '../src/screens/board/fake-data.ts';
import { FAKE_PR } from '../src/screens/pr-feedback/fake.ts';
import { openBoard, WEB } from './f17-board-helpers.tsx';
import { installDomStubs } from './shell/helpers.tsx';

beforeAll(installDomStubs);
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function boardWithPr() {
  const board = defaultFakeBoard();
  board.cards.push(fakeCard(21, { title: 'Thẻ có góp ý', state: 'review', assigneeId: FAKE_MEMBERS.an, sprintId: board.sprints.find((s) => s.state === 'open')?.id ?? null, prUrl: FAKE_PR }));
  return board;
}
const tile = (title: string) => within(screen.getByRole('button', { name: title }).closest('li') as HTMLElement);
const panel = () => screen.getByRole('complementary', { name: /^WS-\d+/ });

describe('góp ý trên PR ở thẻ', () => {
  it('AC-17-43: thẻ "Chờ review" có PR do máy này tạo → hiện "3 góp ý mới"; PR khác không hiện; chi tiết thẻ mở được màn chọn góp ý', async () => {
    const { user } = await openBoard({ board: boardWithPr() });
    expect(await tile('Thẻ có góp ý').findByText('3 góp ý mới')).toBeTruthy();
    expect(tile('Sửa đăng nhập').queryByText(/góp ý mới/)).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Thẻ có góp ý' }));
    await user.click(await within(panel()).findByRole('button', { name: 'Xem góp ý' }));
    expect(await screen.findByRole('dialog', { name: 'Góp ý trên PR' })).toBeTruthy();
  });

  it('AC-17-43: máy không tạo PR → không có dòng góp ý; PR có bản đọc mới → đọc lại, đang sửa thì ghi rõ', async () => {
    const { engine } = await openBoard({ board: boardWithPr() });
    const items = (await engine.call('pr.feedbackSummary', { projectId: WEB })).items.map((i) => ({ ...i, newCount: 0, runningSessionId: i.latestSessionId }));
    const changed = () => act(async () => engine.emit('pr', [{ type: 'pr_feedback', prUrl: FAKE_PR, projectId: WEB, sessionId: items[0]?.latestSessionId ?? '' }]));
    engine.handle('pr.feedbackSummary', () => ({ items }));
    await changed();
    expect(await tile('Thẻ có góp ý').findByText('Đang sửa theo góp ý')).toBeTruthy();
    expect(tile('Thẻ có góp ý').queryByText(/góp ý mới/)).toBeNull();
    engine.handle('pr.feedbackSummary', () => ({ items: [] }));
    await changed();
    await vi.waitFor(() => expect(tile('Thẻ có góp ý').queryByText('Đang sửa theo góp ý')).toBeNull());
  });

  it('link từ cửa sổ khác mở Bảng việc ở đúng thẻ đó, kể cả khi đang ở màn nhận việc', async () => {
    let go: ((target: NavigateTarget) => void) | undefined;
    vi.stubGlobal('aidev', { window: { focusMain: () => {}, onNavigate: (cb: typeof go) => ((go = cb), () => {}) } });
    const board = boardWithPr();
    const { user } = await openBoard({ board });
    await user.click(screen.getByRole('button', { name: /^Nhận các việc của tôi/ }));
    const id = board.cards.at(-1)?.card.id ?? '';
    act(() => go?.({ screen: 'board', location: id, target: { kind: 'card', id }, projectId: WEB }));
    expect((await screen.findByRole('complementary', { name: /^WS-21/ })).textContent).toContain('Thẻ có góp ý');
  });
});
