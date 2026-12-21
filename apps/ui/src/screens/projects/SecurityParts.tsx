// Phần dùng chung của tab Bảo mật: nhãn "nhóm quy định" và trạng thái lưu (T-12-30).
import type { TeamConstraints } from '@aidev/contracts';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { toApiError } from '../../engine/transport.ts';
import type { useProjectCommand } from './hooks.ts';

type TeamSource = TeamConstraints['source']['minReadScope'];
type Update = ReturnType<typeof useProjectCommand<'project.update'>>;

/** Lý do engine từ chối vì ràng buộc nhóm (`project.update`, AC-12-26). */
const TEAM_REASONS = ['team_restricted', 'team_ref_missing', 'team_config_invalid'];

/** Nhãn "nhóm quy định" kèm nơi khai ràng buộc. */
export function TeamLocked({ source, children }: { source: TeamSource; children?: ReactNode }) {
  const { t } = useTranslation('f12');
  return (
    <p className="pj-warn" role="note">
      <strong>{t('projects.security.locked')}</strong> {t(`projects.security.lockedFrom.${source ?? 'both'}`)} {children}
    </p>
  );
}

export function SaveStatus({ update }: { update: Update }) {
  const { t } = useTranslation('f12');
  const error = update.isError ? toApiError(update.error) : null;
  return (
    <>
      <p className="pj-hint" role="status">
        {update.isPending ? t('common:status.loading') : update.isSuccess ? t('settings.saved') : ''}
      </p>
      {error && (
        <p className="pj-error" role="alert">
          {TEAM_REASONS.includes(error.reason ?? '') ? t(`projects.security.error.${error.reason}`) : t('projects.saveError', { code: error.code })}
        </p>
      )}
    </>
  );
}
