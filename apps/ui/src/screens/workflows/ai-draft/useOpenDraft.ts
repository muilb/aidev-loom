// "Mở trong ô soạn" (F05 R12, AC-05-23; T-05-47): bản nháp của AI thành một bản mới chưa lưu ở kho bản nháp của cửa sổ rồi mở màn Workflows.
// "Nhận" ở màn so sánh (AC-05-34; T-05-60) cũng vậy, nhưng là bản đang sửa của workflow đã lưu.
// Không gọi lệnh ghi nào; lần Lưu đầu hỏi xác nhận vì bản này chưa được xác nhận (`base`).
import type { TFunction } from 'i18next';
import { useMutation } from '@tanstack/react-query';
import { useContext, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { useEngine } from '../../../engine/EngineProvider.tsx';
import { toApiError } from '../../../engine/transport.ts';
import { ShellContext } from '../../../shell/context.tsx';
import { useDraftStore } from '../../../shell/drafts.ts';
import { kitItemAsked } from '../ai-kit/kit-asked.ts';
import { copyOf } from '../editor/copy.ts';
import { myDraftKey, type MyDraft } from '../editor/my-drafts.ts';
import { sourceInput } from '../editor/queries.ts';
import { copyTitle, occupied } from '../editor/useDuplicate.ts';
import { readField } from '../editor/yaml-text.ts';
import { draftTargetId, type DraftRef } from './draft-ref.ts';
import { editOf } from './edited.ts';
import type { AiDraft } from './useDraftReview.ts';

type Source = AiDraft | (() => Promise<AiDraft>);

/** Mã băm (hay phần đầu của nó) của bản đang lưu mà người dùng đã so. `id` lấy từ chính bản nháp. */
export interface EditTarget {
  hash: string;
}

export interface OpenDraft {
  opening: boolean;
  error: unknown;
  /** Thành một workflow mới. */
  open(draft: Source): void;
  /** Thành bản đang sửa của workflow đã lưu. */
  accept(draft: Source, target: EditTarget): void;
}

const REFUSED = { edit_busy: 'aiEdit.busy', edit_changed: 'aiEdit.changed' } as const;

export function openErrorText(t: TFunction<'f05'>, error: unknown): string {
  const key = error instanceof Error ? REFUSED[error.message as keyof typeof REFUSED] : undefined;
  return key === undefined ? t('aiDraft.openFailed', { code: toApiError(error).code }) : t(key);
}

/** `from`: chỗ của khối trong chat; cửa sổ riêng của session không có màn Workflows nên nhờ cửa sổ làm việc mở khối đó. */
export function useOpenDraft(projectId: string, onOpened: () => void, from?: DraftRef): OpenDraft {
  const { t } = useTranslation('f05');
  const engine = useEngine();
  const store = useDraftStore();
  const shell = useContext(ShellContext);
  const mutation = useMutation({
    mutationFn: async ({ source, target }: { source: Source; target?: EditTarget }): Promise<{ id: string; draft: MyDraft }> => {
      const draft = typeof source === 'function' ? await source() : source;
      const at = draft.from;
      // Không biết mục nào thì bản mới dùng `id` AI ghi, thường đúng là `id` của mục. Bản sửa thì thôi: `id` là của workflow đã lưu từ trước.
      const asked = at && (await kitItemAsked(engine, at, t('aiBlock.fixMessage')).catch(() => null));
      const item = asked ?? (target ? null : (readField(draft.yaml, 'id') ?? ''));
      const fromChat = at && item !== null && { fromChat: { sessionId: at.sessionId, id: item } };
      if (target) {
        const id = readField(draft.yaml, 'id') ?? '';
        const saved = await engine.call('workflow.source', sourceInput(id));
        if (!saved.hash.startsWith(target.hash)) throw new Error('edit_changed');
        // Phần người dùng đang sửa dở không bao giờ bị thay.
        if (store.get(myDraftKey(id)) !== undefined) throw new Error('edit_busy');
        return { id, draft: { ...editOf(draft, saved), ...fromChat } };
      }
      const taken = await occupied(engine, store, projectId, null);
      const id = readField(draft.yaml, 'id') ?? '';
      // `id` chưa ai dùng thì giữ nguyên; đã có thì đổi như Nhân bản. File prompt luôn vào thư mục chưa có của ai.
      const copy = copyOf({ text: draft, id: taken.ids.has(id) ? id : '', title: copyTitle(t, readField(draft.yaml, 'title') ?? id), ...taken });
      if (copy === null) throw new Error('no_id_line');
      return { id: copy.id, draft: { yaml: copy.yaml, prompts: copy.prompts, hash: null, base: 'unconfirmed', ...fromChat } };
    },
  });
  // Sang màn khác thì khung chỉ ẩn màn này: coi như đóng, không để kết quả về muộn kéo người dùng khỏi màn đang xem.
  const { reset } = mutation;
  const screen = shell?.activeScreen;
  useEffect(() => {
    return () => reset();
  }, [screen, reset]);
  const put = ({ id, draft }: { id: string; draft: MyDraft }) => {
    store.set(myDraftKey(id), draft);
    onOpened();
    shell?.setExtra({ workflows: { projectId, workflow: { source: 'user', id } } });
    shell?.navigate('workflows');
  };
  const run = (source: Source, target?: EditTarget) => {
    if (mutation.isPending) return;
    // rời màn trước khi engine trả lời → `put` không chạy, coi như thôi
    if (shell?.windowKind !== 'session' || !from) return mutation.mutate({ source, ...(target && { target }) }, { onSuccess: put });
    onOpened();
    shell.navigate('workflows', from.sessionId, { kind: 'draft', id: draftTargetId(from, target?.hash) });
  };
  return { opening: mutation.isPending, error: mutation.error, open: (draft) => run(draft), accept: run };
}
