// @vitest-environment jsdom
// "Sao chép tóm tắt" (T-10-54): F10 R16, AC-10-42.
import { ApiFailure, apiError, type PrFixSummary, type SessionDetail } from '@aidev/contracts';
import { cleanup, screen, waitFor } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { createFakeEngine } from '../../dev/fake-engine.ts';
import { fakeGit } from '../sessions/fake/diff.ts';
import { fakeSession } from '../sessions/fake/sessions.ts';
import { SessionHeader } from '../sessions/header/SessionHeader.tsx';
import { renderWithEngine } from '../sessions/test-utils.tsx';

afterEach(cleanup);
const SHA = 'c'.repeat(40);
const FIX = { state: 'succeeded', parentId: fakeSession({ n: 2 }).id, endedAt: 1, git: fakeGit() } as const;
const SUMMARY: PrFixSummary = { answer: 'G1: đã sửa\nG2: không sửa, vì…', cut: false, commit: SHA };

function setup(summary: PrFixSummary | null | Error, session: Partial<SessionDetail> = {}, lng: 'vi' | 'ja' = 'vi') {
  const user = userEvent.setup();
  const engine = createFakeEngine();
  engine.handle('pr.fixSummary', () => {
    if (summary instanceof Error) throw summary;
    return summary;
  });
  renderWithEngine(<SessionHeader session={fakeSession({ ...FIX, ...session })} />, { engine, lng });
  return { user, asked: () => engine.calls.filter((c) => c.name === 'pr.fixSummary').length };
}
const button = () => screen.findByRole('button', { name: 'Sao chép tóm tắt' });

it('AC-10-42: session sửa xong → chép đúng câu trả lời của agent kèm mã commit, và báo đã chép', async () => {
  const { user } = setup(SUMMARY);
  (await button()).focus();
  await user.keyboard('{Enter}');
  expect(await screen.findByText('Đã sao chép.')).toBeTruthy();
  expect(await navigator.clipboard.readText()).toBe(`${SUMMARY.answer}\n\nCommit đã đẩy: ${SHA}`);
});

it('không đẩy gì, câu trả lời bị cắt → nói rõ, chữ chép không có dòng commit', async () => {
  const { user } = setup({ ...SUMMARY, commit: null, cut: true });
  await user.click(await button());
  expect(await navigator.clipboard.readText()).toBe(SUMMARY.answer);
  expect(screen.getByText(/không đẩy commit nào/)).toBeTruthy();
  expect(screen.getByText('Câu trả lời quá dài nên phần đầu đã bị bỏ.')).toBeTruthy();
});

it('không chép được → báo, không báo nhầm là đã chép', async () => {
  const { user } = setup(SUMMARY);
  const target = await button();
  vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValueOnce(new Error('bị chặn'));
  await user.click(target);
  expect(await screen.findByText('Không sao chép được.')).toBeTruthy();
});

it('session tách ra nhưng không phải lần sửa theo góp ý, hoặc engine chưa có lệnh → không có nút, không báo lỗi', async () => {
  const none = setup(null);
  await waitFor(() => expect(none.asked()).toBe(1));
  expect(screen.queryByRole('button', { name: 'Sao chép tóm tắt' })).toBeNull();
  cleanup();
  const old = setup(new ApiFailure(apiError('unsupported', 'x')));
  await waitFor(() => expect(old.asked()).toBe(1));
  expect(screen.queryByRole('alert')).toBeNull();
});

it.each<[string, Partial<SessionDetail>]>([['chưa xong', { state: 'running', endedAt: null }], ['không tách từ session nào', { parentId: null }]])('%s → không hỏi engine', async (_name, session) => {
  const { asked } = setup(SUMMARY, session);
  await screen.findByRole('banner');
  expect(asked()).toBe(0);
});

it('đọc lỗi → báo kèm mã; tiếng Nhật', async () => {
  setup(new ApiFailure(apiError('internal', 'x')));
  expect((await screen.findByRole('alert')).textContent).toBe('Không tải được tóm tắt (internal).');
  cleanup();
  setup(SUMMARY, {}, 'ja');
  expect(await screen.findByRole('button', { name: '要約をコピー' })).toBeTruthy();
});
