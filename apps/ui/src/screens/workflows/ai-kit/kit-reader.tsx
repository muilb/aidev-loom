// Bộ đọc danh sách workflow của kit cho hội thoại (F05 R14; T-05-54): chỉ đọc sau tin nhờ AI đọc kit.
import { readKitList, WORKFLOW_KIT_FENCE } from '@aidev/contracts';
import { lazy, Suspense } from 'react';
import { useTranslation } from 'react-i18next';
import { blockReader, findBlocks } from '../../sessions/transcript/reply-blocks.ts';

// Chỉ chat có danh sách mới cần, nên không nằm trong gói của màn chat.
const KitListRow = lazy(() => import('./KitListRow.tsx'));

function Writing() {
  const { t } = useTranslation('f05');
  return <p className="tr-note">{t('aiKit.writing')}</p>;
}

const kitLists = findBlocks(readKitList);

export const kitListReader = blockReader({
  fence: WORKFLOW_KIT_FENCE,
  writing: <Writing />,
  kind: 'workflow-kit',
  find: kitLists,
  view: ({ read, latest, stepRunId, turn }) => (
    <Suspense fallback={<Writing />}>
      <KitListRow read={read} latest={latest} at={{ stepRunId, turn }} />
    </Suspense>
  ),
});
