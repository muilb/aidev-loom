// Mục Slot của thanh trạng thái (F16 R7): `▶ 2/2 chạy · 3 chờ`; tooltip liệt kê session đang chờ + lý do chờ.
// "—" tới khi engine đẩy event `slots` đầu tiên (engine-host đẩy ngay khi kết nối).
import type { SlotsTopicEvent } from '@aidev/contracts';
import { Tooltip } from 'radix-ui';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { QUEUED_TOOLTIP_MAX, queueReasonText, useQueuedSessions } from './queued.ts';

export interface SlotItemProps {
  slots: SlotsTopicEvent | null;
  onClick(): void;
}

export function SlotItem({ slots, onClick }: SlotItemProps) {
  const { t } = useTranslation('f16');
  const [open, setOpen] = useState(false);
  const queuedCount = slots?.queued ?? 0;
  return (
    <li className="statusbar-item">
      <Tooltip.Root open={open} onOpenChange={setOpen}>
        <Tooltip.Trigger asChild>
          <button type="button" className="statusbar-button" onClick={onClick}>
            {slots ? t('statusBar.slots', { running: slots.running, max: slots.maxParallel, queued: slots.queued }) : t('statusBar.slotsUnknown')}
          </button>
        </Tooltip.Trigger>
        <Tooltip.Portal>
          <Tooltip.Content className="shell-tooltip statusbar-tooltip" side="top" sideOffset={6}>
            <p className="statusbar-tooltip-title">{t('statusBar.slotsTitle')}</p>
            {open && queuedCount > 0 ? <QueuedList /> : null}
          </Tooltip.Content>
        </Tooltip.Portal>
      </Tooltip.Root>
    </li>
  );
}

/** Danh sách chờ (chỉ dựng khi tooltip mở và có session chờ → không đọc cây khi không cần). */
function QueuedList() {
  const { t, i18n } = useTranslation('f16');
  const queued = useQueuedSessions(true);
  if (queued === null) return <p>{t('common:status.loading')}</p>;
  if (queued.length === 0) return null;
  const shown = queued.slice(0, QUEUED_TOOLTIP_MAX);
  return (
    <>
      <p className="statusbar-tooltip-title">{t('statusBar.queuedHeading')}</p>
      <ul className="statusbar-queued">
        {shown.map((s) => (
          <li key={s.id}>{t('statusBar.queuedItem', { seq: s.seq, title: s.title, reason: queueReasonText(t, s.queueReason, i18n.language) })}</li>
        ))}
      </ul>
      {queued.length > shown.length ? <p>{t('statusBar.queuedMore', { count: queued.length - shown.length })}</p> : null}
    </>
  );
}
