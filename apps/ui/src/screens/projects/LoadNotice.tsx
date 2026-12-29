// Trạng thái đọc dữ liệu của một mục trong tab: đang tải (chưa có dữ liệu), lỗi kèm "Thử lại". Đọc lại lỗi mà còn dữ liệu cũ thì
// vẫn báo, để không coi bản cũ là bản đang chạy; nơi dùng giữ nguyên phần đang hiện, không gỡ phần người dùng đang sửa.
import { useTranslation } from 'react-i18next';
import { toApiError } from '../../engine/transport.ts';

export interface LoadState {
  data: unknown;
  error: unknown;
  isFetching: boolean;
  refetch(): unknown;
}

export function LoadNotice({ queries }: { queries: readonly LoadState[] }) {
  const { t } = useTranslation('f12');
  const failed = queries.filter((q) => !q.isFetching && q.error !== null);
  if (failed.length === 0) return queries.some((q) => q.data === undefined) ? <p role="status">{t('common:status.loading')}</p> : null;
  return (
    <p className="pj-error" role="alert">
      {t('projects.loadError', { code: toApiError(failed[0]?.error).code })}{' '}
      <button
        type="button"
        className="sh-btn"
        onClick={(e) => {
          // Nút biến mất trong lúc đọc lại: giữ focus trong mục (NFR-09).
          e.currentTarget.closest('section')?.focus();
          for (const q of failed) void q.refetch();
        }}
      >
        {t('projects.agent.retry')}
      </button>
    </p>
  );
}
