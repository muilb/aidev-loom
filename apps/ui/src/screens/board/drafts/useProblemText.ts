// Khối thẻ nháp sai ở đâu, viết thành câu (F17 R43, AC-17-54).
import { DRAFT_LIMITS, type DraftBlockProblem } from '@aidev/contracts';
import { useTranslation } from 'react-i18next';
import { visibleCode } from '../../sessions/common/visibleText.ts';

const FIELDS = ['title', 'request', 'criteria', 'size', 'sizeReason', 'workflow', 'after', 'from'] as const;

export function useProblemText(): (p: DraftBlockProblem) => string {
  const { t } = useTranslation('f17');
  return (p) => {
    if (p.reason === 'too_many') return t('drafts.problem.too_many', { count: p.count, max: DRAFT_LIMITS.chat });
    if (p.reason !== 'card') return t(`drafts.problem.${p.reason}`);
    if (p.field === '') return t('drafts.problem.card', { card: p.card });
    const known = FIELDS.find((f) => f === p.field);
    // Tên lạ do agent viết ra.
    return known ? t('drafts.problem.field', { card: p.card, field: t(`drafts.field.${known}`) }) : t('drafts.problem.unknown', { card: p.card, field: visibleCode(p.field) });
  };
}
