// Nút "Nhờ AI đọc kit…" ở header của chat có project, và "Đọc lại kit…" ở danh sách của kit đã đổi (F05 R14; T-05-54, T-05-56).
import { Dialog } from 'radix-ui';
import { lazy, Suspense, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { KitChat } from '../ai-draft/draft-context.ts';

const KitAskDialog = lazy(() => import('./KitAskDialog.tsx'));

/** `again`: đọc lại kit đã đổi, chọn sẵn các file này. */
export function KitAskButton({ chat, again }: { chat: KitChat; again?: readonly string[] }) {
  const { t } = useTranslation('f05');
  const [open, setOpen] = useState(false);
  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Trigger asChild>
        <button type="button" className="sh-btn" title={t('aiKit.about')} disabled={!chat.canSend}>
          {t(again ? 'aiKit.readAgain' : 'aiKit.ask')}
        </button>
      </Dialog.Trigger>
      {open && (
        <Suspense>
          <KitAskDialog chat={chat} first={again} onSent={() => setOpen(false)} />
        </Suspense>
      )}
    </Dialog.Root>
  );
}
