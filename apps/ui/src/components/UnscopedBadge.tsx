// Nhãn cảnh báo "provider này không bị giới hạn đọc" (AC-06-18, T-06-50): engine báo bằng `AgentResolution.unscoped`,
// `turn.unscoped`, `SessionDetail.agentUnscoped` khi agent chạy ở phạm vi `worktree` chỉ nhờ `allowUnscopedProviders`.
// Dùng chung cho Settings › Agent, Xem trước, thẻ lượt và header session; UI không tự suy ra, chỉ hiện theo cờ.
import { useTranslation } from 'react-i18next';
import './unscoped.css';

export function UnscopedBadge() {
  const { t } = useTranslation('common');
  return (
    <span className="unscoped-badge" role="note" title={t('unscoped.hint')}>
      <span aria-hidden="true">⚠ </span>
      {t('unscoped.label')}
    </span>
  );
}
