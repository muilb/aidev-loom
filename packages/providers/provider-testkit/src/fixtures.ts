// Fixture record/replay cho test adapter (02 §17): transcript SDK thật → JSONL đã làm sạch → phát lại không cần mạng.
import fs from 'node:fs';
import os from 'node:os';
import { redactSecrets, type AbortSignalLike } from '@aidev/contracts';

export function parseJsonl<T = unknown>(text: string): T[] {
  return text
    .split(/\r?\n/)
    .filter((l) => l.trim() !== '')
    .map((l) => JSON.parse(l) as T);
}

export function toJsonl(items: readonly unknown[]): string {
  return items.map((i) => JSON.stringify(i)).join('\n') + '\n';
}

export interface SanitizeContext {
  /** Cặp [chuỗi thật, placeholder]; chuỗi dài thay trước. */
  replace: readonly (readonly [string, string])[];
}

function variants(s: string): string[] {
  const fwd = s.replace(/\\/g, '/');
  const back = s.replace(/\//g, '\\');
  return [...new Set([s, fwd, back, back.replace(/\\/g, '\\\\')])];
}

/** Ngữ cảnh mặc định: cwd của lượt, thư mục home, thư mục tạm, tên user của máy. */
export function defaultSanitizeContext(cwd: string): SanitizeContext {
  const user = os.userInfo().username;
  // Windows: os.tmpdir() có thể là tên 8.3 (LB_MUI~1.BRY) còn agent in tên dài → thay cả hai dạng.
  const long = (p: string) => {
    try {
      return fs.realpathSync.native(p);
    } catch {
      return p;
    }
  };
  return {
    replace: [
      [cwd, '<CWD>'],
      [long(cwd), '<CWD>'],
      [os.tmpdir(), '<TMP>'],
      [long(os.tmpdir()), '<TMP>'],
      [os.homedir(), '<HOME>'],
      [user, '<USER>'],
      [os.hostname(), '<HOST>'],
    ],
  };
}

function scrubString(s: string, pairs: readonly (readonly [string, string])[]): string {
  let out = s;
  for (const [real, ph] of pairs) {
    for (const v of variants(real)) {
      if (v.length < 3) continue;
      out = out.split(v).join(ph);
      const lower = v.toLowerCase();
      if (out.toLowerCase().includes(lower)) out = out.replace(new RegExp(escapeRe(v), 'gi'), ph);
    }
  }
  return redactSecrets(out);
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Làm sạch đệ quy: thay đường dẫn máy / tên user bằng placeholder, che secret. */
export function sanitize<T>(value: T, ctx: SanitizeContext): T {
  const pairs = [...ctx.replace].filter(([r]) => r.length >= 3).sort((a, b) => b[0].length - a[0].length);
  const walk = (v: unknown): unknown => {
    if (typeof v === 'string') return scrubString(v, pairs);
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === 'object') {
      return Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, x]) => [scrubString(k, pairs), walk(x)]));
    }
    return v;
  };
  return walk(value) as T;
}

/** Đổi placeholder lại thành giá trị của lần phát lại (ví dụ `<CWD>` → thư mục tạm của test). */
export function hydrate<T>(value: T, map: Readonly<Record<string, string>>): T {
  const walk = (v: unknown): unknown => {
    if (typeof v === 'string') return Object.entries(map).reduce((s, [ph, real]) => s.split(ph).join(real), v);
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, x]) => [k, walk(x)]));
    return v;
  };
  return walk(value) as T;
}

export class ReplayAbortError extends Error {
  override name = 'AbortError';
}

/**
 * Phát lại một dãy item như một stream vendor. `hang: true` → sau item cuối thì chờ tới khi signal abort
 * rồi ném `AbortError` (giống SDK thật khi bị huỷ). Signal đã abort → ném ngay.
 */
export async function* replay<T>(items: readonly T[], opts: { signal?: AbortSignalLike; hang?: boolean } = {}): AsyncGenerator<T> {
  const { signal } = opts;
  for (const item of items) {
    if (signal?.aborted) throw new ReplayAbortError('aborted');
    await Promise.resolve();
    yield item;
  }
  if (!opts.hang) return;
  await new Promise<void>((resolve) => {
    if (!signal || signal.aborted) return resolve();
    signal.addEventListener('abort', () => resolve(), { once: true });
  });
  throw new ReplayAbortError('aborted');
}
