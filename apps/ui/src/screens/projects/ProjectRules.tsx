// Guard và policy của project, chỉ xem (F12 R11, R17; AC-12-13; T-12-30). Sửa bằng cách commit file `.aidev/`.
// Danh sách guard là bản engine đang dùng (bản nhóm hợp commit cấu hình); file có thay đổi chưa commit → cảnh báo.
// `project.config` không trả nội dung `policy.yaml` → chỉ hiện trạng thái file, nói rõ là app chưa hiện được nội dung.
import { CONFIG_FILES, type ProjectConfigOutput } from '@aidev/contracts';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { configFileView } from './config-file-model.ts';
import { ConfigFileNotes } from './ConfigFileNotes.tsx';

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

export function ProjectRules({ config }: { config: ProjectConfigOutput }) {
  const { t } = useTranslation('f12');
  const id = useId();
  const policy = configFileView(config, CONFIG_FILES.policy);
  return (
    <>
      <section className="sh-card" aria-labelledby={`${id}-guards`}>
        <h3 id={`${id}-guards`}>{t('projects.security.guards.title')}</h3>
        <p className="pj-hint">{t('projects.security.guards.hint', { file: configFileView(config, CONFIG_FILES.guards).path })}</p>
        <ConfigFileNotes config={config} file={CONFIG_FILES.guards} />
        <ProjectGuardList guards={config.guards} />
      </section>
      <section className="sh-card" aria-labelledby={`${id}-policy`}>
        <h3 id={`${id}-policy`}>{t('projects.security.policy.title')}</h3>
        <p>{t(`projects.security.policy.${policy.present ? 'present' : 'absent'}`, { file: policy.path })}</p>
        <ConfigFileNotes config={config} file={CONFIG_FILES.policy} />
        <p className="pj-hint">{t('projects.security.policy.hint')}</p>
      </section>
    </>
  );
}
