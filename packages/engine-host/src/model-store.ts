// `<AIDEV_HOME>/model-lists.json` (01 §5.1): danh sách model đã đọc của từng provider (F12 R6). File thiếu, hỏng, khác khuôn hay không ghi
// được thì coi như chưa có bản nhớ, không làm hỏng việc đang chạy. Dấu tài khoản băm thêm chuỗi ngẫu nhiên riêng của máy trước khi ghi.
import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { ModelInfoSchema } from '@aidev/contracts';
import type { KnownModels, ModelStore } from '@aidev/service-agents';

export const MODEL_LISTS_FILE = 'model-lists.json';

const ModelsSchema = ModelInfoSchema.array().min(1).max(500);

interface Saved {
  salt: string;
  items: Record<string, KnownModels & { account: string }>;
}

const empty = (): Saved => ({ salt: randomBytes(16).toString('hex'), items: {} });

/** Bỏ mục sai dạng, giữ các mục còn lại; không có `salt` → bỏ cả file. */
function parse(text: string): Saved {
  const raw = JSON.parse(text) as { salt?: unknown; items?: Record<string, Partial<Saved['items'][string]> | null> } | null;
  if (typeof raw?.salt !== 'string' || raw.salt.length < 16) return empty();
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
  const tmp = `${file}.tmp`;
  let saved: Saved | undefined;

  function all(): Saved {
    if (saved) return saved;
    try {
      saved = parse(fs.readFileSync(file, 'utf8'));
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') onError(err);
      saved = empty();
    }
    return saved;
  }

  function write(items: Saved['items']): void {
    saved = { ...all(), items };
    try {
      // File tạm sót lại của lần trước thì bỏ; chỉ ghi vào file vừa tạo.
      fs.rmSync(tmp, { force: true });
      fs.writeFileSync(tmp, JSON.stringify(saved), { flag: 'wx' });
      fs.renameSync(tmp, file);
    } catch (err) {
      onError(err);
    }
  }

  const sealed = (account: string) => createHash('sha256').update(`${all().salt}:${account}`).digest('hex');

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
