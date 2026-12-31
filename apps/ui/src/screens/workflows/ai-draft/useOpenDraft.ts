// "Mở trong ô soạn" (F05 R12, AC-05-23; T-05-47): bản nháp của AI thành một bản mới chưa lưu ở kho bản nháp của cửa sổ rồi mở màn Workflows.
// Không gọi lệnh ghi nào; lần Lưu đầu hỏi xác nhận vì bản này chưa được xác nhận (`base`).
import { useMutation } from '@tanstack/react-query';
import { useContext, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { useEngine } from '../../../engine/EngineProvider.tsx';
import { ShellContext } from '../../../shell/context.tsx';
import { useDraftStore } from '../../../shell/drafts.ts';
import { kitItemAsked } from '../ai-kit/kit-asked.ts';
import { copyOf } from '../editor/copy.ts';
import { type MyDraft, myDraftKey } from '../editor/my-drafts.ts';
import { copyTitle, occupied } from '../editor/useDuplicate.ts';
import { readField } from '../editor/yaml-text.ts';
import { draftTargetId, type DraftRef } from './draft-ref.ts';
import type { AiDraft } from './useDraftReview.ts';

export interface OpenDraft {
  opening: boolean;
  error: unknown;
  open(draft: AiDraft | (() => Promise<AiDraft>)): void;
}

/** `from`: chỗ của khối trong chat; cửa sổ riêng của session không có màn Workflows nên nhờ cửa sổ làm việc mở khối đó. */
export function useOpenDraft(projectId: string, onOpened: () => void, from?: DraftRef): OpenDraft {
  const { t } = useTranslation('f05');
  const engine = useEngine();
  const store = useDraftStore();
  const shell = useContext(ShellContext);
  const mutation = useMutation({
    mutationFn: async (source: AiDraft | (() => Promise<AiDraft>)): Promise<{ id: string; draft: MyDraft }> => {
      const draft = typeof source === 'function' ? await source() : source;
      const at = draft.from;
      // Không đọc lại được hội thoại thì còn `id` AI ghi, thường đúng là `id` của mục.
      const asked = at && (await kitItemAsked(engine, at, t('aiBlock.fixMessage')).catch(() => null));
      const fromChat = at && { fromChat: { sessionId: at.sessionId, id: asked ?? readField(draft.yaml, 'id') ?? '' } };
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
  const open: OpenDraft['open'] = (draft) => {
    if (mutation.isPending) return;
    if (shell?.windowKind !== 'session' || !from) return mutation.mutate(draft, { onSuccess: put }); // rời màn trước khi engine trả lời → `put` không chạy, coi như thôi
    onOpened();
    shell.navigate('workflows', from.sessionId, { kind: 'draft', id: draftTargetId(from) });
  };
  return { opening: mutation.isPending, error: mutation.error, open };
}
