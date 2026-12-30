// Nhớ danh sách model của từng provider qua các lần mở app (F12 R6, T-16-62). Đọc danh sách có khi mất nhiều giây (phải mở CLI), nên trả
// ngay bản đã biết và đọc lại ở phía sau. Bản nhớ gắn với tài khoản: dấu tài khoản đổi thì bỏ.
import type { ModelInfo } from '@aidev/contracts';
import type { ListedProvider, ModelLists } from '@aidev/kernel';

export interface StoredModels {
  account: string;
  readAt: number;
  models: readonly ModelInfo[];
}

/** Chỗ cất bản nhớ (engine-host: `model-lists.json`). Không được ném lỗi: mất bản nhớ chỉ là phải đọc lại. */
export interface ModelStore {
  load(provider: string): StoredModels | undefined;
  save(provider: string, value: StoredModels): void;
  drop(provider: string): void;
}

/** App mở lâu: bản đọc được quá một ngày thì đọc lại. */
export const REREAD_MS = 24 * 60 * 60 * 1000;
/** Lần đọc bị lỗi: thử lại sau mười phút, lúc có người hỏi. */
export const RETRY_MS = 10 * 60 * 1000;

interface Entry {
  account: string | null;
  known?: { models: readonly ModelInfo[]; readAt: number | null };
  reading?: Promise<void>;
  /** Trước mốc này không đọc lại. */
  nextRead: number;
}

export function createModelLists({ store, now = Date.now, onError = () => {} }: { store?: ModelStore; now?: () => number; onError?: (err: unknown) => void } = {}): ModelLists {
  const entries = new Map<string, Entry>();

  function entryOf(p: ListedProvider): Entry {
    const { id } = p.manifest;
    const account = p.accountMark();
    const current = entries.get(id);
    if (current && current.account === account) return current;
    const saved = store?.load(id);
    const mine = saved && saved.account === account ? saved : undefined;
    if (saved && !mine) store?.drop(id);
    const next: Entry = { account, nextRead: 0, ...(mine ? { known: { models: mine.models, readAt: mine.readAt } } : {}) };
    entries.set(id, next);
    return next;
  }

  async function read(p: ListedProvider, e: Entry): Promise<void> {
    try {
      const models = await p.readModels();
      e.known = { models, readAt: now() };
      e.nextRead = now() + REREAD_MS;
      // Tài khoản đổi trong lúc đọc, hoặc chưa đăng nhập: không cất.
      if (e.account !== null && p.accountMark() === e.account) store?.save(p.manifest.id, { account: e.account, readAt: now(), models });
    } catch (err) {
      e.known ??= { models: p.fallbackModels, readAt: null };
      e.nextRead = now() + RETRY_MS;
      onError(err);
    }
  }

  /** Bản đang có của tài khoản hiện tại; tới hạn thì bắt đầu đọc, không chờ. */
  function touch(p: ListedProvider): Entry {
    const e = entryOf(p);
    if (!e.reading && now() >= e.nextRead) e.reading = read(p, e).finally(() => delete e.reading);
    return e;
  }

  async function latest(p: ListedProvider): Promise<readonly ModelInfo[]> {
    const e = touch(p);
    await e.reading;
    return e.known?.models ?? p.fallbackModels;
  }

  return {
    latest,
    models: async (p) => touch(p).known?.models ?? latest(p),
    view(p) {
      const { known } = touch(p);
      return { models: known?.models ?? [], readAt: known?.readAt ?? null, pending: !known };
    },
  };
}
