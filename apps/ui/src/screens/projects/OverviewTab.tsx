// Tab Tổng quan (F12 R3, R3c, R4, R23), chia thẻ (T-12-56): Git (remote, fetch, danh tính), Cài đặt (tên, branch base,
// namespace, một hàng lưu), gỡ project. Tên, đường dẫn và nhãn tin cậy ở đầu trang (`ProjectDetail`). Trạng thái tin cậy (R2, R2b: `untrusted` / `trusted` / `needs_retrust`; chưa tin cậy → "Xem và tin cậy" mở màn tin cậy,
// AC-12-37; `needs_retrust` → mở sẵn màn tin cậy, R2b); gỡ project khỏi app không xoá repo / worktree.
import type { Project, TrustState } from '@aidev/contracts';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { SaveBar } from '../../components/SaveBar.tsx';
import { toApiError } from '../../engine/transport.ts';
import { intlLocale, isLanguage } from '../../i18n/i18n.ts';
import { editField, useDraft } from '../../shell/drafts.ts';
import { BaseNotice } from './BaseNotice.tsx';
import { OriginNotice } from './OriginNotice.tsx';
import { Card, Field } from './Card.tsx';
import { FetchFailed } from './FetchFailed.tsx';
import { useLocalConfig, useProjectCommand, useRefreshBadges } from './hooks.ts';
import { NamespaceField, namespaceValid } from './NamespaceField.tsx';
import { PrCreationRow } from './PrCreationRow.tsx';
import { RemoveProject } from './RemoveProject.tsx';
import { StationLink } from './StationLink.tsx';
import { TrustPanel } from './TrustPanel.tsx';

/** Chỉ các ô đã sửa: ô kia đổi ở cửa sổ khác thì Lưu không ghi đè bằng giá trị cũ. */
type OverviewDraft = { name?: string; base?: string };
const NO_EDITS: OverviewDraft = {};

/** Tên, branch base và namespace lưu chung một lần; namespace không sửa thì không gửi. */
function useSettingsForm(project: Project) {
  const update = useProjectCommand('project.update');
  const [tried, setTried] = useState(false);
  const edits = useDraft(`projects/${project.id}/overview/main`, NO_EDITS);
  const namespace = useDraft(`projects/${project.id}/overview/namespace`, project.settings.namespace ?? '');
  const saved = { name: project.name, base: project.baseBranch ?? '' };
  const { name, base } = { ...saved, ...edits.value };
  const changes = Object.keys(edits.value).length + Number(namespace.dirty);
  const valid = namespaceValid(namespace.value);
  const error = update.isError ? toApiError(update.error) : null;
  const rejected = error?.fieldErrors?.['settings.namespace'] !== undefined;
  // Sửa tiếp thì kết quả lần lưu trước không còn đúng.
  const clearResult = () => {
    if (!update.isPending) update.reset();
  };
  const edit = (key: keyof OverviewDraft, value: string) => {
    edits.set((d) => editField(d, key, value, saved[key]));
    clearResult();
  };
  const save = () => {
    setTried(true);
    if (!valid || changes === 0) return;
    const input = {
      projectId: project.id,
      ...(name.trim() ? { name: name.trim() } : {}),
      // Gửi branch là đã chọn branch (hết nhắc, T-12-69), nên chỉ gửi khi ô này được sửa.
      ...(edits.value.base !== undefined && base.trim() ? { baseBranch: base.trim() } : {}),
      ...(namespace.dirty ? { settings: { namespace: namespace.value.trim() || null } } : {}),
    };
    // Lỗi hiện qua `update.isError`; bản nháp giữ nguyên.
    update.mutateAsync(input).then(
      () => {
        edits.saved(edits.value);
        namespace.saved(namespace.value);
      },
      () => undefined,
    );
  };
  const undo = () => {
    edits.reset();
    namespace.reset();
    setTried(false);
    clearResult();
  };
  const editNamespace = (next: string) => {
    namespace.set(next);
    clearResult();
  };
  return { name, base, namespace: namespace.value, changes, error, rejected, showNamespaceError: (tried && !valid) || rejected, update, edit, editNamespace, undo, save };
}

function SettingsCard({ project }: { project: Project }) {
  const { t } = useTranslation('f12');
  const id = useId();
  const form = useSettingsForm(project);
  return (
    <Card title={t('projects.overview.settings')}>
      <form
        className="pj-form"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          form.save();
        }}
      >
        <Field label={t('projects.overview.name')} htmlFor={`${id}-name`}>
          <input id={`${id}-name`} className="sh-input" type="text" value={form.name} maxLength={200} onChange={(e) => form.edit('name', e.target.value)} />
        </Field>
        <Field label={t('projects.overview.baseBranch')} htmlFor={`${id}-base`}>
          <input id={`${id}-base`} className="sh-input" type="text" value={form.base} maxLength={255} onChange={(e) => form.edit('base', e.target.value)} />
        </Field>
        <NamespaceField text={form.namespace} showError={form.showNamespaceError} onChange={form.editNamespace} />
        <SaveBar changes={form.changes} saving={form.update.isPending} onUndo={form.undo}>
          {form.error && !form.rejected ? (
            <span className="pj-error">
              {t('projects.saveError', { code: form.error.code })}
            </span>
          ) : form.update.isSuccess && form.changes === 0 ? (
            <span className="sh-hint">
              {t('projects.savedForNew')}
            </span>
          ) : null}
        </SaveBar>
      </form>
    </Card>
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
  if (state === 'trusted') return null;
  const why = (
    <strong className="pj-warn">
      <span aria-hidden="true">{t('projects.warnIcon')}</span> <span>{t(`projects.overview.trustState.${state}`)}</span>
    </strong>
  );
  return (
    <section aria-label={t('projects.overview.trust')}>
      {open ? (
        <>
          <p>{why}</p>
          <TrustPanel
            projectId={project.id}
            onDone={() => setChoice(null)}
            onState={(s) => s !== state && refresh()}
            secondary={{ label: t('projects.review.close'), onClick: () => setOpen(false) }}
          />
        </>
      ) : (
        <div className="sh-card pj-card-head">
          <div>
            {why}
            <p className="sh-hint">{t(`projects.overview.trustHint.${state}`)}</p>
          </div>
          <button type="button" className="sh-btn" onClick={() => setOpen(true)}>
            {t('projects.review.open')}
          </button>
        </div>
      )}
    </section>
  );
}

/** Project không có remote: tự đọc lúc mở, "Đọc lại" lấy cấu hình ở branch base trên máy; lệnh đổi → "cần tin cậy lại", như sau một lần fetch (T-12-63). */
function LocalConfigRow({ project }: { project: Project }) {
  const { t } = useTranslation('f12');
  const read = useLocalConfig(project);
  const status = read.isPending ? t('projects.overview.reading') : read.isError ? t('projects.overview.readFailed', { code: toApiError(read.error).code }) : read.isSuccess ? t('projects.overview.read') : '';
  return (
    <>
      {project.baseBranch === null ? t('projects.overview.fromHead') : t('projects.overview.fromLocal', { branch: project.baseBranch })}{' '}
      <button type="button" className="sh-btn" disabled={read.isPending} onClick={() => read.mutate()}>
        {t('projects.overview.readAgain')}
      </button>{' '}
      <span role="status" className={read.isError ? 'pj-error' : 'pj-hint'}>
        {status}
      </span>
    </>
  );
}

/** Lần fetch cuối + "Fetch lại" (R23). Fetch đọc lại commit cấu hình: lệnh đổi → project thành "cần tin cậy lại" (R2b). */
function FetchRow({ project }: { project: Project }) {
  const { t, i18n } = useTranslation('f12');
  const refetch = useProjectCommand('project.fetch');
  const df = new Intl.DateTimeFormat(intlLocale(isLanguage(i18n.language) ? i18n.language : 'vi'), { dateStyle: 'medium', timeStyle: 'short' });
  const error = refetch.isError ? toApiError(refetch.error) : null;
  const canFetch = project.baseBranch !== null;
  const fetchFailed = error?.reason === 'fetch_failed';
  const status = () => {
    if (refetch.isPending) return t('projects.overview.fetching');
    if (error) return fetchFailed ? '' : t('projects.saveError', { code: error.code });
    return refetch.isSuccess ? t('projects.overview.fetched') : '';
  };
  return (
    <>
      {project.lastFetchAt === null ? t('projects.overview.never') : df.format(project.lastFetchAt)}{' '}
      <button type="button" className="sh-btn" disabled={refetch.isPending || !canFetch} onClick={() => refetch.mutate({ projectId: project.id })}>
        {t('projects.overview.fetch')}
      </button>{' '}
      <span role="status" className={error ? 'pj-error' : 'pj-hint'}>
        {status()}
      </span>
      {error && fetchFailed && <FetchFailed error={error} branch={project.baseBranch ?? ''} />}
      {project.health.fetchStale && <p className="pj-warn">{t('projects.note.fetchStale')}</p>}
    </>
  );
}

export function OverviewTab({ project, onRemoved }: { project: Project; onRemoved(): void }) {
  const { t } = useTranslation('f12');
  return (
    <div className="pj-cards">
      <TrustRow key={`trust-${project.id}`} project={project} />
      {project.suggestedBase !== undefined && <BaseNotice key={`base-${project.id}`} project={project} suggested={project.suggestedBase} />}
      {project.originToConfirm !== undefined && <OriginNotice key={`origin-${project.id}`} project={project} ask={project.originToConfirm} />}
      <Card title={t('projects.overview.git')}>
        <dl className="pj-rows">
          <div className="pj-field">
            <dt>{t('projects.overview.remote')}</dt>
            <dd>{project.remote ?? t('projects.overview.noRemote')}</dd>
          </div>
          <div className="pj-field">
            <dt>{t(project.remote === null ? 'projects.overview.config' : 'projects.overview.lastFetch')}</dt>
            <dd>{project.remote === null ? <LocalConfigRow key={project.id} project={project} /> : <FetchRow key={project.id} project={project} />}</dd>
          </div>
          <div className="pj-field">
            <dt>{t('projects.overview.identity')}</dt>
            <dd>{project.identity ? `${project.identity.name} <${project.identity.email}>` : <span className="pj-error">{t('projects.overview.identityMissing')}</span>}</dd>
          </div>
          <PrCreationRow key={`pr-${project.id}`} project={project} />
        </dl>
      </Card>
      <SettingsCard key={project.id} project={project} />
      <StationLink key={`station-${project.id}`} project={project} />
      <RemoveProject key={`rm-${project.id}`} project={project} onRemoved={onRemoved} />
    </div>
  );
}
