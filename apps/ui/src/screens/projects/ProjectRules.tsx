// Guard và policy của project, chỉ xem (F12 R11, R17; AC-12-13; T-12-30). Sửa bằng cách commit file `.aidev/`.
// Danh sách guard là bản engine đang dùng (bản nhóm hợp commit cấu hình); file có thay đổi chưa commit → cảnh báo.
// `project.config` không trả nội dung `policy.yaml` → chỉ hiện trạng thái file, nói rõ là app chưa hiện được nội dung.
import type { ProjectConfigOutput } from '@aidev/contracts';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { GUARDS_FILE, POLICY_FILE, fileState } from './security-model.ts';
import { WrongExtension } from './WrongExtension.tsx';

/** Cảnh báo file `.aidev/` có thay đổi chưa commit (AC-12-13); dùng chung với tab Ràng buộc nhóm. */
export function Uncommitted({ files, path }: { files: ProjectConfigOutput['files']; path: string }) {
  const { t } = useTranslation('f12');
  if (fileState(files, path) !== 'uncommitted') return null;
  return (
    <p className="pj-warn" role="note">
      <strong>{t('projects.security.uncommitted')}</strong> {t('projects.security.uncommittedHint', { file: path })}
    </p>
  );
}

function GuardTable({ items }: { items: ProjectConfigOutput['guards']['items'] }) {
  const { t } = useTranslation('f12');
  return (
    <table className="pj-table">
      <thead>
        <tr>
          {(['name', 'tools', 'run', 'timeout', 'source'] as const).map((c) => (
            <th key={c} scope="col">
              {t(`projects.security.guards.col.${c}`)}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {items.map((g) => (
          <tr key={g.name}>
            <th scope="row">{g.name}</th>
            <td>{g.match?.tools?.length ? g.match.tools.join(', ') : t('projects.security.guards.allTools')}</td>
            <td>
              {/* argv: mỗi tham số một phần tử, để thấy đúng ranh giới tham số. */}
              <code className="pj-cmd">{JSON.stringify(g.run)}</code>
            </td>
            <td>{t('projects.security.guards.seconds', { n: g.timeout })}</td>
            <td>{t(`projects.security.guards.source.${g.source}`)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Bảng guard của project và mục sai; dùng chung với Settings › Bảo mật › Guard (T-12-38). */
export function ProjectGuardList({ guards }: { guards: ProjectConfigOutput['guards'] }) {
  const { t } = useTranslation('f12');
  return (
    <>
      {guards.items.length === 0 ? <p>{t('projects.security.guards.empty')}</p> : <GuardTable items={guards.items} />}
      {guards.errors.length > 0 && (
        <div role="alert" className="pj-error">
          <p>{t('projects.security.guards.errors')}</p>
          <ul>
            {guards.errors.map((e, i) => (
              <li key={i}>
                <code>{`${e.file} ${e.path}`.trim()}</code>: {e.message}
              </li>
            ))}
          </ul>
        </div>
      )}
    </>
  );
}

export function ProjectRules({ config: { guards, files } }: { config: ProjectConfigOutput }) {
  const { t } = useTranslation('f12');
  const id = useId();
  return (
    <>
      <section className="sh-card" aria-labelledby={`${id}-guards`}>
        <h3 id={`${id}-guards`}>{t('projects.security.guards.title')}</h3>
        <p className="pj-hint">{t('projects.security.guards.hint', { file: GUARDS_FILE })}</p>
        <Uncommitted files={files} path={GUARDS_FILE} />
        <WrongExtension files={files} path={GUARDS_FILE} />
        <ProjectGuardList guards={guards} />
      </section>
      <section className="sh-card" aria-labelledby={`${id}-policy`}>
        <h3 id={`${id}-policy`}>{t('projects.security.policy.title')}</h3>
        <p>{t(`projects.security.policy.${fileState(files, POLICY_FILE) === 'absent' ? 'absent' : 'present'}`, { file: POLICY_FILE })}</p>
        <Uncommitted files={files} path={POLICY_FILE} />
        <WrongExtension files={files} path={POLICY_FILE} />
        <p className="pj-hint">{t('projects.security.policy.hint')}</p>
      </section>
    </>
  );
}
