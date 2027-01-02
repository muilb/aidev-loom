// Nhân bản (F05 R2; T-05-28): đọc chữ gốc, đặt `id` và tiêu đề mới, để vào kho bản nháp. Không gọi lệnh ghi nào.
import type { TFunction } from 'i18next';
import type { WorkflowSource } from '@aidev/contracts';
import { useMutation } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { useEngine } from '../../../engine/EngineProvider.tsx';
import { toApiError, type EngineTransport } from '../../../engine/transport.ts';
import { useDraftStore, type DraftStore } from '../../../shell/drafts.ts';
import { copyOf } from './copy.ts';
import { myDraftKey, myDrafts, type MyDraft } from './my-drafts.ts';
import { isConfirmed, sourceInput } from './queries.ts';
import { fileKey, readField, type WorkflowText } from './yaml-text.ts';

export interface DuplicateTarget {
  id: string;
  source: WorkflowSource;
  title: string;
  projectId: string | null;
  /** Bản đang soạn, có thể chưa lưu; vắng = đọc bản đã lưu. */
  text?: (WorkflowText & Pick<MyDraft, 'copied' | 'unread' | 'hash' | 'base'>) | undefined;
}

const NO_ID = 'no_id_line';

/** Tiêu đề của bản nhân bản thứ `n`. */
export const copyTitle = (t: TFunction<'f05'>, title: string) => (n: number): string => (n === 1 ? t('mine.copyTitle', { title }) : t('mine.copyTitleN', { title, n }));

/** Mọi `id`, tiêu đề và file prompt đã có, đọc ngay lúc bấm: danh sách trên màn có thể cũ, và file hỏng cũng chiếm tên. `own`: bản nháp đang nhân bản. */
export async function occupied(engine: EngineTransport, store: DraftStore, projectId: string | null, own: string | null) {
  const { items, skipped = [] } = await engine.call('workflow.list', { includeShadowed: true, ...(projectId === null ? {} : { projectId }) });
  const mine = items.filter((w) => w.source === 'user');
  const sources = await Promise.all(mine.map((w) => engine.call('workflow.source', sourceInput(w.id)).catch(() => null)));
  const drafts = myDrafts(store);
  const broken = skipped.filter((s) => s.source === 'user').map((s) => s.file.replace(/^.*\//, '').replace(/\.ya?ml$/i, ''));
  return {
    ids: new Set([...items.map((w) => w.id), ...broken, ...drafts.flatMap((d) => [d.id, (d.id === own ? null : readField(d.draft.yaml, 'id')) ?? d.id])]),
    titles: new Set([...items.map((w) => w.title), ...drafts.flatMap((d) => readField(d.draft.yaml, 'title') ?? [])]),
    prompts: [...sources.flatMap((s) => s?.prompts ?? []), ...drafts.flatMap((d) => d.draft.prompts)].map((p) => p.path),
  };
}

/** `onCopied` nhận khoá của bản nháp mới; không gọi khi người dùng đã sang chỗ khác (bản nháp vẫn có trong danh sách). */
export function useDuplicate(onCopied: (id: string) => void) {
  const { t } = useTranslation('f05');
  const engine = useEngine();
  const store = useDraftStore();
  const alive = useRef(false);
  useEffect(() => {
    alive.current = true;
    return () => void (alive.current = false);
  }, []);
  const mutation = useMutation({
    mutationFn: async ({ id, source, title, projectId, text }: DuplicateTarget) => {
      const from = text ?? (await engine.call('workflow.source', { id, source, ...(source === 'project' && projectId !== null ? { projectId } : {}) }));
      const copy = copyOf({ text: from, id, title: copyTitle(t, title), ...(await occupied(engine, store, projectId, source === 'user' ? id : null)) });
      if (copy === null) throw new Error(NO_ID);
      const unconfirmed = source === 'user' && (text?.base === 'unconfirmed' || (text?.base !== 'confirmed' && text?.hash !== null && !(await isConfirmed(engine, id))));
      // `copyOf` giữ thứ tự prompt, chỉ đổi đường dẫn.
      const carried = (keys: readonly string[] | undefined) =>
        copy.prompts.filter((_, i) => source === 'project' || keys?.includes(fileKey(from.prompts[i]?.path ?? ''))).map((p) => fileKey(p.path));
      store.set(myDraftKey(copy.id), { yaml: copy.yaml, prompts: copy.prompts, hash: null, copied: carried(text?.copied), unread: carried(text?.unread), ...(unconfirmed ? { base: 'unconfirmed' } : {}) });
      return copy.id;
    },
  });
  const failed = mutation.isError ? mutation.error : null;
  return {
    error: failed === null ? null : failed.message === NO_ID ? t('mine.duplicateNoId') : t('mine.duplicateFailed', { code: toApiError(failed).code }),
    duplicate(target: DuplicateTarget) {
      if (mutation.isPending) return;
      mutation.mutateAsync(target).then(
        (id) => {
          if (alive.current) onCopied(id);
        },
        () => undefined,
      );
    },
  };
}
