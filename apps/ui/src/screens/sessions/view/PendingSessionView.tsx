// Khung chính khi session vừa bấm Bắt đầu còn đang tạo (F02 R8): tiêu đề, yêu cầu và việc app đang làm. Tạo xong khung đổi sang
// `SessionView` của session thật; người dùng rời đi trong lúc chờ thì session vẫn được tạo và hiện ở cây.
import { useTranslation } from 'react-i18next';
import { usePendingSession } from '../../../dialogs/new-session/index.ts';
import { ElapsedSince, Spinner } from '../live/parts.tsx';
import './view.css';

export function PendingSessionView({ id }: { id: string }) {
  const { t } = useTranslation('f02');
  const p = usePendingSession(id);
  if (!p) return null;
  return (
    <div className="sv-pending" aria-busy="true">
      <h2>{p.title}</h2>
      <p className="sv-pending-meta">{p.workflowTitle}</p>
      <div className="sv-pending-status">
        <Spinner />
        <p role="status">{t('pending.creating')}</p>
        <ElapsedSince since={p.startedAt} />
      </div>
      {p.projectId !== null && <p>{t('pending.project')}</p>}
      {p.request !== null && p.request !== p.title && <p className="sv-pending-request">{p.request}</p>}
    </div>
  );
}
