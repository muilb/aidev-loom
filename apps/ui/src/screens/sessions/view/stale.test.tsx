// @vitest-environment jsdom
// T-03-39. Lỗi gặp ở buổi demo 31/12: rời màn phiên lúc đang chạy, trạng thái đổi khi không ai nghe `session:<id>`, quay lại thì đầu màn vẫn
// "Đang chạy" và không có thẻ Duyệt. Event chỉ tới màn đang mở, nên mở lại phải đọc lại (F03 R3, R9).
import type { Id, SessionDetail } from '@aidev/contracts';
import { act, cleanup, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { ApprovalCard } from '../../../components/approval/ApprovalCard.tsx';
import { FAKE_APPROVAL, fakeCheckStep, fakeFinding, fakeReviewPayload, registerFakeApproval } from '../../../components/approval/fake.ts';
import { createFakeEngine } from '../../../dev/fake-engine.ts';
import { ChatsList } from '../chats/ChatsList.tsx';
import { fakeChat, registerFakeChatList } from '../fake/chats.ts';
import { fakeGit } from '../fake/diff.ts';
import { fakeSession } from '../fake/sessions.ts';
import { SessionHeader } from '../header/SessionHeader.tsx';
import { FAKE_PR, fakePrFeedback, registerFakePrFeedback } from '../../pr-feedback/fake.ts';
import { registerFakeTranscript } from '../fake/transcript.ts';
import { installFakeLayout, renderWithEngine } from '../test-utils.tsx';
import { SessionView } from './SessionView.tsx';

beforeAll(() => installFakeLayout());
afterEach(cleanup);

const A = fakeSession({ n: 1, title: 'Phiên A', state: 'running' });
const B = fakeSession({ n: 2, title: 'Phiên B', state: 'running' });
const pause = () => screen.queryByRole('button', { name: /Tạm dừng/ });

function setup() {
  const engine = createFakeEngine();
  const now = new Map<Id, SessionDetail>([[A.id, A], [B.id, B]]);
  engine.handle('session.get', ({ sessionId }) => now.get(sessionId) as SessionDetail);
  registerFakeTranscript(engine, new Map([[A.id, []], [B.id, []]]));
  const r = renderWithEngine(<SessionView sessionId={A.id} />, { engine });
  return { engine, change: (next: SessionDetail) => now.set(next.id, next), show: (id: Id | null) => r.rerender(id === null ? <p>màn khác</p> : <SessionView sessionId={id} />) };
}

describe('Quay lại phiên đã đổi trạng thái lúc không xem', () => {
  it.each([['màn khác', null], ['phiên khác', B.id]])('đi sang %s rồi quay lại: phiên đã xong thì không còn nút Tạm dừng', async (_name, away) => {
    const { change, show } = setup();
    await waitFor(() => expect(pause()).not.toBeNull());
    show(away);
    change({ ...A, state: 'succeeded', updatedAt: A.updatedAt + 1 });
    show(A.id);
    await screen.findByRole('heading', { name: 'Phiên A' });
    await waitFor(() => expect(pause()).toBeNull());
  });

  it('phiên chuyển sang chờ duyệt lúc không xem: quay lại thì đọc approval đó', async () => {
    const { engine, change, show } = setup();
    await waitFor(() => expect(pause()).not.toBeNull());
    show(null);
    change({ ...A, state: 'waiting', waitingFor: 'approval', pendingApprovalId: '01J0000000000000000000APP1', updatedAt: A.updatedAt + 1 });
    show(A.id);
    await waitFor(() => expect(engine.calls.find((c) => c.name === 'approval.get')?.input).toEqual({ approvalId: '01J0000000000000000000APP1' }));
  });

  it('event tới trong lúc đang đọc lại không bị bản đọc cũ đè', async () => {
    const { engine, change, show } = setup();
    await waitFor(() => expect(pause()).not.toBeNull());
    show(null);
    const done = { ...A, state: 'succeeded' as const, updatedAt: A.updatedAt + 1 };
    let answer = (_: SessionDetail) => {};
    let first = true;
    engine.handle('session.get', async () => {
      if (!first) return done;
      first = false;
      return new Promise<SessionDetail>((r) => (answer = r));
    });
    show(A.id);
    await waitFor(() => expect(first).toBe(false));
    change(done);
    act(() => engine.emit(`session:${A.id}`, [{ type: 'session', session: done }]));
    await act(async () => answer(A));
    await waitFor(() => expect(pause()).toBeNull());
  });
});

describe('Phần khác của màn phiên cũng đọc lại khi quay lại', () => {
  it('thẻ Duyệt: có finding nghiêm trọng mở lại lúc không xem → Duyệt không còn là nút chính, có dòng lý do', async () => {
    const engine = createFakeEngine();
    registerFakeApproval(engine, { checks: [fakeCheckStep('test', 1, { unit: 'passed' })], findings: [] });
    const card = <ApprovalCard approval={FAKE_APPROVAL} payload={fakeReviewPayload()} onOpen={() => {}} />;
    const { rerender } = renderWithEngine(card, { engine });
    const primary = () => screen.getByRole('button', { name: 'Duyệt (A)' }).classList.contains('sh-btn-primary');
    await waitFor(() => expect(primary()).toBe(true));
    rerender(<p>màn khác</p>);
    registerFakeApproval(engine, { checks: [fakeCheckStep('test', 1, { unit: 'failed' })], findings: [fakeFinding(1, { severity: 'critical' })] });
    rerender(card);
    await screen.findByRole('button', { name: '1 finding nghiêm trọng mở' });
    await screen.findByRole('button', { name: 'unit trượt' });
    expect(primary()).toBe(false);
  });

  it('danh sách Chats: chat tạo lúc không xem có mặt khi quay lại', async () => {
    const engine = createFakeEngine();
    registerFakeChatList(engine, [fakeChat(1, 'Chat cũ')]);
    const { rerender } = renderWithEngine(<ChatsList onOpen={() => {}} />, { engine });
    await screen.findAllByText('Chat cũ');
    rerender(<p>màn khác</p>);
    registerFakeChatList(engine, [fakeChat(2, 'Chat mới'), fakeChat(1, 'Chat cũ')]);
    rerender(<ChatsList onOpen={() => {}} />);
    await screen.findAllByText('Chat mới');
  });

  it('dòng góp ý PR: PR đã giao sang session khác lúc không xem → không giữ dòng cũ', async () => {
    const pr = fakeSession({ git: fakeGit({ prUrl: FAKE_PR }) });
    const engine = createFakeEngine();
    registerFakePrFeedback(engine, pr);
    const { rerender } = renderWithEngine(<SessionHeader session={pr} />, { engine });
    await screen.findByText('3 góp ý mới');
    rerender(<p>màn khác</p>);
    const read = () => engine.calls.filter((c) => c.name === 'pr.feedback').length;
    const before = read();
    engine.handle('pr.feedback', () => ({ ...fakePrFeedback(pr.id), latestSessionId: B.id }));
    rerender(<SessionHeader session={pr} />);
    await waitFor(() => expect(read()).toBe(before + 1));
  });
});
