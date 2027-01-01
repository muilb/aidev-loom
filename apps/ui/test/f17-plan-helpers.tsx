// Dựng riêng màn Lập sprint với engine giả (F17 §4.7; T-17-79, T-17-80), không có khung app: dựng cả khung cho từng ca tốn hơn nửa giây. Ca nào kiểm
// chỗ gắn vào app (mở từ bảng, đổi màn, mở lại app) thì dùng `openBoard`.
import type { BoardPlan, BoardSnapshot, Card } from '@aidev/contracts';
import { QueryClientProvider } from '@tanstack/react-query';
import { act, createEvent, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { I18nextProvider } from 'react-i18next';
import { expect } from 'vitest';
import { createFakeEngine, type FakeEngine } from '../src/dev/fake-engine.ts';
import { EngineProvider } from '../src/engine/EngineProvider.tsx';
import { createQueryClient } from '../src/engine/query-client.ts';
import { createI18n } from '../src/i18n/i18n.ts';
import { defaultFakeBoard, FAKE_MEMBERS, fakeCard, fakeId } from '../src/screens/board/fake-data.ts';
import { createFakeBoard } from '../src/screens/board/fake.ts';
import { createFakeSettings } from '../src/screens/settings/fake.ts';
import { PlanView } from '../src/screens/board/plan/PlanView.tsx';
import { useBoard, useBoardEvents, useBoardStatus } from '../src/screens/board/useBoard.ts';
import { ShellContext, type ShellApi } from '../src/shell/context.tsx';
import { createDraftStore, DraftContext } from '../src/shell/drafts.ts';
import { WEB } from './f17-board-helpers.tsx';

export { WEB } from './f17-board-helpers.tsx';
export const id = (n: number) => fakeId('C', n);
export const button = (name: string | RegExp) => screen.getByRole<HTMLButtonElement>('button', { name });
export const field = (name: string) => screen.getByLabelText<HTMLInputElement>(name);
const region = (name: RegExp) => screen.getByRole('region', { name });
export const left = () => region(/^Backlog/);
export const right = () => region(/^Trong kế hoạch/);
export const codes = (list: HTMLElement) => [...list.querySelectorAll('li[data-card]')].map((li) => /WS-\d+/.exec(li.textContent)?.[0]);
export const row = (n: number) => document.querySelector(`[data-card="${id(n)}"]`) as HTMLElement;

export type Cards = readonly (readonly [number, Partial<Card>?])[];
/** Backlog có các thẻ này, cùng WS-14 của bảng mẫu. */
export function boardWith(cards: Cards, over: Partial<BoardSnapshot> = {}): BoardSnapshot {
  const board = defaultFakeBoard();
  board.cards.push(...cards.map(([n, card]) => fakeCard(n, { title: `Thẻ ${n}`, ...card })));
  return Object.assign(board, over);
}

/** Ghi thẳng vào bản nháp, không chờ nhịp gộp: cửa sổ sắp đóng thì app cũng lưu ngay. Nhịp gộp thật có ca riêng. */
const flush = () => act(() => void window.dispatchEvent(new Event('pagehide')));

/** Các thao tác dùng chung, cho cả màn dựng riêng và màn trong app. */
export function planActions(user: ReturnType<typeof userEvent.setup>, engine: FakeEngine) {
  const pick = async (list: HTMLElement, ...numbers: number[]) => {
    for (const n of numbers) await user.click(within(list).getByLabelText(`Chọn WS-${n}`));
  };
  const stored = async () => (await engine.call('board.plan.get', { projectId: WEB })).current;
  return {
    pick, stored,
    add: async (...numbers: number[]) => {
      await pick(left(), ...numbers);
      await user.click(within(left()).getByRole('button', { name: `Thêm ${numbers.length} thẻ` }));
    },
    saves: () => engine.calls.filter((c) => c.name === 'board.plan.save').map((c) => c.input) as { planRev: number; plan: BoardPlan['plan'] }[],
    /** Cửa sổ khác lưu bản có mục tiêu này; cửa sổ đang thử chưa hay biết. */
    saveElsewhere: async (goal: string) => {
      const now = (await stored()) as BoardPlan;
      await engine.call('board.plan.save', { projectId: WEB, planRev: now.rev, plan: { ...now.plan, sprint: { ...now.plan.sprint, goal } } });
    },
    /** Lưu phần vừa sửa rồi chờ xong. */
    saved: async () => {
      flush();
      await waitFor(() => expect(screen.getByText('Đã lưu trên máy này. Nhóm chưa thấy kế hoạch.')).toBeTruthy());
    },
  };
}

function Host({ onClose }: { onClose(): void }) {
  useBoardEvents();
  const status = useBoardStatus().data;
  const data = useBoard(WEB, true).data;
  return status && data?.board ? <PlanView projectId={WEB} board={data.board} local={data.local} me={FAKE_MEMBERS.an} onLessons={() => undefined} offline={status.connection !== 'online'} onClose={onClose} /> : null;
}

/** Dựng màn trên engine có sẵn; gọi lần nữa sau khi gỡ là mở lại app. */
export async function mountPlan(engine: FakeEngine, lng: 'vi' | 'ja' = 'vi') {
  const [qc, drafts, i18n] = [createQueryClient(), createDraftStore(), createI18n(lng)];
  const shell = { navigate: () => undefined } as Partial<ShellApi> as ShellApi;
  const ui = (open: boolean) => (
    <EngineProvider transport={engine}>
      <QueryClientProvider client={qc}>
        <I18nextProvider i18n={i18n}>
          <DraftContext.Provider value={drafts}>
            <ShellContext.Provider value={shell}>{open && <Host onClose={() => undefined} />}</ShellContext.Provider>
          </DraftContext.Provider>
        </I18nextProvider>
      </QueryClientProvider>
    </EngineProvider>
  );
  const view = render(ui(true));
  await waitFor(() => expect(document.querySelector('.bd-plan-cols')).toBeTruthy(), { timeout: 5000 });
  return {
    i18n,
    unmount: view.unmount,
    /** Đóng màn rồi mở lại, app vẫn chạy. */
    async reopen() {
      view.rerender(ui(false));
      view.rerender(ui(true));
      await waitFor(() => expect(document.querySelector('.bd-plan-cols')).toBeTruthy(), { timeout: 5000 });
    },
  };
}

export interface OpenPlanOptions {
  board?: Partial<BoardSnapshot>;
  lng?: 'vi' | 'ja';
  offline?: boolean;
  /** Các thẻ đã nằm sẵn trong kế hoạch đã lưu, với người và cỡ đang có trên thẻ. */
  planned?: readonly number[];
  assign?: Partial<BoardPlan['plan']['items'][number]>;
  /** Chạy ngay sau mỗi bước của lần đưa đi, ví dụ để ngắt mạng đúng lúc. */
  onSend?: (send: NonNullable<BoardPlan['send']>, fake: ReturnType<typeof createFakeBoard>) => void;
}
export async function openPlan(cards: Cards, { board: over, lng = 'vi', offline = false, planned = [], assign = {}, onSend }: OpenPlanOptions = {}) {
  const engine = createFakeEngine({ handlers: createFakeSettings().handlers });
  const board = boardWith(cards, over);
  const fake: ReturnType<typeof createFakeBoard> = createFakeBoard({
    boards: { [WEB]: board },
    emit: (e) => {
      engine.emit('board', e);
      const send = e[0]?.type === 'plan' && fake.handlers['board.plan.get']({ projectId: WEB }).current?.send;
      if (send) onSend?.(send, fake);
    },
    ...(offline && { status: { connection: 'offline' } }),
  });
  for (const [name, handler] of Object.entries(fake.handlers)) engine.handle(name as 'board.get', handler as never);
  if (planned.length > 0) {
    const items = planned.map((n) => {
      const { id: cardId, rev, assigneeId, size } = board.cards.find((c) => c.card.number === n)?.card as Card;
      return { cardId, rev, assigneeId, size, ...assign };
    });
    await engine.call('board.plan.save', { projectId: WEB, planRev: 0, plan: { sprint: { name: 'Sprint 4', goal: '', startsOn: '2027-01-04', endsOn: '2027-01-15' }, items } });
  }
  const view = await mountPlan(engine, lng);
  // `delay: null`: không chờ một nhịp đồng hồ giữa hai phím, trên Windows mỗi nhịp có khi tới 15 ms.
  const user = userEvent.setup({ delay: null });
  return { ...view, engine, fake, board, user, ...planActions(user, engine) };
}

export function drag(from: HTMLElement, to: HTMLElement) {
  const start = createEvent.dragStart(from);
  Object.defineProperty(start, 'dataTransfer', { value: {} });
  fireEvent(from, start);
  fireEvent.dragOver(to);
  fireEvent.drop(to);
}
