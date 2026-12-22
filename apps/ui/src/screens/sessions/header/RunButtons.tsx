// Nút Tạm dừng / Tiếp tục / Chạy lại của header (F03 R1).
// - Tạm dừng (`session.pause`) có hiệu lực ở ranh giới bước: engine nhận lệnh nhưng session còn `running`, nên nút giữ
//   "Đang tạm dừng…" tới khi state đổi (khi đó header gỡ nút này). Mở lại màn trong lúc chờ: `SessionDetail.pausePending`
//   giữ nút ở trạng thái đó; engine chưa điền trường này (vắng) thì nút về "Tạm dừng", bấm lần nữa không hại gì.
// - Tiếp tục = `session.resume` không kèm bước / budget (session `paused`).
// - Chạy lại không gửi command nào: chỉ mở hộp thoại Session mới điền sẵn (T-02-11), người dùng bấm Bắt đầu ở đó.
import type { ApiError, SessionDetail } from '@aidev/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNewSessionDialog } from '../../../dialogs/new-session/index.ts';
import { useEngine } from '../../../engine/EngineProvider.tsx';
import { toApiError } from '../../../engine/transport.ts';

export interface RunButtonProps {
  session: SessionDetail;
  onChanged(session: SessionDetail): void;
}

const COMMAND = { pause: 'session.pause', resume: 'session.resume' } as const;

/** Khung gọi `onChanged` khi command trả về; nút bị gỡ khi state đổi nên không tự bật lại sau khi thành công. */
function CommandButton({ kind, session, onChanged, label }: RunButtonProps & { kind: keyof typeof COMMAND; label?: string }) {
  const { t } = useTranslation('f03');
  const engine = useEngine();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const waiting = busy || (kind === 'pause' && session.pausePending === true);

  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      const out = await engine.call(COMMAND[kind], { sessionId: session.id });
      onChanged(out.session);
    } catch (err) {
      setBusy(false);
      setError(toApiError(err));
    }
  };

  return (
    <>
      <button type="button" className="sh-btn" disabled={waiting} aria-live="polite" title={kind === 'pause' ? t('header.pauseHint') : undefined} onClick={() => void run()}>
        {waiting ? t(`header.${kind}Busy`) : (label ?? t(`header.${kind}`))}
      </button>
      {error && (
        <span className="sh-error" role="alert">
          {t('header.actionFailed', { code: error.code })}
        </span>
      )}
    </>
  );
}

export const PauseButton = (p: RunButtonProps) => <CommandButton kind="pause" {...p} />;
/** `label`: nhãn khác "Tiếp tục" (session `failed` chạy tiếp, F10 R2b). */
export const ResumeButton = (p: RunButtonProps & { label?: string }) => <CommandButton kind="resume" {...p} />;

export function RerunButton({ session }: { session: SessionDetail }) {
  const { t } = useTranslation('f03');
  const { open } = useNewSessionDialog();
  return (
    <button
      type="button"
      className="sh-btn"
      onClick={() => open({ projectId: session.projectId, workflowId: session.workflow.id, request: session.request ?? '', params: session.params })}
    >
      {t('header.rerun')}
    </button>
  );
}
