// @vitest-environment jsdom
// Nút "Soạn thẻ" và tin gập phần kèm (F04 R11, F17 R43; T-17-87).
import { type ApiOutput, DRAFT_LIMITS, draftMessage, splitDraftMessage, type SessionDetail, type TranscriptEntry } from '@aidev/contracts';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createFakeEngine } from '../../../dev/fake-engine.ts';
import { defaultFakeBoard, fakeCard } from '../../board/fake-data.ts';
import { fakeSession } from '../fake/sessions.ts';
import { fakeTurn, registerFakeTranscript } from '../fake/transcript.ts';
import { installFakeLayout, renderWithEngine } from '../test-utils.tsx';
import { ChatPane } from './ChatView.tsx';

beforeAll(() => installFakeLayout());
afterEach(cleanup);

const PROJECT = '01J00000000000000000000PRJ';
const chat = (projectId: string | null) => ({ ...fakeSession({ chat: true, state: 'waiting', waitingFor: 'input' }), projectId });
const draft = (text: string) => draftMessage({ text, workflows: [], openCards: [], projectKey: 'WS' }).text;

function setup(session: SessionDetail, opts: { user?: string; lng?: 'vi' | 'ja'; fail?: boolean } = {}) {
  const engine = createFakeEngine();
  engine.handle('session.get', () => session);
  const [first, ...rest] = fakeTurn(session.id, 1);
  const entries = opts.user === undefined || !first ? [] : [{ ...first, item: { type: 'user', text: opts.user } } satisfies TranscriptEntry, ...rest];
  registerFakeTranscript(engine, new Map([[session.id, entries]]));
  engine.handle('workflow.list', () => ({ items: [] }));
  engine.handle('input.submit', () => {
    if (opts.fail) throw Object.assign(new Error('x'), { code: 'internal' });
    return { session };
  });
  return renderWithEngine(<ChatPane sessionId={session.id} />, { engine, lng: opts.lng ?? 'vi' });
}
const box = () => screen.findByRole('textbox', { name: 'Tin nhắn' });
const button = () => screen.findByRole('button', { name: 'Soạn thẻ' });
type Engine = ReturnType<typeof createFakeEngine>;
const sent = (engine: Engine) => engine.calls.filter((c) => c.name === 'input.submit').map((c) => (c.input as { text: string }).text);

describe('nút "Soạn thẻ" (T-17-87)', () => {
  it('F04 R11: chat không có project thì không có nút', async () => {
    setup(chat(null));
    await box();
    expect(screen.queryByRole('button', { name: 'Soạn thẻ' })).toBeNull();
  });

  it('AC-04-16: gửi câu kèm phần của app; gửi thường ngay sau đó không kèm gì', async () => {
    const { engine } = setup(chat(PROJECT));
    const user = userEvent.setup();
    await user.type(await box(), 'chia việc đăng nhập');
    await user.click(await button());
    await waitFor(() => expect(sent(engine)).toHaveLength(1));
    const parts = splitDraftMessage(sent(engine)[0] ?? '');
    expect(parts?.text).toBe('chia việc đăng nhập');
    expect(parts?.attachment).toContain('Workflows (id: title):');
    await waitFor(async () => expect(((await box()) as HTMLTextAreaElement).value).toBe(''));
    await user.type(await box(), 'cảm ơn{Enter}');
    await waitFor(() => expect(sent(engine)).toHaveLength(2));
    expect(sent(engine)[1]).toBe('cảm ơn');
  });

  it('F04 R11: ô trống vẫn soạn được', async () => {
    const { engine } = setup(chat(PROJECT));
    await userEvent.setup().click(await button());
    await waitFor(() => expect(sent(engine)).toHaveLength(1));
    expect(splitDraftMessage(sent(engine)[0] ?? '')?.text).toBe('');
  });

  it('F17 R43: báo số ký tự còn lại; quá trần thì khoá "Soạn thẻ", vẫn gửi thường được', async () => {
    setup(chat(PROJECT));
    fireEvent.change(await box(), { target: { value: 'ngắn' } });
    expect(await screen.findByText(/^Soạn thẻ: còn [\d.]+ ký tự$/)).toBeTruthy();
    fireEvent.change(await box(), { target: { value: 'a'.repeat(20_000 - DRAFT_LIMITS.attachment / 4) } });
    expect(screen.getByText(/^Quá [\d.]+ ký tự nên chưa soạn thẻ/)).toBeTruthy();
    expect(((await button()) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: 'Gửi' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('F17 R43: số ký tự còn lại tính cả thẻ chưa xong; chưa đọc xong bảng thì chưa hiện số', async () => {
    const env = setup(chat(PROJECT));
    let answer = (_: ApiOutput<'board.get'>): void => undefined;
    env.engine.handle('board.get', () => new Promise((r) => (answer = r)));
    await userEvent.setup().type(await box(), 'ngắn');
    await waitFor(() => expect(env.engine.calls.some((c) => c.name === 'board.get')).toBe(true));
    expect(screen.queryByText(/^Soạn thẻ: còn/)).toBeNull();
    const titles = Array.from({ length: 40 }, (_, i) => ({ number: i + 1, title: `Thẻ đang mở số ${i + 1}` }));
    answer({ board: { ...defaultFakeBoard(), cards: titles.map((c) => fakeCard(c.number, { title: c.title, state: 'backlog' })) }, local: [], syncedAt: null });
    const line = await screen.findByText(/^Soạn thẻ: còn/);
    const left = draftMessage({ text: 'ngắn', workflows: [], openCards: titles, projectKey: 'WS' }).left;
    expect(Number(line.textContent?.replace(/\D/g, ''))).toBe(left);
  });

  it('F04 R4b: gửi lỗi thì trả đúng câu đã gõ về ô, không trả phần kèm', async () => {
    setup(chat(PROJECT), { fail: true });
    fireEvent.change(await box(), { target: { value: 'câu của tôi' } });
    fireEvent.click(await button());
    await screen.findByRole('alert');
    expect(((await box()) as HTMLTextAreaElement).value).toBe('câu của tôi');
  });

  it('AC-04-17: dán nguyên một tin "Soạn thẻ" cũ rồi gửi thường thì vẫn là chữ thường', async () => {
    const { engine } = setup(chat(PROJECT));
    fireEvent.change(await box(), { target: { value: draft('cũ') } });
    fireEvent.click(screen.getByRole('button', { name: 'Gửi' }));
    await waitFor(() => expect(sent(engine)).toHaveLength(1));
    expect(splitDraftMessage(sent(engine)[0] ?? '')).toBeNull();
  });
});

describe('tin "Soạn thẻ" trong hội thoại (T-17-87)', () => {
  it('AC-04-16: hiện câu người dùng kèm nhãn; bấm nhãn thấy trọn phần kèm', async () => {
    const text = draft('chia việc đăng nhập');
    setup(chat(PROJECT), { user: text });
    expect((await screen.findByText('chia việc đăng nhập')).className).toBe('tr-user-text');
    expect(screen.queryByRole('group', { name: 'Phần app gửi kèm' })).toBeNull();
    // Tên khác nút "Soạn thẻ" cạnh ô nhập, để trình đọc màn hình phân biệt được hai nút.
    expect(screen.getAllByRole('button', { name: 'Soạn thẻ' })).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Soạn thẻ: Phần app gửi kèm' }));
    expect(screen.getByRole('group', { name: 'Phần app gửi kèm' }).textContent).toBe(splitDraftMessage(text)?.attachment);
  });

  it('F04 R11: câu trống hiện "Từ những gì vừa nói"; tin thường không có nhãn', async () => {
    setup(chat(PROJECT), { user: draft('') });
    await screen.findByText('Từ những gì vừa nói');
    cleanup();
    setup(chat(PROJECT), { user: 'tin thường' });
    await screen.findByText('tin thường');
    expect(document.querySelector('.tr-draft-tag')).toBeNull();
  });

  it('NFR-08: nhãn tiếng Nhật', async () => {
    setup(chat(PROJECT), { user: draft('x'), lng: 'ja' });
    await screen.findByText('x');
    expect(document.querySelector('.tr-draft-tag')?.textContent).toContain('タスクを下書き');
  });
});
