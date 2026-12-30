// Tab Repo lớn (F12 R3d, F10 R1d, R9): `sparse` (cảnh báo `extensions.worktreeConfig`), dung lượng worktree / cache dùng
// chung (`project.diskUsage`, đo nền, `DiskUsage.tsx`), worktree tạo gần nhất (event `workspace_created` mới nhất của project qua
// `audit.list`: lúc tạo + `durationMs`), "Dọn worktree" và "Dọn branch trên remote" có xác nhận.
// Dọn worktree: `dryRun: true` liệt kê → xác nhận (nói rõ file bị ignore cũng mất, review #250) → `dryRun: false`.
// Dọn branch: chỉ hiện khi mở (gọi `ls-remote` + `gh`); xoá gửi `expectedShas` = sha đã hiện cho dev (#303).
import { CLEANUP_DEFAULT_DAYS, CLEANUP_LIMITS, WorkspaceCreatedPayloadSchema, type ApiInput, type ApiOutput, type Project } from '@aidev/contracts';
import { useQuery } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useEngine } from '../../engine/EngineProvider.tsx';
import { SaveBar } from '../../components/SaveBar.tsx';
import { toApiError } from '../../engine/transport.ts';
import { useDraft } from '../../shell/drafts.ts';
import { Card, Field } from './Card.tsx';
import { useCleanupFormats } from './cleanup-format.ts';
import { DiskUsageCard } from './DiskUsage.tsx';
import { visibleName } from '../sessions/common/visibleText.ts';
import { useProjectCommand } from './hooks.ts';
import { BranchCleanup } from './RemoteBranchCleanup.tsx';

type WorktreeItem = ApiOutput<'project.cleanupWorktrees'>['items'][number];

function SparseCard({ project }: { project: Project }) {
  const { t } = useTranslation('f12');
  const id = useId();
  const update = useProjectCommand('project.update');
  const draft = useDraft(`projects/${project.id}/large-repo/sparse`, (project.settings.sparse ?? []).join('\n'));
  const text = draft.value;
  // Sửa tiếp thì kết quả lần lưu trước không còn đúng.
  const clearResult = () => {
    if (!update.isPending) update.reset();
  };
  const dirs = text.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  return (
    <Card title={t('projects.largeRepo.sparseTitle')}>
      <form
        className="pj-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (draft.dirty) update.mutateAsync({ projectId: project.id, settings: { sparse: dirs.length > 0 ? dirs : null } }).then(() => draft.saved(text), () => undefined);
        }}
      >
        <Field label={t('projects.largeRepo.sparse')} htmlFor={`${id}-sparse`}>
          <textarea
            id={`${id}-sparse`}
            className="sh-input"
            rows={4}
            value={text}
            aria-describedby={`${id}-format ${id}-hint`}
            onChange={(e) => {
              draft.set(e.target.value);
              clearResult();
            }}
          />
          <p id={`${id}-format`} className="sh-hint">
            {t('projects.largeRepo.sparseFormat')}
          </p>
          <p id={`${id}-hint`} className="sh-hint">
            {t('projects.largeRepo.sparseHint')}
          </p>
          {dirs.length > 0 && (
            <p className="pj-warn" role="note">
              {t('projects.largeRepo.worktreeConfigWarn')}
            </p>
          )}
        </Field>
        <SaveBar
          changes={Number(draft.dirty)}
          saving={update.isPending}
          onUndo={() => {
            draft.reset();
            clearResult();
          }}
        >
          {update.isError ? (
            <span className="pj-error">
              {t('projects.saveError', { code: toApiError(update.error).code })}
            </span>
          ) : update.isSuccess && !draft.dirty ? (
            <span className="sh-hint">
              {t('projects.savedForNew')}
            </span>
          ) : null}
        </SaveBar>
      </form>
    </Card>
  );
}

/**
 * Worktree tạo gần nhất (R3d): event `workspace_created` mới nhất của project (`audit.list` trả `id` giảm dần, lấy 1).
 * Đọc lại mỗi lần mở tab. Không có event → "chưa ghi nhận" (engine không ghi event khi thiếu khoá audit, F13 R4b, nên
 * không khẳng định là chưa tạo worktree nào). Payload sai schema → chỉ hiện lúc tạo.
 */
function LastWorktree({ projectId }: { projectId: string }) {
  const { t } = useTranslation('f12');
  const f = useCleanupFormats();
  const engine = useEngine();
  const input: ApiInput<'audit.list'> = { filter: { projectId, types: ['workspace_created'] }, limit: 1 };
  const q = useQuery({ queryKey: ['audit.list', input], queryFn: () => engine.call('audit.list', input), staleTime: 0 });
  if (q.isPending) return <dd aria-busy="true">{t('projects.largeRepo.loading')}</dd>;
  if (q.isError) {
    const code = toApiError(q.error).code;
    // Engine cũ chưa có `audit.list` → "chưa có", không báo lỗi.
    if (code === 'unsupported') return <dd>{t('projects.largeRepo.notAvailable')}</dd>;
    return <dd className="pj-error">{t('projects.largeRepo.readError', { code })}</dd>;
  }
  const ev = q.data.items[0];
  if (ev === undefined) return <dd>{t('projects.largeRepo.noneRecorded')}</dd>;
  const p = WorkspaceCreatedPayloadSchema.safeParse(ev.payload);
  return <dd>{p.success ? t('projects.largeRepo.lastCreatedValue', { at: f.date(ev.ts), duration: f.duration(p.data.durationMs) }) : f.date(ev.ts)}</dd>;
}

/** Phần engine so lại trước khi gỡ: chỉ gỡ đúng mục người dùng đã xem. */
const seen = ({ sessionId, path, branch, endedAt, unfinished }: WorktreeItem) => ({ sessionId, path, branch, endedAt, ...(unfinished && { unfinished }) });

function WorktreeCleanup({ projectId, days }: { projectId: string; days: number }) {
  const { t } = useTranslation('f12');
  const f = useCleanupFormats();
  const cleanup = useProjectCommand('project.cleanupWorktrees');
  const [preview, setPreview] = useState<{ items: WorktreeItem[]; truncated: boolean } | null>(null);
  const result = cleanup.data && !cleanup.data.dryRun ? cleanup.data : null;
  const outcome = (w: WorktreeItem) => {
    if (w.removed) return t('projects.largeRepo.removed');
    if (w.changed) return t('projects.largeRepo.changed');
    if (!w.foreign) return t('projects.largeRepo.removeFailed', { error: w.error ?? '' });
    return t('projects.largeRepo.kept', { reason: t(`projects.largeRepo.keptReason.${w.foreign.reason}`, { path: visibleName(w.foreign.path ?? '') }) });
  };
  const list = (items: WorktreeItem[], done: boolean) => (
    <ul className="pj-cleanup-list">
      {items.map((w) => (
        <li key={w.sessionId}>
          {w.unfinished && <><span className="sh-badge" data-tone="warn">{t('projects.largeRepo.unfinished')}</span>{' '}</>}
          <code>{w.path}</code> · {w.branch} · {w.sizeBytes === null ? t('projects.largeRepo.notAvailable') : f.size(w.sizeBytes)} ·{' '}
          {t(w.unfinished === 'session_gone' ? 'projects.largeRepo.sessionGone' : 'projects.largeRepo.endedAt', { at: f.date(w.endedAt) })}
          {done && <strong className={w.removed ? undefined : 'pj-error'}> {outcome(w)}</strong>}
        </li>
      ))}
    </ul>
  );
  return (
    <section aria-label={t('projects.largeRepo.worktrees')}>
      <div className="pj-card-head">
        <h4>{t('projects.largeRepo.worktrees')}</h4>
        {preview === null && (
          <button type="button" className="sh-btn" disabled={cleanup.isPending} onClick={() => cleanup.mutate({ projectId, olderThanDays: days, dryRun: true }, { onSuccess: (o) => setPreview(o) })}>
            {t('projects.largeRepo.cleanWorktrees')}
          </button>
        )}
      </div>
      {preview === null ? null : preview.items.length === 0 ? (
        <p role="status">{t('projects.largeRepo.noWorktrees', { days })}</p>
      ) : (
        <div className="pj-confirm" role="group" aria-label={t('projects.largeRepo.confirmWorktrees', { n: preview.items.length })}>
          <p>{t('projects.largeRepo.confirmWorktrees', { n: preview.items.length })}</p>
          <p className="pj-warn">{t('projects.largeRepo.ignoredWarn')}</p>
          {preview.items.some((w) => w.unfinished) && <p className="pj-hint">{t('projects.largeRepo.unfinishedHint')}</p>}
          {list(preview.items, false)}
          {preview.truncated && <p className="pj-hint">{t('projects.largeRepo.truncated')}</p>}
          <button
            type="button"
            className="sh-btn pj-danger"
            disabled={cleanup.isPending}
            onClick={() => cleanup.mutate({ projectId, olderThanDays: days, dryRun: false, expected: preview.items.map(seen) }, { onSuccess: () => setPreview(null) })}
          >
            {t('projects.largeRepo.removeYes')}
          </button>
          <button type="button" className="sh-btn" autoFocus onClick={() => setPreview(null)}>
            {t('projects.cancel')}
          </button>
        </div>
      )}
      {result && (
        <div role="status" aria-label={t('projects.largeRepo.result')}>
          {list(result.items, true)}
        </div>
      )}
      {cleanup.isError && <p className="pj-error">{t('projects.saveError', { code: toApiError(cleanup.error).code })}</p>}
    </section>
  );
}

export function LargeRepoTab({ project }: { project: Project }) {
  const { t } = useTranslation('f12');
  const id = useId();
  const [raw, setRaw] = useState(String(CLEANUP_DEFAULT_DAYS));
  const [branchesOpen, setBranchesOpen] = useState(false);
  const n = Number(raw);
  const days = Number.isInteger(n) && n >= 1 && n <= CLEANUP_LIMITS.maxDays ? n : null;
  return (
    <div className="pj-cards">
      <SparseCard key={project.id} project={project} />
      {/* Tab không gắn lại khi đổi project: `key` bỏ trạng thái "Đo lại" (đang chạy / lỗi) của project trước. */}
      <DiskUsageCard key={`du-${project.id}`} projectId={project.id}>
        <div className="pj-field">
          <dt>{t('projects.largeRepo.lastCreated')}</dt>
          <LastWorktree projectId={project.id} />
        </div>
      </DiskUsageCard>
      <Card title={t('projects.largeRepo.cleanupTitle')}>
        <Field label={t('projects.largeRepo.days')} htmlFor={`${id}-days`}>
          <input
            id={`${id}-days`}
            className="sh-input sh-input-number"
            type="number"
            min={1}
            max={CLEANUP_LIMITS.maxDays}
            value={raw}
            aria-invalid={days === null}
            aria-describedby={days === null ? `${id}-days-err` : undefined}
            onChange={(e) => setRaw(e.target.value)}
          />
          {days === null && (
            <p id={`${id}-days-err`} className="pj-error">
              {t('projects.largeRepo.daysInvalid', { max: CLEANUP_LIMITS.maxDays })}
            </p>
          )}
        </Field>
        {days !== null && (
          <>
            <WorktreeCleanup key={`wt-${project.id}-${days}`} projectId={project.id} days={days} />
            <section aria-label={t('projects.largeRepo.branches')}>
              <div className="pj-card-head">
                <h4>{t('projects.largeRepo.branches')}</h4>
                {!branchesOpen && (
                  <button type="button" className="sh-btn" onClick={() => setBranchesOpen(true)}>
                    {t('projects.largeRepo.cleanBranches')}
                  </button>
                )}
              </div>
              {branchesOpen && <BranchCleanup key={`br-${project.id}-${days}`} projectId={project.id} days={days} />}
            </section>
          </>
        )}
      </Card>
    </div>
  );
}
