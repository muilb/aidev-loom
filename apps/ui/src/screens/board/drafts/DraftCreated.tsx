// Nhãn "Đã tạo WS-21" ở thẻ nháp đã thành thẻ (F17 R45; T-17-88).
import { useTranslation } from 'react-i18next';
import type { CreatedDraft } from './draft-send-model.ts';
import { useStationBlock } from './useStationBlock.ts';

export function DraftCreated({ projectId, item }: { projectId: string; item: CreatedDraft }) {
  const { t } = useTranslation('f17');
  const { board } = useStationBlock(projectId);
  // Chưa có bảng (vừa ngắt trạm) thì chưa biết mã project, vẫn nói được số thẻ.
  return <span className="bd-draft-created">{board ? t('draftSend.created', { card: `${board.project.key}-${item.number}` }) : t('draftSend.createdNumber', { number: item.number })}</span>;
}
