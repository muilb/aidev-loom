// Màn xem bản nháp mở từ khối trong hội thoại (F04 R12, F05 R12; T-05-45). Hội thoại đưa khối đã đọc và cách gửi tin; phần còn lại ở đây.
import type { WorkflowDraftBlock } from '@aidev/contracts';
import { useMemo } from 'react';
import { draftOf, type DraftRef } from './draft-ref.ts';
import { DraftReview } from './DraftReview.tsx';
import { useOpenDraft } from './useOpenDraft.ts';

export interface WorkflowDraftViewProps {
  projectId: string;
  block: WorkflowDraftBlock;
  from: DraftRef;
  /** Chat đang nhận tin. */
  canSend: boolean;
  /** Gửi tin nhờ AI sửa, mỗi lỗi một dòng; ném lỗi engine khi không gửi được. */
  ask(problems: readonly string[]): Promise<void>;
  onClose(): void;
}

export default function WorkflowDraftView({ projectId, block, from, canSend, ask, onClose }: WorkflowDraftViewProps) {
  const draft = useMemo(() => draftOf(block, from), [block, from]);
  const opened = useOpenDraft(projectId, onClose, from);
  return (
    <DraftReview
      projectId={projectId}
      sessionId={from.sessionId}
      draft={draft}
      canSend={canSend}
      opened={opened}
      // Gửi xong thì về hội thoại để thấy AI trả lời.
      onFix={async (problems) => {
        await ask(problems);
        onClose();
      }}
      onClose={onClose}
    />
  );
}
