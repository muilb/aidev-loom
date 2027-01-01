// Nút "Chạy workflow…" ở header chat (F04 R7, §5; AC-04-08): mở hộp thoại Session mới (F02, luồng D) với project
// của chat, ô yêu cầu điền sẵn tin nhắn cuối của agent (sửa được), người dùng chọn workflow. Chat giữ nguyên:
// chỉ đọc transcript, không gửi command nào cho chat.
import { TRANSCRIPT_PAGE_MAX, type SessionDetail } from '@aidev/contracts';
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useNewSessionDialog } from '../../../dialogs/new-session/index.ts';
import { useEngine } from '../../../engine/EngineProvider.tsx';
import { lastAgentMessage } from './runWorkflow.ts';

/** `children`: nút khác đứng trước, cùng nhóm ở cuối dòng. */
export function RunWorkflowButton({ session, children }: { session: SessionDetail; children?: ReactNode }) {
  const { t } = useTranslation('f04');
  const engine = useEngine();
  const dialog = useNewSessionDialog();
  const [busy, setBusy] = useState(false);

  const run = async () => {
    setBusy(true);
    let request = '';
    try {
      const page = await engine.call('session.transcript', { sessionId: session.id, limit: TRANSCRIPT_PAGE_MAX });
      request = lastAgentMessage(page.items);
    } catch {
      // Không đọc được transcript: vẫn mở hộp thoại, ô yêu cầu trống (người dùng tự nhập).
    } finally {
      setBusy(false);
    }
    dialog.open({ projectId: session.projectId, ...(request ? { request } : {}), ...(session.attachments ? { chatFiles: session.attachments } : {}) });
  };

  return (
    <span className="ch-run">
      {children}
      <button type="button" className="sh-btn" disabled={busy} onClick={() => void run()}>
        {t('runWorkflow')}
      </button>
    </span>
  );
}
