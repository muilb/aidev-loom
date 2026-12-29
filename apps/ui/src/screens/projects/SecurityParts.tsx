// Phần dùng chung của tab Bảo mật và tab Agent: trạng thái lưu (T-12-30). Nhãn "nhóm quy định" ở `TeamLocked.tsx`.
import { useTranslation } from 'react-i18next';
import { toApiError } from '../../engine/transport.ts';
import type { useProjectCommand } from './hooks.ts';

type Update = ReturnType<typeof useProjectCommand<'project.update'>>;

/** Lý do engine từ chối vì ràng buộc nhóm (`project.update`, AC-12-26). */
const TEAM_REASONS = ['team_restricted', 'team_ref_missing', 'team_config_invalid'];

export function SaveStatus({ update }: { update: Update }) {
  const { t } = useTranslation('f12');
  const error = update.isError ? toApiError(update.error) : null;
  return (
    <>
      <p className="pj-hint" role="status">
        {update.isPending ? t('settings.saving') : update.isSuccess ? t('settings.saved') : ''}
      </p>
      {error && (
        <p className="pj-error" role="alert">
          {TEAM_REASONS.includes(error.reason ?? '') ? t(`projects.security.error.${error.reason}`) : t('projects.saveError', { code: error.code })}
        </p>
      )}
    </>
  );
}
