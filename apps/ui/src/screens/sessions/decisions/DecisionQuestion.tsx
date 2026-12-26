// Câu hỏi đã gửi Jev trên thẻ quyết định (F03 R11, khung F14 §5): loại câu hỏi và lời dặn. Chữ từ engine là dữ liệu:
// hiện ký tự vô hình.
import type { DecisionListItem } from '@aidev/contracts';
import { useTranslation } from 'react-i18next';
import { visibleName } from '../common/visibleText.ts';

export function DecisionQuestion({ question }: { question: NonNullable<DecisionListItem['question']> }) {
  const { t } = useTranslation('f03');
  return (
    <p className="dc-question">
      <span className="dc-kind">
        {t('decision.question')} · {t(`f12:jev.test.kind.${question.type}`)}
      </span>{' '}
      <bdi>{visibleName(question.instructions)}</bdi>
    </p>
  );
}
