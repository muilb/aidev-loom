// @vitest-environment jsdom
// Tạm dừng, Nhận tiếp, Dừng hết và dòng "Chờ: …" (F17 R14, R17, R23, AC-17-07, AC-17-09; T-17-39), trong app thật với engine giả.
import type { BoardStatus } from '@aidev/contracts';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { defaultFakeBoard, FAKE_MEMBERS, fakeBoardStatus, fakeCard } from '../src/screens/board/fake-data.ts';
import { runButtons, shownReasons } from '../src/screens/board/run-model.ts';
import { openBoard } from './f17-board-helpers.tsx';
import { installDomStubs } from './shell/helpers.tsx';

beforeAll(installDomStubs);
afterEach(cleanup);

const button = (name: string, root: HTMLElement = document.body) => within(root).getByRole<HTMLButtonElement>('button', { name });
const wait = (...waiting: BoardStatus['waiting']) => fakeBoardStatus({ waiting });

describe('run-model', () => {
  it('nút theo cài đặt và lý do chờ', () => {
    expect(runButtons({ paused: false, level: 1 }, wait())).toEqual({ pause: true, resume: false });
    expect(runButtons({ paused: true, level: 1 }, wait({ reason: 'paused' }))).toEqual({ pause: false, resume: true });
    expect(runButtons({ paused: false, level: 1 }, wait({ reason: 'failed_streak', value: 2 }))).toEqual({ pause: true, resume: true });
    expect(runButtons({ paused: false, level: 1 }, wait({ reason: 'card_refused', value: 1 }))).toEqual({ pause: true, resume: true });
    expect(runButtons({ paused: false, level: 0 }, wait())).toEqual({ pause: false, resume: false });
    expect(shownReasons(wait({ reason: 'offline' }, { reason: 'paused' }))).toEqual([{ reason: 'paused' }]);
  });
});

describe('thanh nút chạy', () => {
  it('AC-17-07: nêu đủ lý do kèm con số', async () => {
    const { fake } = await openBoard();
    // Vùng đọc phải có trước khi có chữ.
    expect(document.querySelector('.bd-wait[role="status"]')?.textContent).toBe('');
    act(() => fake.setStatus({ waiting: [{ reason: 'approvals_full', value: 3 }, { reason: 'daily_tokens', value: 10_000_000 }, { reason: 'outside_hours' }] }));
    expect(await screen.findByText('Chờ: 3 việc đang đợi duyệt; đã dùng 10.000.000/10.000.000 token hôm nay, tính lại từ 0 giờ; ngoài giờ chạy.')).toBeTruthy();
  });

  it('AC-17-36: trạm khác phiên bản → dòng "Chờ:" ghi đúng lý do đó, không ghi mất kết nối', async () => {
    const { fake } = await openBoard();
    act(() => fake.setStatus({ connection: 'version_mismatch', outdated: 'station', waiting: [{ reason: 'version_mismatch' }] }));
    expect(await screen.findByText('Chờ: trạm khác phiên bản.')).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/mất kết nối/i);
  });

  it('AC-17-44: PR đang được sửa theo góp ý → bảng ghi đúng câu đó', async () => {
    const { fake } = await openBoard();
    act(() => fake.setStatus({ waiting: [{ reason: 'fix_running' }] }));
    expect(await screen.findByText('Chờ: đang sửa PR này theo góp ý.')).toBeTruthy();
  });

  it('Tạm dừng rồi Nhận tiếp; mất kết nối vẫn bấm được', async () => {
    const { user, fake, sent } = await openBoard();
    act(() => fake.setStatus({ connection: 'offline' }));
    await user.click(button('Tạm dừng nhận việc'));
    // Nút hiện ngay khi cài đặt đổi nhưng còn khoá tới khi đọc lại bảng xong; bấm lúc còn khoá thì không có gì xảy ra.
    await waitFor(() => expect(button('Nhận tiếp').disabled).toBe(false));
    await user.click(button('Nhận tiếp'));
    await waitFor(() => expect(button('Tạm dừng nhận việc')).toBeTruthy());
    expect(screen.queryByText(/^Chờ:/)).toBeNull();
    expect([sent('board.pause'), sent('board.resume')]).toEqual([[{}], [{}]]);
  });

  it('mỗi lệnh xong thì góp ý trên PR được đọc lại', async () => {
    const { user, sent } = await openBoard();
    for (const [name, next] of [['Tạm dừng nhận việc', 'Nhận tiếp'], ['Nhận tiếp', 'Tạm dừng nhận việc']] as const) {
      const before = sent('pr.feedbackSummary').length;
      await user.click(button(name));
      await waitFor(() => expect(sent('pr.feedbackSummary').length).toBeGreaterThan(before));
      await waitFor(() => expect(button(next).disabled).toBe(false));
    }
  });

  it('góp ý trên PR đọc chậm → các nút không phải chờ, bấm tiếp được ngay', async () => {
    const { user, engine } = await openBoard();
    engine.handle('pr.feedbackSummary', (() => new Promise(() => {})) as never);
    await user.click(button('Tạm dừng nhận việc'));
    await waitFor(() => expect(button('Nhận tiếp').disabled).toBe(false));
  });

  it('AC-17-38, AC-17-45: câu hỏi "Dừng hết" nói số session sẽ dừng và số được giữ, đổi theo trạng thái mới; không có thì nói không có', async () => {
    const { user, fake } = await openBoard();
    act(() => fake.setStatus({ runningSessions: 2, waitingSessions: 3 }));
    await user.click(button('Dừng hết'));
    const box = within(screen.getByRole('dialog'));
    expect(await box.findByText('2 session sẽ dừng.')).toBeTruthy();
    expect(box.getByText(/session sửa theo góp ý trên PR/)).toBeTruthy();
    expect(box.getByText(/^3 session đang chờ bạn duyệt, chờ bạn nhập hoặc chờ session con/)).toBeTruthy();
    act(() => fake.setStatus({ runningSessions: 0, waitingSessions: 0 }));
    expect(await box.findByText('Không có session nào đang chờ để giữ lại.')).toBeTruthy();
    expect(box.getByText('Hiện không có session nào để dừng.')).toBeTruthy();
    expect(box.getByText('Các session khác cũng giữ nguyên.')).toBeTruthy();
  });

  it('AC-17-09: Dừng hết hỏi trước, nói rõ phần giữ nguyên; xong thì báo số session và máy tạm dừng', async () => {
    const { user, engine, fake, sent } = await openBoard();
    engine.handle('board.stopAll', (() => ({ ...fake.handlers['board.stopAll'](), cancelled: 2 })) as never);
    await user.click(button('Dừng hết'));
    const box = screen.getByRole('dialog');
    expect(within(box).getByText(/đang chờ session con và các session khác giữ nguyên/)).toBeTruthy();
    await user.click(button('Để chạy tiếp', box));
    expect(sent('board.stopAll')).toEqual([]);
    await user.click(button('Dừng hết'));
    await user.click(button('Dừng hết', screen.getByRole('dialog')));
    expect(await screen.findByText('Đã dừng 2 session.')).toBeTruthy();
    expect(await screen.findByRole('button', { name: 'Nhận tiếp' })).toBeTruthy();
    expect(sent('board.stopAll')).toEqual([{ confirmed: true }]);
  });

  it('R23: PR của lần sửa ghi rõ thay cho PR nào', async () => {
    const [old, now] = ['https://example.test/pull/1', 'https://example.test/pull/2'];
    const board = defaultFakeBoard();
    board.cards.push(fakeCard(30, { title: 'Thẻ sửa', state: 'review', assigneeId: FAKE_MEMBERS.binh, sprintId: board.sprints[1]?.id ?? null, prUrl: now, rework: [{ reason: 'Thiếu test', prUrl: old }] }));
    const { user } = await openBoard({ board });
    await user.click(button('Thẻ sửa'));
    expect(screen.getByText('Thay cho PR').parentElement?.textContent).toContain(old);
    expect(screen.getByRole('link', { name: now })).toBeTruthy();
  });
});
