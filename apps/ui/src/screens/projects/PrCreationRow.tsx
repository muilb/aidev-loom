// Dòng "Tạo PR" ở tab Tổng quan (F10 §5, F12 R23; T-10-30): loại host đang áp và cách app sẽ thử trước. Chỉ xem, đổi trong
// `.aidev/project.yaml`. Lệnh do repo đặt: hiện đủ, ký tự vô hình thành `⟨U+XXXX⟩` như màn tin cậy (INV-21).
import type { Project, ProjectConfigOutput } from '@aidev/contracts';
import { useTranslation } from 'react-i18next';
import { visibleCommand } from '../../components/visibleText.ts';
import { toApiError } from '../../engine/transport.ts';
import { useProjectConfig } from './hooks.ts';

function PrMethod({ pr }: { pr: NonNullable<ProjectConfigOutput['pr']> }) {
  const { t } = useTranslation('f12');
  return (
    <>
      {pr.resolvedHost !== null && `${t(`projects.overview.pr.host.${pr.resolvedHost}`)} · `}
      {t(`projects.overview.pr.method.${pr.method}`)}
      {pr.host === 'auto' && <p className="pj-hint">{t('projects.overview.pr.guessed')}</p>}
      {pr.create && <code className="pj-cmd">{visibleCommand(JSON.stringify(pr.create))}</code>}
      {pr.env?.map(({ name, present }) => (
        <p key={name} className={present ? 'pj-hint' : 'pj-warn'}>
          <code>{visibleCommand(name)}</code> {t(`projects.overview.pr.env.${present ? 'present' : 'missing'}`)}
        </p>
      ))}
      {pr.method !== 'link' && <p className="pj-hint">{t(`projects.overview.pr.fallback.${pr.method}`)}</p>}
      {pr.env && <p className="pj-hint">{t('projects.overview.pr.fallback.env')}</p>}
    </>
  );
}

/** Không có remote thì app không push nên không có dòng này. */
export function PrCreationRow({ project }: { project: Project }) {
  const { t } = useTranslation('f12');
  const config = useProjectConfig(project.id);
  if (project.remote === null) return null;
  const pr = config.data?.pr;
  return (
    <div className="pj-field">
      <dt>{t('projects.overview.pr.label')}</dt>
      <dd>
        {pr ? (
          <PrMethod pr={pr} />
        ) : config.isPending ? (
          <span className="pj-hint">{t('projects.overview.reading')}</span>
        ) : (
          <span className="pj-error">{config.isError ? t('projects.overview.readFailed', { code: toApiError(config.error).code }) : t('projects.overview.pr.unreadable')}</span>
        )}
      </dd>
    </div>
  );
}
