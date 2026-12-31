// Bộ đọc khối gợi ý sprint cho hội thoại (F17 R49; T-17-90): chỉ đọc sau tin "Nhờ AI gợi ý", kể cả khi người dùng nhắn tiếp để sửa gợi ý; tin có
// phần kèm loại khác thì thôi.
import { readSuggestion, splitDraftMessage, SUGGEST_FENCE, type TranscriptEntry } from '@aidev/contracts';
import { useTranslation } from 'react-i18next';
import { replyText, type ReplyReader } from '../../sessions/transcript/reply-blocks.ts';
import { SuggestionReply, type SuggestionReplyProps } from './SuggestionReply.tsx';

type Found = Omit<SuggestionReplyProps, 'projectId'> & { after: string };

/** Đọc cả câu trả lời một lần: hai khối ở hai mục vẫn là sai khuôn. */
export function suggestionBlocks(replies: readonly TranscriptEntry[][]): Found[] {
  const found = replies.flatMap((reply): Found[] => {
    const read = readSuggestion(reply.map(replyText).join('\n\n'));
    const at = reply.findLast((e) => readSuggestion(replyText(e)).state !== 'none');
    return read.state === 'none' || !at ? [] : [{ after: at.id, read, latest: false }];
  });
  return found.map((f, i) => ({ ...f, latest: i === found.length - 1 }));
}

function Writing() {
  const { t } = useTranslation('f17');
  return <p className="tr-note">{t('suggest.writing')}</p>;
}

export const suggestReader = (projectId: string): ReplyReader => ({
  fence: SUGGEST_FENCE,
  writing: <Writing />,
  asked: (message, before) => (splitDraftMessage(message)?.kind ?? (before ? 'sprint-suggestion' : null)) === 'sprint-suggestion',
  read: (replies) =>
    suggestionBlocks(replies).map(({ after, ...row }) => ({ after, view: <SuggestionReply projectId={projectId} {...row} />, hideFence: row.read.state === 'ready' })),
});
