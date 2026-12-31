// Nhớ danh sách model của từng provider qua các lần mở app (F12 R6, T-16-62). Đọc danh sách có khi mất nhiều giây (phải mở CLI), nên trả
// ngay bản đã biết và đọc lại ở phía sau. Bản nhớ gắn với tài khoản: dấu tài khoản đổi thì bỏ bản cũ và đọc lại ngay, đăng xuất thì bỏ.
import type { ModelInfo } from '@aidev/contracts';
import type { ListedProvider, ModelLists } from '@aidev/kernel';

export interface KnownModels {
  models: readonly ModelInfo[];
  readAt: number;
}

/** Chỗ cất bản nhớ (engine-host: `model-lists.json`). Không được ném lỗi: mất bản nhớ chỉ là phải đọc lại. */
export interface ModelStore {
  /** Bản nhớ, kèm có đúng dấu tài khoản này không. */
  load(provider: string, account: string): (KnownModels & { mine: boolean }) | undefined;
  drop(provider: string): void;
  save(provider: string, account: string, value: KnownModels): void;
}

/** App mở lâu: bản đọc được quá một ngày thì đọc lại. */
export const REREAD_MS = 24 * 60 * 60 * 1000;
/** Lần đọc bị lỗi: thử lại sau mười phút, lúc có người hỏi. */
export const RETRY_MS = 10 * 60 * 1000;
/** Chờ một lần đọc lâu nhất bao lâu (F12 R6); quá giờ thì dùng bản đang có, lần đọc vẫn chạy tiếp. */
export const WAIT_MS = 15_000;

type Listed = { models: readonly ModelInfo[]; readAt: number | null };

interface Entry {
  account: string | null;
  known?: Listed;
  /**
   * Bản đọc trước khi dấu đổi, chỉ giữ khi dấu đổi chưa chắc là đổi tài khoản (`accountMarkCanDrift`). Màn hiện bản này trong lúc đọc lại;
   * chọn agent để chạy thì chờ bản mới. Không bao giờ thành `known`: đọc lại bị lỗi thì vẫn là bản chưa chắc đúng.
   */
  before?: Listed;
  /** Lần đọc gần nhất bị lỗi trong lúc chỉ có `before`. */
  error?: string;
  reading?: Promise<void>;
  /** Trước mốc này không đọc lại. */
  nextRead: number;
}

export interface ModelListOptions {
  store?: ModelStore;
  now?: () => number;
  waitMs?: number;
  onError?: (err: unknown) => void;
}

/** Chờ `p`, nhưng không quá `ms`. */
function atMost(p: Promise<void>, ms: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([p, new Promise<void>((done) => (timer = setTimeout(done, ms)))]).finally(() => clearTimeout(timer));
}

export function createModelLists({ store, now = Date.now, waitMs = WAIT_MS, onError = () => {} }: ModelListOptions = {}): ModelLists {
  const entries = new Map<string, Entry>();

  function entryOf(p: ListedProvider): Entry {
    const { id } = p.manifest;
    const account = p.accountMark();
    const current = entries.get(id);
    if (current && current.account === account) return current;
    const next: Entry = { account, nextRead: 0 };
    entries.set(id, next);
    const saved = account === null ? undefined : store?.load(id, account);
    if (saved?.mine) next.known = { models: saved.models, readAt: saved.readAt };
    else if (account !== null && p.accountMarkCanDrift) {
      const before = saved ?? (current?.account == null ? undefined : (current.known ?? current.before));
      if (before && before.readAt !== null) next.before = { models: before.models, readAt: before.readAt };
    } else store?.drop(id);
    return next;
  }

  async function read(p: ListedProvider, e: Entry): Promise<void> {
    try {
      const models = await p.readModels();
      // Tài khoản đổi trong lúc đọc: danh sách này không biết là của ai.
      if (p.accountMark() !== e.account) return;
      const known = { models, readAt: now() };
      e.known = known;
      delete e.before;
      delete e.error;
      e.nextRead = now() + REREAD_MS;
      if (e.account !== null) store?.save(p.manifest.id, e.account, known);
    } catch (err) {
      if (e.before) e.error = err instanceof Error ? err.message : String(err);
      else e.known ??= { models: p.fallbackModels, readAt: null };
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
    const { reading } = touch(p);
    if (reading) await atMost(reading, waitMs);
    // Đọc lại mục: tài khoản có thể vừa đổi trong lúc chờ.
    const { known, before } = entryOf(p);
    return (known ?? before)?.models ?? p.fallbackModels;
  }

  return {
    latest,
    models: async (p) => touch(p).known?.models ?? latest(p),
    view(p) {
      const { known, before, reading, error } = touch(p);
      const shown = known ?? before;
      const pending = !known && reading !== undefined;
      return { models: shown?.models ?? [], readAt: shown?.readAt ?? null, pending, error: pending ? null : (error ?? null) };
    },
  };
}
