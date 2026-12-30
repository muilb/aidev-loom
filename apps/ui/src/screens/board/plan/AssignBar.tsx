// Đặt người phụ trách và cỡ cho mọi thẻ đang chọn, hoặc bỏ chúng ra (F17 R36; T-17-79). Chọn xong mới bấm, vì phím mũi tên trong ô chọn đổi giá
// trị ngay từng nấc.
import type { BoardSnapshot, CardSize } from '@aidev/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Assignment } from './plan-model.ts';
import { AssigneeSelect, KEEP, SizeSelect, type Keep } from './PlanChoices.tsx';

export interface AssignBarProps {
  /** Số thẻ đang chọn. */
  count: number;
  members: BoardSnapshot['members'];
  onAssign(patch: Assignment): void;
  onRemove(): void;
}

export function AssignBar({ count, members, onAssign, onRemove }: AssignBarProps) {
  const { t } = useTranslation('f17');
  const [assigneeId, setAssignee] = useState<string | null>(KEEP);
  const [size, setSize] = useState<CardSize | Keep | null>(KEEP);
  const patch: Assignment = { ...(assigneeId !== KEEP && { assigneeId }), ...(size !== KEEP && { size }) };
  return (
    <div className="bd-actions" role="group" aria-label={t('plan.bulk')}>
      <AssigneeSelect label={t('field.assigneeId')} keep={t('plan.keepAssignee')} members={members} value={assigneeId} onChange={setAssignee} />
      <SizeSelect label={t('field.size')} keep={t('plan.keepSize')} value={size} onChange={setSize} />
      <button
        type="button"
        className="sh-btn"
        disabled={count === 0 || Object.keys(patch).length === 0}
        onClick={() => {
          onAssign(patch);
          setAssignee(KEEP);
          setSize(KEEP);
        }}
      >
        {t('plan.assign', { count })}
      </button>
      <button type="button" className="sh-btn" disabled={count === 0} onClick={onRemove}>
        {t('plan.remove', { count })}
      </button>
    </div>
  );
}
