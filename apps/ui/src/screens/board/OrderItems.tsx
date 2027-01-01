// Hai mục "Lên một chỗ", "Xuống một chỗ" trong menu của một thẻ (NFR-09), dùng ở bảng và ở màn Lập sprint.
import { DropdownMenu } from 'radix-ui';
import { useTranslation } from 'react-i18next';
import type { Steps } from './model.ts';

export interface OrderItemsProps {
  /** `undefined` = đã ở đầu hoặc cuối danh sách. */
  steps: Steps;
  locked?: boolean;
  onReorder(afterId: string | null): void;
}

export function OrderItems({ steps, locked = false, onReorder }: OrderItemsProps) {
  const { t } = useTranslation('f17');
  return (['up', 'down'] as const).map((step) => {
    const afterId = steps[step];
    return (
      afterId !== undefined && (
        <DropdownMenu.Item key={step} disabled={locked} onSelect={() => onReorder(afterId)}>
          {t(`move.${step}`)}
        </DropdownMenu.Item>
      )
    );
  });
}
