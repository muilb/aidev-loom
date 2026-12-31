// Mở file prompt đang có trong thư mục của người dùng, và luật ghi đè file đã mở (F05 R6, R8; T-05-38). Nằm ở đây vì chỉ cần đĩa và danh mục.
import { createHash } from 'node:crypto';
import { ApiFailure, apiError, type ApiInput, type ApiOutput, WORKFLOW_CHANGED } from '@aidev/contracts';
import { type LayeredCatalog, promptUsers } from '@aidev/service-workflow-catalog';

const fileKey = (p: string) => p.replaceAll('\\', '/').toLowerCase();
const hashOf = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex');

/** `read`: file prompt đang có; không có → null, có mà không đọc được đủ → `text` null. */
export function openedPrompts(catalog: LayeredCatalog, read: (path: string) => { text: string | null } | null) {
  return {
    async promptFile({ path }: ApiInput<'workflow.promptFile'>): Promise<ApiOutput<'workflow.promptFile'>> {
      const found = read(path);
      if (!found) throw new ApiFailure(apiError('not_found', `Không có file ${path}`));
      if (found.text === null) throw new ApiFailure(apiError('unsupported', `Không đọc được đủ file ${path}`));
      return { text: found.text, hash: hashOf(found.text), usedBy: promptUsers(await catalog.view(), path) };
    },

    /** File trong `opened` được ghi đè; trả `fileKey` → chữ đang có, để lúc ghi so lại. Khác bản đã mở, hay workflow khác đang dùng → ném. */
    async replaceable(id: string, { prompts, opened = [] }: Pick<ApiInput<'workflow.save'>, 'prompts' | 'opened'>): Promise<ReadonlyMap<string, string>> {
      const view = opened.length > 0 ? await catalog.view() : null;
      const texts = new Map<string, string>();
      for (const { path, hash } of opened) {
        const now = read(path)?.text ?? null;
        if (now !== null) texts.set(fileKey(path), now);
        if (now !== null && now === prompts.find((p) => fileKey(p.path) === fileKey(path))?.text) continue;
        const fail = (message: string, reason: string) => new ApiFailure(apiError('conflict', message, { reason, details: { file: path } }));
        if (now === null || hashOf(now) !== hash) throw fail(`File ${path} trên đĩa khác bản đã mở`, WORKFLOW_CHANGED);
        if (view && promptUsers(view, path)?.every((user) => user === id) !== true) throw fail(`Workflow khác đang dùng file ${path}`, 'prompt_in_use');
      }
      return texts;
    },
  };
}
