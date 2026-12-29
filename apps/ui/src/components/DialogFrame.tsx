// Khung chung của hộp thoại có form (T-12-59): tiêu đề, thân cuộn riêng, hàng nút luôn thấy ở chân. Đặt trong `Dialog.Root`.
// Trường trong thân dùng `DialogField`; hai trường ngắn cạnh nhau thì bọc `.sh-dialog-pair`.
import { Dialog } from 'radix-ui';
import type { ReactNode } from 'react';

export interface DialogFrameProps {
  title: string;
  description: string;
  cancel: string;
  submit: string;
  /** Chưa gửi được: form còn thiếu, hoặc đang gửi. */
  blocked: boolean;
  /** Lỗi của lần gửi gần nhất, hiện cạnh nút để luôn thấy. */
  error?: string | undefined;
  onSubmit(): void;
  children: ReactNode;
}

export function DialogFrame({ title, description, cancel, submit, blocked, error, onSubmit, children }: DialogFrameProps) {
  return (
    <Dialog.Portal>
      <Dialog.Overlay className="dlg-overlay" />
      <Dialog.Content className="sh-dialog">
        <Dialog.Title className="dlg-title">{title}</Dialog.Title>
        <Dialog.Description className="sh-hint">{description}</Dialog.Description>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!blocked) onSubmit();
          }}
        >
          <div className="sh-dialog-body">{children}</div>
          <div className="dlg-actions">
            {error !== undefined && (
              <p className="sh-error-line" role="alert">
                {error}
              </p>
            )}
            <Dialog.Close asChild>
              <button type="button" className="sh-btn">
                {cancel}
              </button>
            </Dialog.Close>
            <button type="submit" className="sh-btn sh-btn-primary" disabled={blocked}>
              {submit}
            </button>
          </div>
        </form>
      </Dialog.Content>
    </Dialog.Portal>
  );
}
