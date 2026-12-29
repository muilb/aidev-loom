// Tab Memory của project (F12 R3b, F15 R14, R49; T-12-33):
//   - cấu hình (MemoryConfig.tsx): giá trị hiệu lực + nguồn từ `memory.config`, sửa ghi đè trên máy qua `project.update`;
//     cảnh báo `CLAUDE.md` / `AGENTS.md` > 8 KB; nguồn `wiki`, consolidator "có ở Phase 3" (Q8 của plan F12);
//   - chi phí memory 30 ngày: tổng từ `memory.usage` (R47), theo mức và chiến lược từ `memory.metrics` (R49) khi engine có;
//   - "Mở màn Memory": màn Memory với project này là project của màn (F16 R5), không đổi project đang chọn của app.
import { type ApiInput, type MemoryUsageTotals, type Project } from '@aidev/contracts';
import { useQuery } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useEngine } from '../../engine/EngineProvider.tsx';
import { toApiError } from '../../engine/transport.ts';
import { intlLocale, isLanguage } from '../../i18n/i18n.ts';
import { useScreenExtra, useShell } from '../../shell/context.tsx';
import { Card } from './Card.tsx';
import { ConfigSection } from './MemoryConfig.tsx';

const RANGE = '30d';

function useTokens() {
  const { i18n } = useTranslation('f12');
  const nf = new Intl.NumberFormat(intlLocale(isLanguage(i18n.language) ? i18n.language : 'vi'));
  return (n: number) => nf.format(n);
}

function Totals({ totals }: { totals: MemoryUsageTotals }) {
  const { t } = useTranslation('f12');
  const n = useTokens();
  return (
    <dl className="pj-dl">
      <dt>{t('projects.memory.inject')}</dt>
      <dd>{t('projects.memory.tokensEst', { n: n(totals.injectTokensEst) })}</dd>
      <dt>{t('projects.memory.read')}</dt>
      <dd>{t('projects.memory.tokensEst', { n: n(totals.readTokensEst) })}</dd>
      <dt>{t('projects.memory.consolidate')}</dt>
      <dd>{t('projects.memory.tokens', { n: n(totals.consolidateTokens) })}</dd>
      <dt>{t('projects.memory.decisions')}</dt>
      <dd>{t('projects.memory.decisionsValue', { calls: n(totals.decisionCalls), n: n(totals.decisionTokens) })}</dd>
    </dl>
  );
}

/** Chi phí theo mức và chiến lược (R49). Engine chưa có `memory.metrics` → câu "chưa có", không báo lỗi. */
function CostBreakdown({ projectId }: { projectId: string }) {
  const { t } = useTranslation('f12');
  const engine = useEngine();
  const n = useTokens();
  const input: ApiInput<'memory.metrics'> = { projectId, range: RANGE };
  const q = useQuery({ queryKey: ['memory.metrics', input], queryFn: () => engine.call('memory.metrics', input), staleTime: 0 });
  if (q.isPending) return null;
  if (q.isError) {
    const code = toApiError(q.error).code;
    if (code === 'unsupported') return <p className="sh-hint">{t('projects.memory.breakdownNotAvailable')}</p>;
    return <p className="pj-error">{t('projects.memory.readError', { code })}</p>;
  }
  if (q.data.cost.length === 0) return null;
  return (
    <table className="sh-table">
      <caption>{t('projects.memory.breakdown')}</caption>
      <thead>
        <tr>
          <th scope="col">{t('projects.memory.level')}</th>
          <th scope="col">{t('projects.memory.strategy')}</th>
          <th scope="col">{t('projects.memory.inject')}</th>
          <th scope="col">{t('projects.memory.read')}</th>
          <th scope="col">{t('projects.memory.consolidate')}</th>
        </tr>
      </thead>
      <tbody>
        {q.data.cost.map((c) => (
          <tr key={`${c.level}:${c.strategy}`}>
            <td>{c.level}</td>
            <td>{c.strategy}</td>
            <td>{n(c.totals.injectTokensEst)}</td>
            <td>{n(c.totals.readTokensEst)}</td>
            <td>{n(c.totals.consolidateTokens)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Chi phí memory 30 ngày trên máy này (R47, R49); đọc lại mỗi lần mở tab. */
function CostCard({ projectId, actions }: { projectId: string; actions: ReactNode }) {
  const { t } = useTranslation('f12');
  const engine = useEngine();
  const input: ApiInput<'memory.usage'> = { projectId, range: RANGE, limit: 1 };
  const q = useQuery({ queryKey: ['memory.usage', input], queryFn: () => engine.call('memory.usage', input), staleTime: 0 });
  const code = q.isError ? toApiError(q.error).code : null;
  return (
    <Card title={t('projects.memory.cost')} actions={actions}>
      {q.isPending ? (
        <p role="status">{t('common:status.loading')}</p>
      ) : code === 'unsupported' ? (
        <p>{t('projects.memory.notAvailable')}</p>
      ) : code !== null ? (
        <p className="pj-error" role="alert">
          {t('projects.memory.readError', { code })}
        </p>
      ) : (
        q.data && <Totals totals={q.data.totals} />
      )}
      <p className="sh-hint">{t('projects.memory.costHint')}</p>
      <CostBreakdown projectId={projectId} />
    </Card>
  );
}

export function MemoryTab({ project }: { project: Project }) {
  const { t } = useTranslation('f12');
  const shell = useShell();
  const [, setMemory] = useScreenExtra('memory');
  const open = () => {
    setMemory({ projectId: project.id });
    shell.navigate('memory');
  };
  return (
    <div className="pj-cards">
      <ConfigSection project={project} />
      <CostCard
        projectId={project.id}
        actions={
          <button type="button" className="sh-btn" onClick={open}>
            {t('projects.memory.open')}
          </button>
        }
      />
    </div>
  );
}
