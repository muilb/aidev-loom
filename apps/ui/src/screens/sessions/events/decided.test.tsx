// @vitest-environment jsdom
// T-03-20: thẻ approval đã quyết định hiện lại trong tab Sự kiện (F09 R8, F03 R7) trên engine giả.
import { ApiFailure, apiError, type ApprovalView, type DomainEventView, type Id } from '@aidev/contracts';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { fakeDecisionPayload, fakeInputPayload, fakePolicyPayload, fakeReviewPayload, registerFakeApproval } from '../../../components/approval/fake.ts';
import { createFakeEngine } from '../../../dev/fake-engine.ts';
import { fakeEvent, registerFakeEvents } from '../fake/events.ts';
import { fakeSession } from '../fake/sessions.ts';
import { fakeId, registerFakeTranscript } from '../fake/transcript.ts';
import { eventRow, installFakeLayout, renderWithEngine } from '../test-utils.tsx';
import { SessionView } from '../view/SessionView.tsx';
import { decidedApprovalId, submittedValues } from './model.ts';

beforeAll(() => installFakeLayout());
afterEach(cleanup);

const S = fakeSession({ n: 1, title: 'Thêm validate email', state: 'running' });

function view(n: number, payload: ApprovalView['payload'], decision: ApprovalView['decision'], state: ApprovalView['state'] = 'decided'): ApprovalView {
  const approval = { id: fakeId(700 + n), sessionId: S.id, sessionTitle: S.title, projectId: S.projectId, kind: payload.kind, title: payload.title, createdAt: Date.parse('2026-12-01T09:00:00.000Z'), expiresAt: null };
  return { approval, stepRunId: fakeId(800 + n), state, payload, decision };
}

const at = Date.parse('2026-12-01T10:00:00.000Z');
const CHANGES = view(1, fakeReviewPayload({ title: 'Duyệt thay đổi' }), { decision: 'request_changes', comment: 'Thiếu test cho email rỗng', decidedAt: at });
const POLICY = view(2, fakePolicyPayload({ title: 'Vi phạm policy' }), { decision: 'override', comment: 'Đã hỏi team bảo mật, được phép', decidedAt: at });
const INPUT = view(3, fakeInputPayload({ title: 'Chọn phạm vi test' }), { decision: 'submit', comment: JSON.stringify({ scope: 'full', note: 'gấp', retries: 2, parallel: true }), decidedAt: at });
const DECISION = view(4, fakeDecisionPayload({ title: 'Phân loại yêu cầu' }), { decision: 'submit', comment: JSON.stringify({ choice: 'feature' }), decidedAt: at });

const decidedEvent = (id: number, v: ApprovalView) =>
  fakeEvent(S.id, id, 'approval_decided', 'user', { approvalId: v.approval.id, kind: v.approval.kind, decision: v.decision?.decision ?? 'approve', comment: null, actor: 'user' });

function setup(opts: { views?: ApprovalView[]; events?: DomainEventView[]; lng?: 'vi' | 'ja' } = {}) {
  const views = opts.views ?? [CHANGES, POLICY, INPUT, DECISION];
  const engine = createFakeEngine();
  const store = new Map(views.map((v) => [v.approval.id, v]));
  const events = opts.events ?? [fakeEvent(S.id, 1, 'step_started', 'system', { stepId: 'code', attempt: 1 }), ...views.map((v, i) => decidedEvent(i + 2, v))];
  engine.handle('session.get', () => S);
  registerFakeTranscript(engine, new Map([[S.id, []]]));
  registerFakeEvents(engine, new Map<Id, DomainEventView[]>([[S.id, events]]));
  registerFakeApproval(engine);
  engine.handle('approval.get', ({ approvalId }) => {
    const v = store.get(approvalId);
    if (!v) throw new ApiFailure(apiError('not_found', 'approval_not_found'));
    return v;
  });
  const r = renderWithEngine(<SessionView sessionId={S.id} />, { engine, ...(opts.lng ? { lng: opts.lng } : {}) });
  return { ...r, engine, store, user: userEvent.setup() };
}

const getCalls = (engine: ReturnType<typeof createFakeEngine>) => engine.calls.filter((c) => c.name === 'approval.get').map((c) => (c.input as { approvalId: string }).approvalId);
async function openRow(user: ReturnType<typeof userEvent.setup>, id: number) {
  const row = eventRow(id);
  await user.click(row.querySelector('summary') as HTMLElement);
  return row;
}
/** Dòng của một thẻ ở nhóm "Thẻ đã quyết định" cuối tab. */
const cardRow = (v: ApprovalView) => document.querySelector(`.ev-cards [data-approval="${v.approval.id}"]`) as HTMLElement;
async function openCard(user: ReturnType<typeof userEvent.setup>, v: ApprovalView) {
  await user.click(cardRow(v).querySelector('summary') as HTMLElement);
  return cardRow(v);
}

async function openTab(user: ReturnType<typeof userEvent.setup>, name = 'Sự kiện') {
  await user.click(await screen.findByRole('tab', { name }));
  await screen.findByRole('table', { name: name === 'イベント' ? 'セッションのイベント' : 'Sự kiện của session' });
}

describe('Thẻ approval đã quyết định trong tab Sự kiện (F09 R8, F03 R7, T-03-20)', () => {
  it('F09 R8: thẻ gom ở cuối tab, chưa bung thì không đọc approval.get; bung ra → thẻ duyệt chỉ đọc với quyết định và nhận xét', async () => {
    const { engine, user } = setup();
    await openTab(user);
    expect(getCalls(engine)).toEqual([]);
    const group = screen.getByRole('region', { name: 'Thẻ đã quyết định' });
    expect(group.nextElementSibling).toBeNull();
    // Mới nhất trước, như bảng.
    expect([...group.querySelectorAll('summary')].map((x) => x.textContent?.split(' · ').slice(1).join(' · '))).toEqual([
      'Chọn phương án · Đã trả lời', 'Trả lời câu hỏi · Đã trả lời', 'Override policy · Đã override', 'Duyệt thay đổi · Đã yêu cầu sửa',
    ]);
    const card = await within(await openCard(user, CHANGES)).findByRole('region', { name: 'Cần bạn · Duyệt thay đổi' });
    expect(getCalls(engine)).toEqual([CHANGES.approval.id]);
    expect(card.querySelector('.ap-decided')?.textContent).toBe('Đã yêu cầu sửa · Nhận xét: Thiếu test cho email rỗng');
    // Chỉ đọc: không nút quyết định, không ô nhận xét, không vào được bằng Tab để dùng phím A / C / R, không hộp Bỏ qua finding.
    expect(within(card).queryByRole('button', { name: /Duyệt|Yêu cầu sửa|Từ chối|Override/ })).toBeNull();
    expect(within(card).queryByRole('textbox')).toBeNull();
    expect(card.getAttribute('tabindex')).toBeNull();
    expect(card.textContent).not.toMatch(/chờ \d+ phút/);
    expect(await within(card).findByText('Thay đổi: 3 file (+210 −12)')).toBeTruthy();
  });

  it('F09 R8: thẻ override policy, thẻ input (liệt kê câu trả lời) và thẻ quyết định lên người (lựa chọn) đều hiện lại', async () => {
    const { user } = setup();
    await openTab(user);
    const policy = await within(await openCard(user, POLICY)).findByRole('region', { name: 'Cần bạn · Vi phạm policy' });
    expect(policy.querySelector('.ap-decided')?.textContent).toBe('Đã override · Nhận xét: Đã hỏi team bảo mật, được phép');
    expect(within(policy).getByText('src/auth/login.ts')).toBeTruthy();

    const input = await within(await openCard(user, INPUT)).findByRole('region', { name: 'Cần bạn · Chọn phạm vi test' });
    const answers = [...input.querySelectorAll('.ap-answers > div')].map((d) => [d.querySelector('dt')?.textContent, d.querySelector('dd')?.textContent]);
    expect(answers).toEqual([
      ['Phạm vi', 'full'],
      ['Ghi chú', 'gấp'],
      ['Số lần thử lại', '2'],
      ['Chạy song song', 'Có'],
    ]);
    expect(within(input).queryByRole('button')).toBeNull();
    expect(input.querySelector('form')).toBeNull();

    const decision = await within(await openCard(user, DECISION)).findByRole('region', { name: 'Cần bạn · Phân loại yêu cầu' });
    expect(decision.querySelector('.ap-decided')?.textContent).toBe('Đã chọn: feature');
    expect(within(decision).queryByRole('button')).toBeNull();
  });

  it('F09 R8: "Xem kiểm tra" trên thẻ đã quyết định chuyển sang tab Kiểm tra', async () => {
    const { user } = setup({ views: [CHANGES] });
    await openTab(user);
    const card = await within(await openCard(user, CHANGES)).findByRole('region', { name: 'Cần bạn · Duyệt thay đổi' });
    await user.click(within(card).getByRole('button', { name: 'Xem kiểm tra' }));
    await waitFor(() => expect(screen.getByRole('tab', { name: /Kiểm tra/, selected: true })).toBeTruthy());
  });

  it('F09 R8: approval không còn → câu báo; lỗi engine → mã lỗi và Thử lại; trạng thái khác decided / câu trả lời không đọc được → câu "đã được trả lời"', async () => {
    const EXPIRED = view(5, fakeReviewPayload({ title: 'Hết hạn' }), null, 'expired');
    const BROKEN = view(6, fakeInputPayload({ title: 'Form hỏng' }), { decision: 'submit', comment: 'không phải JSON', decidedAt: at });
    const GONE = view(7, fakeReviewPayload({ title: 'Đã xoá' }), { decision: 'approve', comment: null, decidedAt: at });
    const { engine, store, user } = setup({ views: [GONE, EXPIRED, BROKEN, CHANGES] });
    store.delete(GONE.approval.id);
    await openTab(user);
    expect(await within(await openCard(user, GONE)).findByText('Không còn thẻ duyệt này.')).toBeTruthy();
    expect(await within(await openCard(user, EXPIRED)).findByText('"Hết hạn" đã hết hạn.')).toBeTruthy();
    expect(await within(await openCard(user, BROKEN)).findByText('"Form hỏng" đã được trả lời.')).toBeTruthy();

    let fail = true;
    engine.handle('approval.get', ({ approvalId }) => {
      if (fail) throw new ApiFailure(apiError('internal', 'hỏng'));
      const v = store.get(approvalId);
      if (!v) throw new ApiFailure(apiError('not_found', 'x'));
      return v;
    });
    const row = await openCard(user, CHANGES);
    const alert = await within(row).findByRole('alert');
    expect(alert.textContent).toContain('Không đọc được thẻ duyệt (internal).');
    fail = false;
    await user.click(within(alert).getByRole('button', { name: 'Thử lại' }));
    expect(await within(row).findByRole('region', { name: 'Cần bạn · Duyệt thay đổi' })).toBeTruthy();
  });

  it('F09 R8: payload thiếu approvalId (bản ghi cũ) → hàng chỉ có tóm tắt + JSON, không gọi approval.get', async () => {
    const { engine, user } = setup({ events: [fakeEvent(S.id, 1, 'approval_decided', 'user', { kind: 'changes', decision: 'approve', comment: null })] });
    await openTab(user);
    const row = await openRow(user, 1);
    expect(row.querySelector('pre')).toBeTruthy();
    expect(within(row).queryByRole('button', { name: 'Xem thẻ' })).toBeNull();
    expect(screen.queryByRole('region', { name: 'Thẻ đã quyết định' })).toBeNull();
    expect(getCalls(engine)).toEqual([]);
  });

  it('F03 R7: "Xem thẻ" ở hàng event mở thẻ ở cuối tab và đưa focus tới; đóng thẻ rồi bấm lại thì mở lại', async () => {
    const { user } = setup();
    await openTab(user);
    const show = await within(await openRow(user, 3)).findByRole('button', { name: 'Xem thẻ' });
    for (let i = 0; i < 2; i++) {
      await user.click(show);
      expect(await within(cardRow(POLICY)).findByRole('region', { name: 'Cần bạn · Vi phạm policy' })).toBeTruthy();
      expect(document.activeElement).toBe(cardRow(POLICY).querySelector('summary'));
      expect(document.querySelectorAll('.ev-card')).toHaveLength(1);
      await user.click(cardRow(POLICY).querySelector('summary') as HTMLElement);
      await waitFor(() => expect(document.querySelector('.ev-card')).toBeNull());
    }
  });

  it('F03 R7: chi tiết đang mở có nút "Sao chép" chép đúng chữ đang hiện; không chép được thì báo', async () => {
    const { user } = setup();
    await openTab(user);
    expect(screen.queryByRole('button', { name: 'Sao chép' })).toBeNull();
    const row = await openRow(user, 1);
    const copy = await within(row).findByRole('button', { name: 'Sao chép' });
    await user.click(copy);
    expect(await within(row).findByText('Đã sao chép.')).toBeTruthy();
    expect(await navigator.clipboard.readText()).toBe(row.querySelector('pre')?.textContent);
    vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValueOnce(new Error('bị chặn'));
    await user.click(copy);
    expect(await within(row).findByText('Không sao chép được.')).toBeTruthy();
  });

  it('F09 R8: đóng rồi bung lại không đọc lại engine (approval đã quyết không đổi)', async () => {
    const { engine, user } = setup({ views: [CHANGES] });
    await openTab(user);
    const row = await openCard(user, CHANGES);
    await within(row).findByRole('region', { name: 'Cần bạn · Duyệt thay đổi' });
    await user.click(row.querySelector('summary') as HTMLElement);
    await waitFor(() => expect(within(row).queryByRole('region')).toBeNull());
    await user.click(row.querySelector('summary') as HTMLElement);
    await within(row).findByRole('region', { name: 'Cần bạn · Duyệt thay đổi' });
    expect(getCalls(engine)).toEqual([CHANGES.approval.id]);
  });

  it('JA: câu báo thẻ không còn / lỗi đọc thẻ', async () => {
    const GONE = view(7, fakeReviewPayload({ title: 'x' }), null);
    const { engine, store, user } = setup({ views: [GONE, CHANGES], lng: 'ja' });
    store.delete(GONE.approval.id);
    await openTab(user, 'イベント');
    expect(await within(await openCard(user, GONE)).findByText('この承認カードはもうありません。')).toBeTruthy();
    engine.handle('approval.get', () => {
      throw new ApiFailure(apiError('internal', 'x'));
    });
    expect((await within(await openCard(user, CHANGES)).findByRole('alert')).textContent).toContain('承認カードを読み込めませんでした（internal）。');
  });

  it('decidedApprovalId / submittedValues', () => {
    expect(decidedApprovalId({ type: 'approval_decided', payload: { approvalId: 'a1' } })).toBe('a1');
    expect(decidedApprovalId({ type: 'approval_requested', payload: { approvalId: 'a1' } })).toBeNull();
    expect(decidedApprovalId({ type: 'approval_decided', payload: { approvalId: '' } })).toBeNull();
    expect(decidedApprovalId({ type: 'approval_decided', payload: { approvalId: 1 } })).toBeNull();
    expect(decidedApprovalId({ type: 'approval_decided', payload: null })).toBeNull();
    expect(submittedValues('{"a":"x","b":2,"c":false}')).toEqual({ a: 'x', b: 2, c: false });
    expect(submittedValues(null)).toBeNull();
    expect(submittedValues('[1]')).toBeNull();
    expect(submittedValues('"x"')).toBeNull();
    expect(submittedValues('null')).toBeNull();
    expect(submittedValues('{"a":{"b":1}}')).toBeNull();
    expect(submittedValues('{')).toBeNull();
  });
});
