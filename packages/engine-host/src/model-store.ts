// `<AIDEV_HOME>/model-lists.json` (01 §5.1): danh sách model đã đọc của từng provider (F12 R6). Khác khuôn cũng coi như chưa có bản nhớ.
import path from 'node:path';
import { ModelInfoSchema } from '@aidev/contracts';
import type { KnownModels, ModelStore } from '@aidev/service-agents';
import { isSalt, newSalt, readRemembered, sealWith, writeRemembered } from './remembered-file.ts';

export const MODEL_LISTS_FILE = 'model-lists.json';

const ModelsSchema = ModelInfoSchema.array().min(1).max(500);

interface Saved {
  salt: string;
  items: Record<string, KnownModels & { account: string }>;
}

const empty = (): Saved => ({ salt: newSalt(), items: {} });

/** Bỏ mục sai dạng, giữ các mục còn lại; không có `salt` → bỏ cả file. */
function parse(value: unknown): Saved {
  const raw = value as { salt?: unknown; items?: Record<string, Partial<Saved['items'][string]> | null> } | null | undefined;
  if (!isSalt(raw?.salt)) return empty();
  const items: Saved['items'] = {};
  for (const [id, item] of Object.entries(raw.items ?? {})) {
    const models = ModelsSchema.safeParse(item?.models);
    if (models.success && typeof item?.account === 'string' && Number.isSafeInteger(item.readAt)) {
      items[id] = { account: item.account, readAt: item.readAt as number, models: models.data };
    }
  }
  return { salt: raw.salt, items };
}

export function createModelStore(aidevHome: string, onError: (err: unknown) => void = () => {}): ModelStore {
  const file = path.join(aidevHome, MODEL_LISTS_FILE);
  let saved: Saved | undefined;
  const all = (): Saved => (saved ??= parse(readRemembered(file, onError)));
  const write = (items: Saved['items']): void => writeRemembered(file, (saved = { ...all(), items }), onError);
  const sealed = (account: string) => sealWith(all().salt, account);

  return {
    load(id, account) {
      const item = all().items[id];
      return item && { models: item.models, readAt: item.readAt, mine: item.account === sealed(account) };
    },
    drop(id) {
      const { [id]: item, ...rest } = all().items;
      if (item) write(rest);
    },
    save: (id, account, value) => write({ ...all().items, [id]: { ...value, account: sealed(account) } }),
  };
}
