// @vitest-environment jsdom
// Khung thẻ "Cần bạn" trên màn session (F03 R3, T-03-21), dựng trong khung F16 thật với engine giả.
import { ApiFailure, apiError, type ApprovalView, type Id, type SessionDetail, type SessionNode } from '@aidev/contracts';
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { installDomStubs, renderShellApp } from '../../../../test/shell/helpers.tsx';
import { App } from '../../../app/App.tsx';
import { fakeDecisionPayload, fakeInputPayload, fakePolicyPayload, fakeReviewPayload, registerFakeApproval, registerFakeInput } from '../../../components/approval/fake.ts';
import { createFakeEngine } from '../../../dev/fake-engine.ts';
import { createQueryClient } from '../../../engine/query-client.ts';
import { createI18n } from '../../../i18n/i18n.ts';
import { fakeSettings, registerFakeSessions } from '../fake/engine.ts';
import { fakeSession } from '../fake/sessions.ts';
import { fakeImplementSteps, registerFakeSteps } from '../fake/steps.ts';
import { fakeId, registerFakeTranscript } from '../fake/transcript.ts';
import { fakeNode } from '../fake/tree.ts';
import { installFakeLayout } from '../test-utils.tsx';

beforeAll(() => {
  installFakeLayout(8000);
  installDomStubs();
});
afterEach(() => {
  cleanup();
  delete (globalThis as { aidev?: unknown }).aidev;
});

const SHA = 'a'.repeat(40);
const GIT = { branch: 'aidev/mui/1-a', baseBranch: 'main', baseRef: 'origin/main', baseSha: SHA, fetchedAt: null, stale: false, baseStatus: null, prUrl: null, pushedSha: null };
const A = fakeSession({ n: 1, title: 'Phiên A', state: 'waiting', waitingFor: 'approval' });
const B = fakeSession({ n: 2, title: 'Phiên B', state: 'waiting', waitingFor: 'approval' });

function view(n: number, s: SessionDetail, payload: ApprovalView['payload'], patch: Partial<ApprovalView> = {}): ApprovalView {
  const approval = { id: fakeId(500 + n), sessionId: s.id, sessionTitle: s.title, projectId: s.projectId, kind: payload.kind, title: payload.title, createdAt: Date.now() - 720_000, expiresAt: null };
  return { approval, stepRunId: fakeId(600 + n), state: 'pending', payload, decision: null, ...patch };
}
const REVIEW_A = view(1, A, fakeReviewPayload({ title: 'Duyệt A' }));
const REVIEW_B = view(2, B, fakeReviewPayload({ title: 'Duyệt B' }));

interface SetupOpts {
  sessions?: SessionDetail[];
  views?: ApprovalView[];
  roots?: SessionNode[];
  /** Mở thẳng cửa sổ phụ của session này. */
  secondary?: Id;
  open?: Id | null;
  pageSize?: number;
  /** Có dải bước của workflow `implement`. */
  steps?: boolean;
}

/** Engine giả: `approvals.pending` lọc theo trạng thái trong kho, phân trang theo `pageSize`. */
async function setup({ sessions = [A, B], views = [REVIEW_A, REVIEW_B], roots, secondary, open = A.id, pageSize = 100, steps = false }: SetupOpts = {}) {
  const engine = createFakeEngine();
  const byId = new Map(sessions.map((s) => [s.id, s]));
  const store = new Map(views.map((v) => [v.approval.id, v]));
  const settings = fakeSettings();
  settings.ui.sessions = { view: 'session', openSessionId: open };
  registerFakeSessions(engine, { chats: 0, loose: roots ?? sessions.map((s, i) => fakeNode(i + 1, { id: s.id, title: s.title, state: s.state, waitingFor: s.waitingFor, workflowId: 'feature' })), projects: [] }, settings);
  registerFakeTranscript(engine, new Map(sessions.map((s) => [s.id, []])));
  if (steps) registerFakeSteps(engine, new Map(sessions.map((s) => [s.id, fakeImplementSteps()])));
  const decided = registerFakeApproval(engine);
  engine.handle('session.get', ({ sessionId }) => {
    const s = byId.get(sessionId);
    if (!s) throw new ApiFailure(apiError('not_found', 'x'));
    return s;
  });
  engine.handle('approvals.pending', ({ cursor, limit }) => {
    const all = [...store.values()].filter((v) => v.state === 'pending').map((v) => v.approval);
    const from = cursor === undefined ? 0 : Number(cursor);
    const to = from + Math.min(limit, pageSize);
    return { items: all.slice(from, to), nextCursor: to < all.length ? String(to) : null };
  });
  engine.handle('approval.get', ({ approvalId }) => {
    const v = store.get(approvalId);
    if (!v) throw new ApiFailure(apiError('not_found', 'x'));
    return v;
  });
  const put = (v: ApprovalView) => void store.set(v.approval.id, v);
  /** Session đổi ở engine: event `session` như engine thật. */
  const push = (id: Id, patch: Partial<SessionDetail>) => {
    const cur = byId.get(id);
    if (!cur) throw new Error(id);
    const next = { ...cur, ...patch, updatedAt: cur.updatedAt + 1 };
    byId.set(id, next);
    act(() => engine.emit(`session:${id}`, [{ type: 'session', session: next }]));
  };
  if (secondary === undefined) await renderShellApp('vi', { engine });
  else render(<App engine={engine} i18n={createI18n('vi')} queryClient={createQueryClient()} windowMode={{ kind: 'session', sessionId: secondary }} />);
  const calls = (name: string) => engine.calls.filter((c) => c.name === name).map((c) => c.input);
  return { engine, store, put, push, calls, decided, user: userEvent.setup() };
}

const slow = { timeout: 5000 };
const card = (title: string) => screen.findByRole('region', { name: `Cần bạn · ${title}` }, slow);
const noCard = () => expect(screen.queryByRole('region', { name: /^Cần bạn · / })).toBeNull();
const DECIDED: Partial<ApprovalView> = { state: 'decided', decision: { decision: 'approve', comment: 'ổn', decidedAt: 1 } };

describe('Chọn thẻ theo loại approval (F03 R3)', () => {
  it('F03 R3: thẻ duyệt của đúng session dù approval nằm ở trang sau; Duyệt gửi approval.decide', async () => {
    const { user, calls } = await setup({ views: [REVIEW_B, REVIEW_A], pageSize: 1 });
    await user.click(within(await card('Duyệt A')).getByRole('button', { name: /^Duyệt/ }));
    await waitFor(() => expect(calls('approval.decide')).toEqual([{ approvalId: REVIEW_A.approval.id, decision: 'approve' }]));
    expect(screen.queryByRole('region', { name: 'Cần bạn · Duyệt B' })).toBeNull();
  });

  it('F03 R3: input → form; quyết định → một nút mỗi phương án; policy → bảng vi phạm', async () => {
    const cases: [ApprovalView['payload'], string][] = [
      [fakeInputPayload(), 'Gửi'],
      [fakeDecisionPayload(), 'feature'],
      [fakePolicyPayload(), 'Từ chối (R)'],
    ];
    for (const [payload, button] of cases) {
      const { engine } = await setup({ views: [view(1, A, payload)] });
      if (payload.kind === 'input' || payload.kind === 'decision') registerFakeInput(engine, payload);
      expect(within(await card(payload.title)).getByRole('button', { name: button })).toBeTruthy();
      cleanup();
    }
  });

  it('F03 R3: session không waiting, chat rảnh → không có thẻ, không hỏi approval', async () => {
    const chat = fakeSession({ n: 3, chat: true, title: 'Chat C', state: 'waiting', waitingFor: 'input' });
    for (const s of [fakeSession({ n: 1, title: 'Phiên A', state: 'running' }), chat]) {
      const { calls } = await setup({ sessions: [s], open: s.id });
      await screen.findByRole('heading', { name: s.title }, slow);
      noCard();
      expect(calls('approvals.pending')).toEqual([]);
      cleanup();
    }
  });
});

describe('Thẻ khi dữ liệu đổi (F03 R3, F09 R9)', () => {
  it('F03 R3: approval được quyết ở nơi khác khi thẻ đang mở → thẻ chỉ đọc; session rời waiting → thẻ mất', async () => {
    const { engine, put, push } = await setup();
    expect(within(await card('Duyệt A')).getByRole('textbox')).toBeTruthy();
    put({ ...REVIEW_A, ...DECIDED });
    act(() => engine.emit('approvals', [{ type: 'approvals', pending: 1 }]));
    await waitFor(async () => expect(within(await card('Duyệt A')).queryByRole('textbox')).toBeNull());
    expect(within(await card('Duyệt A')).queryByRole('button', { name: /^Duyệt/ })).toBeNull();
    push(A.id, { state: 'running', waitingFor: null });
    await waitFor(noCard);
  });

  it('F03 R3: approval được quyết trong lúc thẻ đang đọc lần đầu → không hiện nút của bản đọc cũ', async () => {
    const { engine, user, put, store } = await setup({ open: null });
    let release = () => {};
    let gate: Promise<void> | null = new Promise<void>((r) => (release = r));
    engine.handle('approval.get', async ({ approvalId }) => {
      const seen = store.get(approvalId);
      if (gate) await gate;
      if (!seen) throw new ApiFailure(apiError('not_found', 'x'));
      return seen;
    });
    await user.click(await screen.findByRole('treeitem', { name: /Phiên A/ }, slow));
    await waitFor(() => expect(engine.calls.some((c) => c.name === 'approval.get')).toBe(true));
    put({ ...REVIEW_A, ...DECIDED });
    gate = null;
    act(() => engine.emit('approvals', [{ type: 'approvals', pending: 1 }]));
    await act(async () => release());
    expect(await screen.findByText(/Không tìm thấy việc đang chờ/)).toBeTruthy();
    noCard();
  });

  it('F09 R9: gửi quyết định gặp conflict → đọc lại approval, thẻ chuyển sang chỉ đọc', async () => {
    const { user, put, decided } = await setup();
    const c = await card('Duyệt A');
    decided.add(REVIEW_A.approval.id);
    put({ ...REVIEW_A, ...DECIDED });
    await user.click(within(c).getByRole('button', { name: /^Duyệt/ }));
    await waitFor(async () => expect(within(await card('Duyệt A')).queryByRole('textbox')).toBeNull());
  });

  it.each([['decided', '"Chọn phạm vi test" đã được trả lời.'], ['expired', '"Chọn phạm vi test" đã hết hạn.'], ['cancelled', '"Chọn phạm vi test" đã bị huỷ.']] as const)(
    'F03 R3: form input %s ở nơi khác → còn một dòng, không còn form',
    async (state, text) => {
      const v = view(1, A, fakeInputPayload());
      const { engine, put } = await setup({ views: [v] });
      await card('Chọn phạm vi test');
      put({ ...v, state, decision: state === 'decided' ? { decision: 'submit', comment: '{}', decidedAt: 1 } : null });
      act(() => engine.emit('approvals', [{ type: 'approvals', pending: 0 }]));
      expect(await screen.findByText(text)).toBeTruthy();
      noCard();
    },
  );

  it('F03 R3: cùng approval đọc lại → giữ nhận xét đang gõ; approval mới của cùng session → nhận xét cũ không mang sang', async () => {
    const { user, put, push, calls } = await setup();
    await user.type(within(await card('Duyệt A')).getByRole('textbox'), 'nháp A');
    const before = calls('approval.get').length;
    push(A.id, {});
    await waitFor(() => expect(calls('approval.get').length).toBeGreaterThan(before));
    expect(within(await card('Duyệt A')).getByRole<HTMLTextAreaElement>('textbox').value).toBe('nháp A');

    put({ ...REVIEW_A, ...DECIDED });
    put(view(3, A, fakeReviewPayload({ title: 'Duyệt A lần 2' })));
    push(A.id, {});
    expect(within(await card('Duyệt A lần 2')).getByRole<HTMLTextAreaElement>('textbox').value).toBe('');
    expect(screen.queryByRole('region', { name: 'Cần bạn · Duyệt A' })).toBeNull();
  });

  it('AC-03-04: đổi sang session khác → không lẫn thẻ, không lẫn nhận xét; quay lại thì hỏi lại engine', async () => {
    const { user, put } = await setup();
    await user.type(within(await card('Duyệt A')).getByRole('textbox'), 'nháp A');
    await user.click(screen.getByRole('treeitem', { name: /Phiên B/ }));
    expect(screen.queryByRole('region', { name: 'Cần bạn · Duyệt A' })).toBeNull();
    expect(within(await card('Duyệt B')).getByRole<HTMLTextAreaElement>('textbox').value).toBe('');
    put({ ...REVIEW_A, ...DECIDED });
    put(view(3, A, fakeReviewPayload({ title: 'Duyệt A lần 2' })));
    await user.click(screen.getByRole('treeitem', { name: /Phiên A/ }));
    await card('Duyệt A lần 2');
    expect(screen.queryByRole('region', { name: 'Cần bạn · Duyệt A' })).toBeNull();
  });

  it('F03 R3: approval.get lỗi → báo mã lỗi, Thử lại đọc lại được; lỗi khi đang có thẻ thì giữ thẻ và nhận xét', async () => {
    const { engine, user, push } = await setup();
    await user.type(within(await card('Duyệt A')).getByRole('textbox'), 'nháp');
    let broken = true;
    engine.handle('approval.get', () => {
      if (broken) throw new ApiFailure(apiError('internal', 'hỏng'));
      return REVIEW_A;
    });
    push(A.id, {});
    expect(await screen.findByText(/Không tải được việc đang chờ bạn \(internal\)/)).toBeTruthy();
    expect(within(await card('Duyệt A')).getByRole<HTMLTextAreaElement>('textbox').value).toBe('nháp');
    // Mở lại màn khi còn lỗi: chỉ có dòng lỗi.
    await user.click(screen.getByRole('treeitem', { name: /Phiên B/ }));
    await user.click(screen.getByRole('treeitem', { name: /Phiên A/ }));
    await screen.findByText(/Không tải được việc đang chờ bạn \(internal\)/);
    noCard();
    broken = false;
    await user.click(screen.getByRole('button', { name: 'Thử lại' }));
    await card('Duyệt A');
    expect(screen.queryByText(/Không tải được việc đang chờ bạn/)).toBeNull();
  });

  it('F03 R3: session waiting mà không có approval nào đang chờ → nói rõ, có Thử lại', async () => {
    const { user, put } = await setup({ views: [REVIEW_B] });
    expect(await screen.findByText(/Không tìm thấy việc đang chờ/, {}, slow)).toBeTruthy();
    put(REVIEW_A);
    await user.click(screen.getByRole('button', { name: 'Thử lại' }));
    await card('Duyệt A');
  });

  it('F03 R3: approval biến mất giữa hai lần đọc (not_found) → như không có việc chờ, không báo lỗi', async () => {
    const { engine } = await setup({ open: A.id });
    await card('Duyệt A');
    engine.handle('approval.get', () => {
      throw new ApiFailure(apiError('not_found', 'x'));
    });
    act(() => engine.emit('approvals', [{ type: 'approvals', pending: 1 }]));
    expect(await screen.findByText(/Không tìm thấy việc đang chờ/)).toBeTruthy();
    noCard();
  });
});

describe('pendingApprovalId của session.get (F03 R3)', () => {
  it('F03 R3: có id → đọc thẳng approval.get, không dò approvals.pending; nút "Mở thẻ duyệt" đưa focus vào thẻ', async () => {
    const s = { ...A, pendingApprovalId: REVIEW_A.approval.id };
    // approvals.pending cố tình trả approval khác của cùng session: thẻ phải theo id engine báo.
    const other = view(9, A, fakeReviewPayload({ title: 'Duyệt cũ' }));
    const { user, calls } = await setup({ sessions: [s], views: [other, REVIEW_A] });
    const c = await card('Duyệt A');
    expect(calls('approvals.pending')).toEqual([]);
    expect(c.contains(document.activeElement)).toBe(false);
    await user.click(screen.getByRole('button', { name: 'Mở thẻ duyệt' }));
    expect(document.activeElement).toBe(c);
  });

  it('F03 R3: form input → nút đưa focus vào ô đầu tiên', async () => {
    const v = view(1, A, fakeInputPayload());
    const { user } = await setup({ sessions: [{ ...A, pendingApprovalId: v.approval.id }], views: [v] });
    const c = await card(v.payload.title);
    await user.click(screen.getByRole('button', { name: 'Mở thẻ duyệt' }));
    expect(c.contains(document.activeElement) && document.activeElement !== c).toBe(true);
  });

  it('F03 R3: id null → không có việc chờ, không dò approvals.pending, không có nút; id đổi theo event → thẻ mới', async () => {
    const s = { ...A, pendingApprovalId: null };
    const { calls, push } = await setup({ sessions: [s], views: [REVIEW_A] });
    expect(await screen.findByText(/Không tìm thấy việc đang chờ/, {}, slow)).toBeTruthy();
    expect(calls('approvals.pending')).toEqual([]);
    expect(screen.queryByRole('button', { name: 'Mở thẻ duyệt' })).toBeNull();
    push(A.id, { pendingApprovalId: REVIEW_A.approval.id });
    await card('Duyệt A');
    expect(calls('approvals.pending')).toEqual([]);
    expect(screen.getByRole('button', { name: 'Mở thẻ duyệt' })).toBeTruthy();
  });

  it('F03 R3: id đổi mà updatedAt giữ nguyên (engine đẩy sau approval_decided) → vẫn đọc lại', async () => {
    const s = { ...A, pendingApprovalId: REVIEW_A.approval.id };
    const { engine, put } = await setup({ sessions: [s], views: [REVIEW_A] });
    await card('Duyệt A');
    put({ ...REVIEW_A, ...DECIDED });
    act(() => engine.emit(`session:${A.id}`, [{ type: 'session', session: { ...s, pendingApprovalId: null } }]));
    await waitFor(() => expect(screen.queryByRole('button', { name: /^Duyệt/ })).toBeNull());
  });

  it('F03 R3: thẻ đang mở được quyết ở nơi khác, engine báo null → thẻ chỉ đọc, không tìm approval khác', async () => {
    const s = { ...A, pendingApprovalId: REVIEW_A.approval.id };
    const { put, push, calls } = await setup({ sessions: [s], views: [REVIEW_A] });
    await card('Duyệt A');
    put({ ...REVIEW_A, ...DECIDED });
    push(A.id, { pendingApprovalId: null });
    await waitFor(() => expect(screen.queryByRole('button', { name: /^Duyệt/ })).toBeNull());
    expect(await card('Duyệt A')).toBeTruthy();
    expect(calls('approvals.pending')).toEqual([]);
  });

  it('F03 R3: engine chưa điền (vắng) → dò approvals.pending như trước; không có nút', async () => {
    const { calls } = await setup({ views: [REVIEW_A] });
    await card('Duyệt A');
    expect(calls('approvals.pending').length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: 'Mở thẻ duyệt' })).toBeNull();
  });
});

describe('Điều hướng tới và từ thẻ', () => {
  it('AC-16-04: Ctrl+Shift+N mở session của việc cũ nhất và focus vào thẻ; form input thì vào ô đầu tiên', async () => {
    for (const payload of [fakeReviewPayload({ title: 'Duyệt A' }), fakeInputPayload()]) {
      const { user } = await setup({ views: [view(1, A, payload)], open: null });
      await screen.findByRole('treeitem', { name: /Phiên A/ }, slow);
      await user.keyboard('{Control>}{Shift>}N{/Shift}{/Control}');
      const c = await card(payload.title);
      await waitFor(() => expect(c.contains(document.activeElement)).toBe(true));
      expect(document.activeElement === c).toBe(payload.kind !== 'input');
      cleanup();
    }
  });

  it('F09 §5, F08 R10: Xem kiểm tra → tab Kiểm tra; dòng vi phạm → tab Thay đổi, mở và focus đúng file', async () => {
    const s = { ...A, git: GIT };
    const { user } = await setup({ sessions: [s], views: [REVIEW_A], steps: true });
    // Đang lọc theo bước `plan`: xem từ thẻ thì bỏ lọc, vì phần thẻ nhắc tới thuộc bước khác.
    await user.click(await screen.findByTitle('Lọc theo bước plan'));
    expect(screen.getByText(/Đang lọc theo bước plan/)).toBeTruthy();
    await user.click(within(await card('Duyệt A')).getByRole('button', { name: /Xem kiểm tra/ }));
    expect(screen.getByRole('tab', { name: 'Kiểm tra' }).getAttribute('aria-selected')).toBe('true');
    expect(screen.queryByText(/Đang lọc theo bước plan/)).toBeNull();
    cleanup();

    const p = fakePolicyPayload({ violations: [{ rule: 'protected_paths', file: 'src/b.ts', detail: 'x', heuristic: false }] });
    const second = await setup({ sessions: [s], views: [view(1, A, p)] });
    await screen.findByRole('tab', { name: /Thay đổi/ }, slow);
    await second.user.click(within(await card('Vi phạm policy')).getByRole('button', { name: /src\/b\.ts/ }));
    const row = await screen.findByRole('button', { name: /src\/b\.ts.*\+10/ });
    await waitFor(() => expect(row.getAttribute('aria-expanded')).toBe('true'));
    expect(document.activeElement).toBe(row);
    expect(screen.getByRole('button', { name: /src\/a\.ts.*\+200/ }).getAttribute('aria-expanded')).toBe('false');
    // Tự đổi tab rồi quay lại: không mở lại file.
    await second.user.click(screen.getByRole('tab', { name: 'Hội thoại' }));
    await second.user.click(screen.getByRole('tab', { name: /Thay đổi/ }));
    expect(screen.getByRole('button', { name: /src\/b\.ts.*\+10/ }).getAttribute('aria-expanded')).toBe('false');
  });

  it('F16 R12: cửa sổ phụ có thẻ, quyết định được', async () => {
    const { user, calls } = await setup({ secondary: A.id });
    await user.click(within(await card('Duyệt A')).getByRole('button', { name: /^Duyệt/ }));
    await waitFor(() => expect(calls('approval.decide')).toHaveLength(1));
  });
});

describe('waiting(children) (F03 R3)', () => {
  const PARENT = fakeSession({ n: 1, title: 'Cha', state: 'waiting', waitingFor: 'children' });
  const C1 = fakeSession({ n: 11, title: 'Con 1', state: 'running', parentId: PARENT.id });
  const C2 = fakeSession({ n: 12, title: 'Con 2', state: 'waiting', waitingFor: 'approval', parentId: PARENT.id });
  const child = (s: SessionDetail, n: number, patch: Partial<SessionNode> = {}) => fakeNode(n, { id: s.id, title: s.title, state: s.state, waitingFor: s.waitingFor, workflowId: 'feature', ...patch });
  const root = (children?: SessionNode[]) => fakeNode(1, { id: PARENT.id, title: 'Cha', state: 'waiting', waitingFor: 'children', workflowId: 'feature', ...(children ? { children } : {}) });
  const filler = Array.from({ length: 60 }, (_, i) => fakeNode(100 + i, { title: `Khác ${i}` }));
  const list = () => screen.findByRole('region', { name: 'Chờ session con' }, slow);
  const rows = async () => within(await list()).getAllByRole('button').map((b) => b.textContent);

  it('F03 R3: danh sách con kèm trạng thái (session ở trang sau của cây), cập nhật theo event; bấm mở con', async () => {
    const { engine, user } = await setup({ sessions: [PARENT, C1, C2], views: [], roots: [...filler, root([child(C1, 11), child(C2, 12)])], open: PARENT.id });
    await waitFor(async () => expect(await rows()).toEqual(['▶ Con 1 Đang chạy', '● Con 2 Đang chờ']));
    act(() => engine.emit('sessions', [
      { type: 'session_upsert', projectId: null, parentId: PARENT.id, node: child(C1, 11, { state: 'succeeded' }) },
      { type: 'session_upsert', projectId: null, parentId: PARENT.id, node: child(C2, 13, { id: fakeId(77), title: 'Con 3' }) },
      { type: 'session_upsert', projectId: null, parentId: fakeId(99), node: child(C2, 14, { id: fakeId(78), title: 'Của cha khác' }) },
    ]));
    await waitFor(async () => expect((await rows()).map((x) => x?.slice(0, 7))).toEqual(['✓ Con 1', '● Con 2', '● Con 3']));
    await user.click(within(await list()).getByRole('button', { name: /Con 1/ }));
    expect(await screen.findByRole('heading', { name: 'Con 1' })).toBeTruthy();
  });

  it('F03 R3: con được lưu trữ → bỏ khỏi danh sách; event tới lúc đang đọc cây → đọc lại, không giữ bản cũ', async () => {
    const { engine } = await setup({ sessions: [PARENT, C1, C2], views: [], roots: [root([child(C1, 11), child(C2, 12)])], open: null });
    let kids = [child(C1, 11), child(C2, 12)];
    let release = () => {};
    let gate: Promise<void> | null = new Promise<void>((r) => (release = r));
    engine.handle('session.tree', async () => {
      const seen = kids;
      if (gate) await gate;
      return { chats: 0, loose: { roots: [root(seen)], nextCursor: null }, projects: [] };
    });
    await userEvent.setup().click(await screen.findByRole('treeitem', { name: /Cha(?!t)/ }, slow));
    await list();
    kids = [child(C1, 11, { state: 'succeeded' }), child(C2, 12)];
    gate = null;
    act(() => engine.emit('sessions', [{ type: 'session_upsert', projectId: null, parentId: PARENT.id, node: child(C1, 11, { state: 'succeeded' }) }]));
    await act(async () => release());
    await waitFor(async () => expect((await rows())[0]).toMatch(/^✓ Con 1/));
    act(() => engine.emit('sessions', [{ type: 'session_upsert', projectId: null, parentId: PARENT.id, node: child(C2, 12, { archived: true }) }]));
    await waitFor(async () => expect(await rows()).toHaveLength(1));
  });

  it('F12 R4: project của session đã gỡ → tìm session cha ở nhóm không thuộc project', async () => {
    const orphan = { ...PARENT, projectId: fakeId(900) };
    const { engine } = await setup({ sessions: [orphan], views: [], roots: [root([child(C1, 11)])], open: null });
    const tree = { chats: 0, loose: { roots: [root([child(C1, 11)])], nextCursor: null }, projects: [] };
    engine.handle('session.tree', ({ projectId }) => {
      if (projectId === orphan.projectId) throw new ApiFailure(apiError('not_found', 'x', { reason: 'project_not_found' }));
      return tree;
    });
    await userEvent.setup().click(await screen.findByRole('treeitem', { name: /Cha(?!t)/ }, slow));
    await waitFor(async () => expect(await rows()).toEqual(['▶ Con 1 Đang chạy']));
  });

  it('F03 R3: chưa có con → nói rõ; session không có trong cây → báo lỗi, không nói "chưa có con"', async () => {
    await setup({ sessions: [PARENT], views: [], roots: [root()], open: PARENT.id });
    expect(await screen.findByText('Chưa có session con.', {}, slow)).toBeTruthy();
    cleanup();
    await setup({ sessions: [PARENT], views: [], roots: [], open: PARENT.id });
    expect(await screen.findByText(/Không tải được việc đang chờ bạn \(not_found\)/, {}, slow)).toBeTruthy();
    expect(screen.queryByText('Chưa có session con.')).toBeNull();
  });

  it('F16 R12: cửa sổ phụ — bấm con mở ở cửa sổ chính, cửa sổ này giữ session cha', async () => {
    const focused: unknown[] = [];
    (globalThis as { aidev?: unknown }).aidev = { window: { focusMain: (x: unknown) => void focused.push(x), onNavigate: () => () => {} } };
    const { user } = await setup({ sessions: [PARENT, C1], views: [], roots: [root([child(C1, 11)])], secondary: PARENT.id });
    await user.click(await within(await list()).findByRole('button', { name: /Con 1/ }));
    expect(focused).toEqual([{ screen: 'sessions', location: C1.id }]);
    expect(screen.getByRole('heading', { name: 'Cha' })).toBeTruthy();
  });
});
