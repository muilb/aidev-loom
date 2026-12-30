// `<AIDEV_HOME>/model-lists.json` (01 §5.1): danh sách model đã đọc của từng provider (F12 R6). File hỏng, thiếu hay không ghi được thì coi như
// chưa có bản nhớ, không làm hỏng việc đang chạy.
import fs from 'node:fs';
import path from 'node:path';
import { ModelInfoSchema } from '@aidev/contracts';
import type { ModelStore, StoredModels } from '@aidev/service-agents';

export const MODEL_LISTS_FILE = 'model-lists.json';

const ModelsSchema = ModelInfoSchema.array().min(1).max(500);
type Saved = Record<string, StoredModels>;

/** Bỏ mục sai dạng, giữ các mục còn lại. */
function parse(text: string): Saved {
  const out: Saved = {};
  for (const [id, raw] of Object.entries((JSON.parse(text) ?? {}) as Record<string, Partial<StoredModels> | null>)) {
    const models = ModelsSchema.safeParse(raw?.models);
    if (models.success && typeof raw?.account === 'string' && Number.isSafeInteger(raw.readAt)) out[id] = { account: raw.account, readAt: raw.readAt as number, models: models.data };
  }
  return out;
}

export function createModelStore(aidevHome: string, onError: (err: unknown) => void = () => {}): ModelStore {
  const file = path.join(aidevHome, MODEL_LISTS_FILE);
  let saved: Saved | undefined;

  function all(): Saved {
    if (saved) return saved;
    try {
      saved = parse(fs.readFileSync(file, 'utf8'));
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') onError(err);
      saved = {};
    }
    return saved;
  }

  function write(next: Saved): void {
    saved = next;
    try {
      fs.writeFileSync(`${file}.tmp`, JSON.stringify(next));
      fs.renameSync(`${file}.tmp`, file);
    } catch (err) {
      onError(err);
    }
  }

  return {
    load: (id) => all()[id],
    save: (id, value) => write({ ...all(), [id]: value }),
    drop(id) {
      const { [id]: _old, ...rest } = all();
      write(rest);
    },
  };
}
