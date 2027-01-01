// Tab Ràng buộc nhóm (F12 R2c, R23; AC-12-26, AC-12-27; T-12-28): `requires` và các mục `restrict` đang áp kèm nguồn, lấy
// nguyên từ `project.config` (bản nhóm hợp commit cấu hình). Chỉ xem: sửa bằng cách đổi `.aidev/project.yaml` trong repo.
import { TEAM_RESTRICT_KEYS, type Project, type ProjectConfigOutput, type TeamConstraints } from '@aidev/contracts';
import { useTranslation } from 'react-i18next';
import { toApiError } from '../../engine/transport.ts';
import { useProjectConfig } from './hooks.ts';
import { Uncommitted } from './ProjectRules.tsx';
import { PROJECT_FILE } from './security-model.ts';
import { WrongExtension } from './WrongExtension.tsx';

type Item = keyof TeamConstraints['source'];

function ConstraintRow({ item, team }: { item: Item; team: TeamConstraints }) {
  const { t } = useTranslation('f12');
  const { requires, restrict } = team;
  const value = () => {
    if (item === 'requires') return t('projects.team.value.requires', { range: requires?.range ?? '' });
    if (item !== 'providers') return t(`projects.team.value.${item}`);
    // Hai bản khai hai danh sách không giao nhau → không provider nào được dùng.
    return restrict.providers?.length ? t('projects.team.value.providers', { list: restrict.providers.join(', ') }) : t('projects.team.value.noProvider');
  };
  return (
    <tr>
      <th scope="row">{t(`projects.team.item.${item}`)}</th>
      <td>
        {value()}
        {item === 'requires' && requires?.satisfied === false && <p className="pj-error">{t('projects.team.unmet')}</p>}
      </td>
      <td>{t(`projects.team.source.${team.source[item] ?? 'both'}`)}</td>
    </tr>
  );
}

function Constraints({ project, config }: { project: Project; config: ProjectConfigOutput }) {
  const { t } = useTranslation('f12');
  const team = config.teamConstraints;
  const items: Item[] = [...(team.requires ? (['requires'] as const) : []), ...TEAM_RESTRICT_KEYS.filter((k) => team.restrict[k] !== undefined)];
  // Có remote mà không có commit bản nhóm → chưa biết nhóm quy định gì, không kết luận là "không có ràng buộc".
  const teamUnknown = project.remote !== null && team.teamConfigSha === null;
  return (
    <>
      <p>
        {t('projects.team.commit')}{' '}
        {team.teamConfigSha === null ? t(teamUnknown ? 'projects.team.commitUnknown' : 'projects.team.noRemote') : <code title={team.teamConfigSha}>{team.teamConfigSha.slice(0, 12)}</code>}
      </p>
      {teamUnknown && (
        <p className="pj-warn" role="note">
          {t('projects.team.unknownHint')}
        </p>
      )}
      <Uncommitted files={config.files} path={PROJECT_FILE} />
      <WrongExtension files={config.files} path={PROJECT_FILE} />
      {items.length === 0 ? (
        !teamUnknown && <p>{t('projects.team.empty')}</p>
      ) : (
        <table className="pj-table">
          <thead>
            <tr>
              {(['item', 'value', 'source'] as const).map((c) => (
                <th key={c} scope="col">
                  {t(`projects.team.col.${c}`)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {items.map((item) => (
              <ConstraintRow key={item} item={item} team={team} />
            ))}
          </tbody>
        </table>
      )}
      <p className="pj-hint">{t('projects.team.invalidHint', { file: PROJECT_FILE })}</p>
    </>
  );
}

export function TeamTab({ project }: { project: Project }) {
  const { t } = useTranslation('f12');
  const config = useProjectConfig(project.id);
  return (
    <div>
      <p className="pj-hint">{t('projects.team.intro', { file: PROJECT_FILE })}</p>
      {config.isPending ? (
        <p role="status">{t('common:status.loading')}</p>
      ) : config.isError ? (
        <p className="pj-error" role="alert">
          {t('projects.team.loadError', { code: toApiError(config.error).code })}
        </p>
      ) : (
        <Constraints project={project} config={config.data} />
      )}
    </div>
  );
}
