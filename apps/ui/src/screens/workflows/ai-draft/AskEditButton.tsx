// "Nhờ AI sửa" ở một workflow đã lưu (F05 R12, AC-05-34; T-05-60): mở hộp Session mới với chat của project, đính kèm sẵn workflow và các prompt.
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { CHAT_WORKFLOW_ID, useNewSessionDialog } from '../../../dialogs/new-session/index.ts';
import type { WorkflowText } from '../editor/yaml-text.ts';
import { workflowFile } from './edit-file.ts';

/** `dirty`: đang sửa dở trong ô soạn. AI chỉ thấy bản đang lưu, nên phải lưu hoặc bỏ phần đó trước. */
export function AskEditButton({ id, saved, dirty, projectId }: { id: string; saved: WorkflowText; dirty: boolean; projectId: string }) {
  const { t } = useTranslation('f05');
  const { open } = useNewSessionDialog();
  const why = useId();
  return (
    <>
      <button type="button" className="sh-btn" title={t(dirty ? 'aiEdit.askDirty' : 'aiEdit.askHint')} disabled={dirty} aria-describedby={dirty ? why : undefined} onClick={() => open({ projectId, workflowId: CHAT_WORKFLOW_ID, attachments: [workflowFile(id, saved)] })}>
        {t('aiEdit.ask')}
      </button>
      {dirty && (
        <span id={why} className="visually-hidden">
          {t('aiEdit.askDirty')}
        </span>
      )}
    </>
  );
}
