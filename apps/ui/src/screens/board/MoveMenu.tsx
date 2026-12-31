// Menu "Chuyển sang" của một thẻ (F17 §5, NFR-09): mọi việc kéo thả làm được đều có ở đây, dùng bằng bàn phím.
import type { Card } from '@aidev/contracts';
import { DropdownMenu } from 'radix-ui';
import { useTranslation } from 'react-i18next';
import { moveTargets, type MoveTarget } from './model.ts';
import { OrderItems, type OrderItemsProps } from './OrderItems.tsx';
import { useGapsText } from './useGapsText.ts';

export interface MoveMenuProps extends OrderItemsProps {
  card: Card;
  /** Số việc, ví dụ `WS-12`. */
  code: string;
  hasOpenSprint: boolean;
  me: string | null;
  disabled: boolean;
  /** Thẻ đang lưu: vẫn mở được để biết vì sao, nhưng chưa chọn được mục nào. */
  locked: boolean;
  onMove(to: MoveTarget): void;
}

export function MoveMenu({ card, code, hasOpenSprint, me, steps, disabled, locked, onMove, onReorder }: MoveMenuProps) {
  const { t } = useTranslation('f17');
  const gapsText = useGapsText();
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <button type="button" className="sh-btn bd-more" aria-label={t('move.menu', { card: code })} disabled={disabled}>
          <span aria-hidden="true">⋯</span>
        </button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content className="bd-menu" align="end">
          <DropdownMenu.Label className="sh-hint">{t(locked ? 'plan.saving' : 'move.title')}</DropdownMenu.Label>
          {moveTargets(card, hasOpenSprint, me).map(({ to, result }) => (
            <DropdownMenu.Item key={to} disabled={locked || !result.ok} onSelect={() => onMove(to)}>
              {t(`move.${to}`)}
              {!result.ok && <div className="sh-hint">{gapsText(code, result.gaps)}</div>}
            </DropdownMenu.Item>
          ))}
          <OrderItems steps={steps} locked={locked} onReorder={onReorder} />
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
