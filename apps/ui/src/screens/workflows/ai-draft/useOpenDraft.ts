// "Mở trong ô soạn" (F05 R12, AC-05-23; T-05-47): bản nháp của AI thành một bản mới chưa lưu ở kho bản nháp của cửa sổ rồi mở màn Workflows.
// Không gọi lệnh ghi nào; lần Lưu đầu hỏi xác nhận vì bản này chưa được xác nhận (`base`).
import { useMutation } from '@tanstack/react-query';
import { useContext } from 'react';
import { useTranslation } from 'react-i18next';
import { useEngine } from '../../../engine/EngineProvider.tsx';
import { ShellContext } from '../../../shell/context.tsx';
import { useDraftStore } from '../../../shell/drafts.ts';
import { copyOf } from '../editor/copy.ts';
import { myDraftKey } from '../editor/my-drafts.ts';
import { occupied } from '../editor/useDuplicate.ts';
import { readField } from '../editor/yaml-text.ts';
import type { AiDraft } from './useDraftReview.ts';

export interface OpenDraft {
  /** Cửa sổ này có màn Workflows; cửa sổ riêng của một session thì không. */
  here: boolean;
  opening: boolean;
  error: unknown;
  open(draft: AiDraft): void;
}

export function useOpenDraft(projectId: string, onOpened: () => void): OpenDraft {
  const { t } = useTranslation('f05');
  const engine = useEngine();
  const store = useDraftStore();
  const shell = useContext(ShellContext);
  const mutation = useMutation({
    mutationFn: async (draft: AiDraft) => {
      const taken = await occupied(engine, store, projectId, null);
      const id = readField(draft.yaml, 'id') ?? '';
      // `id` chưa ai dùng thì giữ nguyên; đã có thì đổi như Nhân bản. File prompt luôn vào thư mục chưa có của ai.
      const copy = copyOf({ text: draft, id: taken.ids.has(id) ? id : '', title: t('mine.copyTitle', { title: readField(draft.yaml, 'title') ?? id }), ...taken });
      if (copy === null) throw new Error('no_id_line');
      store.set(myDraftKey(copy.id), { yaml: copy.yaml, prompts: copy.prompts, hash: null, base: 'unconfirmed' });
      return copy.id;
    },
    onSuccess: (id) => {
      onOpened();
      shell?.setExtra({ workflows: { projectId, workflow: { source: 'user', id } } });
      shell?.navigate('workflows');
    },
  });
  return { here: shell !== null && shell.windowKind !== 'session', opening: mutation.isPending, error: mutation.error, open: (draft) => !mutation.isPending && mutation.mutate(draft) };
}
