// Thông báo OS cho việc chờ người (F09 R1, F16 R11; T-16-33). Nguồn là event `approval_requested` của engine, đi trên
// topic `session:<id>` qua hub của bridge (MỘT kết nối subscribe, NFR-03): main nghe `sessions`, session nào còn chạy
// thì nghe thêm `session:<id>` của nó, xong (hoặc lưu trữ) thì thôi. Chỉ gửi khi event có `notify` (approval / input của
// workflow; chat không bao giờ — F04 R2b, AC-04-06) và cài đặt "Hiện thông báo của Windows" đang bật.
// Bấm thông báo → mở đúng session ở màn Sessions kèm đích `approval`. Không import electron (shell-controls nối).
import {
  type ApprovalKind, type ApprovalRequestedPayload, type ApprovalSummary, ApprovalRequestedPayloadSchema, CHAT_WORKFLOW_ID,
  type SessionTopicEvent, type SessionsTopicEvent, type Topic, TopicSchema,
} from '@aidev/contracts';
import type { SubscriptionHub } from './bridge.ts';
import type { NavigateTarget } from './focus-main.ts';
import { type MainStrings, mainStrings } from './strings.ts';

/** Session đã xong: không còn bước nào chờ người. */
const FINISHED = new Set(['succeeded', 'failed', 'cancelled']);

/** Một thông báo đã dựng, chưa gửi (để test và móc E2E đọc). */
export interface OsNotice {
  approvalId: string;
  sessionId: string;
  kind: ApprovalKind;
  title: string;
  body: string;
  /** Đích khi bấm: màn Sessions, session của việc, thẻ approval (R11). */
  target: NavigateTarget;
}

export interface NotifierOptions {
  hub: Pick<SubscriptionHub, 'add' | 'remove'>;
  /** id sink của main trong hub. */
  sinkId: number;
  /** Đọc cài đặt lúc có việc mới: bật / tắt thông báo và ngôn ngữ của chữ. */
  settings(): Promise<{ notifications: boolean; language: string }>;
  /**
   * Việc đang chờ (cũ nhất trước). Chỉ dùng khi lần đầu thấy một session thì nó ĐÃ chờ người: event `approval_requested`
   * có thể đã tới engine trước khi main kịp nghe `session:<id>` (workflow mở đầu bằng bước người).
   */
  pending(): Promise<ApprovalSummary[]>;
  /** Gửi thông báo; `onClick` khi người dùng bấm. */
  show(notice: OsNotice, onClick: () => void): void;
  /** Đưa app lên trước và điều hướng cửa sổ chính. */
  open(target: NavigateTarget): void;
  onError?(err: unknown): void;
  now?(): number;
}

export interface Notifier {
  /** Số session đang nghe `session:<id>` (test, chẩn đoán). */
  watching(): number;
  stop(): void;
}

interface Watched {
  topic: Topic;
  title: string;
  projectId: string | null;
}

type SessionRef = { id: string; title: string; projectId: string | null };
type ApprovalRef = { approvalId: string; kind: ApprovalKind; title: string };

/** Dựng thông báo của một việc (thuần). */
export function buildNotice(strings: MainStrings, session: SessionRef, approval: ApprovalRef): OsNotice {
  const target: NavigateTarget = { screen: 'sessions', location: session.id, target: { kind: 'approval', id: approval.approvalId } };
  if (session.projectId !== null) target.projectId = session.projectId;
  return {
    approvalId: approval.approvalId,
    sessionId: session.id,
    kind: approval.kind,
    title: strings.notifyTitle(approval.kind, session.title),
    body: approval.title,
    target,
  };
}

/** Payload `approval_requested` trong một đợt push của `session:<id>`; payload sai schema → `onError`, bỏ. */
export function requestedIn(events: unknown[], onError: (err: unknown) => void): ApprovalRequestedPayload[] {
  const out: ApprovalRequestedPayload[] = [];
  for (const e of events as SessionTopicEvent[]) {
    if (e?.type !== 'event' || e.event.type !== 'approval_requested') continue;
    const p = ApprovalRequestedPayloadSchema.safeParse(e.event.payload);
    if (p.success) out.push(p.data);
    else onError(new Error('os-notify: payload approval_requested sai schema'));
  }
  return out;
}

/** Gửi mỗi approval nhiều nhất một lần, theo cài đặt đọc lúc gửi. */
function createDelivery(opts: NotifierOptions, onError: (err: unknown) => void) {
  const seen = new Set<string>();
  let stopped = false;
  return {
    /** Đánh dấu đã xử lý mà không gửi (`notify: false`). */
    skip: (approvalId: string) => void seen.add(approvalId),
    deliver(session: SessionRef, a: ApprovalRef): void {
      if (seen.has(a.approvalId)) return;
      seen.add(a.approvalId);
      void opts.settings().then((s) => {
        if (stopped || !s.notifications) return;
        const notice = buildNotice(mainStrings(s.language), session, a);
        opts.show(notice, () => opts.open(notice.target));
      }, onError);
    },
    stop: () => void (stopped = true),
  };
}

export function createNotifier(opts: NotifierOptions): Notifier {
  const startedAt = (opts.now ?? Date.now)();
  const onError = opts.onError ?? (() => {});
  const watched = new Map<string, Watched>();
  const delivery = createDelivery(opts, onError);
  const ref = (id: string, w: Watched): SessionRef => ({ id, title: w.title, projectId: w.projectId });

  function onSessionEvents(sessionId: string, events: unknown[]): void {
    const w = watched.get(sessionId);
    if (!w) return;
    for (const p of requestedIn(events, onError)) {
      if (p.notify) delivery.deliver(ref(sessionId, w), p);
      else delivery.skip(p.approvalId);
    }
  }

  /** Lần đầu thấy session mà nó đã chờ người: event có thể đã qua trước khi nghe → đọc hàng chờ, chỉ việc tạo sau khi app mở. */
  function catchUp(sessionId: string): void {
    void opts.pending().then((items) => {
      const w = watched.get(sessionId);
      for (const a of items) {
        if (w && a.sessionId === sessionId && a.createdAt >= startedAt) {
          delivery.deliver(ref(sessionId, w), { approvalId: a.id, kind: a.kind, title: a.title });
        }
      }
    }, onError);
  }

  function unwatch(sessionId: string): void {
    const w = watched.get(sessionId);
    if (!w) return;
    watched.delete(sessionId);
    opts.hub.remove(opts.sinkId, w.topic);
  }

  function onUpsert({ node, projectId }: SessionsTopicEvent): void {
    // Chat chờ lượt sau là "rảnh" (F04 R2b): không bao giờ thông báo, nên khỏi nghe.
    if (node.workflowId === CHAT_WORKFLOW_ID || FINISHED.has(node.state) || node.archived) return unwatch(node.id);
    const known = watched.get(node.id);
    if (known) return void Object.assign(known, { title: node.title, projectId });
    const topic = TopicSchema.safeParse(`session:${node.id}`);
    if (!topic.success) return;
    watched.set(node.id, { topic: topic.data, title: node.title, projectId });
    opts.hub.add({ id: opts.sinkId, send: (_t, list) => onSessionEvents(node.id, list) }, topic.data);
    if (node.state === 'waiting' && (node.waitingFor === 'approval' || node.waitingFor === 'input')) catchUp(node.id);
  }

  opts.hub.add({ id: opts.sinkId, send: (_t, events) => {
    for (const e of events as SessionsTopicEvent[]) if (e?.type === 'session_upsert' && e.node) onUpsert(e);
  } }, 'sessions');
  return {
    watching: () => watched.size,
    stop() {
      delivery.stop();
      for (const id of [...watched.keys()]) unwatch(id);
      opts.hub.remove(opts.sinkId, 'sessions');
    },
  };
}
