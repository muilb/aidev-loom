// Dấu "chưa lưu" cạnh tên danh mục (Settings) hay tên tab (Projects) còn bản nháp có khoá bắt đầu bằng `prefix` (F12 R25).
import { useTranslation } from 'react-i18next';
import { useDraftsIn } from '../shell/drafts.ts';

export function UnsavedMark({ prefix }: { prefix: string }) {
  const { t } = useTranslation('f12');
  if (useDraftsIn(prefix) === 0) return null;
  return (
    <>
      {' '}
      <span className="sh-badge" data-tone="warn">
        {t('settings.unsaved')}
      </span>
    </>
  );
}
