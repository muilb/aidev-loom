// Hộp xác nhận khi hạ mức bảo vệ của project (F12 R15, R16): nêu hậu quả; nút Huỷ nhận focus sẵn nên Enter / Esc không
// đổi gì. Cùng cách với Settings › Bảo mật (`ReadScopeSection`, T-12-37).
import { AlertDialog } from 'radix-ui';

export interface SecurityConfirmProps {
  open: boolean;
  onOpenChange(v: boolean): void;
  onConfirm(): void;
  title: string;
  body: string;
  risks: readonly string[];
  cancel: string;
  yes: string;
}

export function SecurityConfirm({ open, onOpenChange, onConfirm, title, body, risks, cancel, yes }: SecurityConfirmProps) {
  return (
    <AlertDialog.Root open={open} onOpenChange={onOpenChange}>
      <AlertDialog.Portal>
        <AlertDialog.Overlay className="pj-overlay" />
        <AlertDialog.Content className="pj-dialog">
          <AlertDialog.Title>{title}</AlertDialog.Title>
          <AlertDialog.Description asChild>
            <div>
              <p>{body}</p>
              <ul>
                {risks.map((r) => (
                  <li key={r}>{r}</li>
                ))}
              </ul>
            </div>
          </AlertDialog.Description>
          <div className="pj-row">
            <AlertDialog.Cancel asChild>
              <button type="button">{cancel}</button>
            </AlertDialog.Cancel>
            <AlertDialog.Action asChild>
              <button type="button" className="pj-danger" onClick={onConfirm}>
                {yes}
              </button>
            </AlertDialog.Action>
          </div>
        </AlertDialog.Content>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}
