// Nút Nhập kit ở danh sách workflow (F05 R14; T-05-53). Bấm huỷ ở hộp chọn thư mục thì không có gì xảy ra.
import type { WorkflowSkipped, WorkflowSummary } from '@aidev/contracts';
import { useIsMutating } from '@tanstack/react-query';
import { Dialog } from 'radix-ui';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { KitDialog } from './KitDialog.tsx';
import { KIT_IMPORT_KEY } from './useKitImport.ts';

export interface KitImportButtonProps {
  projectId: string | null;
  items: readonly WorkflowSummary[];
  skipped: readonly WorkflowSkipped[];
  onOpen(id: string): void;
}

/** `id` của người dùng và của app; file hỏng của người dùng cũng chiếm tên. Workflow của project thì không: ở thư mục khác. */
const takenIds = ({ items, skipped }: Pick<KitImportButtonProps, 'items' | 'skipped'>) =>
  new Set([...items.filter((w) => w.source !== 'project').map((w) => w.id), ...skipped.filter((s) => s.source === 'user').map((s) => s.file.replace(/^.*\//, '').replace(/\.ya?ml$/i, ''))]);

export function KitImportButton({ projectId, items, skipped, onOpen }: KitImportButtonProps) {
  const { t } = useTranslation('f05');
  const [open, setOpen] = useState<{ dir: string | null } | null>(null);
  const importing = useIsMutating({ mutationKey: KIT_IMPORT_KEY }) > 0;
  const start = () => {
    const dialog = window.aidev?.dialog;
    if (!dialog) return setOpen({ dir: null });
    void dialog.pickFolder().then((dir) => dir && setOpen({ dir }));
  };
  return (
    <>
      <button type="button" className="sh-btn" onClick={start}>
        {t('kit.action')}
      </button>
      {/* Đang chép thì không đóng: người dùng phải thấy file nào đã chép. */}
      <Dialog.Root open={open !== null} onOpenChange={(on) => !on && !importing && setOpen(null)}>
        {open && (
          <KitDialog
            dir={open.dir}
            onDir={(dir) => setOpen({ dir })}
            projectId={projectId}
            taken={takenIds({ items, skipped })}
            onOpen={(id) => {
              setOpen(null);
              onOpen(id);
            }}
          />
        )}
      </Dialog.Root>
    </>
  );
}
