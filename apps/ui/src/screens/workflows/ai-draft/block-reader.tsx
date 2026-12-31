// Bộ đọc khối workflow nháp cho hội thoại (F04 R12; T-05-45): chỉ đọc sau tin "Soạn workflow", kể cả khi người dùng nhắn tiếp bằng nút "Gửi".
import { readWorkflowBlock, WORKFLOW_FENCE } from '@aidev/contracts';
import { useTranslation } from 'react-i18next';
import { blockReader, findBlocks } from '../../sessions/transcript/reply-blocks.ts';
import { WorkflowBlockRow } from './WorkflowBlockRow.tsx';

function Writing() {
  const { t } = useTranslation('f05');
  return <p className="tr-note">{t('aiBlock.writing')}</p>;
}

/** Chỉ khối cuối cùng của chat mở được (`latest`). */
const workflowBlocks = findBlocks(readWorkflowBlock);

export const workflowBlockReader = blockReader({
  fence: WORKFLOW_FENCE,
  writing: <Writing />,
  kind: 'workflow-draft',
  find: workflowBlocks,
  view: ({ read, latest, stepRunId, turn }) => <WorkflowBlockRow read={read} latest={latest} at={{ stepRunId, turn }} />,
});
