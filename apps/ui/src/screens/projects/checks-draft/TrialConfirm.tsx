// Hộp hỏi trước mỗi lần Chạy thử (F08 R15, ADR-020, INV-21; T-08-32): đủ từng lệnh, nguyên văn, và lệnh nào chạy file / script của repo.
import type { ApiOutput } from '@aidev/contracts';
import { useTranslation } from 'react-i18next';
import { DialogFrame } from '../../../components/DialogFrame.tsx';
import { Body } from '../../../components/HiddenText.tsx';
import { visibleCommand, visibleName } from '../../sessions/common/visibleText.ts';

export interface TrialConfirmProps {
  commands: ApiOutput<'project.checkDraft'>['commands'];
  configSha: string;
  onConfirm(): void;
  onReturnFocus(): void;
}

export function TrialConfirm({ commands, configSha, onConfirm, onReturnFocus }: TrialConfirmProps) {
  const { t } = useTranslation('f12');
  const k = (key: string, v: Record<string, string> = {}) => t(`projects.checks.trial.${key}`, v);
  return (
    <DialogFrame confirm title={k('title')} description={k('warn')} cancel={t('projects.cancel')} submit={k('run')} onSubmit={onConfirm} onReturnFocus={onReturnFocus}>
      <ul className="pj-commands" aria-label={t('projects.checks.draft.commands')}>
        {commands.map(({ check, field, command, repoFile, repoScript }) => (
          <li key={`${check}/${field}`}>
            <span className="pj-cmd-label">{`${check} · ${t(`projects.checks.${field}`)}`}</span>
            <code className="pj-cmd">{visibleCommand(command)}</code>
            {repoFile !== undefined && <p className="pj-warn">{k('repoFile')} <code>{visibleName(repoFile)}</code></p>}
            {repoScript && (
              <>
                <p className="pj-warn">{k('repoScript')} <code>{visibleName(`${repoScript.name} (${repoScript.file})`)}</code></p>
                <Body text={repoScript.text} />
              </>
            )}
          </li>
        ))}
      </ul>
      <p>{k('repoCode', { sha: configSha.slice(0, 7) })}</p>
    </DialogFrame>
  );
}
