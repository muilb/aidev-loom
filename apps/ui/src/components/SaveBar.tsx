// Hàng lưu ở cuối mỗi thẻ có nút "Lưu" (T-16-52; dùng với bản nháp của F12 R25): "Chưa có thay đổi" hoặc số thay đổi chưa lưu,
// "Hoàn tác", "Lưu". Kết quả lưu (đang lưu, đã lưu, lỗi) do nơi dùng truyền vào, đứng thay câu trạng thái; ô này luôn có mặt và
// mang `role="status"` nên trình đọc màn hình đọc được chữ mới, nơi dùng không tự thêm `role`.
// Bấm nút xong thì nút tắt (hết thay đổi hoặc đang lưu) nên focus chuyển về hàng này, không rơi ra ngoài trang (NFR-09).
import { useRef, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

export interface SaveBarProps {
  /** Số thay đổi chưa lưu; 0 thì cả hai nút tắt. */
  changes: number;
  saving?: boolean;
  /** Bản nháp gửi được chưa; sai thì chỉ "Lưu" tắt. */
  valid?: boolean;
  onUndo(): void;
  /** Chữ của nút bỏ thay đổi khi không có bản đã lưu để quay về; vắng = "Hoàn tác". */
  undoLabel?: string | undefined;
  /** Vắng thì "Lưu" là nút gửi của `<form>` chứa hàng này. */
  onSave?: (() => void) | undefined;
  /** Kết quả lưu. */
  children?: ReactNode;
}

export function SaveBar({ changes, saving = false, valid = true, onUndo, undoLabel, onSave, children }: SaveBarProps) {
  const { t } = useTranslation('common');
  const bar = useRef<HTMLDivElement>(null);
  const idle = saving || changes === 0;
  return (
    <div ref={bar} className="sh-save-bar" tabIndex={-1}>
      <div className="sh-save-bar-state" role="status">{children || <span className="sh-hint">{t(changes === 0 ? 'saveBar.clean' : 'saveBar.changes', { count: changes })}</span>}</div>
      <button
        type="button"
        className="sh-btn"
        disabled={idle}
        onClick={() => {
          bar.current?.focus();
          onUndo();
        }}
      >
        {undoLabel ?? t('saveBar.undo')}
      </button>
      <button
        type={onSave ? 'button' : 'submit'}
        className="sh-btn sh-btn-primary"
        disabled={idle || !valid}
        onClick={() => {
          bar.current?.focus();
          onSave?.();
        }}
      >
        {t('saveBar.save')}
      </button>
    </div>
  );
}
