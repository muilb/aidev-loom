// "Dọn branch trên remote" của tab Repo lớn (F12 R3d, F10 R9, T-12-32): chỉ tải khi mở (`ls-remote` + `gh`), dev chọn
// branch → xác nhận → `project.deleteRemoteBranches` gửi `expectedShas` = sha đã hiện (#303); lỗi hiện theo từng branch.
import { CLEANUP_LIMITS, REMOTE_BRANCH_DELETE_ERRORS, type ApiOutput } from '@aidev/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useEngine } from '../../engine/EngineProvider.tsx';
import { toApiError } from '../../engine/transport.ts';
import { useCleanupFormats } from './cleanup-format.ts';
import { useOriginBlocked } from '../../components/useOriginBlocked.ts';

type Shown = { branch: string; sha: string };

/** Kết quả từng branch: mã lỗi đã biết có câu riêng, mã lạ (stderr git) hiện nguyên. */
function DeleteResult({ result }: { result: ApiOutput<'project.deleteRemoteBranches'> }) {
  const { t } = useTranslation('f12');
  const reason = (e: string) => ((REMOTE_BRANCH_DELETE_ERRORS as readonly string[]).includes(e) ? t(`projects.largeRepo.deleteError.${e}`) : e);
  return (
    <ul role="status" aria-label={t('projects.largeRepo.result')} className="pj-cleanup-list">
      {result.deleted.map((b) => (
        <li key={b}>{t('projects.largeRepo.deleted', { branch: b })}</li>
      ))}
      {result.failed.map((x) => (
        <li key={x.branch} className="pj-error">
          {t('projects.largeRepo.deleteFailed', { branch: x.branch, reason: reason(x.error) })}
        </li>
      ))}
    </ul>
  );
}

export function BranchCleanup({ projectId, days }: { projectId: string; days: number }) {
  const { t } = useTranslation('f12');
  const f = useCleanupFormats();
  const engine = useEngine();
  const qc = useQueryClient();
  const originBlocked = useOriginBlocked();
  const input = { projectId, olderThanDays: days };
  const branches = useQuery({ queryKey: ['project.remoteBranches', input], queryFn: () => engine.call('project.remoteBranches', input), refetchOnWindowFocus: false });
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [confirm, setConfirm] = useState<Shown[] | null>(null);
  const del = useMutation({
    mutationFn: (shown: Shown[]) =>
      engine.call('project.deleteRemoteBranches', {
        projectId,
        branches: shown.map((s) => s.branch),
        expectedShas: Object.fromEntries(shown.map((s) => [s.branch, s.sha])),
        olderThanDays: days,
      }),
    onError: (err) => toApiError(err).reason === 'remote_changed' && originBlocked(),
    onSuccess: async () => {
      setConfirm(null);
      setPicked(new Set());
      await qc.invalidateQueries({ queryKey: ['project.remoteBranches'] });
    },
  });
  if (branches.isPending) return <p role="status">{t('common:status.loading')}</p>;
  if (branches.isError) return <p className="pj-error" role="alert">{t('projects.loadError', { code: toApiError(branches.error).code })}</p>;
  const items = branches.data.items;
  // Danh sách tới 500 mục nhưng một lần xoá tối đa 200 (contracts): quá thì engine từ chối cả lệnh → chặn ở đây.
  const tooMany = picked.size > CLEANUP_LIMITS.maxDeleteBranches;
  return (
    <div>
      <p className="pj-hint">{t('projects.largeRepo.branchesHint', { prefix: `aidev/${branches.data.user}/`, days })}</p>
      {items.length === 0 ? (
        <p role="status">{t('projects.largeRepo.noBranches')}</p>
      ) : (
        <fieldset disabled={confirm !== null || del.isPending}>
          <legend>{t('projects.largeRepo.pickBranches')}</legend>
          {items.map((b) => (
            <label key={b.branch} className="pj-check">
              <input
                type="checkbox"
                checked={picked.has(b.branch)}
                onChange={(e) => setPicked((s) => (e.target.checked ? new Set(s).add(b.branch) : new Set([...s].filter((x) => x !== b.branch))))}
              />
              {b.branch} <code>{b.sha.slice(0, 10)}</code> · {t(`projects.largeRepo.pr.${b.pr}`)}
              {b.sessionEndedAt !== null && ` · ${t('projects.largeRepo.endedAt', { at: f.date(b.sessionEndedAt) })}`}
            </label>
          ))}
          {branches.data.truncated && <p className="pj-hint">{t('projects.largeRepo.truncated')}</p>}
          {tooMany && (
            <p className="pj-error" role="alert">
              {t('projects.largeRepo.tooManyBranches', { max: CLEANUP_LIMITS.maxDeleteBranches })}
            </p>
          )}
          <button type="button" className="sh-btn" disabled={picked.size === 0 || tooMany} onClick={() => setConfirm(items.filter((b) => picked.has(b.branch)).map(({ branch, sha }) => ({ branch, sha })))}>
            {t('projects.largeRepo.deletePicked', { n: picked.size })}
          </button>
        </fieldset>
      )}
      {confirm && (
        <div className="pj-confirm" role="group" aria-label={t('projects.largeRepo.confirmBranches', { n: confirm.length })}>
          <p>{t('projects.largeRepo.confirmBranches', { n: confirm.length })}</p>
          <button type="button" className="sh-btn pj-danger" disabled={del.isPending} onClick={() => del.mutate(confirm)}>
            {t('projects.largeRepo.deleteYes')}
          </button>
          <button type="button" className="sh-btn" autoFocus onClick={() => setConfirm(null)}>
            {t('projects.cancel')}
          </button>
        </div>
      )}
      {del.data && <DeleteResult result={del.data} />}
      {del.isError && (
        <p className="pj-error" role="alert">
          {toApiError(del.error).reason === 'remote_changed' ? t('projects.largeRepo.remoteChanged') : t('projects.saveError', { code: toApiError(del.error).code })}
        </p>
      )}
    </div>
  );
}
