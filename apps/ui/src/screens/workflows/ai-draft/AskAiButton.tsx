// "Nhờ AI soạn" ở màn Workflows (F05 R12; T-05-62): mở hộp Session mới với chat của project; soạn bằng nút "Soạn workflow" trong chat đó.
import { useTranslation } from 'react-i18next';
import { CHAT_WORKFLOW_ID, useNewSessionDialog } from '../../../dialogs/new-session/index.ts';

export function AskAiButton({ projectId }: { projectId: string }) {
  const { t } = useTranslation('f05');
  const { open } = useNewSessionDialog();
  return (
    <button type="button" className="sh-btn" title={t('aiDraft.askHint')} onClick={() => open({ projectId, workflowId: CHAT_WORKFLOW_ID })}>
      {t('aiDraft.ask')}
    </button>
  );
}
