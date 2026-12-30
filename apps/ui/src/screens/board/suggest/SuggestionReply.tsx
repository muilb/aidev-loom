// Một câu trả lời có khối gợi ý sprint (F17 R49; T-17-90): chữ của agent, rồi gợi ý. Khối hỏng thì nói sai ở đâu và giữ nguyên chữ gốc.
import { useTranslation } from 'react-i18next';
import { SafeMarkdown } from '../../sessions/transcript/SafeMarkdown.tsx';
import type { SuggestReply } from './suggest-model.ts';
import { SuggestionCard } from './SuggestionCard.tsx';

export function SuggestionReply({ projectId, text, reply: { read, rest, latest } }: { projectId: string; text: string; reply: SuggestReply }) {
  const { t } = useTranslation('f17');
  if (read.state === 'ready') {
    return (
      <>
        {rest !== undefined && rest !== '' && <SafeMarkdown text={rest} />}
        <SuggestionCard projectId={projectId} suggestion={read.suggestion} latest={latest} />
      </>
    );
  }
  return (
    <>
      <SafeMarkdown text={text} />
      <div role="note" className="sh-warn-line">
        <p>{t('suggest.broken.title')}</p>
        <ul>
          {read.problems.map((p) => (
            <li key={p.reason === 'field' ? p.field : p.reason}>{p.reason === 'field' ? t('suggest.broken.field', { field: p.field || SUGGEST_ROOT }) : t(`suggest.broken.${p.reason}`)}</li>
          ))}
        </ul>
      </div>
    </>
  );
}
/** Sai ở cả khối, không riêng trường nào. */
const SUGGEST_ROOT = 'aidev-sprint';
