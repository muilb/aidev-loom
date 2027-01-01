// Vai trò của project ở Settings › Agent (F12 R6c, AC-12-21 UI; T-12-35), chỉ xem: lỗi `.aidev/roles.yaml` của mọi project
// (`roles.list({}).errors`, ví dụ đổi `base` của vai trò cấp app → session dùng vai trò đó không tạo được) và vai trò của một
// project được chọn (cùng bảng với Projects › tab Agent: nhãn "project" / "ghi đè", cảnh báo "chưa commit"). Sửa ở file trong repo.
import type { RoleConfigError } from '@aidev/contracts';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toApiError } from '../../engine/transport.ts';
import { useProjectRoles, useProjects } from '../projects/hooks.ts';
import { ProjectRoles, RoleErrors } from '../projects/ProjectRoles.tsx';
import { visibleName } from '../sessions/common/visibleText.ts';

function OneProject({ projectId }: { projectId: string }) {
  const { t } = useTranslation('f12');
  const roles = useProjectRoles(projectId);
  if (roles.isPending) return <p role="status">{t('common:status.loading')}</p>;
  if (roles.isError) return <p className="st-error">{t('settings.loadError', { code: toApiError(roles.error).code })}</p>;
  return <ProjectRoles list={roles.data} config={undefined} />;
}

export function ProjectRolesView({ errors }: { errors: readonly RoleConfigError[] }) {
  const { t } = useTranslation('f12');
  const id = useId();
  const projects = useProjects().data?.items ?? [];
  const [projectId, setProjectId] = useState('');
  const nameOf = (pid: string) => visibleName(projects.find((p) => p.project.id === pid)?.project.name ?? pid);
  return (
    <section className="st-group" aria-labelledby={`${id}-title`}>
      <div className="st-head">
        <h3 id={`${id}-title`}>{t('projects.agent.roles.title')}</h3>
        <label htmlFor={`${id}-project`}>{t('agentSettings.custom.viewProject')}</label>{' '}
        <select className="sh-input" id={`${id}-project`} value={projectId} onChange={(e) => setProjectId(e.target.value)}>
          <option value="">{t('agentSettings.custom.pickProject')}</option>
          {projects.map(({ project: p }) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </div>
      <p className="st-hint">{t('projects.agent.roles.hint')}</p>
      {[...new Set(errors.map((e) => e.projectId))].map((pid) => (
        <div key={pid}>
          <h4>{nameOf(pid)}</h4>
          <RoleErrors errors={errors.filter((e) => e.projectId === pid)} />
        </div>
      ))}
      {projectId !== '' && <OneProject projectId={projectId} />}
    </section>
  );
}
