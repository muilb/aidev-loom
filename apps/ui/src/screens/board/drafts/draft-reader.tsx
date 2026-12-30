// Bộ đọc khối thẻ nháp cho hội thoại (F04 R11, F17 R43; T-17-87): chỉ đọc câu trả lời của tin "Soạn thẻ".
import { DRAFT_FENCE, readDraftBlock, splitDraftMessage, type TranscriptEntry } from '@aidev/contracts';
import { useTranslation } from 'react-i18next';
import { replyText, type ReplyReader } from '../../sessions/transcript/reply-blocks.ts';
import { DraftBlockRow, type DraftBlockRowProps } from './DraftBlockRow.tsx';

type Found = DraftBlockRowProps & { after: string };

/** Đọc cả câu trả lời một lần, vì từ hai khối trở lên là sai khuôn dù nằm ở hai mục. Chỉ khối cuối cùng của chat tạo được thẻ (`latest`). */
export function draftBlocks(replies: readonly TranscriptEntry[][]): Found[] {
  const found = replies.flatMap((reply): Found[] => {
    const read = readDraftBlock(reply.map(replyText).join('\n\n'));
    const at = reply.findLast((e) => readDraftBlock(replyText(e)).state !== 'none');
    return read.state === 'none' || !at ? [] : [{ after: at.id, stepRunId: at.stepRunId, turn: at.turn, read, latest: false }];
  });
  return found.map((f, i) => ({ ...f, latest: i === found.length - 1 }));
}

function Writing() {
  const { t } = useTranslation('f03');
  return <p className="tr-note">{t('transcript.draftWriting')}</p>;
}

export const draftReader: ReplyReader = {
  fence: DRAFT_FENCE,
  writing: <Writing />,
  asked: (message) => splitDraftMessage(message)?.kind === 'draft-cards',
  read: (replies) => draftBlocks(replies).map(({ after, ...row }) => ({ after, view: <DraftBlockRow {...row} />, hideFence: row.read.state === 'ready' })),
};
