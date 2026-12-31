// Chữ sẽ chép của các thẻ nháp đang chọn, theo ngôn ngữ app (F17 R44; T-17-88).
import { useTranslation } from 'react-i18next';
import type { DraftCards } from './draft-send-model.ts';
import { draftsMarkdown } from './drafts-markdown.ts';

export function useDraftsMarkdown(cards: DraftCards): string {
  const { t } = useTranslation('f17');
  return draftsMarkdown(cards.map((c) => c.draft), {
    title: t('draftSend.title'), request: t('field.request'), criteria: t('field.criteria'),
    facts: (d) => `${d.size === null ? t('plan.noSize') : t('card.size', { size: d.size })} · ${t('field.workflow')}: ${d.workflow}`,
  });
}
