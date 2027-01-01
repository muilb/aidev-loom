// @vitest-environment jsdom
// Màn thẻ nháp mở từ chat (F17 R44, AC-17-55, AC-17-57; T-17-87).
import { DRAFT_FENCE, draftMessage, type DraftCard, type TranscriptEntry } from '@aidev/contracts';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createFakeEngine } from '../../../dev/fake-engine.ts';
import { createDraftStore, DraftContext } from '../../../shell/drafts.ts';
import { ChatPane } from '../../sessions/chat/ChatView.tsx';
import { fakeSession } from '../../sessions/fake/sessions.ts';
import { fakeId, registerFakeTranscript } from '../../sessions/fake/transcript.ts';
import { installFakeLayout, renderWithEngine } from '../../sessions/test-utils.tsx';
import { DraftsView, type DraftCreate } from './DraftsView.tsx';

beforeAll(() => installFakeLayout());
afterEach(cleanup);

const PROJECT = '01J00000000000000000000PRJ';
const session = { ...fakeSession({ chat: true, state: 'waiting', waitingFor: 'input' }), projectId: PROJECT };
const card = (title: string, more: Partial<DraftCard> = {}): DraftCard => ({ title, request: `Làm ${title}`, criteria: ['chạy được'], size: 'S', sizeReason: 'nhỏ', workflow: 'implement', after: [], from: 'chat', ...more });
const source = { kind: 'chat' as const, sessionId: session.id, stepRunId: fakeId(1, '01S'), turn: 1 };

function engineOf() {
  const engine = createFakeEngine();
  // Chưa nối trạm: `board.get` báo lỗi như engine thật.
  engine.handle('workflow.list', () => ({ items: [] }));
  return engine;
}
const create = (over: Partial<DraftCreate> = {}): DraftCreate => ({
  send: null,
  bar: ({ cards, blocked }) => <output>{blocked ?? `gửi ${cards.map((c) => c.draft.title).join(', ')}`}</output>,
  created: (i) => (i.step === 'created' ? <span>Đã tạo {i.number}</span> : null),
  ...over,
});
const view = (cards: DraftCard[], more: { latest?: boolean; create?: DraftCreate } = {}) =>
  renderWithEngine(<DraftsView projectId={PROJECT} drafts={{ source, cards, latest: more.latest ?? true }} create={more.create ?? create()} onClose={() => undefined} />, { engine: engineOf() });

describe('màn thẻ nháp (T-17-87)', () => {
  it('AC-17-57: chưa nối trạm vẫn xem và sửa được; chữ sửa vào đúng bản sẽ gửi', async () => {
    view([card('A', { workflow: 'khong-co' })]);
    // Danh sách workflow rỗng nên workflow nào cũng là lỗi.
    await screen.findByText('1 thẻ đang chọn còn lỗi. Sửa hoặc bỏ chọn.');
    fireEvent.click(screen.getByRole('button', { name: 'Sửa' }));
    fireEvent.change(screen.getByLabelText('Tiêu đề'), { target: { value: 'A mới' } });
    expect(screen.getByRole('checkbox', { name: /A mới/ })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Lấy lại chữ của AI' }));
    expect((screen.getByLabelText('Tiêu đề') as HTMLInputElement).value).toBe('A');
    fireEvent.click(screen.getByRole('checkbox'));
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe('gửi '));
  });

  it('AC-17-55: ký tự đổi hướng chữ hiện thành mã, thẻ không chọn sẵn và có lý do', async () => {
    view([card('Đổi\u202e màu')]);
    const item = await screen.findByRole('listitem', { name: '' }).catch(() => screen.getAllByRole('listitem')[0] as HTMLElement);
    expect(within(item).getAllByText('⟨U+202E⟩').length).toBeGreaterThan(0);
    expect((screen.getByRole('checkbox') as HTMLInputElement).checked).toBe(false);
    expect(screen.getByText(/^Thẻ có ký tự không nhìn thấy/)).toBeTruthy();
  });

  it('F17 R43: khối cũ chỉ xem: không ô chọn, không sửa, không thanh tạo', async () => {
    view([card('A')], { latest: false });
    await screen.findByText(/danh sách này chỉ để xem/);
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Sửa' })).toBeNull();
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('F17 R45: thẻ đã tạo có nhãn và bị khoá', async () => {
    view([card('A'), card('B')], { create: create({ send: { state: 'stopped', items: [{ index: 0, step: 'created', cardId: fakeId(9), number: 21 }] } }) });
    await screen.findByText('Đã tạo 21');
    const boxes = screen.getAllByRole('checkbox') as HTMLInputElement[];
    expect(boxes.map((b) => b.disabled)).toEqual([true, false]);
    expect(screen.getAllByRole('button', { name: 'Sửa' })).toHaveLength(1);
  });

  it('F12 R25: phần đã sửa tính vào bản nháp của project, và mất theo khi gỡ project', async () => {
    const store = createDraftStore();
    renderWithEngine(
      <DraftContext value={store}>
        <DraftsView projectId={PROJECT} drafts={{ source, cards: [card('A')], latest: true }} create={create()} onClose={() => undefined} />
      </DraftContext>,
      { engine: engineOf() },
    );
    fireEvent.click(await screen.findByRole('checkbox'));
    expect(store.count(`projects/${PROJECT}`)).toBe(1);
    act(() => store.clear(`projects/${PROJECT}`));
    expect((screen.getByRole('checkbox') as HTMLInputElement).checked).toBe(true);
  });

  it('F17 R44: mở từ chat rồi quay lại thì chữ đang gõ còn nguyên; đóng bằng nút hay phím Esc đều về đúng nút đã mở', async () => {
    const engine = engineOf();
    engine.handle('session.get', () => session);
    const items = [
      { type: 'user' as const, text: draftMessage({ text: 'chia việc', workflows: [], openCards: [], projectKey: 'WS' }).text },
      { type: 'text' as const, text: `\`\`\`${DRAFT_FENCE}\n${JSON.stringify({ cards: [card('A'), card('B', { after: [1] })] })}\n\`\`\`` },
    ];
    registerFakeTranscript(engine, new Map([[session.id, items.map((item, i): TranscriptEntry => ({ id: `e${i}`, stepRunId: source.stepRunId, turn: 1, ts: i, item }))]]));
    renderWithEngine(<ChatPane sessionId={session.id} />, { engine });
    fireEvent.change(await screen.findByRole('textbox', { name: 'Tin nhắn' }), { target: { value: 'đang gõ' } });
    fireEvent.click(await screen.findByRole('button', { name: 'Xem và tạo' }));
    expect(document.activeElement).toBe(await screen.findByRole('heading', { name: '2 thẻ nháp' }));
    expect(screen.getByText('Làm sau thẻ 1')).toBeTruthy();
    expect(screen.queryByRole('textbox', { name: 'Tin nhắn' })).toBeNull();
    // Ba nút cuối màn nằm cùng một hàng, kể cả khi thanh có thêm dòng lý do.
    const back = screen.getByRole('button', { name: 'Quay lại chat' });
    expect([...(back.parentElement?.querySelectorAll('button') ?? [])].map((b) => b.textContent)).toEqual(['Chép ra Markdown', expect.stringMatching(/^Đưa \d+ thẻ vào Backlog$/), 'Quay lại chat']);
    fireEvent.click(back);
    expect((screen.getByRole('textbox', { name: 'Tin nhắn' }) as HTMLTextAreaElement).value).toBe('đang gõ');
    const opener = screen.getByRole('button', { name: 'Xem và tạo' });
    expect(document.activeElement).toBe(opener);
    fireEvent.click(opener);
    fireEvent.keyDown(screen.getByRole('heading', { name: '2 thẻ nháp' }), { key: 'Escape', isComposing: true });
    expect(screen.getByRole('heading', { name: '2 thẻ nháp' })).toBeTruthy();
    fireEvent.keyDown(screen.getByRole('heading', { name: '2 thẻ nháp' }), { key: 'Escape' });
    expect(screen.queryByRole('heading', { name: '2 thẻ nháp' })).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Xem và tạo' }));
  });
});
