// Ghi đè phạm vi đọc của project (F12 R15, 02 §7.3; T-12-30). Nới ra phải qua hộp xác nhận; siết thì lưu ngay.
import type { Project, ProjectConfigOutput } from '@aidev/contracts';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSettings } from '../settings/hooks.ts';
import { useProjectCommand } from './hooks.ts';
import { isUnrestricted, type ProjectReadScope } from './security-model.ts';
import { SecurityConfirm } from './SecurityConfirm.tsx';
import { SaveStatus } from './SecurityParts.tsx';
import { TeamLocked, isTeamLocked } from './TeamLocked.tsx';

const SCOPES: readonly ProjectReadScope[] = [null, 'worktree', 'unrestricted'];
/** Số hậu quả trong hộp xác nhận: dùng chung câu với Settings › Bảo mật. */
const SCOPE_RISKS = [1, 2, 3, 4] as const;

export function ProjectReadScopeSection({ project, config }: { project: Project; config: ProjectConfigOutput }) {
  const { t } = useTranslation('f12');
  const id = useId();
  const update = useProjectCommand('project.update');
  const app = useSettings().data?.security.readScope;
  const [asking, setAsking] = useState<{ to: ProjectReadScope } | null>(null);
  const saved = project.settings.readScope;
  const locked = isTeamLocked(config.teamConstraints, 'minReadScope');
  const shown: ProjectReadScope = locked ? 'worktree' : saved;
  const save = (readScope: ProjectReadScope) => update.mutate({ projectId: project.id, settings: { readScope } });

  function choose(next: ProjectReadScope) {
    if (next === saved) return;
    // Chưa đọc được giá trị của app → coi như đang không giới hạn: hỏi thừa còn hơn nới mà không hỏi.
    if (next === 'unrestricted' || (isUnrestricted(next, app) && !isUnrestricted(saved, app))) setAsking({ to: next });
    else save(next);
  }

  return (
    <fieldset className="sh-card" aria-describedby={`${id}-hint`} disabled={locked || update.isPending}>
      <legend>{t('security.readScope.title')}</legend>
      <TeamLocked config={config} item="minReadScope">
        {isUnrestricted(saved, app) && t('projects.security.lockedScopeIgnored')}
      </TeamLocked>
      {SCOPES.map((s) => (
        <label key={s ?? 'app'} className="pj-check">
          <input type="radio" name={`${id}-scope`} checked={shown === s} onChange={() => choose(s)} />{' '}
          {s === null
            ? t('projects.security.scope.app', { value: app ? t(`projects.security.scope.${app}`) : t('projects.security.scope.unknown') })
            : t(`projects.security.scope.${s}`)}
        </label>
      ))}
      {!locked && isUnrestricted(saved, app ?? 'worktree') && (
        <p className="pj-warn" role="note">
          {t('security.readScope.active')}
        </p>
      )}
      <p id={`${id}-hint`} className="pj-hint">
        {t('projects.security.scope.applies')}
      </p>
      <SaveStatus update={update} />
      <SecurityConfirm
        open={asking !== null}
        onOpenChange={(v) => !v && setAsking(null)}
        onConfirm={() => asking && save(asking.to)}
        title={t('security.readScope.confirm.title')}
        body={t('projects.security.scope.confirmBody', { name: project.name })}
        risks={SCOPE_RISKS.map((i) => t(`security.readScope.confirm.risk.${i}`))}
        cancel={t('security.readScope.confirm.cancel')}
        yes={t('security.readScope.confirm.yes')}
      />
    </fieldset>
  );
}
