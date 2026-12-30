// @vitest-environment jsdom
// Khung "không đẩy tiếp được" và nút "Mở PR mới" (T-10-54): F10 R8b, AC-10-30.
import { ApiFailure, apiError, PR_PUSH_BLOCKS, type PrPushBlocked, type SessionDetail } from '@aidev/contracts';
import { cleanup, screen, waitFor } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, beforeAll, expect, it } from 'vitest';
import { createFakeEngine } from '../../dev/fake-engine.ts';
import { fakeSession } from '../sessions/fake/sessions.ts';
import { installFakeLayout, renderWithEngine } from '../sessions/test-utils.tsx';
import { SessionView } from '../sessions/view/SessionView.tsx';
import { FAKE_PR } from './fake.ts';

beforeAll(() => installFakeLayout());
afterEach(cleanup);
const STOPPED = { state: 'failed', stateReason: 'workspace_error', resumable: true, endedAt: 5 } as const;

/** `blocked` là điều engine đã lưu; "Mở PR mới" xong thì session chạy lại và engine không còn lý do nào. */
function setup(blocked: PrPushBlocked | null, over: Partial<SessionDetail> = {}, lng: 'vi' | 'ja' = 'vi') {
  let session = fakeSession({ ...STOPPED, ...over });
  const refuse = { next: null as ApiFailure | null };
  const engine = createFakeEngine();
  engine.handle('session.get', () => session);
  engine.handle('pr.pushBlocked', () => blocked);
  engine.handle('session.resume', () => {
    if (refuse.next) throw refuse.next;
    session = { ...session, state: 'queued', stateReason: null, endedAt: null, updatedAt: session.updatedAt + 1 };
    return { session };
  });
  const open = () => renderWithEngine(<SessionView sessionId={session.id} />, { engine, lng });
  open();
  const calls = (name: string) => engine.calls.filter((c) => c.name === name).map((c) => c.input);
  return { engine, session, refuse, open, calls, user: userEvent.setup() };
}
const title = () => screen.queryByRole('region', { name: 'Chưa đẩy phần sửa lên PR' });
const button = () => screen.findByRole<HTMLButtonElement>('button', { name: 'Mở PR mới' });

it.each([['pr_not_open', /PR đã đóng hoặc đã gộp/], ['pr_head_moved', /đã có commit khác từ lúc bắt đầu sửa/], ['pr_branch_mismatch', /không phải PR của branch này/]] as const)(
  'AC-10-30: %s → đúng lý do, link PR cũ là chữ, có nút; chưa bấm thì không gửi gì', async (reason, text) => {
    const { calls } = setup({ prUrl: FAKE_PR, reason });
    await button();
    expect(title()?.textContent).toMatch(text);
    expect(title()?.textContent).toContain(FAKE_PR);
    expect(title()?.querySelector('a')).toBeNull();
    expect(calls('session.resume')).toEqual([]);
  },
);

it('AC-10-30: bấm "Mở PR mới" bằng bàn phím → chạy tiếp với newPr, đúng một lần; nút và khung mất', async () => {
  const { calls, session, user } = setup({ prUrl: FAKE_PR, reason: 'pr_head_moved' });
  (await button()).focus();
  await user.keyboard('{Enter}');
  await waitFor(() => expect(title()).toBeNull());
  expect(calls('session.resume')).toEqual([{ sessionId: session.id, newPr: true }]);
});

it('bấm hai lần trong lúc đang gửi → chỉ một lệnh; nút tắt tới khi có kết quả', async () => {
  const { engine, calls, session, user } = setup({ prUrl: FAKE_PR, reason: 'pr_not_open' });
  let done = () => {};
  engine.handle('session.resume', () => new Promise((resolve) => (done = () => resolve({ session: { ...session, state: 'queued', stateReason: null, updatedAt: session.updatedAt + 1 } }))));
  await user.click(await button());
  const busy = await screen.findByRole<HTMLButtonElement>('button', { name: 'Đang mở PR mới…' });
  expect(busy.disabled).toBe(true);
  await user.click(busy);
  expect(calls('session.resume')).toHaveLength(1);
  done();
  await waitFor(() => expect(title()).toBeNull());
});

it('mở lại app khi session vẫn dừng → khung và nút vẫn còn', async () => {
  const { open } = setup({ prUrl: FAKE_PR, reason: 'pr_not_open' });
  await button();
  cleanup();
  open();
  expect(await button()).toBeTruthy();
});

it('dừng vì lỗi git khác → không có khung; session chưa dừng hoặc dừng vì việc khác → không hỏi engine', async () => {
  const other = setup(null);
  await waitFor(() => expect(other.calls('pr.pushBlocked')).toHaveLength(1));
  expect(title()).toBeNull();
  for (const over of [{ state: 'running', stateReason: null, endedAt: null }, { stateReason: 'config_error' }, { resumable: false }] as Partial<SessionDetail>[]) {
    cleanup();
    const { calls } = setup({ prUrl: FAKE_PR, reason: 'pr_not_open' }, over);
    await screen.findByRole('banner');
    expect(calls('pr.pushBlocked')).toEqual([]);
  }
});

it('engine từ chối → báo kèm mã, bấm lại được', async () => {
  const { refuse, user } = setup({ prUrl: FAKE_PR, reason: 'pr_not_open' });
  refuse.next = new ApiFailure(apiError('conflict', 'x'));
  await user.click(await button());
  expect((await screen.findByText('Chưa mở được PR mới (conflict).')).getAttribute('role')).toBe('alert');
  expect((await button()).disabled).toBe(false);
});

it('tiếng Nhật đủ ba lý do', async () => {
  for (const reason of PR_PUSH_BLOCKS) {
    setup({ prUrl: FAKE_PR, reason }, {}, 'ja');
    expect((await screen.findByRole('region', { name: '修正内容はまだ PR に push されていません' })).textContent).not.toMatch(/blocked\.|pr_/);
    cleanup();
  }
});
