// Ô "Chọn tất cả" ở đầu một danh sách thẻ (F17 R36; T-17-79).
import { useTranslation } from 'react-i18next';
import type { Selection } from './useSelection.ts';

export function SelectAll({ selection, total }: { selection: Selection; total: number }) {
  const { t } = useTranslation('f17');
  return (
    <label className="bd-plan-all">
      <input
        type="checkbox"
        ref={(box) => {
          if (box) box.indeterminate = selection.state === 'some';
        }}
        checked={selection.state === 'all'}
        disabled={total === 0}
        onChange={(e) => selection.setAll(e.target.checked)}
      />{' '}
      {t('plan.selectAll')}
    </label>
  );
}
