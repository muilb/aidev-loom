// Nối gợi ý sprint vào hội thoại (F17 R49; T-17-90): câu trả lời có khối gợi ý thì hiện bằng `SuggestionReply`.
import { type ReactNode, useCallback, useMemo } from 'react';
import type { TextRow, TranscriptRow } from '../../sessions/transcript/model.ts';
import { suggestReplies } from './suggest-model.ts';
import { SuggestionReply } from './SuggestionReply.tsx';

/** Hàm giữ nguyên tới khi có khối mới, để chữ dở đang viết không vẽ lại cả hội thoại (AC-03-20). */
export function useSuggestionReplies(rows: readonly TranscriptRow[], projectId: string | null): (row: TextRow) => ReactNode {
  const replies = useMemo(() => (projectId === null ? new Map<string, never>() : suggestReplies(rows)), [rows, projectId]);
  return useCallback(
    ({ key, text }: TextRow) => {
      const reply = replies.get(key);
      return reply && projectId !== null ? <SuggestionReply projectId={projectId} text={text} reply={reply} /> : undefined;
    },
    [replies, projectId],
  );
}
