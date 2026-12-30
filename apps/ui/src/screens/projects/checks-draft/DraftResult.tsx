// Kết quả kiểm bản nháp (F08 R14): lỗi theo dòng, hoặc bảng lệnh sẽ chạy và nguồn. Lệnh hiện đủ, ký tự ẩn thành dạng thấy được.
import { CHECKS_DRAFT_LIMITS } from '@aidev/contracts';
import { useTranslation } from 'react-i18next';
import { visibleCode, visibleCommand, visibleName } from '../../sessions/common/visibleText.ts';
import type { useDraftCheck } from './useChecksDraft.ts';

type Check = ReturnType<typeof useDraftCheck>;

function CommandTable({ commands }: { commands: NonNullable<Check['commands']> }) {
  const { t } = useTranslation('f12');
  return (
    <table className="pj-table" aria-label={t('projects.checks.draft.commands')}>
      <thead>
        <tr>
          {(['commands', 'source'] as const).map((k) => (
            <th key={k} scope="col">{t(`projects.checks.draft.${k}`)}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        {commands.map(({ check, field, command, edited, source }) => (
          <tr key={`${check}/${field}`}>
            <td>
              <span className="pj-cmd-label">{`${check} · ${t(`projects.checks.${field}`)}`}</span>
              <code className="pj-cmd">{visibleCommand(command)}</code>
            </td>
            <td>{edited ? t('projects.checks.draft.edited') : source && <code>{visibleName(source.file)}<wbr />{source.key && visibleName(`#${source.key}`)}</code>}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function DraftResult({ check: { commands, errors, busy, errorCode, tooLarge, retry }, stateId, onLine }: { check: Check; stateId: string; onLine(line: number): void }) {
  const { t } = useTranslation('f12');
  let state = commands?.length === 0 ? t('projects.checks.draft.noChecks') : '';
  if (errors.length > 0) state = t('projects.checks.draft.errors', { count: errors.length });
  if (tooLarge) state = t('projects.checks.draft.tooLarge', { kb: CHECKS_DRAFT_LIMITS.maxBytes / 1024 });
  else if (errorCode !== null) state = t('projects.checks.draft.checkError', { code: errorCode });
  return (
    <div aria-busy={busy}>
      <p id={stateId} role="status" className={tooLarge || errorCode !== null || errors.length > 0 ? 'pj-error' : 'sh-hint'}>{state}</p>
      {errorCode !== null && !tooLarge && <button type="button" className="sh-btn" onClick={retry}>{t('f05:list.retry')}</button>}
      {errors.length > 0 && (
        <ul className="pj-ck-list pj-error" aria-label={state}>
          {errors.map((e, i) => (
            <li key={i}>
              <button type="button" className="pj-draft-line" onClick={() => onLine(e.line)}>{t('projects.checks.draft.line', { line: e.line })}</button>: {visibleCode(e.message)}
            </li>
          ))}
        </ul>
      )}
      {commands !== undefined && commands.length > 0 && <CommandTable commands={commands} />}
    </div>
  );
}
