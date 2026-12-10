// Chọn provider + model ở header chat (F04 R6, AC-04-07 phần UI). Đổi → `chat.setAgent`, có hiệu lực từ lượt sau
// (engine ghi `chat_agent_changed`). Mục không chọn được bị khoá và ghi lý do (chưa đăng nhập, `team_restricted`…).
import { RESOLVE_SKIP_REASONS, type ApiError, type ResolveSkipReason, type SessionDetail } from '@aidev/contracts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useEngine } from '../../../engine/EngineProvider.tsx';
import { toApiError } from '../../../engine/transport.ts';
import { tKey } from '../../../i18n/keys.ts';
import { sessionKey } from '../header/useSessionDetail.ts';
import { agentOptions, chatResolution, optionValue } from './agentOptions.ts';

const REASON: Record<ResolveSkipReason, string> = Object.fromEntries(
  RESOLVE_SKIP_REASONS.map((r) => [r, tKey(`f04:agent.reason.${r}`)]),
) as Record<ResolveSkipReason, string>;

export function AgentPicker({ session }: { session: SessionDetail }) {
  const { t } = useTranslation('f04');
  const engine = useEngine();
  const qc = useQueryClient();
  const hintId = useId();
  const [error, setError] = useState<ApiError | null>(null);
  const [changed, setChanged] = useState(false);
  const projectId = session.projectId ?? undefined;
  const resolve = useQuery({
    queryKey: ['agents.resolve', projectId ?? null],
    queryFn: () => engine.call('agents.resolve', projectId ? { projectId } : {}),
  });
  const providers = useQuery({ queryKey: ['providers.status'], queryFn: () => engine.call('providers.status', {}) });
  const options = agentOptions(chatResolution(resolve.data?.roles ?? []), providers.data?.items ?? [], session.agent);
  const value = session.agent ? optionValue(session.agent) : '';

  const onChange = async (v: string) => {
    const opt = options.find((o) => optionValue(o) === v);
    if (!opt || opt.disabledReason !== null) return;
    setError(null);
    try {
      const out = await engine.call('chat.setAgent', { sessionId: session.id, provider: opt.provider, model: opt.model });
      qc.setQueryData(sessionKey(session.id), out.session);
      setChanged(true);
    } catch (err) {
      setError(toApiError(err));
    }
  };

  return (
    <span className="ch-agent">
      <select
        className="ch-agent-select"
        aria-label={t('agent.label')}
        aria-describedby={changed || error ? hintId : undefined}
        value={value}
        onChange={(e) => void onChange(e.target.value)}
      >
        {value === '' && <option value="">{t('agent.none')}</option>}
        {options.map((o) => (
          <option key={optionValue(o)} value={optionValue(o)} disabled={o.disabledReason !== null}>
            {o.disabledReason === null
              ? t('agent.option', { provider: o.provider, model: o.model })
              : t('agent.optionDisabled', { provider: o.provider, model: o.model, reason: t(REASON[o.disabledReason]) })}
          </option>
        ))}
      </select>
      {(changed || error) && (
        <span id={hintId} className={error ? 'ch-error' : 'ch-hint'} role={error ? 'alert' : 'status'}>
          {error ? t('agent.failed', { code: error.code }) : t('agent.nextTurn')}
        </span>
      )}
    </span>
  );
}
