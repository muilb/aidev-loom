// Vai trò của project (F12 R6c; T-12-29), chỉ xem: đọc từ `.aidev/roles.yaml` ở commit cấu hình qua `roles.list({projectId})`. Nhãn
// "project"; trùng id với vai trò cấp app → thêm nhãn "ghi đè". File có thay đổi chưa commit → cảnh báo. Mục sai hiện kèm lý do.
// Nhãn và mô tả do người trong nhóm viết → hiện ký tự vô hình thành dạng thấy được.
import { roleLabelText, type ProjectConfigOutput, type RoleConfigError, type RoleListItem, type RolesListOutput } from '@aidev/contracts';
import { useTranslation } from 'react-i18next';
import { visibleName } from '../sessions/common/visibleText.ts';
import { Uncommitted } from './ProjectRules.tsx';
import { ROLES_FILE } from './roles-model.ts';
import { fileState } from './security-model.ts';
import { WrongExtension } from './WrongExtension.tsx';

function RoleRow({ role }: { role: RoleListItem }) {
  const { t, i18n } = useTranslation('f12');
  return (
    <tr>
      <th scope="row">
        {visibleName(role.label === null ? role.id : roleLabelText(role.label, i18n.language))} <code>{role.id}</code>
        <span className="pj-tags">
          <span className="pj-tag">{t('projects.agent.roles.tag.project')}</span>
          {role.overridesApp && <span className="pj-tag">{t('projects.agent.roles.tag.overrides')}</span>}
        </span>
        {role.description && <p className="pj-hint">{visibleName(role.description)}</p>}
        {role.instructions && (
          <p className="pj-hint">
            {t('projects.agent.roles.instructions')} <code>{visibleName(`.aidev/${role.instructions}`)}</code>
          </p>
        )}
      </th>
      <td>{t(`agentSettings.role.${role.base}`)}</td>
      <td>
        {role.chain === null
          ? t('projects.agent.roles.baseChain')
          : role.chain.map((r, i) => (
              <span key={i} className="pj-line-block">
                {r.provider} / {visibleName(r.model)}
              </span>
            ))}
      </td>
    </tr>
  );
}

export function RoleErrors({ errors }: { errors: readonly RoleConfigError[] }) {
  const { t } = useTranslation('f12');
  return (
    <div role="alert" className="pj-error">
      <p>{t('projects.agent.roles.errors')}</p>
      <ul>
        {errors.map((e, i) => (
          <li key={i}>
            <code>{visibleName(`${e.file} ${e.path}`.trim())}</code>: {e.reason === 'invalid' ? visibleName(e.message) : t(`projects.agent.roles.error.${e.reason}`)}
          </li>
        ))}
      </ul>
    </div>
  );
}

export function ProjectRoles({ list, files }: { list: RolesListOutput; files: ProjectConfigOutput['files'] | undefined }) {
  const { t } = useTranslation('f12');
  const items = list.items.filter((i) => i.source === 'project');
  // `roles.list` chỉ gắn cờ trên vai trò đã có; file mới tạo chưa commit thì chỉ `project.config` biết.
  const uncommitted = items.some((i) => i.uncommitted) || fileState(files ?? [], ROLES_FILE) === 'uncommitted';
  return (
    <>
      <Uncommitted files={uncommitted ? [{ path: ROLES_FILE, uncommitted }] : []} path={ROLES_FILE} />
      <WrongExtension files={files} path={ROLES_FILE} />
      {items.length === 0 ? (
        <p>{t('projects.agent.roles.empty')}</p>
      ) : (
        <table className="pj-table pj-roles">
          <thead>
            <tr>
              {(['role', 'base', 'chain'] as const).map((c) => (
                <th key={c} scope="col">
                  {t(`projects.agent.roles.col.${c}`)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {items.map((r) => (
              <RoleRow key={r.id} role={r} />
            ))}
          </tbody>
        </table>
      )}
      {list.errors.length > 0 && <RoleErrors errors={list.errors} />}
    </>
  );
}
