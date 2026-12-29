// Client Engine API (01 §4, 02 §11): thuần, không biết transport cụ thể (MessagePort / stdio / IPC preload).
// Validate input trước khi gửi và output / push khi nhận — validate hai đầu cùng với router của engine-host.
import {
  API_VERSION, type ApiError, ApiFailure, apiError, type ClientMessage, EngineMessageSchema, type Topic, zodFieldErrors,
} from './api/envelope.ts';
import { type ApiInput, type ApiName, type ApiOutput, apiEndpoint, apiKind, type EngineApi } from './api/index.ts';
import { type TopicEvent, topicEventSchema } from './api/topics.ts';
import { ENGINE_UNAVAILABLE } from './engine-connection.ts';

/** Kênh hai chiều tới engine. Message là object thuần (structured clone / JSON). */
export interface EngineTransport {
  send(msg: ClientMessage): void;
  /** Nghe message từ engine; trả hàm huỷ. */
  onMessage(handler: (msg: unknown) => void): () => void;
}

export interface EngineClientOptions {
  /** Message lạ / push sai schema / subscribe bị từ chối — không làm hỏng client. */
  onError?: (err: unknown) => void;
}

export interface EngineClient extends EngineApi {
  /** Huỷ nghe transport và từ chối mọi call đang chờ (`internal`, `reason: engine_unavailable`, 02 §11). */
  dispose(): void;
}

interface Pending {
  name: string;
  resolve(v: unknown): void;
  reject(e: unknown): void;
}

/** Topic luôn được đẩy (không cần đăng ký với engine). `session:<id>` phải đăng ký (02 §11). */
const ALWAYS_PUSHED = new Set<string>(['sessions', 'slots', 'approvals']);

function failure(code: 'invalid_input' | 'not_found' | 'internal', message: string, extra = {}): ApiFailure {
  return new ApiFailure(apiError(code, message, extra));
}

class EngineClientImpl implements EngineClient {
  private readonly pending = new Map<string, Pending>();
  private readonly listeners = new Map<string, Set<(events: unknown[]) => void>>();
  private readonly onError: (err: unknown) => void;
  private readonly off: () => void;
  private readonly transport: EngineTransport;
  private seq = 0;

  constructor(transport: EngineTransport, opts: EngineClientOptions) {
    this.transport = transport;
    this.onError = opts.onError ?? (() => {});
    this.off = transport.onMessage((raw) => this.receive(raw));
  }

  call<N extends ApiName>(name: N, input: ApiInput<N>): Promise<ApiOutput<N>> {
    const kind = apiKind(name);
    const endpoint = apiEndpoint(name);
    if (!kind || !endpoint) return Promise.reject(failure('not_found', `Không có API ${String(name)}`));
    const parsed = endpoint.input.safeParse(input);
    if (!parsed.success) {
      return Promise.reject(failure('invalid_input', `Input của ${name} không hợp lệ`, { fieldErrors: zodFieldErrors(parsed.error) }));
    }
    return new Promise<ApiOutput<N>>((resolve, reject) => {
      this.send(
        (id) => ({ apiVersion: API_VERSION, id, kind, name, input }),
        { name, resolve: resolve as (v: unknown) => void, reject },
      );
    });
  }

  subscribe<T extends Topic>(topic: T, onEvents: (events: TopicEvent<T>[]) => void): () => void {
    let set = this.listeners.get(topic);
    if (!set) this.listeners.set(topic, (set = new Set()));
    const own = (events: unknown[]) => onEvents(events as TopicEvent<T>[]);
    set.add(own);
    if (set.size === 1) this.sendTopic('subscribe', topic);
    let active = true;
    return () => {
      if (!active) return;
      active = false;
      set.delete(own);
      if (set.size > 0) return;
      this.listeners.delete(topic);
      this.sendTopic('unsubscribe', topic);
    };
  }

  dispose(): void {
    this.off();
    this.listeners.clear();
    for (const p of this.pending.values()) p.reject(failure('internal', 'Kết nối engine đã đóng', { reason: ENGINE_UNAVAILABLE }));
    this.pending.clear();
  }

  private send(build: (id: string) => ClientMessage, p: Pending): void {
    const id = `c${(++this.seq).toString(36)}`;
    this.pending.set(id, p);
    try {
      this.transport.send(build(id));
    } catch (err) {
      this.pending.delete(id);
      p.reject(err);
    }
  }

  private sendTopic(kind: 'subscribe' | 'unsubscribe', topic: Topic): void {
    if (ALWAYS_PUSHED.has(topic)) return;
    this.send((id) => ({ apiVersion: API_VERSION, id, kind, topic }), { name: kind, resolve: () => {}, reject: this.onError });
  }

  private receive(raw: unknown): void {
    const msg = EngineMessageSchema.safeParse(raw);
    if (!msg.success) return this.onError(failure('internal', 'Message lạ từ engine'));
    if ('kind' in msg.data) this.deliver(msg.data.topic, msg.data.events);
    else this.settle(msg.data);
  }

  private settle(msg: { id: string; ok: boolean; output?: unknown; error?: ApiError }): void {
    const p = this.pending.get(msg.id);
    if (!p) return;
    this.pending.delete(msg.id);
    if (msg.error) return p.reject(new ApiFailure(msg.error));
    const endpoint = apiEndpoint(p.name);
    if (!endpoint) return p.resolve(msg.output);
    const parsed = endpoint.output.safeParse(msg.output);
    if (parsed.success) p.resolve(parsed.data);
    else p.reject(failure('internal', `Output của ${p.name} không khớp contract`, { fieldErrors: zodFieldErrors(parsed.error) }));
  }

  private deliver(topic: Topic, events: unknown[]): void {
    const set = this.listeners.get(topic);
    if (!set?.size) return;
    const schema = topicEventSchema(topic);
    const valid: unknown[] = [];
    for (const e of events) {
      const r = schema.safeParse(e);
      if (r.success) valid.push(r.data);
      else this.onError(failure('internal', `Push sai schema topic ${topic}`));
    }
    if (valid.length === 0) return;
    for (const l of [...set]) {
      try {
        l(valid);
      } catch (err) {
        this.onError(err);
      }
    }
  }
}

export function createEngineClient(transport: EngineTransport, opts: EngineClientOptions = {}): EngineClient {
  return new EngineClientImpl(transport, opts);
}
