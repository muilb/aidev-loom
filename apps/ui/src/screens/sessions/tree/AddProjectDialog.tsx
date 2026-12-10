// "+ Thêm project" ở cuối cây (F01 R1, AC-01-14) → luồng thêm project của F12 (R1 chọn thư mục + kiểm tra, R2 xác nhận
// + tin cậy) trong hộp thoại, dùng lại `AddProject` của màn Projects (luồng D). Xong → project mới thành project
// đang chọn và cây đọc lại (thư mục mới theo thứ tự tên).
import { Dialog } from 'radix-ui';
import { useTranslation } from 'react-i18next';
import { AddProject } from '../../projects/AddProject.tsx';
import '../../projects/projects.css';
import '../common/controls.css';

/** Hộp thoại chọn thư mục của desktop (README phase1 Q7); vắng (dev trong trình duyệt) → ô nhập đường dẫn. */
function defaultPicker(): (() => Promise<string | null>) | undefined {
  const dialog = typeof window === 'undefined' ? undefined : window.aidev?.dialog;
  return dialog ? () => dialog.pickFolder() : undefined;
}

export interface AddProjectDialogProps {
  onAdded(projectId: string): void;
  onClose(): void;
  pickFolder?: () => Promise<string | null>;
}

export function AddProjectDialog({ onAdded, onClose, pickFolder = defaultPicker() }: AddProjectDialogProps) {
  const { t } = useTranslation('f12');
  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="dlg-overlay" />
        <Dialog.Content className="dlg-content dlg-wide" aria-describedby={undefined}>
          {/* Tiêu đề hiển thị là h2 trong AddProject; Title của hộp thoại chỉ cho trình đọc màn hình. */}
          <Dialog.Title className="visually-hidden">{t('projects.register.title')}</Dialog.Title>
          <AddProject pickFolder={pickFolder} onCancel={onClose} onDone={onAdded} />
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
