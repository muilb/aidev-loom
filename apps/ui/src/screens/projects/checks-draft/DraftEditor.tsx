// Ô sửa YAML, cạnh đó là kết quả kiểm của engine (F08 R14).
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { DraftResult } from './DraftResult.tsx';
import { useDraftCheck, type ChecksDraftValue } from './useChecksDraft.ts';

export function DraftEditor({ projectId, value, onChange }: { projectId: string; value: ChecksDraftValue; onChange(yaml: string): void }) {
  const { t } = useTranslation('f12');
  const id = useId();
  const check = useDraftCheck(projectId, value);
  const { notes, configSha } = value.proposal;
  const box = { rows: 16, wrap: 'off', spellCheck: false, 'aria-invalid': check.errors.length > 0, 'aria-describedby': `${id}-state` };
  return (
    <>
      <p className="sh-hint">{t('projects.checks.draft.next', { sha: configSha.slice(0, 7) })}</p>
      {notes.length > 0 && (
        <ul className="pj-ck-list pj-warn" aria-label={t('projects.checks.draft.notes')}>
          {notes.map((n) => (
            <li key={n}>{t(`projects.checks.draft.note.${n}`)}</li>
          ))}
        </ul>
      )}
      <div className="pj-draft">
        <div>
          <label htmlFor={id}>{t('projects.checks.draft.yaml')}</label>
          <textarea id={id} className="sh-input" {...box} value={value.yaml} onChange={(e) => onChange(e.target.value)} />
        </div>
        <DraftResult check={check} stateId={`${id}-state`} />
      </div>
    </>
  );
}
