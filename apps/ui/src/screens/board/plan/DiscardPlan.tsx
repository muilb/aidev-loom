// Nút bỏ bản nháp của kế hoạch, có hỏi lại (F17 R37; T-17-79). Không đổi gì trên bảng.
import type { ApiError } from '@aidev/contracts';
import { AlertDialog } from 'radix-ui';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { DialogFrame } from '../../../components/DialogFrame.tsx';

/** `halfSent`: số thẻ đã có người và cỡ mới mà chưa đi (R41); bỏ cả kế hoạch thì không hỏi trả lại từng thẻ được nữa. */
export function DiscardPlan({ disabled, halfSent, onDiscard }: { disabled: boolean; halfSent: number; onDiscard(): Promise<ApiError | null> }) {
  const { t } = useTranslation('f17');
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const discard = async () => {
    setPending(true);
    const failed = await onDiscard();
    setPending(false);
    setError(failed);
    if (!failed) setOpen(false);
  };
  const text = error && (error.reason === 'plan_changed' ? t('plan.discardChanged') : error.reason === 'plan_sending' ? t('plan.sending') : t('refused.other', { code: error.reason ?? error.code }));
  return (
    <AlertDialog.Root open={open} onOpenChange={(on) => (setError(null), setOpen(on))}>
      <AlertDialog.Trigger asChild>
        <button type="button" className="sh-btn" disabled={disabled}>
          {t('plan.discard')}
        </button>
      </AlertDialog.Trigger>
      <DialogFrame
        confirm
        danger
        stayOpen
        title={t('plan.discardTitle')}
        description={halfSent > 0 ? `${t('plan.discardText')} ${t('restore.discard', { count: halfSent })}` : t('plan.discardText')}
        cancel={t('cancelCard.keep')}
        submit={t('plan.discardSubmit')}
        blocked={pending}
        error={text ?? undefined}
        onSubmit={() => void discard()}
        // Bỏ xong thì nút đã mở hộp bị tắt, không nhận focus được.
        onReturnFocus={() => document.querySelector<HTMLElement>('#bd-plan-title')?.focus()}
      />
    </AlertDialog.Root>
  );
}
