// Gọi HTTP thô tới Jev để ghi contract thật + sổ đếm lần gọi (trần 800 lần cho cả spike).
// KHÔNG BAO GIỜ in / ghi khoá: header Authorization trong fixture luôn là `Bearer <redacted>`,
// và mọi chỗ khoá xuất hiện lại trong body trả về cũng bị thay.
import fs from 'node:fs';
import path from 'node:path';

export const OUT = path.resolve(import.meta.dirname, '../results');
export const FIXTURES = path.resolve(import.meta.dirname, '../../../packages/providers/decision-jev/test/fixtures');
export const BASE = { typesafe: 'https://api.typesafe.ai', aimlapi: 'https://api.aimlapi.com' } as const;
export const CALL_CAP = 800;
const LEDGER = path.join(OUT, 'calls.jsonl');
const REDACTED = '<redacted>';

export function typesafeKey(): string {
  const k = process.env['TYPESAFE_API_KEY'];
  if (!k) throw new Error('TYPESAFE_API_KEY chưa đặt');
  return k;
}

export function callsUsed(): number {
  if (!fs.existsSync(LEDGER)) return 0;
  return fs.readFileSync(LEDGER, 'utf8').split('\n').filter(Boolean).length;
}

export interface RawResult {
  status: number;
  headers: Record<string, string>;
  body: unknown;
  text: string;
  ms: number;
}

export interface RawOptions {
  tag: string;
  /** undefined → khoá thật; null → không gửi header; string → khoá giả (test 401). */
  auth?: string | null;
  headers?: Record<string, string>;
  rawBody?: string | Uint8Array;
  timeoutMs?: number;
}

function scrub(text: string): string {
  const k = process.env['TYPESAFE_API_KEY'];
  return k ? text.split(k).join(REDACTED) : text;
}

function usageOf(body: unknown): { input_tokens?: number; output_tokens?: number } {
  if (typeof body !== 'object' || body === null) return {};
  const u = (body as { usage?: unknown }).usage;
  return typeof u === 'object' && u !== null ? (u as { input_tokens?: number; output_tokens?: number }) : {};
}

export async function raw(method: 'GET' | 'POST', url: string, body: unknown, opts: RawOptions): Promise<RawResult> {
  if (callsUsed() >= CALL_CAP) throw new Error(`Đã chạm trần ${CALL_CAP} lần gọi Jev`);
  const headers: Record<string, string> = { accept: 'application/json', ...opts.headers };
  if (opts.auth !== null) headers['authorization'] = `Bearer ${opts.auth ?? typesafeKey()}`;
  let payload: string | Uint8Array | undefined = opts.rawBody;
  if (payload === undefined && body !== undefined) payload = JSON.stringify(body);
  if (payload !== undefined) headers['content-type'] ??= 'application/json';
  const t0 = performance.now();
  let status = 0;
  let text: string;
  const resHeaders: Record<string, string> = {};
  try {
    const res = await fetch(url, { method, headers, body: payload, signal: AbortSignal.timeout(opts.timeoutMs ?? 60_000) });
    status = res.status;
    res.headers.forEach((v, k) => {
      if (k !== 'set-cookie') resHeaders[k] = scrub(v);
    });
    text = scrub(await res.text());
  } catch (e) {
    text = `network-error: ${scrub(String(e))}`;
  }
  const ms = Math.round(performance.now() - t0);
  let parsed: unknown = text;
  try {
    parsed = JSON.parse(text);
  } catch {
    /* body không phải JSON */
  }
  fs.mkdirSync(OUT, { recursive: true });
  const u = usageOf(parsed);
  const line = { at: new Date().toISOString(), tag: opts.tag, method, url, status, ms, in: u.input_tokens ?? 0, out: u.output_tokens ?? 0 };
  fs.appendFileSync(LEDGER, JSON.stringify(line) + '\n');
  return { status, headers: resHeaders, body: parsed, text, ms };
}

interface CountedInit {
  method: string;
  headers: Record<string, string>;
  body?: string;
  signal: AbortSignal;
}

/** `fetch` cho JevDecisionProvider: kiểm trần + ghi sổ từng lần gọi (kể cả lần thử lại). */
export function countedFetch(tag: string) {
  return async (url: string, init: CountedInit) => {
    if (callsUsed() >= CALL_CAP) throw new Error(`Đã chạm trần ${CALL_CAP} lần gọi Jev`);
    const t0 = performance.now();
    let status = 0;
    let text = '';
    try {
      const res = await fetch(url, init);
      status = res.status;
      text = await res.text();
      const h = res.headers;
      return { status, headers: { get: (n: string) => h.get(n) }, text: async () => text };
    } finally {
      let parsed: unknown;
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = undefined;
      }
      const u = usageOf(parsed);
      const line = { at: new Date().toISOString(), tag, method: init.method, url, status, ms: Math.round(performance.now() - t0), in: u.input_tokens ?? 0, out: u.output_tokens ?? 0 };
      fs.mkdirSync(OUT, { recursive: true });
      fs.appendFileSync(LEDGER, JSON.stringify(line) + '\n');
    }
  };
}

export interface FixtureRequest {
  method: 'GET' | 'POST';
  url: string;
  body?: unknown;
  note?: string;
}

/** Ghi fixture HTTP (đã che khoá) cho decision-jev/test. */
export function recordFixture(name: string, req: FixtureRequest, res: RawResult, keyKind: 'real' | 'fake' | 'none' = 'real'): void {
  fs.mkdirSync(FIXTURES, { recursive: true });
  const auth = keyKind === 'none' ? undefined : `Bearer ${REDACTED}`;
  const fixture = {
    recordedAt: new Date().toISOString().slice(0, 10),
    request: { method: req.method, url: req.url, headers: auth ? { authorization: auth } : {}, body: req.body, note: req.note },
    response: { status: res.status, headers: pickHeaders(res.headers), body: res.body },
    latencyMs: res.ms,
  };
  fs.writeFileSync(path.join(FIXTURES, `${name}.json`), scrub(JSON.stringify(fixture, null, 2)) + '\n');
}

function pickHeaders(h: Record<string, string>): Record<string, string> {
  const keep = ['content-type', 'retry-after', 'x-typesafe-request-id', 'x-request-id', 'request-id', 'x-ratelimit-limit', 'x-ratelimit-remaining', 'x-ratelimit-reset'];
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(h)) if (keep.includes(k) || k.startsWith('x-ratelimit') || k.startsWith('ratelimit')) out[k] = v;
  return out;
}

export function show(label: string, r: RawResult, max = 1500): void {
  const s = typeof r.body === 'string' ? r.body : JSON.stringify(r.body);
  console.log(`\n### ${label} → ${r.status} (${r.ms} ms)\nheaders: ${JSON.stringify(r.headers)}\n${s.slice(0, max)}`);
}
