// Ô sửa YAML, cạnh đó là kết quả kiểm của engine (F08 R14), dưới là Chạy thử (R15) và lưu vào repo (R16).
import { useId, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { DraftResult } from './DraftResult.tsx';
import { SaveDraft } from './SaveSteps.tsx';
import { TrialRun } from './TrialRun.tsx';
import { useDraftCheck, type ChecksDraftValue } from './useChecksDraft.ts';

/** `configSha`: commit cấu hình đang dùng; `null` = không còn chạy thử hay lưu được (đã có file, hoặc chưa đọc được commit). */
export function DraftEditor({ projectId, value, configSha: current, onChange, onSaved }: { projectId: string; value: ChecksDraftValue; configSha: string | null; onChange(yaml: string): void; onSaved(): void }) {
  const { t } = useTranslation('f12');
  const id = useId();
  const text = useRef<HTMLTextAreaElement>(null);
  const { notes, configSha } = value.proposal;
  const check = useDraftCheck(projectId, value, current ?? configSha);
  const { commands, draftHash } = check;
  // Thiếu thiết lập của dù chỉ một lệnh thì hộp xác nhận chưa hiện đủ thứ sẽ chạy (R15): không cho chạy.
  const file = commands?.every((c) => check.file?.checks.some((d) => d.name === c.check)) ? check.file : undefined;
  const ready = current !== null && !check.busy && check.errorCode === null && draftHash !== undefined && commands !== undefined && commands.length > 0;
  const goTo = (line: number) => {
    const el = text.current;
    if (!el) return;
    const lines = value.yaml.split('\n');
    const start = lines.slice(0, line - 1).join('\n').length + (line > 1 ? 1 : 0);
    el.focus();
    el.setSelectionRange(start, start + (lines[line - 1]?.length ?? 0));
    el.scrollTop = (el.scrollHeight / lines.length) * (line - 1) - el.clientHeight / 2;
  };
  const box = { rows: 16, wrap: 'off', spellCheck: false, 'aria-invalid': check.errors.length > 0 || check.tooLarge, 'aria-describedby': `${id}-state` };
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
          <textarea ref={text} id={id} className="sh-input" {...box} value={value.yaml} onChange={(e) => onChange(e.target.value)} />
        </div>
        <DraftResult check={check} stateId={`${id}-state`} onLine={goTo} />
      </div>
      {ready && !file && <p className="pj-warn">{t('projects.checks.trial.noSettings')}</p>}
      <TrialRun projectId={projectId} yaml={value.yaml} draft={ready && file ? { yaml: value.yaml, confirmedHash: draftHash, configSha: current, commands, file } : null} />
      <SaveDraft projectId={projectId} draft={ready ? { yaml: value.yaml, draftHash } : null} onSaved={onSaved} />
    </>
  );
}
