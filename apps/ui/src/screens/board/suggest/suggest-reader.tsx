// Bộ đọc khối gợi ý sprint cho hội thoại (F17 R49; T-17-90): chỉ đọc sau tin "Nhờ AI gợi ý", kể cả khi người dùng nhắn tiếp để sửa gợi ý; tin có
// phần kèm loại khác thì thôi.
import { readSuggestion, SUGGEST_FENCE } from '@aidev/contracts';
import { useTranslation } from 'react-i18next';
import { blockReader, findBlocks, type ReplyReader } from '../../sessions/transcript/reply-blocks.ts';
import { SuggestionReply } from './SuggestionReply.tsx';

export const suggestionBlocks = findBlocks(readSuggestion);

function Writing() {
  const { t } = useTranslation('f17');
  return <p className="tr-note">{t('suggest.writing')}</p>;
}

export const suggestReader = (projectId: string): ReplyReader =>
  blockReader({
    fence: SUGGEST_FENCE,
    writing: <Writing />,
    kind: 'sprint-suggestion',
    find: suggestionBlocks,
    view: ({ read, latest }) => <SuggestionReply projectId={projectId} read={read} latest={latest} />,
  });
