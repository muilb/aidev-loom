// Tab Tổng quan (F12 R3, R3c, R4, R23 — phần Phase 1): tên, đường dẫn, remote, branch base, fetch, danh tính git,
// trạng thái tin cậy (R2, R2b: `untrusted` / `trusted` / `needs_retrust`; chưa tin cậy → "Xem và tin cậy" mở màn tin cậy,
// AC-12-37); gỡ project khỏi app (không xoá repo / worktree).
import type { Project } from '@aidev/contracts';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toApiError } from '../../engine/transport.ts';
import { intlLocale, isLanguage } from '../../i18n/i18n.ts';
import { useProjectCommand } from './hooks.ts';
import { TrustPanel } from './TrustPanel.tsx';

function EditForm({ project }: { project: Project }) {
  const { t } = useTranslation('f12');
  const id = useId();
  const update = useProjectCommand('project.update');
  const [name, setName] = useState(project.name);
  const [base, setBase] = useState(project.baseBranch ?? '');
  return (
    <form
      className="pj-edit"
      onSubmit={(e) => {
        e.preventDefault();
        update.mutate({ projectId: project.id, ...(name.trim() ? { name: name.trim() } : {}), ...(base.trim() ? { baseBranch: base.trim() } : {}) });
      }}
    >
      <label htmlFor={`${id}-name`}>{t('projects.overview.name')}</label>
      <input id={`${id}-name`} type="text" value={name} maxLength={200} onChange={(e) => setName(e.target.value)} />
      <label htmlFor={`${id}-base`}>{t('projects.overview.baseBranch')}</label>
      <input id={`${id}-base`} type="text" value={base} maxLength={255} onChange={(e) => setBase(e.target.value)} />
      <button type="submit" disabled={update.isPending}>
        {t('projects.save')}
      </button>
      <span className="pj-hint" role="status">
        {update.isError ? t('projects.saveError', { code: toApiError(update.error).code }) : update.isSuccess ? t('projects.savedForNew') : ''}
      </span>
    </form>
  );
}

function TrustRow({ project }: { project: Project }) {
  const { t } = useTranslation('f12');
  const [open, setOpen] = useState(false);
  const state = project.trust.state;
  return (
    <section className="pj-trust-row" aria-label={t('projects.overview.trust')}>
      <p className={state === 'trusted' ? undefined : 'pj-warn'}>
        {t('projects.overview.trustIs')} <strong>{t(`projects.overview.trustState.${state}`)}</strong>{' '}
        {state !== 'trusted' && !open && (
          <button type="button" onClick={() => setOpen(true)}>
            {t('projects.review.open')}
          </button>
        )}
      </p>
      {open && <TrustPanel projectId={project.id} onDone={() => setOpen(false)} secondary={{ label: t('projects.review.close'), onClick: () => setOpen(false) }} />}
    </section>
  );
}

function RemoveProject({ project, onRemoved }: { project: Project; onRemoved(): void }) {
  const { t } = useTranslation('f12');
  const remove = useProjectCommand('project.remove');
  const [confirming, setConfirming] = useState(false);
  if (!confirming)
    return (
      <button type="button" onClick={() => setConfirming(true)}>
        {t('projects.remove.action')}
      </button>
    );
  return (
    <div className="pj-confirm" role="group" aria-label={t('projects.remove.action')}>
      <p>{t('projects.remove.confirm', { name: project.name })}</p>
      <button type="button" className="pj-danger" disabled={remove.isPending} onClick={() => remove.mutate({ projectId: project.id }, { onSuccess: onRemoved })}>
        {t('projects.remove.yes')}
      </button>
      <button type="button" autoFocus onClick={() => setConfirming(false)}>
        {t('projects.cancel')}
      </button>
    </div>
  );
}

export function OverviewTab({ project, onRemoved }: { project: Project; onRemoved(): void }) {
  const { t, i18n } = useTranslation('f12');
  const refetch = useProjectCommand('project.fetch');
  const df = new Intl.DateTimeFormat(intlLocale(isLanguage(i18n.language) ? i18n.language : 'vi'), { dateStyle: 'medium', timeStyle: 'short' });
  return (
    <div className="pj-overview">
      <TrustRow key={`trust-${project.id}`} project={project} />
      <dl className="pj-dl">
        <dt>{t('projects.overview.path')}</dt>
        <dd>
          <code>{project.path}</code>
        </dd>
        <dt>{t('projects.overview.remote')}</dt>
        <dd>{project.remote ?? t('projects.overview.noRemote')}</dd>
        <dt>{t('projects.overview.lastFetch')}</dt>
        <dd>
          {project.lastFetchAt === null ? t('projects.overview.never') : df.format(project.lastFetchAt)}{' '}
          <button type="button" disabled={refetch.isPending} onClick={() => refetch.mutate({ projectId: project.id })}>
            {t('projects.overview.fetch')}
          </button>
          {refetch.isError && <span className="pj-error"> {t('projects.saveError', { code: toApiError(refetch.error).code })}</span>}
        </dd>
        <dt>{t('projects.overview.identity')}</dt>
        <dd>{project.identity ? `${project.identity.name} <${project.identity.email}>` : <span className="pj-error">{t('projects.overview.identityMissing')}</span>}</dd>
      </dl>
      <EditForm key={project.id} project={project} />
      <RemoveProject key={`rm-${project.id}`} project={project} onRemoved={onRemoved} />
    </div>
  );
}
