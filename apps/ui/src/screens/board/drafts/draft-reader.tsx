// Bộ đọc khối thẻ nháp cho hội thoại (F04 R11, F17 R43; T-17-87): chỉ đọc sau tin "Soạn thẻ", kể cả khi người dùng nhắn tiếp bằng
// nút "Gửi" để sửa danh sách; tin có phần kèm loại khác thì thôi.
import { DRAFT_FENCE, readDraftBlock } from '@aidev/contracts';
import { useTranslation } from 'react-i18next';
import { blockReader, findBlocks } from '../../sessions/transcript/reply-blocks.ts';
import { DraftBlockRow } from './DraftBlockRow.tsx';

/** Chỉ khối cuối cùng của chat tạo được thẻ (`latest`). */
export const draftBlocks = findBlocks(readDraftBlock);

function Writing() {
  const { t } = useTranslation('f03');
  return <p className="tr-note">{t('transcript.draftWriting')}</p>;
}

export const draftReader = blockReader({
  fence: DRAFT_FENCE,
  writing: <Writing />,
  kind: 'draft-cards',
  find: draftBlocks,
  view: ({ stepRunId, turn, read, latest }) => <DraftBlockRow stepRunId={stepRunId} turn={turn} read={read} latest={latest} />,
});
