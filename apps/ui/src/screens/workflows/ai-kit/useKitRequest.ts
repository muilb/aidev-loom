// Gửi các tin về kit trong chat (F05 R14, AC-05-30; T-05-54): nhờ AI đọc kit, nhờ sửa danh sách. Danh sách workflow đang có lấy từ engine lúc bấm.
import { ApiFailure, apiError, attachedNames, kitListMessage, type Attachment, type KitListMessageInput } from '@aidev/contracts';
import { useQueryClient } from '@tanstack/react-query';
import { engineQuery } from '../../../dialogs/new-session/hooks.ts';
import { CHAT_WORKFLOW_ID } from '../../../dialogs/new-session/model.ts';
import { useEngine } from '../../../engine/EngineProvider.tsx';
import type { KitChat } from '../ai-draft/draft-context.ts';

/** Tin quá trần: phần file của kit không bao giờ bị cắt bớt cho vừa. */
export const TOO_LONG = 'kit_too_long';
/** Repo đã đổi sau khi danh sách file hiện ra. */
export const CHANGED = 'kit_changed';

export function useKitRequest({ projectId, attached, send }: KitChat) {
  const engine = useEngine();
  const qc = useQueryClient();
  const fresh = { staleTime: 0 };
  const submit = (text: string, kit: () => Promise<KitListMessageInput['kit']>, attachments: readonly Attachment[] = []) =>
    send(async () => {
      const [found, { items }] = await Promise.all([kit(), qc.fetchQuery({ ...engineQuery(engine, 'workflow.list', { projectId }), ...fresh })]);
      const message = kitListMessage({ text, kit: found, workflows: items.filter((w) => w.id !== CHAT_WORKFLOW_ID) });
      if (message.left < 0) throw new ApiFailure(apiError('invalid_input', 'Kit quá dài cho một tin', { reason: TOO_LONG }));
      return message.text;
    }, attachments);
  return {
    async readRepo(text: string, paths: readonly string[]) {
      await submit(text, async () => {
        const { files, missing } = await qc.fetchQuery({ ...engineQuery(engine, 'workflow.repoOutline', { projectId, paths: [...paths] }), ...fresh });
        if (missing.length > 0) throw new ApiFailure(apiError('conflict', 'File của kit không còn ở commit cấu hình', { reason: CHANGED }));
        return { from: 'repo', files };
      });
    },
    readAttached: (text: string, attachments: readonly Attachment[]) => submit(text, async () => ({ from: 'attached', names: attachedNames([...attached, ...attachments.map((a) => a.name)]).slice(attached.length) }), attachments),
    fixList: (text: string) => submit(text, async () => ({ from: 'earlier' })),
  };
}
