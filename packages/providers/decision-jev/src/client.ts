// DecisionProvider `jev` qua HTTP (F14 R1, R2, R3, R8; 02 §5b bước 5; NFR-11).
// - Timeout cứng 15 s cho cả lần gọi, GỒM thử lại.
// - Thử lại `rate_limited` / `overloaded` / `transient` (gồm lỗi mạng) tối đa 2 lần, backoff mũ (tôn trọng
//   Retry-After nếu còn kịp) — E4: thử lại nằm ở đây, Decider không thử lại thêm.
// - Model phải là bản ghim đầy đủ (R3); sai → lỗi cấu hình, không gửi request.
// - Khoá đọc từ env lúc gọi; không bao giờ đưa vào message lỗi / log. Lỗi giữ status + mã + `request-id` + ≤ 200 ký tự.
import { DecisionError } from '@aidev/contracts';
import type { AuthStatus, DecisionManifest, DecisionProvider, DecisionRequest, DecisionResponse } from '@aidev/contracts';
import { jevError, mapHttpError, requestIdOf } from './errors.ts';
import type { JevDecisionError } from './errors.ts';
import { modelProblem, profileById } from './profiles.ts';
import type { JevProfile, JevProfileId } from './profiles.ts';
import { buildBody, parseResponse, stateChars } from './wire.ts';

export const DEFAULT_TIMEOUT_MS = 15_000;
export const MAX_RETRIES = 2;
export const MAX_STATE_CHARS = 400_000;

type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body?: string; signal: AbortSignal }) => Promise<{
  status: number;
  headers: { get(name: string): string | null };
  text(): Promise<string>;
}>;

export interface JevOptions {
  profile?: JevProfileId;
  /** aimlapi: tên biến env chứa khoá (F14 R1 "cấu hình được"). */
  envKey?: string;
  /** Cho phép alias (`jev-latest`) — CHỈ provider dựng cho `decision.test` (R1, R21). Mặc định: chỉ bản ghim. */
  allowLatest?: boolean;
  env?: Readonly<Record<string, string | undefined>>;
  fetch?: FetchLike;
  timeoutMs?: number;
  /** ms cho lần thử lại thứ n: base · 2^n (+ jitter). */
  backoffBaseMs?: number;
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
  now?: () => number;
}

interface RawReply {
  status: number;
  text: string;
  retryAfter: string | null;
  requestId: string | undefined;
}

function defaultSleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason);
    const t = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    function onAbort(): void {
      clearTimeout(t);
      reject(signal.reason);
    }
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function retryAfterMs(h: string | null): number | undefined {
  if (!h) return undefined;
  const s = Number(h);
  return Number.isFinite(s) && s >= 0 ? s * 1000 : undefined;
}

export function manifestFor(profile: JevProfile): DecisionManifest {
  return {
    id: 'jev',
    displayName: `Jev — ${profile.displayName}`,
    questionTypes: ['noul', 'choice', 'score'],
    limits: { maxOptions: 255, maxLevels: 10, maxStateChars: MAX_STATE_CHARS },
    auth: { envKeys: [profile.envKey] },
    endpoints: [profile.decideUrl, profile.modelsUrl],
  };
}

export class JevDecisionProvider implements DecisionProvider {
  readonly manifest: DecisionManifest;
  readonly profile: JevProfile;
  readonly #allowLatest: boolean;
  readonly #o: Required<Omit<JevOptions, 'profile' | 'envKey' | 'allowLatest'>>;

  constructor(opts: JevOptions = {}) {
    this.profile = profileById(opts.profile ?? 'typesafe', opts.envKey);
    this.manifest = manifestFor(this.profile);
    this.#allowLatest = opts.allowLatest === true;
    this.#o = {
      env: opts.env ?? process.env,
      fetch: opts.fetch ?? (globalThis.fetch as unknown as FetchLike),
      timeoutMs: opts.timeoutMs ?? DEFAULT_TIMEOUT_MS,
      backoffBaseMs: opts.backoffBaseMs ?? 400,
      sleep: opts.sleep ?? defaultSleep,
      now: opts.now ?? (() => performance.now()),
    };
  }

  #key(): string | undefined {
    const k = this.#o.env[this.profile.envKey];
    return k && k.trim() ? k.trim() : undefined;
  }

  /** Máy có khoá không; không gọi mạng, không trả giá trị khoá. */
  hasKey(): boolean {
    return this.#key() !== undefined;
  }

  /** R2: `GET /v1/models` (không tốn token) → ok / missing (chưa có khoá) / invalid (khoá sai) / unknown (không kết nối được). */
  async status(): Promise<AuthStatus> {
    const key = this.#key();
    if (!key) return { state: 'missing', method: 'env-key', detail: `Chưa đặt ${this.profile.envKey}` };
    try {
      const res = await this.#o.fetch(this.profile.modelsUrl, {
        method: 'GET',
        headers: { authorization: `Bearer ${key}`, accept: 'application/json' },
        signal: AbortSignal.timeout(this.#o.timeoutMs),
      });
      if (res.status === 200) return { state: 'ok', method: 'env-key' };
      if (res.status === 401 || res.status === 403) return { state: 'invalid', method: 'env-key', detail: `Khoá sai (HTTP ${res.status})` };
      return { state: 'unknown', method: 'env-key', detail: `Không kết nối được: HTTP ${res.status}` };
    } catch (e) {
      return { state: 'unknown', method: 'env-key', detail: jevError('transient', `Không kết nối được: ${String(e)}`, { key }).message };
    }
  }

  async ask(req: DecisionRequest, signal: AbortSignal): Promise<DecisionResponse> {
    const key = this.#key();
    if (!key) throw jevError('auth', `Chưa đặt ${this.profile.envKey}`);
    const badModel = modelProblem(this.profile, req.model, this.#allowLatest);
    if (badModel) throw jevError('invalid', `Cấu hình Jev sai: ${badModel}`);
    if (stateChars(req.state) > MAX_STATE_CHARS) throw jevError('too_large', `state > ${MAX_STATE_CHARS} ký tự`);
    const started = this.#o.now();
    const deadline = AbortSignal.timeout(this.#o.timeoutMs);
    const combined = AbortSignal.any([signal, deadline]);
    const body = buildBody(req);
    let requestId: string | undefined;
    for (let attempt = 0; ; attempt++) {
      const res = await this.#once(body, key, combined).catch((e: unknown) => this.#failed(e, signal, deadline, key, requestId));
      let err: JevDecisionError;
      if (res instanceof DecisionError) err = res;
      else {
        requestId = res.requestId;
        if (res.status === 200) return this.#parse(req, res, started);
        err = mapHttpError(res.status, parseJson(res.text), key, res.requestId);
      }
      if (!err.retryable || attempt >= MAX_RETRIES) throw err;
      const wait = retryAfterMs(res instanceof DecisionError ? null : res.retryAfter) ?? this.#o.backoffBaseMs * 2 ** attempt * (1 + Math.random() * 0.2);
      if (this.#o.now() - started + wait >= this.#o.timeoutMs) throw err;
      await this.#o.sleep(wait, combined).catch((e: unknown) => {
        throw this.#failed(e, signal, deadline, key, requestId);
      });
    }
  }

  #parse(req: DecisionRequest, res: RawReply, started: number): DecisionResponse {
    try {
      return parseResponse(req, parseJson(res.text), Math.round(this.#o.now() - started));
    } catch (e) {
      const err = e as JevDecisionError;
      if (res.requestId && e instanceof DecisionError) err.requestId = res.requestId;
      throw err;
    }
  }

  async #once(body: string, key: string, signal: AbortSignal): Promise<RawReply> {
    const res = await this.#o.fetch(this.profile.decideUrl, {
      method: 'POST',
      headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json', accept: 'application/json' },
      body,
      signal,
    });
    return { status: res.status, text: await res.text(), retryAfter: res.headers.get('retry-after'), requestId: requestIdOf(res.headers) };
  }

  /**
   * Lần gọi / lần chờ thất bại không do HTTP: caller huỷ → ném lý do của caller; quá hạn tổng → ném `timeout`;
   * còn lại (mạng) → TRẢ lỗi `transient` để vòng lặp thử lại.
   */
  #failed(e: unknown, caller: AbortSignal, deadline: AbortSignal, key: string, requestId: string | undefined): JevDecisionError {
    if (caller.aborted) throw caller.reason;
    if (deadline.aborted) throw jevError('timeout', `Jev không trả lời trong ${this.#o.timeoutMs} ms`, { requestId });
    return jevError('transient', `Lỗi mạng: ${String(e)}`, { key, requestId });
  }
}

export function createJevProvider(opts: JevOptions = {}): JevDecisionProvider {
  return new JevDecisionProvider(opts);
}
