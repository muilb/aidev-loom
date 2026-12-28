// Tab Tổng quan (F12 R3, R3c, R4, R23): tên, đường dẫn, remote, branch base, fetch, danh tính git,
// trạng thái tin cậy (R2, R2b: `untrusted` / `trusted` / `needs_retrust`; chưa tin cậy → "Xem và tin cậy" mở màn tin cậy,
// AC-12-37; `needs_retrust` → mở sẵn màn tin cậy, R2b); namespace (R3c); gỡ project khỏi app (không xoá repo / worktree).
import type { Project, TrustState } from '@aidev/contracts';
import { useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toApiError } from '../../engine/transport.ts';
import { intlLocale, isLanguage } from '../../i18n/i18n.ts';
import { useShell } from '../../shell/context.tsx';
import { editField, useDraft, useDraftsIn, useDraftStore } from '../../shell/drafts.ts';
import { useOwnWindowDrafts } from '../../shell/window-bridge.ts';
import { useProjectCommand, useRefreshBadges } from './hooks.ts';
import { NamespaceForm } from './NamespaceForm.tsx';
import { TrustPanel } from './TrustPanel.tsx';

/** Chỉ các ô đã sửa: ô kia đổi ở cửa sổ khác thì Lưu không ghi đè bằng giá trị cũ. */
type OverviewDraft = { name?: string; base?: string };
const NO_EDITS: OverviewDraft = {};

function EditForm({ project }: { project: Project }) {
  const { t } = useTranslation('f12');
  const id = useId();
  const update = useProjectCommand('project.update');
  const edits = useDraft(`projects/${project.id}/overview/main`, NO_EDITS);
  const saved = { name: project.name, base: project.baseBranch ?? '' };
  const { name, base } = { ...saved, ...edits.value };
  const edit = (key: keyof OverviewDraft, value: string) => edits.set((d) => editField(d, key, value, saved[key]));
  return (
    <form
      className="pj-edit"
      onSubmit={(e) => {
        e.preventDefault();
        const input = { projectId: project.id, ...(name.trim() ? { name: name.trim() } : {}), ...(base.trim() ? { baseBranch: base.trim() } : {}) };
        // Lỗi hiện qua `update.isError`; bản nháp giữ nguyên.
        update.mutateAsync(input).then(() => edits.saved(edits.value), () => undefined);
      }}
    >
      <label htmlFor={`${id}-name`}>{t('projects.overview.name')}</label>
      <input id={`${id}-name`} type="text" value={name} maxLength={200} onChange={(e) => edit('name', e.target.value)} />
      <label htmlFor={`${id}-base`}>{t('projects.overview.baseBranch')}</label>
      <input id={`${id}-base`} type="text" value={base} maxLength={255} onChange={(e) => edit('base', e.target.value)} />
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
  const refresh = useRefreshBadges();
  const state = project.trust.state;
  // Cần tin cậy lại → mở sẵn: nút "Mở màn tin cậy" (F02 R7) và badge ⚠ dẫn tới đây, người dùng thấy ngay phần đã đổi.
  const [choice, setChoice] = useState<{ state: TrustState; open: boolean } | null>(null);
  const open = choice?.state === state ? choice.open : state === 'needs_retrust';
  const setOpen = (next: boolean) => setChoice({ state, open: next });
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
      {open && (
        <TrustPanel
          projectId={project.id}
          onDone={() => setChoice(null)}
          onState={(s) => s !== state && refresh()}
          secondary={{ label: t('projects.review.close'), onClick: () => setOpen(false) }}
        />
      )}
    </section>
  );
}

function RemoveProject({ project, onRemoved }: { project: Project; onRemoved(): void }) {
  const { t } = useTranslation('f12');
  const remove = useProjectCommand('project.remove');
  const [confirming, setConfirming] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const drafts = useDraftStore();
  const prefix = `projects/${project.id}`;
  const unsaved = useDraftsIn(prefix) > 0;
  const { windowKind } = useShell();
  const unsavedInWindow = useOwnWindowDrafts(project.id, { enabled: confirming, windowKind });
  const confirm = () =>
    remove.mutateAsync({ projectId: project.id }).then(
      () => {
        drafts.clear(prefix);
        // Đã qua chỗ khác lúc đang gỡ → không kéo người dùng về.
        if (box.current) onRemoved();
      },
      () => undefined,
    );
  if (!confirming)
    return (
      <button type="button" onClick={() => setConfirming(true)}>
        {t('projects.remove.action')}
      </button>
    );
  return (
    <div ref={box} className="pj-confirm" role="group" aria-label={t('projects.remove.action')}>
      <p>{t('projects.remove.confirm', { name: project.name })}</p>
      {unsaved && <p className="pj-warn">{t('projects.remove.unsaved')}</p>}
      {unsavedInWindow && (
        <p className="pj-warn" role="status">
          {t('projects.remove.unsavedInWindow')}
        </p>
      )}
      <button type="button" className="pj-danger" disabled={remove.isPending} onClick={() => void confirm()}>
        {t('projects.remove.yes')}
      </button>
      <button type="button" autoFocus onClick={() => setConfirming(false)}>
        {t('projects.cancel')}
      </button>
    </div>
  );
}

/** Lần fetch cuối + "Fetch lại" (R23). Fetch đọc lại commit cấu hình: lệnh đổi → project thành "cần tin cậy lại" (R2b). */
function FetchRow({ project }: { project: Project }) {
  const { t, i18n } = useTranslation('f12');
  const refetch = useProjectCommand('project.fetch');
  const df = new Intl.DateTimeFormat(intlLocale(isLanguage(i18n.language) ? i18n.language : 'vi'), { dateStyle: 'medium', timeStyle: 'short' });
  const error = refetch.isError ? toApiError(refetch.error) : null;
  const canFetch = project.remote !== null && project.baseBranch !== null;
  const status = () => {
    if (refetch.isPending) return t('projects.overview.fetching');
    if (error) return error.reason === 'fetch_failed' ? t('projects.overview.fetchFailed') : t('projects.saveError', { code: error.code });
    return refetch.isSuccess ? t('projects.overview.fetched') : '';
  };
  return (
    <>
      {project.lastFetchAt === null ? t('projects.overview.never') : df.format(project.lastFetchAt)}{' '}
      <button type="button" disabled={refetch.isPending || !canFetch} onClick={() => refetch.mutate({ projectId: project.id })}>
        {t('projects.overview.fetch')}
      </button>{' '}
      <span role="status" className={error ? 'pj-error' : 'pj-hint'}>
        {status()}
      </span>
      {project.health.fetchStale && <p className="pj-warn">{t('projects.note.fetchStale')}</p>}
    </>
  );
}

export function OverviewTab({ project, onRemoved }: { project: Project; onRemoved(): void }) {
  const { t } = useTranslation('f12');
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
          <FetchRow key={project.id} project={project} />
        </dd>
        <dt>{t('projects.overview.identity')}</dt>
        <dd>{project.identity ? `${project.identity.name} <${project.identity.email}>` : <span className="pj-error">{t('projects.overview.identityMissing')}</span>}</dd>
      </dl>
      <EditForm key={project.id} project={project} />
      <NamespaceForm key={`ns-${project.id}`} project={project} />
      <RemoveProject key={`rm-${project.id}`} project={project} onRemoved={onRemoved} />
    </div>
  );
}
