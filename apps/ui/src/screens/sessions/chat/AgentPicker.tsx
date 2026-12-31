// Chọn provider + model trong khung ô nhập, cạnh nút Gửi (F04 R6, AC-04-07 phần UI). Đổi → `chat.setAgent`, có hiệu lực từ lượt sau
// (engine ghi `chat_agent_changed`). Trong lúc engine đổi: hiện agent vừa chọn và "Đang đổi agent…" (`useAgentSwitch`).
// Mục không chọn được bị khoá và ghi lý do (chưa đăng nhập, `team_restricted`, `read_scope`…; Codex từ Phase 2, T-04-29).
// Engine từ chối → mục đó khoá theo lý do engine trả về.
import { RESOLVE_SKIP_REASONS, type ResolveSkipReason, type SessionDetail } from '@aidev/contracts';
import { useQuery } from '@tanstack/react-query';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { useEngine } from '../../../engine/EngineProvider.tsx';
import { tKey } from '../../../i18n/keys.ts';
import { useProjects } from '../../projects/hooks.ts';
import { useProviders, useSettings } from '../../settings/hooks.ts';
import { agentOptions, chatLimits, chatResolution, optionValue, readingModels } from './agentOptions.ts';
import type { AgentSwitch, AgentSwitchStatus } from './useAgentSwitch.ts';

const REASON: Record<ResolveSkipReason, string> = Object.fromEntries(
  RESOLVE_SKIP_REASONS.map((r) => [r, tKey(`f04:agent.reason.${r}`)]),
) as Record<ResolveSkipReason, string>;

/** Kết quả lần đổi gần nhất, cạnh ô chọn. */
function SwitchHint({ id, status }: { id: string; status: AgentSwitchStatus }) {
  const { t } = useTranslation('f04');
  if (status.kind === 'idle') return null;
  if (status.kind === 'failed') {
    return (
      <span id={id} className="ch-error" role="alert">
        {status.reason ? t('agent.refused', { reason: t(REASON[status.reason]) }) : t('agent.failed', { code: status.error.code })}
      </span>
    );
  }
  return (
    <span id={id} className="ch-hint" role="status">
      {t(status.kind === 'switching' ? 'agent.switching' : 'agent.nextTurn')}
    </span>
  );
}

export function AgentPicker({ session, agentSwitch }: { session: SessionDetail; agentSwitch: AgentSwitch }) {
  const { t } = useTranslation('f04');
  const engine = useEngine();
  const hintId = useId();
  const { status, refused, change } = agentSwitch;
  const projectId = session.projectId ?? undefined;
  const resolve = useQuery({
    queryKey: ['agents.resolve', projectId ?? null],
    queryFn: () => engine.call('agents.resolve', projectId ? { projectId } : {}),
  });
  const providers = useProviders();
  const limits = useChatLimits(projectId);
  const options = agentOptions(chatResolution(resolve.data?.roles ?? []), providers.data?.items ?? [], session.agent, limits, refused);
  const shown = status.kind === 'switching' ? status.to : session.agent;
  const value = shown ? optionValue(shown) : '';

  const onChange = (v: string) => {
    const opt = options.find((o) => optionValue(o) === v);
    if (!opt || opt.disabledReason !== null) return;
    change({ provider: opt.provider, model: opt.model });
  };

  return (
    <span className="ch-agent">
      <select
        className="ch-agent-select"
        aria-label={t('agent.label')}
        aria-describedby={status.kind !== 'idle' ? hintId : undefined}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      >
        {value === '' && <option value="">{t('agent.none')}</option>}
        {options.map((o) => (
          <option key={optionValue(o)} value={optionValue(o)} disabled={o.disabledReason !== null}>
            {o.disabledReason === null
              ? t('agent.option', { provider: o.provider, model: o.model })
              : t('agent.optionDisabled', { provider: o.provider, model: o.model, reason: t(REASON[o.disabledReason]) })}
          </option>
        ))}
        {readingModels(providers.data?.items ?? []) && <option disabled>{t('agent.reading')}</option>}
      </select>
      <SwitchHint id={hintId} status={status} />
    </span>
  );
}

/** Ràng buộc nhóm + phạm vi đọc của project hiện tại (cùng dữ liệu tab Bảo mật dùng); chưa tải xong → không khoá theo nó. */
function useChatLimits(projectId: string | undefined) {
  const app = useSettings().data?.security.readScope;
  const engine = useEngine();
  const project = useProjects().data?.items.find((i) => i.project.id === projectId)?.project;
  const config = useQuery({
    queryKey: ['project.config', { projectId }],
    queryFn: () => engine.call('project.config', { projectId: projectId ?? '' }),
    enabled: projectId !== undefined,
  }).data;
  return chatLimits(projectId !== undefined, app, project?.settings, config);
}
