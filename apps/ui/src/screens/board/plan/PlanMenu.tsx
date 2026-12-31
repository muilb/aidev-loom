// Menu của một thẻ trong kế hoạch (F17 §5, NFR-09; T-17-79): mọi việc kéo thả làm được đều có ở đây, dùng bằng bàn phím.
import { DropdownMenu } from 'radix-ui';
import { useTranslation } from 'react-i18next';
import { OrderItems, type OrderItemsProps } from '../OrderItems.tsx';

export interface PlanMenuProps extends OrderItemsProps {
  code: string;
  /** Thẻ đang đứng cuối kế hoạch. */
  lastId: string | null;
  onRemove(): void;
}

export function PlanMenu({ code, steps, lastId, onReorder, onRemove }: PlanMenuProps) {
  const { t } = useTranslation('f17');
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <button type="button" className="sh-btn bd-more" aria-label={t('plan.menu', { card: code })}>
          <span aria-hidden="true">⋯</span>
        </button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content className="bd-menu" align="end">
          <OrderItems steps={steps} onReorder={onReorder} />
          {steps.up !== undefined && <DropdownMenu.Item onSelect={() => onReorder(null)}>{t('plan.first')}</DropdownMenu.Item>}
          {steps.down !== undefined && <DropdownMenu.Item onSelect={() => onReorder(lastId)}>{t('plan.last')}</DropdownMenu.Item>}
          <DropdownMenu.Item onSelect={onRemove}>{t('plan.removeOne')}</DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
