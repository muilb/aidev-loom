// Jev theo project (F12 R19, F14 R9; AC-12-15; T-12-29). Bật = dữ liệu rời máy → luôn qua hộp xác nhận nêu dữ liệu gửi đi và host
// nhận theo profile đang đặt; đọc lại cài đặt app ngay trước khi hỏi, không biết host thì không cho bật. Tắt thì lưu ngay và luôn
// làm được (kể cả khi không đọc được cấu hình nhóm). Nhóm đặt `restrict.decisions: deny` → khoá (AC-12-26). Engine tự kiểm lại lúc lưu.
import { CONFIG_FILES, configFileOf, DEFAULT_DECISIONS_APP_SETTINGS, type DecisionProfile, type Project, type ProjectConfigOutput } from '@aidev/contracts';
import type { UseQueryResult } from '@tanstack/react-query';
import { useId, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { toApiError } from '../../engine/transport.ts';
import { useSettings } from '../settings/hooks.ts';
import { JEV_HOSTS } from '../settings/jev-model.ts';
import { useProjectCommand } from './hooks.ts';
import { SecurityConfirm } from './SecurityConfirm.tsx';
import { SaveStatus } from './SecurityParts.tsx';
import { TeamLocked, isTeamLocked } from './TeamLocked.tsx';

function Toggle({ label, hint, checked, disabled = false, onToggle }: { label: string; hint: ReactNode; checked: boolean; disabled?: boolean; onToggle(): void }) {
  const id = useId();
  return (
    <div className="pj-toggle">
      <label className="pj-check">
        <input type="checkbox" checked={checked} disabled={disabled} aria-describedby={id} onChange={onToggle} /> {label}
      </label>
      <p id={id} className="pj-hint">
        {hint}
      </p>
    </div>
  );
}

function EnableConfirm({ project, profile, onClose, onConfirm }: { project: Project; profile: DecisionProfile | null; onClose(): void; onConfirm(): void }) {
  const { t } = useTranslation('f12');
  const to = profile ?? DEFAULT_DECISIONS_APP_SETTINGS.profile;
  return (
    <SecurityConfirm
      open={profile !== null}
      onOpenChange={(v) => !v && onClose()}
      onConfirm={onConfirm}
      title={t('projects.agent.jev.confirm.title')}
      body={t('projects.agent.jev.confirm.body', { name: project.name })}
      risks={[
        t('projects.agent.jev.confirm.data'),
        t('projects.agent.jev.confirm.host', { host: JEV_HOSTS[to], profile: t(`jev.profile.${to}`) }),
        ...(to === 'aimlapi' ? [t('jev.profile.unverified')] : []),
        t(project.settings.decisions.shadow ? 'projects.agent.jev.confirm.shadow' : 'projects.agent.jev.confirm.decides'),
        t('projects.agent.jev.confirm.cost'),
      ]}
      cancel={t('projects.agent.jev.confirm.cancel')}
      yes={t('projects.agent.jev.confirm.yes')}
    />
  );
}

/** Lý do chưa bật được: chưa biết nhóm quy định gì, hoặc chưa biết host nhận. */
function CannotEnable({ config, settingsError, onRetry, onOpenTeam }: { config: UseQueryResult<ProjectConfigOutput>; settingsError: unknown; onRetry(): void; onOpenTeam(): void }) {
  const { t } = useTranslation('f12');
  const invalid = config.data?.problems?.find((p) => configFileOf(p.file) === CONFIG_FILES.project);
  if (config.data && !invalid && settingsError === null) return null;
  return (
    <p className="pj-error" role="alert">
      {!config.data
        ? t('projects.team.loadError', { code: toApiError(config.error).code })
        : invalid
          ? t('projects.agent.jev.teamInvalid', { file: invalid.file })
          : t('projects.agent.jev.hostUnknown', { code: toApiError(settingsError).code })}{' '}
      {t('projects.agent.jev.cannotEnable')}{' '}
      {invalid && (
        <button type="button" className="sh-btn" onClick={onOpenTeam}>
          {t('projects.tab.team')}
        </button>
      )}{' '}
      <button
        type="button"
        className="sh-btn"
        onClick={(e) => {
          e.currentTarget.closest('section')?.focus(); // nút biến mất trong lúc đọc lại (NFR-09)
          onRetry();
        }}
      >
        {t('projects.agent.retry')}
      </button>
    </p>
  );
}

export function ProjectJev({ project, config, onOpenTeam }: { project: Project; config: UseQueryResult<ProjectConfigOutput>; onOpenTeam(): void }) {
  const { t } = useTranslation('f12');
  const update = useProjectCommand('project.update');
  const settings = useSettings();
  const [asking, setAsking] = useState<DecisionProfile | null>(null);
  if (config.isPending || settings.isPending) return <p role="status">{t('common:status.loading')}</p>;

  const { decisions, suggestWorkflow = false } = project.settings;
  const team = config.data?.teamConstraints;
  const locked = team !== undefined && isTeamLocked(team, 'decisions');
  const on = decisions.mode === 'on' && !locked;
  const profile = settings.data ? (settings.data.decisions ?? DEFAULT_DECISIONS_APP_SETTINGS).profile : null;
  const unknown = !config.data || config.data.problems?.some((p) => configFileOf(p.file) === CONFIG_FILES.project) === true;
  const save = (patch: { decisions?: { mode?: 'on' | 'off'; shadow?: boolean }; suggestWorkflow?: boolean }) => update.mutate({ projectId: project.id, settings: patch });
  /** Host trong hộp xác nhận phải là host sẽ nhận: cửa sổ khác có thể vừa đổi profile. */
  const askEnable = async () => {
    update.reset();
    const r = await settings.refetch();
    if (r.isSuccess) setAsking((r.data.decisions ?? DEFAULT_DECISIONS_APP_SETTINGS).profile);
  };
  const to = profile && { host: JEV_HOSTS[profile], profile: t(`jev.profile.${profile}`) };
  return (
    <fieldset className="pj-plain" aria-label={t('projects.agent.jev.title')} disabled={locked || update.isPending}>
      {config.data && (
        <TeamLocked config={config.data} item="decisions">
          {decisions.mode === 'on' && t('projects.security.lockedUnscopedIgnored')}
        </TeamLocked>
      )}
      <CannotEnable config={config} settingsError={settings.error} onRetry={() => void Promise.all([config.refetch(), settings.refetch()])} onOpenTeam={onOpenTeam} />
      <Toggle
        label={t('projects.agent.jev.enable')}
        hint={to ? t(on ? 'projects.agent.jev.sending' : 'projects.agent.jev.offHint', to) : t('projects.agent.jev.hostAt')}
        checked={on}
        disabled={!on && unknown}
        onToggle={() => (on ? save({ decisions: { mode: 'off' } }) : void askEnable())}
      />
      <Toggle label={t('projects.agent.jev.shadow')} hint={t('projects.agent.jev.shadowHint')} checked={decisions.shadow} onToggle={() => save({ decisions: { shadow: !decisions.shadow } })} />
      <Toggle
        label={t('projects.agent.jev.suggest')}
        hint={
          <>
            {t('projects.agent.jev.suggestHint')} {decisions.shadow && <span className="pj-warn">{t('projects.agent.jev.suggestShadow')}</span>}
          </>
        }
        checked={suggestWorkflow}
        onToggle={() => save({ suggestWorkflow: !suggestWorkflow })}
      />
      <SaveStatus update={update} />
      <EnableConfirm project={project} profile={asking} onClose={() => setAsking(null)} onConfirm={() => save({ decisions: { mode: 'on' } })} />
    </fieldset>
  );
}
