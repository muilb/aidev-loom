// Tab Checks của project (F12 R3, R23; F08 R1b, R7; T-12-31): check khai trong `.aidev/checks.yaml` ở commit cấu hình
// (`project.checks`, đọc lại mỗi lần mở tab), file thiếu / sai / major lạ kèm câu lý do (T-08-13), `shared_cache` và
// `cache_dirs`, nút Self-test chạy mọi check (hoặc một check) trên HEAD của repo trong worktree tạm (`project.selfTestChecks`).
// Chỉ xem: muốn đổi check thì sửa file trong repo (app không ghi vào repo). Engine chưa có Self-test (T-08-09) → báo "chưa
// có ở bản này", không báo lỗi; lệnh ở HEAD chưa tin cậy (`trust_required`) → chỉ tới tab Tổng quan để tin cậy lại.
import { type CheckDef, CONFIG_FILES, type Project } from '@aidev/contracts';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useEngine } from '../../engine/EngineProvider.tsx';
import { toApiError } from '../../engine/transport.ts';
import { visibleCode } from '../sessions/common/visibleText.ts';
import { Card } from './Card.tsx';
import { ChecksDraft } from './checks-draft/ChecksDraft.tsx';
import { CacheSettings, CheckOptions } from './checks-draft/CheckSettings.tsx';
import { RunResults, StopRun } from './checks-draft/RunParts.tsx';
import { NextSteps } from './checks-draft/SaveSteps.tsx';
import { configFileView } from './config-file-model.ts';
import { ConfigFileNotes } from './ConfigFileNotes.tsx';
import { useProjectConfig } from './hooks.ts';
import type { ProjectTab } from './model.ts';

const short = (sha: string) => sha.slice(0, 7);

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
              <CheckOptions def={c} />
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

interface SelfTestCardProps {
  project: Project;
  /** File checks đang dùng. */
  file: string;
  checks: readonly CheckDef[];
  configSha: string | null;
  onTabChange(tab: ProjectTab): void;
  children: ReactNode;
}

/** Thẻ đầu tab: nút Self-test ở hàng tiêu đề, kết quả ngay dưới, rồi tới `children` (bảng check). */
function SelfTestCard({ project, file, checks, configSha, onTabChange, children }: SelfTestCardProps) {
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
    <Card
      title={checks.length > 0 ? t('projects.checks.tableCaption', { count: checks.length }) : t('projects.checks.selfTest')}
      actions={
        <div className="pj-ck-actions">
          {checks.length > 1 && (
            <span className="pj-ck-actions" role="group" aria-label={t('projects.checks.selfTestOne')}>
              {checks.map((c) => (
                <button key={c.name} type="button" className="sh-btn" disabled={run.isPending} onClick={() => start([c.name])}>
                  {t('projects.checks.runOne', { name: c.name })}
                </button>
              ))}
            </span>
          )}
          <button type="button" className="sh-btn" disabled={run.isPending} onClick={() => start()}>
            {t('projects.checks.selfTestAll')}
          </button>
        </div>
      }
    >
      <p className="sh-hint">{t('projects.checks.selfTestHint', { file })}</p>
      <div ref={status} tabIndex={-1} aria-live="polite">
        {run.isPending ? (
          <p><span role="status">{t('projects.checks.running')}</span> <StopRun projectId={project.id} /></p>
        ) : err?.code === 'unsupported' ? (
          <p className="pj-hint">{t('projects.checks.selfTestUnavailable')}</p>
        ) : err?.code === 'trust_required' ? (
          <p className="pj-warn" role="alert">
            {t('projects.checks.untrusted')}{' '}
            <button type="button" className="sh-btn" onClick={() => onTabChange('overview')}>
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
              <RunResults results={run.data.results} />
            )}
          </section>
        ) : null}
      </div>
      {children}
    </Card>
  );
}

export function ChecksTab({ project, onTabChange }: { project: Project; onTabChange(tab: ProjectTab): void }) {
  const { t } = useTranslation('f12');
  const engine = useEngine();
  const input = { projectId: project.id };
  const config = useProjectConfig(project.id);
  const [saved, setSaved] = useState(false);
  // `checks.yaml` đổi ngoài app (commit mới, Fetch lại) → đọc lại mỗi lần mở tab.
  const q = useQuery({ queryKey: ['project.checks', input], queryFn: () => engine.call('project.checks', input), staleTime: 0 });
  if (q.isPending) return <p role="status">{t('common:status.loading')}</p>;
  if (q.isError) {
    return (
      <p className="pj-error" role="alert">
        {t('projects.loadError', { code: toApiError(q.error).code })}{' '}
        <button type="button" className="sh-btn" onClick={() => void q.refetch()}>
          {t('f05:list.retry')}
        </button>
      </p>
    );
  }
  const data = q.data;
  // Ghi tên file ở commit, vì đó là file đang dùng. Commit chưa có (hoặc chưa đọc xong cấu hình) mới lấy file ở thư mục repo.
  const inUse = configFileView(config.data, CONFIG_FILES.checks).path;
  const file = data.problem !== 'missing' && config.data ? inUse : (data.workdirFile ?? inUse);
  return (
    <div className="pj-cards">
      <SelfTestCard project={project} file={file} checks={data.checks} configSha={data.configSha} onTabChange={onTabChange}>
        <ConfigFileNotes config={config.data} file={CONFIG_FILES.checks} />
        {data.problem !== null && (
          <div className="pj-warn" role="note">
            <p>{t(`projects.checks.problem.${data.problem}`, { file })}</p>
            {data.message != null && data.message !== '' && (
              <p>
                <code>{visibleCode(data.message)}</code>
              </p>
            )}
          </div>
        )}
        {data.problem === null && data.checks.length === 0 ? (
          <p>{t('projects.checks.empty', { file })}</p>
        ) : data.checks.length > 0 ? (
          <CheckTable checks={data.checks} />
        ) : null}
        <p className="sh-hint">{t('projects.checks.intro', { file })}</p>
        <p className="sh-hint">
          {t('projects.checks.configCommit')} <code>{data.configSha === null ? t('projects.checks.noCommit') : short(data.configSha)}</code>
        </p>
      </SelfTestCard>
      {data.problem === 'missing' && data.inWorkdir === true && <NextSteps file={file} focus={saved} onOpenOverview={() => onTabChange('overview')} />}
      <ChecksDraft projectId={project.id} configSha={data.configSha} canPropose={data.problem === 'missing' && data.configSha !== null && data.inWorkdir !== true} onSaved={() => setSaved(true)} />
      {data.problem === null && <Card title={t('projects.checks.cacheTitle')}><CacheSettings file={data} /></Card>}
    </div>
  );
}
