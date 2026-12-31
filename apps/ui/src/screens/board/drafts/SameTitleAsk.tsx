// Lần tạo dừng vì tiêu đề trùng với thẻ đang có (F17 R45; T-17-88): nêu thẻ trùng rồi để người dùng quyết.
import type { BoardSnapshot } from '@aidev/contracts';
import { useTranslation } from 'react-i18next';
import { visibleName } from '../../sessions/common/visibleText.ts';
import type { SameTitle } from './draft-send-model.ts';

export interface SameTitleAskProps {
  asked: SameTitle;
  board: BoardSnapshot | null | undefined;
  disabled: boolean;
  onCreate(): void;
}

export function SameTitleAsk({ asked, board, disabled, onCreate }: SameTitleAskProps) {
  const { t } = useTranslation('f17');
  const same = board?.cards.filter((c) => asked.cardIds.includes(c.card.id)) ?? [];
  return (
    <div className="bd-draft-ask">
      <p>{asked.title === null ? t('draftSend.skipped', { at: asked.index + 1 }) : t('draftSend.ask', { title: visibleName(asked.title) })}</p>
      <ul>
        {same.map(({ card }) => (
          <li key={card.id}>
            {board?.project.key}-{card.number} {visibleName(card.title)} · {t(`column.${card.state}`)}
          </li>
        ))}
      </ul>
      <p className="sh-hint">{t(asked.title === null ? 'draftSend.skippedHint' : 'draftSend.askHint')}</p>
      {asked.title !== null && (
        <button type="button" className="sh-btn" disabled={disabled} onClick={onCreate}>
          {t('draftSend.createAnyway')}
        </button>
      )}
    </div>
  );
}
