// Menu "Chuyển sang" của một thẻ (F17 §5, NFR-09): dùng được bằng bàn phím.
import type { Card } from '@aidev/contracts';
import { DropdownMenu } from 'radix-ui';
import { useTranslation } from 'react-i18next';
import { moveTargets, type MoveTarget } from './model.ts';
import { useGapsText } from './useGapsText.ts';

export interface MoveMenuProps {
  card: Card;
  /** Số việc, ví dụ `WS-12`. */
  code: string;
  hasOpenSprint: boolean;
  disabled: boolean;
  onMove(to: MoveTarget): void;
}

export function MoveMenu({ card, code, hasOpenSprint, disabled, onMove }: MoveMenuProps) {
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
          <DropdownMenu.Label className="sh-hint">{t('move.title')}</DropdownMenu.Label>
          {moveTargets(card, hasOpenSprint).map(({ to, result }) => (
            <DropdownMenu.Item key={to} disabled={!result.ok} onSelect={() => onMove(to)}>
              {t(`move.${to}`)}
              {!result.ok && <div className="sh-hint">{gapsText(code, result.gaps)}</div>}
            </DropdownMenu.Item>
          ))}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
