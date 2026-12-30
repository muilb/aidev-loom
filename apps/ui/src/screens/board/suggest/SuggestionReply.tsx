// Phần hiện ngay sau câu trả lời có khối gợi ý sprint (F17 R49; T-17-90): gợi ý, hoặc khối sai ở đâu.
import type { SuggestionRead } from '@aidev/contracts';
import { useTranslation } from 'react-i18next';
import { SuggestionCard } from './SuggestionCard.tsx';

export interface SuggestionReplyProps {
  projectId: string;
  read: Exclude<SuggestionRead, { state: 'none' }>;
  /** Khối mới nhất của chat; khối cũ chỉ để xem. */
  latest: boolean;
}

/** Sai ở cả khối, không riêng trường nào. */
const SUGGEST_ROOT = 'aidev-sprint';

export function SuggestionReply({ projectId, read, latest }: SuggestionReplyProps) {
  const { t } = useTranslation('f17');
  if (read.state === 'ready') return <SuggestionCard projectId={projectId} suggestion={read.suggestion} latest={latest} />;
  return (
    <div role="note" className="sh-warn-line">
      <p>{t('suggest.broken.title')}</p>
      <ul>
        {read.problems.map((p) => (
          <li key={p.reason === 'field' ? p.field : p.reason}>{p.reason === 'field' ? t('suggest.broken.field', { field: p.field || SUGGEST_ROOT }) : t(`suggest.broken.${p.reason}`)}</li>
        ))}
      </ul>
    </div>
  );
}
