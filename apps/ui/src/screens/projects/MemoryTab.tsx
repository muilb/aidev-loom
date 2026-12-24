// Tab Memory của project (F12 R3b, F15 R14, R49; T-12-33). Phần làm được với contracts hiện có:
//   - cấu hình: chỉ xem mặc định (`DEFAULT_MEMORY_CONFIG`) và nói rõ cấu hình đang theo `.aidev/memory.yaml`. Ô sửa bật / tắt,
//     mức, chiến lược, holdout chưa có vì `ProjectSettingsV2` / merge-patch của `project.update` chưa có khoá `memory`
//     (`ProjectMemorySettingsSchema` có trong contracts nhưng chưa gắn vào cài đặt project), và chưa API nào trả giá trị đã gộp;
//   - nguồn `wiki`, consolidator: "có ở Phase 3" (Q8 của plan F12); `restrict.memory_proposals: deny` → nhãn "Nhóm quy định.";
//   - chi phí memory 30 ngày: tổng từ `memory.usage` (R47), theo mức và chiến lược từ `memory.metrics` (R49) khi engine có;
//   - cảnh báo `CLAUDE.md` / `AGENTS.md` > 8 KB (F15 R1): chưa API nào trả kích thước → "chưa có";
//   - "Mở màn Memory": màn Memory với project này là project của màn (F16 R5), không đổi project đang chọn của app.
import { DEFAULT_MEMORY_CONFIG, type ApiInput, type MemoryUsageTotals, type Project } from '@aidev/contracts';
import { useQuery } from '@tanstack/react-query';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { useEngine } from '../../engine/EngineProvider.tsx';
import { toApiError } from '../../engine/transport.ts';
import { intlLocale, isLanguage } from '../../i18n/i18n.ts';
import { useScreenExtra, useShell } from '../../shell/context.tsx';
import { useProjectConfig } from './hooks.ts';
import { TeamLocked } from './TeamLocked.tsx';

const MEMORY_FILE = '.aidev/memory.yaml';
const RANGE = '30d';

function useTokens() {
  const { i18n } = useTranslation('f12');
  const nf = new Intl.NumberFormat(intlLocale(isLanguage(i18n.language) ? i18n.language : 'vi'));
  return (n: number) => nf.format(n);
}

/** Cấu hình: chỉ xem; giá trị là mặc định của app, file `.aidev/memory.yaml` ghi đè từng khoá. */
function ConfigSection({ project }: { project: Project }) {
  const { t } = useTranslation('f12');
  const id = useId();
  const config = useProjectConfig(project.id);
  const d = DEFAULT_MEMORY_CONFIG;
  const team = config.data?.teamConstraints;
  return (
    <section aria-labelledby={`${id}-cfg`}>
      <h3 id={`${id}-cfg`}>{t('projects.memory.config')}</h3>
      <p className="pj-hint">{t('projects.memory.configHint', { file: MEMORY_FILE })}</p>
      <dl className="pj-dl">
        <dt>{t('projects.memory.enabled')}</dt>
        <dd>{t('projects.memory.enabledDefault')}</dd>
        <dt>{t('projects.memory.level')}</dt>
        <dd>{d.level}</dd>
        <dt>{t('projects.memory.strategy')}</dt>
        <dd>{t('projects.memory.strategyValue', { active: d.retrieval.active, shadow: d.retrieval.shadow.join(', ') })}</dd>
        <dt>{t('projects.memory.holdout')}</dt>
        <dd>{t('projects.memory.holdoutValue', { n: d.holdout })}</dd>
        <dt>{t('projects.memory.wiki')}</dt>
        <dd>{t('projects.memory.phase3')}</dd>
        <dt>{t('projects.memory.consolidator')}</dt>
        <dd>{t('projects.memory.phase3')}</dd>
        <dt>{t('projects.memory.coreFiles')}</dt>
        <dd>{t('projects.memory.notAvailable')}</dd>
      </dl>
      <p className="pj-hint">{t('projects.memory.coreFilesHint')}</p>
      {team && (
        <TeamLocked team={team} item="memoryProposals">
          {t('projects.team.value.memoryProposals')}
        </TeamLocked>
      )}
      {config.isError && (
        <p className="pj-error" role="alert">
          {t('projects.memory.teamUnknown', { code: toApiError(config.error).code })}
        </p>
      )}
    </section>
  );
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
    if (code === 'unsupported') return <p className="pj-hint">{t('projects.memory.breakdownNotAvailable')}</p>;
    return <p className="pj-error">{t('projects.memory.readError', { code })}</p>;
  }
  if (q.data.cost.length === 0) return null;
  return (
    <table className="pj-table">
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
function CostSection({ projectId }: { projectId: string }) {
  const { t } = useTranslation('f12');
  const id = useId();
  const engine = useEngine();
  const input: ApiInput<'memory.usage'> = { projectId, range: RANGE, limit: 1 };
  const q = useQuery({ queryKey: ['memory.usage', input], queryFn: () => engine.call('memory.usage', input), staleTime: 0 });
  const code = q.isError ? toApiError(q.error).code : null;
  return (
    <section aria-labelledby={`${id}-cost`}>
      <h3 id={`${id}-cost`}>{t('projects.memory.cost')}</h3>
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
      <p className="pj-hint">{t('projects.memory.costHint')}</p>
      <CostBreakdown projectId={projectId} />
    </section>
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
    <div className="pj-memory">
      <ConfigSection project={project} />
      <CostSection projectId={project.id} />
      <p>
        <button type="button" onClick={open}>
          {t('projects.memory.open')}
        </button>
      </p>
    </div>
  );
}
