// Tab Checks của project (F12 R3, R23; F08 R1b, R7; T-12-31): check khai trong `.aidev/checks.yaml` ở commit cấu hình
// (`project.checks`, đọc lại mỗi lần mở tab), file thiếu / sai / major lạ kèm câu lý do (T-08-13), `shared_cache` và
// `cache_dirs`, nút Self-test chạy mọi check (hoặc một check) trên HEAD của repo trong worktree tạm (`project.selfTestChecks`).
// Chỉ xem: muốn đổi check thì sửa file trong repo (app không ghi vào repo). Engine chưa có Self-test (T-08-09) → báo "chưa
// có ở bản này", không báo lỗi; lệnh ở HEAD chưa tin cậy (`trust_required`) → chỉ tới tab Tổng quan để tin cậy lại.
import type { ApiOutput, CheckDef, CheckRunResult, Project } from '@aidev/contracts';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { useEngine } from '../../engine/EngineProvider.tsx';
import { toApiError } from '../../engine/transport.ts';
import { CheckRow } from '../sessions/checks/ChecksTab.tsx';
import { visibleCode, visibleName } from '../sessions/common/visibleText.ts';
import type { ProjectTab } from './model.ts';

const CHECKS_FILE = '.aidev/checks.yaml';
const short = (sha: string) => sha.slice(0, 7);

/** Kết quả Self-test hiện bằng dòng kết quả của tab Kiểm tra (F03 R6): không có đuôi output, chỉ đường dẫn file log. */
const asView = ({ outputPath: _path, ...r }: CheckRunResult) => ({ ...r, outputTail: null, outputTruncated: false });

function CheckTable({ checks }: { checks: readonly CheckDef[] }) {
  const { t } = useTranslation('f12');
  return (
    <table className="pj-table">
      <caption className="visually-hidden">{t('projects.checks.tableCaption', { count: checks.length })}</caption>
      <thead>
        <tr>
          <th scope="col">{t('projects.checks.col.name')}</th>
          <th scope="col">{t('projects.checks.col.command')}</th>
          <th scope="col">{t('projects.checks.col.options')}</th>
        </tr>
      </thead>
      <tbody>
        {checks.map((c) => (
          <tr key={c.name}>
            <th scope="row">
              <code>{c.name}</code>
            </th>
            <td>
              {c.setup !== undefined && (
                <div>
                  {t('projects.checks.setup')} <code>{visibleCode(c.setup)}</code>
                </div>
              )}
              <div>
                {c.setup !== undefined && `${t('projects.checks.run')} `}
                <code>{visibleCode(c.run)}</code>
              </div>
            </td>
            <td>
              <ul className="pj-ck-list">
                <li>{t('projects.checks.timeout', { sec: c.timeoutSec })}</li>
                {c.continueOnFail && <li>{t('projects.checks.continueOnFail')}</li>}
                {c.retryOnFlaky > 0 && <li>{t('projects.checks.retryOnFlaky', { count: c.retryOnFlaky })}</li>}
                {c.exclusive !== undefined && <li>{t('projects.checks.exclusive', { group: c.exclusive })}</li>}
              </ul>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Caches({ data }: { data: ApiOutput<'project.checks'> }) {
  const { t } = useTranslation('f12');
  const shared = Object.entries(data.sharedCache);
  return (
    <>
      <h3>{t('projects.checks.sharedCache')}</h3>
      {shared.length === 0 ? (
        <p>{t('projects.checks.noSharedCache')}</p>
      ) : (
        <>
          <p className="pj-hint">{t('projects.checks.sharedCacheHint')}</p>
          <ul className="pj-ck-list" aria-label={t('projects.checks.sharedCache')}>
            {shared.map(([env, dir]) => (
              <li key={env}>
                <code>{env}</code> → <code>{t('projects.checks.cachePath', { dir })}</code>
              </li>
            ))}
          </ul>
        </>
      )}
      <h3>{t('projects.checks.cacheDirs')}</h3>
      {data.cacheDirs.length === 0 ? (
        <p>{t('projects.checks.noCacheDirs')}</p>
      ) : (
        <>
          <p className="pj-hint">{t('projects.checks.cacheDirsHint')}</p>
          <ul className="pj-ck-list" aria-label={t('projects.checks.cacheDirs')}>
            {data.cacheDirs.map((d) => (
              <li key={d}>
                <code>
                  <bdi>{visibleName(d)}</bdi>
                </code>
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}

function SelfTest({ project, checks, configSha, onTabChange }: { project: Project; checks: readonly CheckDef[]; configSha: string | null; onTabChange(tab: ProjectTab): void }) {
  const { t } = useTranslation('f12');
  const engine = useEngine();
  const status = useRef<HTMLDivElement>(null);
  const run = useMutation({
    mutationFn: (names: string[] | undefined) =>
      engine.call('project.selfTestChecks', { projectId: project.id, ...(names === undefined ? {} : { checks: names }) }),
  });
  const start = (names?: string[]) => {
    // Nút vừa bấm bị khoá trong lúc chạy: đưa focus về vùng kết quả để người dùng bàn phím không mất chỗ.
    status.current?.focus();
    run.mutate(names);
  };
  const err = run.isError ? toApiError(run.error) : null;
  return (
    <>
      <h3>{t('projects.checks.selfTest')}</h3>
      <p className="pj-hint">{t('projects.checks.selfTestHint', { file: CHECKS_FILE })}</p>
      <div className="pj-ck-actions">
        <button type="button" className="pj-primary" disabled={run.isPending} onClick={() => start()}>
          {t('projects.checks.selfTestAll')}
        </button>
        {checks.length > 1 && (
          <span className="pj-ck-actions" role="group" aria-label={t('projects.checks.selfTestOne')}>
            {checks.map((c) => (
              <button key={c.name} type="button" disabled={run.isPending} onClick={() => start([c.name])}>
                {t('projects.checks.runOne', { name: c.name })}
              </button>
            ))}
          </span>
        )}
      </div>
      <div ref={status} tabIndex={-1} aria-live="polite">
        {run.isPending ? (
          <p role="status">{t('projects.checks.running')}</p>
        ) : err?.code === 'unsupported' ? (
          <p className="pj-hint">{t('projects.checks.selfTestUnavailable')}</p>
        ) : err?.code === 'trust_required' ? (
          <p className="pj-warn" role="alert">
            {t('projects.checks.untrusted')}{' '}
            <button type="button" onClick={() => onTabChange('overview')}>
              {t('projects.checks.openOverview')}
            </button>
          </p>
        ) : err ? (
          <p className="pj-error" role="alert">
            {t('projects.checks.selfTestError', { code: err.code })}
          </p>
        ) : run.data ? (
          <section aria-label={t('projects.checks.result')}>
            <p>
              {t('projects.checks.resultAt', { sha: short(run.data.headSha) })}
              {configSha !== null && configSha !== run.data.headSha && <> {t('projects.checks.headDiffers', { sha: short(configSha) })}</>}
            </p>
            {run.data.results.length === 0 ? (
              <p>{t('projects.checks.noResults')}</p>
            ) : (
              <ul className="ck-list">
                {run.data.results.map((r) => (
                  <CheckRow key={r.name} r={asView(r)} />
                ))}
              </ul>
            )}
          </section>
        ) : null}
      </div>
    </>
  );
}

export function ChecksTab({ project, onTabChange }: { project: Project; onTabChange(tab: ProjectTab): void }) {
  const { t } = useTranslation('f12');
  const engine = useEngine();
  const input = { projectId: project.id };
  // `checks.yaml` đổi ngoài app (commit mới, Fetch lại) → đọc lại mỗi lần mở tab.
  const q = useQuery({ queryKey: ['project.checks', input], queryFn: () => engine.call('project.checks', input), staleTime: 0 });
  if (q.isPending) return <p role="status">{t('common:status.loading')}</p>;
  if (q.isError) {
    return (
      <p className="pj-error" role="alert">
        {t('projects.loadError', { code: toApiError(q.error).code })}{' '}
        <button type="button" onClick={() => void q.refetch()}>
          {t('f05:list.retry')}
        </button>
      </p>
    );
  }
  const data = q.data;
  return (
    <div className="pj-group">
      <p className="pj-hint">{t('projects.checks.intro', { file: CHECKS_FILE })}</p>
      <p>
        {t('projects.checks.configCommit')} <code>{data.configSha === null ? t('projects.checks.noCommit') : short(data.configSha)}</code>
      </p>
      {data.problem !== null && (
        <div className="pj-warn" role="note">
          <p>{t(`projects.checks.problem.${data.problem}`, { file: CHECKS_FILE })}</p>
          {data.message != null && data.message !== '' && (
            <p>
              <code>{visibleCode(data.message)}</code>
            </p>
          )}
        </div>
      )}
      {data.problem === null && data.checks.length === 0 ? (
        <p>{t('projects.checks.empty', { file: CHECKS_FILE })}</p>
      ) : data.checks.length > 0 ? (
        <CheckTable checks={data.checks} />
      ) : null}
      {data.problem === null && <Caches data={data} />}
      <SelfTest project={project} checks={data.checks} configSha={data.configSha} onTabChange={onTabChange} />
    </div>
  );
}
