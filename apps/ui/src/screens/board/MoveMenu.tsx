// Menu "Chuyển sang" của một thẻ (F17 §5, NFR-09): mọi việc kéo thả làm được đều có ở đây, dùng bằng bàn phím.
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
  me: string | null;
  /** `undefined` = đã ở đầu hoặc cuối cột. */
  steps: { up: string | null | undefined; down: string | null | undefined };
  disabled: boolean;
  onMove(to: MoveTarget): void;
  onReorder(afterId: string | null): void;
}

export function MoveMenu({ card, code, hasOpenSprint, me, steps, disabled, onMove, onReorder }: MoveMenuProps) {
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
          {moveTargets(card, hasOpenSprint, me).map(({ to, result }) => (
            <DropdownMenu.Item key={to} disabled={!result.ok} onSelect={() => onMove(to)}>
              {t(`move.${to}`)}
              {!result.ok && <div className="sh-hint">{gapsText(code, result.gaps)}</div>}
            </DropdownMenu.Item>
          ))}
          {(['up', 'down'] as const).map((step) => {
            const afterId = steps[step];
            return (
              afterId !== undefined && (
                <DropdownMenu.Item key={step} onSelect={() => onReorder(afterId)}>
                  {t(`move.${step}`)}
                </DropdownMenu.Item>
              )
            );
          })}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
