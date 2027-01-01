// Nút "Nhờ AI đọc kit…" ở header của chat có project (F05 R14; T-05-54).
import type { AgentChoice } from '@aidev/contracts';
import { Dialog } from 'radix-ui';
import { lazy, Suspense, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { KitChat } from '../ai-draft/draft-context.ts';

const KitAskDialog = lazy(() => import('./KitAskDialog.tsx'));

export function KitAskButton({ chat, agent }: { chat: KitChat; agent: AgentChoice | null }) {
  const { t } = useTranslation('f05');
  const [open, setOpen] = useState(false);
  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Trigger asChild>
        <button type="button" className="sh-btn" title={t('aiKit.about')} disabled={!chat.canSend}>
          {t('aiKit.ask')}
        </button>
      </Dialog.Trigger>
      {open && (
        <Suspense>
          <KitAskDialog chat={chat} agent={agent} onSent={() => setOpen(false)} />
        </Suspense>
      )}
    </Dialog.Root>
  );
}
