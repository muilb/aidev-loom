// Ghép tin "Soạn thẻ" của chat có project (F04 R11, F17 R43; T-17-87): workflow có thật và thẻ chưa xong lấy từ engine lúc bấm.
import { type ApiOutput, type AttachedMessage, draftMessage } from '@aidev/contracts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { engineQuery } from '../../../dialogs/new-session/hooks.ts';
import { CHAT_WORKFLOW_ID } from '../../../dialogs/new-session/model.ts';
import { useEngine } from '../../../engine/EngineProvider.tsx';

const message = (text: string, workflows: ApiOutput<'workflow.list'> | undefined, onBoard: ApiOutput<'board.get'> | null | undefined): AttachedMessage =>
  draftMessage({
    text,
    workflows: workflows?.items.filter((w) => w.id !== CHAT_WORKFLOW_ID) ?? [],
    openCards: onBoard?.board?.cards.map((c) => c.card).filter((c) => c.state !== 'done' && c.state !== 'cancelled') ?? [],
    projectKey: onBoard?.board?.project.key ?? '',
  });

export interface DraftComposer {
  /** Số ký tự còn gõ thêm được nếu gửi bằng "Soạn thẻ"; âm = quá trần. */
  left(text: string): number;
  /** Tin đầy đủ để gửi. Không đọc được bảng việc thì vẫn soạn, chỉ thiếu danh sách thẻ chưa xong (R44). */
  build(text: string): Promise<string>;
}

export function useDraftMessage(projectId: string): DraftComposer {
  const engine = useEngine();
  const qc = useQueryClient();
  const flows = engineQuery(engine, 'workflow.list', { projectId });
  const board = engineQuery(engine, 'board.get', { projectId });
  const known = useQuery(flows).data;
  return {
    left: (text) => message(text, known, qc.getQueryData<ApiOutput<'board.get'>>(board.queryKey)).left,
    async build(text) {
      const [workflows, cards] = await Promise.all([qc.fetchQuery({ ...flows, staleTime: 0 }), qc.fetchQuery({ ...board, staleTime: 0 }).catch(() => null)]);
      return message(text, workflows, cards).text;
    },
  };
}
