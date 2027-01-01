// Tab Bảo mật của project (F12 R11, R15, R16, R17; T-12-30): ghi đè `readScope`, thư mục `readAllow`, cờ
// `allowUnscopedProviders`; guard và policy của project chỉ xem (`ProjectRules`).
// Nới ra (`unrestricted`, bật cờ, hoặc về "theo app" khi app đang không giới hạn) phải qua hộp xác nhận; siết thì lưu ngay.
// Ô chọn luôn theo giá trị engine giữ. Khoá bị nhóm quy định (`project.config`) hiện giá trị đang có hiệu lực và không sửa
// được; engine vẫn tự kiểm lại lúc lưu (`team_restricted`), UI không phải chỗ chặn.
import type { Project, ProjectConfigOutput } from '@aidev/contracts';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toApiError } from '../../engine/transport.ts';
import { useProjectCommand, useProjectConfig } from './hooks.ts';
import { ProjectReadScopeSection } from './ProjectReadScope.tsx';
import { ProjectRules } from './ProjectRules.tsx';
import { ReadAllowSection, type PickFolder } from './ReadAllow.tsx';
import { SecurityConfirm } from './SecurityConfirm.tsx';
import { SaveStatus } from './SecurityParts.tsx';
import { TeamLocked, isTeamLocked } from './TeamLocked.tsx';

const UNSCOPED_RISKS = [1, 2, 3] as const;

/** Cho dùng provider không ép được phạm vi đọc (R16). Bật chỉ áp cho session mới, tắt áp từ lượt kế tiếp (T-06-32, INV-04). */
function UnscopedProviders({ project, config }: { project: Project; config: ProjectConfigOutput }) {
  const { t } = useTranslation('f12');
  const id = useId();
  const update = useProjectCommand('project.update');
  const [asking, setAsking] = useState(false);
  const saved = project.settings.allowUnscopedProviders;
  const locked = isTeamLocked(config.teamConstraints, 'allowUnscopedProviders');
  const save = (allowUnscopedProviders: boolean) => update.mutate({ projectId: project.id, settings: { allowUnscopedProviders } });
  return (
    <fieldset className="sh-card" aria-describedby={`${id}-hint`} disabled={locked || update.isPending}>
      <legend>{t('projects.security.unscoped.title')}</legend>
      <TeamLocked config={config} item="allowUnscopedProviders">
        {saved && t('projects.security.lockedUnscopedIgnored')}
      </TeamLocked>
      <label className="pj-check">
        <input type="checkbox" checked={!locked && saved} onChange={() => (saved ? save(false) : setAsking(true))} /> {t('projects.security.unscoped.label')}
      </label>
      <p id={`${id}-hint`} className="pj-hint">
        {t('projects.security.unscoped.hint')}
      </p>
      <p className="pj-warn" role="note">
        {t('projects.security.unscoped.applies')}
      </p>
      <SaveStatus update={update} />
      <SecurityConfirm
        open={asking}
        onOpenChange={setAsking}
        onConfirm={() => save(true)}
        title={t('projects.security.unscoped.confirm.title')}
        body={t('projects.security.unscoped.confirm.body', { name: project.name })}
        risks={UNSCOPED_RISKS.map((i) => t(`projects.security.unscoped.confirm.risk.${i}`))}
        cancel={t('projects.security.unscoped.confirm.cancel')}
        yes={t('projects.security.unscoped.confirm.yes')}
      />
    </fieldset>
  );
}

export function SecurityTab({ project, pickFolder }: { project: Project; pickFolder: PickFolder }) {
  const { t } = useTranslation('f12');
  const config = useProjectConfig(project.id);
  if (config.isPending) return <p role="status">{t('common:status.loading')}</p>;
  // Không biết nhóm quy định gì → không cho sửa hai khoá nhóm khoá được; `readAllow` không thuộc ràng buộc nhóm.
  if (config.isError) {
    return (
      <div className="pj-cards">
        <p className="pj-error" role="alert">
          {t('projects.security.configError', { code: toApiError(config.error).code })}
        </p>
        <ReadAllowSection project={project} pickFolder={pickFolder} />
      </div>
    );
  }
  return (
    <div className="pj-cards">
      <ProjectReadScopeSection project={project} config={config.data} />
      <ReadAllowSection project={project} pickFolder={pickFolder} />
      <UnscopedProviders project={project} config={config.data} />
      <ProjectRules config={config.data} />
    </div>
  );
}
