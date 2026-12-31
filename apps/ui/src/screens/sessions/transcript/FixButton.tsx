// Nút "Nhờ AI sửa lỗi": gửi các lỗi cho agent, khoá trong lúc gửi, gửi không được thì báo. Dùng ở khối sai khuôn trong hội thoại và màn xem bản nháp.
import { useState } from 'react';
import { toApiError } from '../../../engine/transport.ts';

export interface FixButtonProps {
  label: string;
  /** Câu báo khi không gửi được. */
  failedText(code: string): string;
  canSend: boolean;
  /** Ném lỗi engine khi không gửi được. */
  onFix(): Promise<void>;
}

export function FixButton({ label, failedText, canSend, onFix }: FixButtonProps) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const fix = async () => {
    setBusy(true);
    setFailed(null);
    try {
      await onFix();
    } catch (err) {
      setFailed(toApiError(err).code);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <button type="button" className="sh-btn" disabled={busy || !canSend} onClick={() => void fix()}>
        {label}
      </button>
      {failed !== null && (
        <p className="sh-error-line" role="alert">
          {failedText(failed)}
        </p>
      )}
    </>
  );
}
