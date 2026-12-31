// Màn xem bản nháp mở từ khối trong hội thoại (F04 R12, F05 R12; T-05-45). Hội thoại đưa khối đã đọc và cách gửi tin; phần còn lại ở đây.
import type { WorkflowDraftBlock } from '@aidev/contracts';
import { useMemo } from 'react';
import { DraftReview } from './DraftReview.tsx';
import type { AiDraft } from './useDraftReview.ts';
import { useOpenDraft } from './useOpenDraft.ts';

export interface WorkflowDraftViewProps {
  projectId: string;
  block: WorkflowDraftBlock;
  /** Chat đang nhận tin. */
  canSend: boolean;
  /** Gửi tin nhờ AI sửa, mỗi lỗi một dòng; ném lỗi engine khi không gửi được. */
  ask(problems: readonly string[]): Promise<void>;
  onClose(): void;
}

/** Khuôn khối cắt khoảng trắng hai đầu; file lưu ra vẫn phải hết dòng ở cuối. */
const draftOf = ({ yaml, prompts, why, missing }: WorkflowDraftBlock): AiDraft => ({ yaml: `${yaml.trimEnd()}\n`, prompts, missing, reasons: new Map(why.map((w) => [w.step, w.reason])) });

export default function WorkflowDraftView({ projectId, block, canSend, ask, onClose }: WorkflowDraftViewProps) {
  const draft = useMemo(() => draftOf(block), [block]);
  const opened = useOpenDraft(projectId, onClose);
  return (
    <DraftReview
      projectId={projectId}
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
