// Mock mạng dùng chung cho test lõi (engine-host) và kịch bản CLI (F14 plan §Test: AC-14-05, AC-14-06, INV-17).
// - Đếm request (theo host), trả lời theo danh sách hoặc theo hàm route, giữ chậm / treo có tôn trọng huỷ.
// - Request không có câu trả lời → lỗi như mất mạng: test không bao giờ gọi mạng thật.
// - `install()` thay `globalThis.fetch` để bắt cả request không đi qua option `fetch` của provider.

export interface NetworkRequest {
  url: string;
  method: string;
  headers: Record<string, string>;
  body?: string;
}

export interface NetworkReply {
  status: number;
  headers?: Record<string, string>;
  /** Chuỗi gửi nguyên văn; giá trị khác → JSON. */
  body?: unknown;
  delayMs?: number;
}

export type NetworkAnswer = NetworkReply | 'hang' | undefined;

export interface NetworkMockOptions {
  /** Trả lời theo thứ tự request. */
  replies?: NetworkAnswer[];
  /** Trả lời theo request (dùng khi `replies` hết hoặc không có). */
  route?: (req: NetworkRequest, index: number) => NetworkAnswer;
}

export interface NetworkResponse {
  status: number;
  ok: boolean;
  headers: { get(name: string): string | null };
  text(): Promise<string>;
  json(): Promise<unknown>;
}

export interface NetworkInit {
  method?: string;
  headers?: Record<string, string> | [string, string][];
  body?: string;
  signal?: AbortSignal | null;
}

export type NetworkFetch = (input: string | URL | { url: string }, init?: NetworkInit) => Promise<NetworkResponse>;

export interface NetworkMock {
  readonly fetch: NetworkFetch;
  readonly requests: readonly NetworkRequest[];
  /** Số request (lọc theo host nếu có, ví dụ `api.typesafe.ai`). */
  calls(host?: string): number;
  /** Thay `globalThis.fetch`; trả hàm khôi phục. */
  install(): () => void;
}

/** Lỗi cho request không có câu trả lời (giống `fetch` mất mạng: TypeError). */
export class NetworkBlockedError extends TypeError {
  constructor(req: NetworkRequest) {
    super(`mock mạng: chặn ${req.method} ${req.url} (không có câu trả lời)`);
    this.name = 'NetworkBlockedError';
  }
}

function lowerHeaders(h: NetworkInit['headers']): Record<string, string> {
  const entries = Array.isArray(h) ? h : Object.entries(h ?? {});
  return Object.fromEntries(entries.map(([k, v]) => [k.toLowerCase(), v]));
}

function settleAfter<T>(ms: number, signal: AbortSignal | null | undefined, value: () => T): Promise<T> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    const t = Number.isFinite(ms) ? setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      try {
        resolve(value());
      } catch (e) {
        reject(e);
      }
    }, ms) : undefined;
    function onAbort(): void {
      clearTimeout(t);
      reject(signal?.reason);
    }
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function toResponse(r: NetworkReply): NetworkResponse {
  const text = typeof r.body === 'string' ? r.body : r.body === undefined ? '' : JSON.stringify(r.body);
  const headers = lowerHeaders(r.headers);
  return {
    status: r.status,
    ok: r.status >= 200 && r.status < 300,
    headers: { get: (n) => headers[n.toLowerCase()] ?? null },
    text: async () => text,
    json: async () => JSON.parse(text) as unknown,
  };
}

export function createNetworkMock(opts: NetworkMockOptions = {}): NetworkMock {
  const requests: NetworkRequest[] = [];
  const fetch: NetworkFetch = (input, init = {}) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const req: NetworkRequest = { url, method: (init.method ?? 'GET').toUpperCase(), headers: lowerHeaders(init.headers), body: init.body };
    const index = requests.push(req) - 1;
    const answer = opts.replies?.[index] ?? opts.route?.(req, index);
    if (answer === 'hang') return settleAfter(Number.POSITIVE_INFINITY, init.signal, () => toResponse({ status: 0 }));
    if (!answer) return Promise.reject(new NetworkBlockedError(req));
    return settleAfter(answer.delayMs ?? 0, init.signal, () => toResponse(answer));
  };
  return {
    fetch,
    requests,
    calls: (host) => (host ? requests.filter((r) => new URL(r.url).host === host).length : requests.length),
    install() {
      const g = globalThis as { fetch?: unknown };
      const prev = g.fetch;
      g.fetch = fetch;
      return () => {
        g.fetch = prev;
      };
    },
  };
}
