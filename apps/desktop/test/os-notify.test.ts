// T-16-33 (F09 R1, F16 R11, AC-04-06 một phần): thông báo OS cho việc chờ người, nguồn là `approval_requested` qua hub.
import type { ApprovalSummary, SessionNode } from '@aidev/contracts';
import { describe, expect, it, vi } from 'vitest';
import { createSubscriptionHub } from '../src/main/bridge.ts';
import { parseNavigateTarget } from '../src/main/focus-main.ts';
import { type OsNotice, buildNotice, createNotifier } from '../src/main/os-notify.ts';
import { mainStrings } from '../src/main/strings.ts';

const id = (n: number) => `01JBZ8Q3W5V6X7Y8Z9A0B1C${String(n).padStart(3, '0')}`;
const S1 = id(1);
const S2 = id(2);
const CHAT = id(3);
const A1 = id(11);
const A2 = id(12);
const P1 = id(21);
const MAIN = -1;
const T0 = 1_760_000_000_000;

const node = (sid: string, over: Partial<SessionNode> = {}): SessionNode => ({
  id: sid, seq: 1, title: 'Thêm validate', workflowId: 'feature', workflowTitle: 'Feature', state: 'running', waitingFor: null,
  queueReason: null, resumable: false, childCount: 0, needsYouDescendant: false, pinned: false, archived: false, updatedAt: T0,
  branch: null, prUrl: null, ...over,
});
const upsert = (sid: string, over: Partial<SessionNode> = {}, projectId: string | null = P1) =>
  ({ type: 'session_upsert', projectId, parentId: null, node: node(sid, over) });
const requested = (sid: string, approvalId: string, over: Record<string, unknown> = {}) => ({
  type: 'event',
  event: {
    id: 1, ts: T0, sessionId: sid, type: 'approval_requested', actor: 'system',
    payload: { approvalId, kind: 'changes', stepId: 'review', title: 'Duyệt thay đổi của bước review', expiresAt: null, notify: true, ...over },
  },
});
const summary = (a: string, sessionId: string, createdAt: number): ApprovalSummary => ({
  id: a, sessionId, sessionTitle: 'Thêm validate', projectId: P1, kind: 'input', title: 'Chọn thư viện', createdAt, expiresAt: null,
});

const flush = () => new Promise((r) => setTimeout(r, 0));

function setup(o: { notifications?: boolean; language?: string; pending?: ApprovalSummary[]; now?: number } = {}) {
  const subs = new Map<string, (events: unknown[]) => void>();
  const engine = {
    subscribe: vi.fn((topic: string, cb: (events: unknown[]) => void) => {
      subs.set(topic, cb);
      return () => void subs.delete(topic);
    }),
  };
  const hub = createSubscriptionHub(engine as never);
  const settings = { notifications: o.notifications ?? true, language: o.language ?? 'vi' };
  const shown: { notice: OsNotice; onClick: () => void }[] = [];
  const opened: unknown[] = [];
  const errors: unknown[] = [];
  const pending = vi.fn(async () => o.pending ?? []);
  const notifier = createNotifier({
    hub,
    sinkId: MAIN,
    settings: async () => settings,
    pending,
    show: (notice, onClick) => void shown.push({ notice, onClick }),
    open: (t) => void opened.push(t),
    onError: (e) => void errors.push(e),
    now: () => o.now ?? T0,
  });
  const push = async (topic: string, ...events: unknown[]) => {
    subs.get(topic)?.(events);
    await flush();
  };
  return { subs, hub, settings, shown, opened, errors, pending, notifier, push };
}

describe('T-16-33 — thông báo OS cho việc chờ người (F09 R1)', () => {
  it('F09 R1: approval của workflow → đúng một thông báo, chữ VI theo loại + session, thân là tiêu đề việc', async () => {
    const t = setup();
    expect(t.subs.has('sessions')).toBe(true);
    await t.push('sessions', upsert(S1));
    expect(t.subs.has(`session:${S1}`)).toBe(true);
    await t.push(`session:${S1}`, { type: 'transcript', entries: [] }, requested(S1, A1));
    expect(t.shown.map((s) => s.notice)).toEqual([{
      approvalId: A1, sessionId: S1, kind: 'changes', title: 'Duyệt thay đổi · Thêm validate', body: 'Duyệt thay đổi của bước review',
      target: { screen: 'sessions', location: S1, target: { kind: 'approval', id: A1 }, projectId: P1 },
    }]);
    // Cùng approval tới lần nữa (event lặp, phát lại) → không thông báo lại.
    await t.push(`session:${S1}`, requested(S1, A1));
    expect(t.shown).toHaveLength(1);
    expect(t.errors).toEqual([]);
  });

  it('F09 R1: input của workflow cũng thông báo; chữ JA khi ngôn ngữ là ja', async () => {
    const t = setup({ language: 'ja' });
    await t.push('sessions', upsert(S1, { title: 'バリデーション' }));
    await t.push(`session:${S1}`, requested(S1, A1, { kind: 'input', title: 'ライブラリを選んでください' }));
    expect(t.shown.map((s) => [s.notice.title, s.notice.body])).toEqual([['質問への回答 · バリデーション', 'ライブラリを選んでください']]);
  });

  it('AC-04-06 (một phần): chat không bao giờ thông báo — không nghe session chat, và event notify=false bị bỏ', async () => {
    const t = setup();
    await t.push('sessions', upsert(CHAT, { workflowId: 'chat', state: 'waiting', waitingFor: 'input' }));
    expect(t.subs.has(`session:${CHAT}`)).toBe(false);
    expect(t.notifier.watching()).toBe(0);
    expect(t.pending).not.toHaveBeenCalled();
    // Phòng hờ: event có notify=false (engine đánh dấu chat) ở session đang nghe cũng không thông báo.
    await t.push('sessions', upsert(S1));
    await t.push(`session:${S1}`, requested(S1, A1, { notify: false }));
    expect(t.shown).toEqual([]);
  });

  it('F09 R1: cài đặt "Hiện thông báo của Windows" tắt → không gửi; bật lại thì việc mới được gửi', async () => {
    const t = setup({ notifications: false });
    await t.push('sessions', upsert(S1));
    await t.push(`session:${S1}`, requested(S1, A1));
    expect(t.shown).toEqual([]);
    t.settings.notifications = true;
    await t.push(`session:${S1}`, requested(S1, A2));
    expect(t.shown.map((s) => s.notice.approvalId)).toEqual([A2]);
  });

  it('F16 R11: bấm thông báo → mở đúng session ở màn Sessions kèm đích approval (main nhận target hợp lệ)', async () => {
    const t = setup();
    await t.push('sessions', upsert(S1));
    await t.push(`session:${S1}`, requested(S1, A1));
    t.shown[0]?.onClick();
    expect(t.opened).toEqual([{ screen: 'sessions', location: S1, target: { kind: 'approval', id: A1 }, projectId: P1 }]);
    // Đích đi qua đúng bộ kiểm của focusMain (không bị bỏ cả lệnh).
    expect(parseNavigateTarget(t.opened[0])).toEqual(t.opened[0]);
  });

  it('session không gắn project → đích không có projectId', () => {
    const n = buildNotice(mainStrings('vi'), { id: S1, title: 'x', projectId: null }, { approvalId: A1, kind: 'plan', title: 'Duyệt plan' });
    expect(n.target).toEqual({ screen: 'sessions', location: S1, target: { kind: 'approval', id: A1 } });
    expect(n.title).toBe('Duyệt plan · x');
  });

  it('session xong / lưu trữ → thôi nghe session:<id>; tiêu đề đổi thì thông báo dùng tiêu đề mới', async () => {
    const t = setup();
    await t.push('sessions', upsert(S1), upsert(S2));
    expect(t.notifier.watching()).toBe(2);
    await t.push('sessions', upsert(S1, { title: 'Tên mới' }));
    expect(t.hub.stats().engineTopics).toBe(3);
    await t.push(`session:${S1}`, requested(S1, A1));
    expect(t.shown[0]?.notice.title).toBe('Duyệt thay đổi · Tên mới');
    await t.push('sessions', upsert(S1, { state: 'succeeded' }));
    await t.push('sessions', upsert(S2, { archived: true }));
    expect(t.notifier.watching()).toBe(0);
    expect(t.subs.has(`session:${S1}`)).toBe(false);
    expect(t.subs.has(`session:${S2}`)).toBe(false);
    // Event muộn của session đã thôi nghe không làm gì.
    t.notifier.stop();
    expect(t.subs.size).toBe(0);
  });

  it('cửa sổ cũng nghe session:<id> → main thôi nghe không cắt của cửa sổ (MỘT kết nối, NFR-03)', async () => {
    const t = setup();
    const win = { id: 7, send: vi.fn() };
    await t.push('sessions', upsert(S1));
    t.hub.add(win, `session:${S1}`);
    await t.push('sessions', upsert(S1, { state: 'cancelled' }));
    expect(t.subs.has(`session:${S1}`)).toBe(true);
    await t.push(`session:${S1}`, requested(S1, A1));
    expect(win.send).toHaveBeenCalledTimes(1);
    expect(t.shown).toEqual([]);
  });

  it('lần đầu thấy session đã chờ người → đọc hàng chờ, chỉ thông báo việc tạo sau khi app mở, không lặp với event', async () => {
    const t = setup({ now: T0, pending: [summary(A1, S1, T0 - 1), summary(A2, S1, T0 + 5), summary(id(13), S2, T0 + 5)] });
    await t.push('sessions', upsert(S1, { state: 'waiting', waitingFor: 'input' }));
    expect(t.pending).toHaveBeenCalledTimes(1);
    expect(t.shown.map((s) => [s.notice.approvalId, s.notice.title])).toEqual([[A2, 'Trả lời câu hỏi · Thêm validate']]);
    await t.push(`session:${S1}`, requested(S1, A2));
    expect(t.shown).toHaveLength(1);
    // Đang nghe rồi thì upsert waiting sau đó không đọc lại hàng chờ (event là nguồn).
    await t.push('sessions', upsert(S1, { state: 'waiting', waitingFor: 'approval' }));
    expect(t.pending).toHaveBeenCalledTimes(1);
    // Chờ session con (`children`) không phải việc của người.
    await t.push('sessions', upsert(S2, { state: 'waiting', waitingFor: 'children' }));
    expect(t.pending).toHaveBeenCalledTimes(1);
  });

  it('payload sai schema → báo lỗi, không thông báo; đọc cài đặt lỗi → không thông báo, không ném', async () => {
    const t = setup();
    await t.push('sessions', upsert(S1));
    await t.push(`session:${S1}`, requested(S1, A1, { notify: 'yes' }));
    expect(t.shown).toEqual([]);
    expect(t.errors).toHaveLength(1);
    const errors: unknown[] = [];
    const subs = new Map<string, (e: unknown[]) => void>();
    const hub = createSubscriptionHub({ subscribe: (topic: string, cb: (e: unknown[]) => void) => (subs.set(topic, cb), () => {}) } as never);
    const show = vi.fn();
    createNotifier({
      hub, sinkId: MAIN, settings: () => Promise.reject(new Error('engine dừng')), pending: async () => [], show, open: vi.fn(),
      onError: (e) => void errors.push(e),
    });
    subs.get('sessions')?.([upsert(S1)]);
    subs.get(`session:${S1}`)?.([requested(S1, A1)]);
    await flush();
    expect(show).not.toHaveBeenCalled();
    expect(errors).toHaveLength(1);
  });
});
