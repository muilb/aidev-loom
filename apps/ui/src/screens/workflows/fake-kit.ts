// `workflow.kitCheck` và `workflow.kitImport` ở engine giả (F05 R14; T-05-53): bảng kiểm viết sẵn, chép thì tạo workflow chưa xác nhận thật
// trong thư mục giả. Luật kiểm và luật chép thật có test ở `engine-host/test/workflow-kit.test.ts`.
import { ApiFailure, apiError, type ApiOutput, type ApiParsedInput, type WorkflowKitCheckOutput } from '@aidev/contracts';
import type { FakeMine, createFakeMine } from './fake-mine.ts';

export interface FakeKit extends Partial<Pick<WorkflowKitCheckOutput, 'left' | 'existing'>> {
  items: WorkflowKitCheckOutput['items'];
  /** Chữ của từng file; vắng = lúc chép trả `invalid`. */
  texts: Readonly<Record<string, FakeMine>>;
  hash?: string;
}

export function createFakeKits(kits: Record<string, FakeKit>, mine: ReturnType<typeof createFakeMine>) {
  const get = (dir: string): FakeKit & { hash: string } => {
    const kit = kits[dir];
    if (!kit) throw new ApiFailure(apiError('unsupported', 'fake: không đọc được thư mục kit', { reason: 'kit_unreadable' }));
    return { hash: 'a'.repeat(64), ...kit };
  };
  return {
    'workflow.kitCheck': ({ dir }: ApiParsedInput<'workflow.kitCheck'>): ApiOutput<'workflow.kitCheck'> => {
      const { items, left = 0, existing = mine.rows().length, hash } = get(dir);
      return { hash, items, left, existing };
    },
    'workflow.kitImport': ({ dir, hash, items }: ApiParsedInput<'workflow.kitImport'>): ApiOutput<'workflow.kitImport'> => {
      const kit = get(dir);
      if (kit.hash !== hash) throw new ApiFailure(apiError('conflict', 'fake: kit đã đổi', { reason: 'kit_changed' }));
      const out: ApiOutput<'workflow.kitImport'> = { imported: [], skipped: [] };
      for (const { path, id } of items) {
        const text = kit.texts[path];
        if (!text) out.skipped.push({ path, id, reason: 'invalid' });
        else if (mine.text(id)) out.skipped.push({ path, id, reason: 'user' });
        else {
          mine.put(id, { yaml: text.yaml.replace(/^id: [\w-]+/m, `id: ${id}`), prompts: text.prompts });
          out.imported.push({ path, id });
        }
      }
      return out;
    },
  };
}
