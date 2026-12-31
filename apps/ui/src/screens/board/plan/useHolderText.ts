// "Cỡ M · phụ trách: Bình" (F17 §5): người và cỡ của một thẻ, ở các câu hỏi của màn Lập sprint.
import type { BoardSnapshot } from '@aidev/contracts';
import { useTranslation } from 'react-i18next';
import { visibleName } from '../../sessions/common/visibleText.ts';
import type { Holder } from './plan-send-model.ts';

export function useHolderText(members: BoardSnapshot['members']): (holder: Holder) => string {
  const { t } = useTranslation('f17');
  return ({ assigneeId, size }) => {
    const name = visibleName(members.find((m) => m.id === assigneeId)?.name ?? t('log.formerMember'));
    return `${size === null ? t('plan.noSize') : t('card.size', { size })} · ${assigneeId === null ? t('card.noAssignee') : t('card.assignee', { name })}`;
  };
}
