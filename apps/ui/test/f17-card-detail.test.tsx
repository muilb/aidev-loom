// @vitest-environment jsdom
// Chi tiết thẻ ở khung bên phải (F17 §5, R5; T-17-20), trong app thật với engine giả.
import { apiError } from '@aidev/contracts';
import { cleanup, screen, within } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { defaultFakeBoard, FAKE_MEMBERS, fakeCard, fakeClaim } from '../src/screens/board/fake-data.ts';
import { openBoard } from './f17-board-helpers.tsx';
import { installDomStubs } from './shell/helpers.tsx';

beforeAll(installDomStubs);
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const panel = () => screen.getByRole('complementary', { name: /^WS-\d+/ });

describe('chi tiết thẻ', () => {
  it('mở bằng bàn phím: focus vào khung; Esc đóng và trả focus về thẻ', async () => {
    const { user } = await openBoard();
    const title = screen.getByRole('button', { name: 'Màn tìm kiếm' });
    title.focus();
    await user.keyboard('{Enter}');
    expect(document.activeElement).toBe(panel());
    expect(title.getAttribute('aria-expanded')).toBe('true');
    expect(panel().textContent).toContain('PC-AN');
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('complementary', { name: /^WS-/ })).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Màn tìm kiếm' }));
  });

  it('khung nằm đè, không chặn bảng: con trỏ ở thẻ khác thì Esc vẫn đóng khung và trả về thẻ đã mở', async () => {
    const { user } = await openBoard();
    await user.click(screen.getByRole('button', { name: 'Màn tìm kiếm' }));
    expect(panel().closest('.bd-body')?.querySelector('.bd-columns')).not.toBeNull();
    const others = document.querySelectorAll<HTMLElement>('.bd-card-title[aria-expanded="false"]');
    others[0]?.focus();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('complementary', { name: /^WS-/ })).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Màn tìm kiếm' }));
  });

  it('AC-17-22: thẻ Backlog cỡ L nêu đủ mục còn thiếu; chữ người khác viết hiện ký tự ẩn', async () => {
    const board = defaultFakeBoard();
    board.cards.push(fakeCard(20, { title: 'Thẻ lạ', request: 'dòng 1\n\u200Bdòng 2', criteria: ['xong\u202E'], size: 'L', mode: 'agent' }));
    const { user } = await openBoard({ board });
    await user.click(screen.getByRole('button', { name: 'Thẻ lạ' }));
    expect(within(panel()).getByText(/Còn thiếu: người phụ trách và cỡ S hoặc M/)).toBeTruthy();
    expect(panel().textContent).toContain('dòng 1\n⟨U+200B⟩dòng 2');
    expect(within(panel()).getByText('xong⟨U+202E⟩')).toBeTruthy();
  });

  it('thẻ bị chặn, đã có lần cần sửa và PR → hiện lý do, tiến độ, link', async () => {
    const board = defaultFakeBoard();
    const prUrl = 'https://example.test/web-shop/pull/21';
    board.cards.push(
      fakeCard(21, { title: 'Thẻ sửa', state: 'doing', assigneeId: FAKE_MEMBERS.binh, sprintId: board.sprints[1]?.id ?? null, blocked: { reason: 'Test trượt' }, rework: [{ reason: 'Thiếu test', prUrl }], prUrl }, fakeClaim({ step: 'implement', waitingApproval: true })),
    );
    const { user } = await openBoard({ board });
    await user.click(screen.getByRole('button', { name: 'Thẻ sửa' }));
    for (const text of ['Test trượt', 'Thiếu test', 'Sprint 3', 'PC-AN · đang ở bước implement · đang chờ duyệt']) expect(within(panel()).getByText(text)).toBeTruthy();
    const opened: string[] = [];
    vi.stubGlobal('aidev', { shell: { openExternal: async (url: string) => (opened.push(url), { ok: true }) } });
    await user.click(within(panel()).getByRole('link', { name: prUrl }));
    expect(opened).toEqual([prUrl]);
    vi.stubGlobal('aidev', { shell: { openExternal: async () => ({ ok: false, error: apiError('invalid_input', 'x', { reason: 'url_not_allowed' }) }) } });
    await user.click(within(panel()).getByRole('link', { name: prUrl }));
    expect((await within(panel()).findByRole('alert')).textContent).toBe('Chỉ mở được link https://.');
  });
});
