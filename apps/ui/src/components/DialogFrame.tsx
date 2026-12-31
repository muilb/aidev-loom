// Khung chung của hộp thoại (T-12-59): tiêu đề, thân cuộn riêng, hàng nút luôn thấy ở chân. Đặt trong `Dialog.Root`, hoặc trong
// `AlertDialog.Root` khi có `confirm`. Trường trong thân dùng `DialogField`; hai trường ngắn cạnh nhau thì bọc `.sh-dialog-pair`.
import { AlertDialog, Dialog } from 'radix-ui';
import type { ComponentProps, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { RenderGuard } from './RenderGuard.tsx';

export interface DialogShellProps {
  title: string;
  /** Vắng = hộp không có câu mô tả. */
  description?: ReactNode;
  confirm?: boolean;
  className?: string;
  onEscapeKeyDown?: ComponentProps<typeof Dialog.Content>['onEscapeKeyDown'];
  /** Thay chỗ focus quay về khi đóng (mặc định: nút đã mở hộp). */
  onReturnFocus?: (() => void) | undefined;
  children: ReactNode;
}

/** Vỏ hộp thoại: nền mờ, khung, tiêu đề, mô tả. Dùng thẳng khi thân và hàng nút có cách làm việc riêng ("Session mới"). */
export function DialogShell({ title, description, confirm = false, className = '', onEscapeKeyDown, onReturnFocus, children }: DialogShellProps) {
  const Part = confirm ? AlertDialog : Dialog;
  return (
    <Part.Portal>
      <Part.Overlay className="dlg-overlay" />
      <Part.Content
        className={`sh-dialog ${className}`}
        {...(description === undefined && { 'aria-describedby': undefined })}
        onEscapeKeyDown={onEscapeKeyDown}
        onCloseAutoFocus={(e) => {
          if (!onReturnFocus) return;
          e.preventDefault();
          onReturnFocus();
        }}
      >
        <Part.Title className="dlg-title">{title}</Part.Title>
        {description !== undefined && (
          <Part.Description asChild>
            <div className={confirm ? 'sh-dialog-about' : 'sh-dialog-about sh-hint'}>{description}</div>
          </Part.Description>
        )}
        <RenderGuard area="dialog" actions={<CloseFailed Close={confirm ? AlertDialog.Cancel : Dialog.Close} />}>
          {children}
        </RenderGuard>
      </Part.Content>
    </Part.Portal>
  );
}

/** Thân hộp lỗi lúc vẽ thì mất luôn nút đóng của nó: khung báo lỗi có nút đóng riêng. */
function CloseFailed({ Close }: { Close: typeof Dialog.Close }) {
  const { t } = useTranslation();
  return (
    <Close asChild>
      <button type="button" className="sh-btn">
        {t('renderError.close')}
      </button>
    </Close>
  );
}

export interface DialogFrameProps {
  title: string;
  /** Câu giải thích; cũng là mô tả cho trình đọc màn hình. */
  description: ReactNode;
  cancel: string;
  /** Chữ nút chính; vắng = hộp chỉ có nút đóng. */
  submit?: string | undefined;
  /** Hộp hỏi lại: nút Huỷ nhận focus sẵn, bấm ra ngoài không đóng, Enter trong ô không gửi. */
  confirm?: boolean;
  /** Thân là bảng nhiều cột. */
  wide?: boolean;
  /** Việc khó đảo lại hoặc hạ mức bảo vệ: nút chính màu cảnh báo. */
  danger?: boolean;
  /** Chưa gửi được: form còn thiếu, hoặc đang gửi. */
  blocked?: boolean;
  /** Đang gửi và không cho bỏ dở. */
  locked?: boolean;
  /** Hộp hỏi lại không tự đóng khi bấm nút chính; nơi gọi đóng khi xong việc. */
  stayOpen?: boolean;
  /** Lỗi của lần gửi gần nhất, hiện cạnh nút để luôn thấy. */
  error?: string | undefined;
  onSubmit?(): void;
  /** Thay chỗ focus quay về khi đóng (mặc định: nút đã mở hộp). */
  onReturnFocus?: (() => void) | undefined;
  children?: ReactNode;
}

export function DialogFrame({ title, description, cancel, submit, confirm = false, wide = false, danger = false, blocked = false, locked = false, stayOpen = false, error, onSubmit, onReturnFocus, children }: DialogFrameProps) {
  const Close = confirm ? AlertDialog.Cancel : Dialog.Close;
  const primary = submit !== undefined && (
    <button type={confirm ? 'button' : 'submit'} className={`sh-btn ${danger ? 'sh-btn-danger' : 'sh-btn-primary'}`} disabled={blocked} onClick={confirm ? onSubmit : undefined}>
      {submit}
    </button>
  );
  return (
    <DialogShell title={title} description={description} confirm={confirm} className={confirm ? 'sh-dialog-confirm' : wide ? 'sh-dialog-wide' : ''} onReturnFocus={onReturnFocus}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!blocked) onSubmit?.();
        }}
      >
        {children !== undefined && <div className="sh-dialog-body">{children}</div>}
        <div className="dlg-actions">
          {error !== undefined && (
            <p className="sh-error-line" role="alert">
              {error}
            </p>
          )}
          <Close asChild>
            <button type="button" className="sh-btn" disabled={locked}>
              {cancel}
            </button>
          </Close>
          {confirm && !stayOpen && primary ? <AlertDialog.Action asChild>{primary}</AlertDialog.Action> : primary}
        </div>
      </form>
    </DialogShell>
  );
}
