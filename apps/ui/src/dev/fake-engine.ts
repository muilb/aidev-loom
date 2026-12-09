// Engine giả cho renderer (dev server trong trình duyệt + test component), README phase1 §4 làn 1:
// C1, C2, D làm trên engine giả tới M2. Chỉ cài `EngineTransport`; KHÔNG khai báo API riêng ở `ui`.
//
// TODO(M0 — khi `contracts/api` merge):
//   - `handle(name, …)` nhận `ApiName`; handler có kiểu `(input: ApiInput<N>) => ApiOutput<N>`.
//   - Parse `input` và kết quả bằng schema zod của contracts ở cả hai chiều (README phase1 §6: giảm lệch engine
//     giả / engine thật); lỗi schema → `invalid_input` như engine thật.
//   - Topic theo `Topic` của contracts.
// Luồng UI làn 1 đăng ký handler cho màn của mình trong test / dev (`engine.handle(...)`), không sửa file này
// trừ khi cần đổi hành vi chung.
import { EngineCallError, type EngineTransport } from '../engine/transport.ts';

export type FakeHandler = (input: unknown) => unknown;

export interface FakeCall {
  name: string;
  input: unknown;
}

export interface FakeEngineOptions {
  handlers?: Record<string, FakeHandler>;
  /** Độ trễ giả lập mỗi lời gọi (ms); 0 = trả ở microtask kế tiếp. */
  latencyMs?: number;
}

export interface FakeEngine extends EngineTransport {
  handle(name: string, handler: FakeHandler): void;
  /** Đẩy event tới mọi subscriber của topic (bất đồng bộ, như engine thật). */
  emit(topic: string, events: readonly unknown[]): void;
  readonly calls: readonly FakeCall[];
  subscriberCount(topic: string): number;
}

function delay(ms: number): Promise<void> {
  return ms > 0 ? new Promise((r) => setTimeout(r, ms)) : Promise.resolve();
}

export function createFakeEngine(opts: FakeEngineOptions = {}): FakeEngine {
  const handlers = new Map<string, FakeHandler>(Object.entries(opts.handlers ?? {}));
  const subs = new Map<string, Set<(events: readonly unknown[]) => void>>();
  const calls: FakeCall[] = [];
  const latency = opts.latencyMs ?? 0;

  return {
    calls,
    handle(name, handler) {
      handlers.set(name, handler);
    },
    async call(name, input) {
      calls.push({ name, input });
      await delay(latency);
      const h = handlers.get(name);
      // 02 §13: lệnh engine không hỗ trợ → `unsupported`.
      if (!h) throw new EngineCallError('unsupported', `fake engine: no handler for "${name}"`, 'fake_not_implemented');
      return h(structuredClone(input));
    },
    subscribe(topic, cb) {
      const set = subs.get(topic) ?? new Set();
      subs.set(topic, set);
      set.add(cb);
      return () => {
        set.delete(cb);
        if (set.size === 0) subs.delete(topic);
      };
    },
    emit(topic, events) {
      const set = subs.get(topic);
      if (!set) return;
      const copy = structuredClone([...events]);
      queueMicrotask(() => {
        for (const cb of set) cb(copy);
      });
    },
    subscriberCount(topic) {
      return subs.get(topic)?.size ?? 0;
    },
  };
}

/** Engine giả cho `vite dev` (không có `window.aidev`). Handler mẫu thêm dần theo màn ở làn 1. */
export function createDevEngine(): FakeEngine {
  return createFakeEngine({
    latencyMs: 50,
    handlers: {
      // Mốc M0: cửa sổ UI trống nói chuyện được với engine (`ping`). TODO(M0): tên theo contracts.
      ping: () => ({ ok: true }),
    },
  });
}
