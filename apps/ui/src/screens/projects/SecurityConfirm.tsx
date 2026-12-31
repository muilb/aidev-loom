// Hộp xác nhận khi hạ mức bảo vệ của project (F12 R15, R16): nêu hậu quả; nút Huỷ nhận focus sẵn nên Enter / Esc không
// đổi gì. Cùng cách với Settings › Bảo mật (`ReadScopeSection`, T-12-37).
import { AlertDialog } from 'radix-ui';
import { DialogFrame } from '../../components/DialogFrame.tsx';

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
      <DialogFrame
        confirm
        danger
        title={title}
        description={
          <>
            <p>{body}</p>
            <ul>
              {risks.map((r) => (
                <li key={r}>{r}</li>
              ))}
            </ul>
          </>
        }
        cancel={cancel}
        submit={yes}
        onSubmit={onConfirm}
      />
    </AlertDialog.Root>
  );
}
