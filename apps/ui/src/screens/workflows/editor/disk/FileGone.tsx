// File của workflow đang sửa dở không còn đọc được (F05 R10; T-05-31): bị xoá thì Lưu tạo lại; bị sửa hỏng thì engine không cho đè, người
// dùng phải sửa hay xoá file đó trước.
import { useTranslation } from 'react-i18next';
import { useWorkflowCatalog } from '../../useWorkflowCatalog.ts';

export function FileGone({ id, projectId }: { id: string; projectId: string | null }) {
  const { t } = useTranslation('f05');
  const { skipped } = useWorkflowCatalog(projectId);
  const broken = skipped.some((s) => s.source === 'user' && s.file.replace(/^.*\//, '').replace(/\.ya?ml$/i, '').toLowerCase() === id);
  return (
    <p className="sh-warn-line wf-gone" role="alert">
      ⚠ {t(broken ? 'disk.broken' : 'mine.fileGone')}
    </p>
  );
}
