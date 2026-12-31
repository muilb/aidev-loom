// Router RPC của engine (01 §4, 02 §11, §13): envelope + apiVersion, validate zod input / output ở phía engine,
// subscribe / unsubscribe theo kết nối, push đã gộp (NFR-03). Không biết transport cụ thể.
import {
  API_VERSION, type ApiError, ApiFailure, type ApiRequest, type ApiResponse, ClientMessageSchema, type EngineMessage,
  RequestIdSchema, type Topic, TopicSchema, apiEndpoint, apiError, apiKind, hasForeignApiVersion, redactSecrets,
  topicEventSchema, zodFieldErrors,
} from '@aidev/contracts';
import { RepoObjectError, withSharedReads } from '@aidev/adapter-git';
import { type ApiHandler, auditApiError, type KernelRouter, type KernelServices } from '@aidev/kernel';
import { createPushBatcher, type PushBatcher, type PushTimers, REAL_TIMERS } from './push.ts';
import { initialPushes } from './snapshots.ts';

/** Kênh của một client (MessagePort tới main, stdio của CLI…). */
export interface ServerTransport {
  send(msg: EngineMessage): void;
  /** Nghe message từ client; trả hàm huỷ. */
  onMessage(handler: (raw: unknown) => void): () => void;
}

export interface RouterOptions {
  onError?: (err: unknown) => void;
  timers?: PushTimers;
}

/** Nghe nhu cầu của một topic, cho nguồn chỉ chạy khi có người xem. */
export interface TopicDemand {
  /** Một kết nối vừa đăng ký, kể cả khi topic đã có người xem. */
  subscribed(): void;
  /** Không còn kết nối nào đăng ký. */
  empty(): void;
}

export interface RouterHost {
  readonly router: KernelRouter;
  /** Gắn một kết nối; trả hàm ngắt. Topic `sessions`, `slots`, `approvals` luôn được đẩy; `session:<id>` theo đăng ký. */
  connect(transport: ServerTransport): () => void;
  /** Mỗi topic một nguồn; trả hàm huỷ. Đăng ký qua `dispatch` trực tiếp (không có kết nối) không tính. */
  onTopic(topic: Topic, demand: TopicDemand): () => void;
  /** Trước khi tắt: chờ mọi request đang xử lý trả lời xong, rồi gửi nốt push đang gộp. */
  drain(): Promise<void>;
  /** Ngắt mọi kết nối. */
  close(): void;
  /** Xử lý một message thô; trả lời `null` khi không xác định được id request. `topics` = đăng ký của kết nối. */
  dispatch(raw: unknown, topics?: Set<string>): Promise<ApiResponse | null>;
}

type AnyHandler = ApiHandler<never>;
type CallResult = { ok: true; output: unknown } | { ok: false; error: ApiError };

interface Connection {
  topics: Set<string>;
  batcher: PushBatcher;
  off(): void;
}

const ALWAYS_PUSHED = new Set<string>(['sessions', 'slots', 'approvals']);

function requestIdOf(raw: unknown): string | null {
  if (typeof raw !== 'object' || raw === null || !('id' in raw)) return null;
  const id = RequestIdSchema.safeParse((raw as { id: unknown }).id);
  return id.success ? id.data : null;
}

function fail(code: ApiError['code'], message: string, extra: Omit<ApiError, 'code' | 'message'> = {}): CallResult {
  return { ok: false, error: apiError(code, message, extra) };
}

/** Gọi handler: validate input → chạy → validate output (validate hai đầu, 01 §4). */
async function callHandler(handlers: Map<string, AnyHandler>, onError: (e: unknown) => void, req: ApiRequest): Promise<CallResult> {
  const kind = apiKind(req.name);
  const endpoint = apiEndpoint(req.name);
  if (!kind || !endpoint) return fail('not_found', `Không có API ${req.name}`);
  if (kind !== req.kind) return fail('invalid_input', `${req.name} là ${kind}`, { reason: 'kind' });
  const handler = handlers.get(req.name);
  if (!handler) return fail('unsupported', `${req.name} chưa có ở bản này`, { reason: 'not_implemented' });
  const input = endpoint.input.safeParse(req.input);
  if (!input.success) return fail('invalid_input', `Input của ${req.name} không hợp lệ`, { fieldErrors: zodFieldErrors(input.error) });
  let out: unknown;
  try {
    const run = async (): Promise<unknown> => handler(input.data as never, { requestId: req.id });
    out = await (kind === 'query' ? withSharedReads(run) : run());
  } catch (err) {
    if (err instanceof ApiFailure) return { ok: false, error: err.error };
    // Không ghi được event audit (F13 R4b) → audit_unavailable kèm reason (02 §13).
    const audit = auditApiError(err);
    if (audit) return { ok: false, error: audit };
    onError(err);
    // Kho git của project thiếu hay hỏng object: dev phải tự sửa repo, thông báo đã kèm cách làm.
    if (err instanceof RepoObjectError) return fail('validation_failed', err.message, { reason: 'base_unavailable' });
    return fail('internal', 'Lỗi nội bộ của engine');
  }
  const output = endpoint.output.safeParse(out);
  if (output.success) return { ok: true, output: output.data };
  onError(new Error(`engine-host: output của ${req.name} không khớp contract`));
  return fail('internal', `Output của ${req.name} không khớp contract`, { reason: 'output_contract' });
}

async function dispatchMessage(
  handlers: Map<string, AnyHandler>, onError: (e: unknown) => void, raw: unknown, topics: Set<string>, onTopic?: (topic: string) => void,
): Promise<ApiResponse | null> {
  const id = requestIdOf(raw);
  if (id === null) {
    onError(new Error('engine-host: message không có id hợp lệ, bỏ qua'));
    return null;
  }
  const head = { apiVersion: API_VERSION, id } as const;
  if (hasForeignApiVersion(raw)) {
    const error = apiError('unsupported', `apiVersion không hỗ trợ (engine: ${API_VERSION})`, {
      reason: 'api_version', details: { supported: API_VERSION },
    });
    return { ...head, ok: false, error };
  }
  const msg = ClientMessageSchema.safeParse(raw);
  if (!msg.success) {
    const error = apiError('invalid_input', 'Envelope không hợp lệ', { reason: 'envelope', fieldErrors: zodFieldErrors(msg.error) });
    return { ...head, ok: false, error };
  }
  const m = msg.data;
  if ('topic' in m) {
    if (m.kind === 'subscribe') topics.add(m.topic);
    else topics.delete(m.topic);
    onTopic?.(m.topic);
    return { ...head, ok: true, output: null };
  }
  return { ...head, ...(await callHandler(handlers, onError, m)) };
}

function topicDemands(connections: ReadonlySet<Connection>, onError: (e: unknown) => void) {
  const demands = new Map<string, TopicDemand>();
  const onTopic: RouterHost['onTopic'] = (topic, demand) => {
    demands.set(topic, demand);
    return () => void demands.delete(topic);
  };
  /** Đăng ký của một kết nối với `topic` vừa đổi; `topics` = đăng ký còn lại của nó, vắng = đã ngắt. */
  const topicChanged = (topic: string, topics?: ReadonlySet<string>): void => {
    const demand = demands.get(topic);
    try {
      if (topics?.has(topic)) demand?.subscribed();
      else if (![...connections].some((c) => c.topics.has(topic))) demand?.empty();
    } catch (err) {
      onError(err);
    }
  };
  return { onTopic, topicChanged };
}

export function createRouter(services: KernelServices, opts: RouterOptions = {}): RouterHost {
  const onError = opts.onError ?? (() => {});
  const timers = opts.timers ?? REAL_TIMERS;
  const handlers = new Map<string, AnyHandler>();
  const connections = new Set<Connection>();
  const inflight = new Set<Promise<unknown>>();
  const { onTopic, topicChanged } = topicDemands(connections, onError);

  const router: KernelRouter = {
    services,
    handle(name, handler) {
      if (!apiKind(name)) throw new Error(`engine-host: ${String(name)} không có trong contract (02 §11)`);
      if (handlers.has(name)) throw new Error(`engine-host: ${name} đã có handler`);
      handlers.set(name, handler as AnyHandler);
    },
    publish(topic, events) {
      const schema = topicEventSchema(topic);
      const valid = events.filter((e) => schema.safeParse(e).success);
      if (valid.length < events.length) onError(new Error(`engine-host: ${events.length - valid.length} event sai schema topic ${topic}, đã bỏ`));
      for (const c of connections) {
        if (ALWAYS_PUSHED.has(topic) || c.topics.has(topic)) c.batcher.add(topic, valid);
      }
    },
  };

  function connect(transport: ServerTransport): () => void {
    const safeSend = (msg: EngineMessage) => {
      try {
        transport.send(msg);
      } catch (err) {
        onError(err);
      }
    };
    const topics = new Set<string>();
    const batcher = createPushBatcher(safeSend, timers);
    const offMsg = transport.onMessage((raw) => {
      const p = dispatchMessage(handlers, onError, raw, topics, (t) => topicChanged(t, topics)).then((res) => res && safeSend(res), onError);
      inflight.add(p);
      void p.finally(() => inflight.delete(p));
    });
    const conn: Connection = {
      topics,
      batcher,
      off: () => {
        offMsg();
        batcher.close();
        if (connections.delete(conn)) for (const t of topics) topicChanged(t);
      },
    };
    connections.add(conn);
    // Trạng thái hiện tại của `slots` / `approvals` đi trong đợt flush đầu tiên của kết nối (02 §11).
    for (const [topic, event] of initialPushes(services, onError)) batcher.add(topic, [event]);
    return conn.off;
  }

  return {
    router,
    connect,
    onTopic,
    dispatch: (raw, topics = new Set()) => dispatchMessage(handlers, onError, raw, topics),
    drain: async () => {
      while (inflight.size > 0) await Promise.allSettled([...inflight]);
      for (const c of connections) c.batcher.flush();
    },
    close() {
      for (const c of [...connections]) c.off();
    },
  };
}

/** Topic `session:<id>` hợp lệ cho một session id (ULID), hoặc null. */
export function sessionTopic(sessionId: string): Topic | null {
  const t = TopicSchema.safeParse(`session:${sessionId}`);
  return t.success ? t.data : null;
}

/** Thông điệp lỗi an toàn để log: đã che secret. */
export function safeMessage(err: unknown): string {
  return redactSecrets(err instanceof Error ? err.message : String(err));
}
