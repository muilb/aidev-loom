// @vitest-environment jsdom
// Dải "đang mất kết nối" và "lệch phiên bản" (F17 R24, R33, AC-17-30; T-17-23): bảng chỉ xem, nói rõ vì sao.
import type { BoardStatus } from '@aidev/contracts';
import { act, cleanup, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { openBoard } from './f17-board-helpers.tsx';
import { installDomStubs } from './shell/helpers.tsx';

beforeAll(installDomStubs);
afterEach(cleanup);

const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name });

describe('dải kết nối', () => {
  it.each<[string, Partial<BoardStatus>, RegExp]>([
    ['mất kết nối', { connection: 'offline' }, /mất kết nối.*chỉ xem, cập nhật lúc 29\/12\/2026 \d\d:\d\d/],
    ['chưa đồng bộ lần nào', { connection: 'connecting', syncedAt: null }, /Đang nối tới trạm….*Bảng chỉ xem\.$/],
    ['app cũ', { connection: 'version_mismatch', outdated: 'app' }, /cần cập nhật app trên máy này/],
    ['trạm cũ', { connection: 'version_mismatch', outdated: 'station' }, /người giữ trạm cần cập nhật trạm/],
  ])('%s → nói rõ và khoá mọi nút ghi', async (_, status, text) => {
    const { fake } = await openBoard();
    expect(document.querySelector('.bd-band')).toBeNull();
    act(() => fake.setStatus(status));
    await waitFor(() => expect(document.querySelector('.bd-band')?.textContent).toMatch(text));
    expect(button('+ Thêm việc').disabled).toBe(true);
    expect(button('Đóng sprint…').disabled).toBe(true);
    act(() => fake.setStatus({ connection: 'online', outdated: null }));
    await waitFor(() => expect(button('+ Thêm việc').disabled).toBe(false));
    expect(document.querySelector('.bd-band')).toBeNull();
  });

  it('R24: giờ cập nhật là của bảng đang xem, không phải của cả máy', async () => {
    const { engine, fake } = await openBoard();
    const read = fake.handlers['board.get'];
    engine.handle('board.get', ((i: { projectId: string }) => ({ ...read(i), syncedAt: new Date(2026, 0, 15, 8, 30).getTime() })) as never);
    act(() => fake.setStatus({ connection: 'offline' }));
    await waitFor(() => expect(document.querySelector('.bd-band')?.textContent).toMatch(/cập nhật lúc 15\/01\/2026 08:30/));
  });

  it('chứng chỉ lạ → đưa tới Settings › Trạm', async () => {
    const { fake } = await openBoard();
    act(() => fake.setStatus({ connection: 'cert_changed' }));
    expect((await screen.findByText(/chứng chỉ khác/)).textContent).toContain('chỉ xem');
    expect(button('Mở Settings › Trạm')).toBeTruthy();
  });
});
