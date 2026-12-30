// Chạy thử bản nháp (F08 R15; AC-08-15, 16; T-08-32): nút, hộp xác nhận, đang chạy kèm nút Dừng, kết quả.
import { AlertDialog } from 'radix-ui';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { RunResults, StopRun } from './RunParts.tsx';
import { TrialConfirm } from './TrialConfirm.tsx';
import { useTrialRun, type TrialInput } from './useTrialRun.ts';

/** `draft`: bản nháp đã kiểm xong và chạy được; `null` = chưa. `yaml`: chữ đang ở ô sửa. */
export function TrialRun({ projectId, yaml, draft }: { projectId: string; yaml: string; draft: TrialInput | null }) {
  const { t } = useTranslation('f12');
  const k = (key: string, v: Record<string, string> = {}) => t(`projects.checks.trial.${key}`, v);
  const { result, input, ...trial } = useTrialRun(projectId);
  // Chụp lại lúc mở hộp: thứ được chạy đúng là thứ đang hiện trong hộp.
  const [asking, setAsking] = useState<TrialInput | null>(null);
  const status = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const started = useRef(false);
  const ask = () => ((started.current = false), setAsking(draft));
  const confirm = (shown: TrialInput) => ((started.current = true), trial.run(shown));
  const envErrors = result?.results.filter((r) => r.status === 'env_error').map((r) => r.name) ?? [];
  const ran = new Set(result?.results.map((r) => r.name));
  const notRun = [...new Set(input?.commands.map((c) => c.check))].filter((n) => !ran.has(n));
  return (
    <div className="pj-trial">
      <AlertDialog.Root open={asking !== null} onOpenChange={(on) => !on && setAsking(null)}>
        <button ref={button} type="button" className="sh-btn" disabled={draft === null || trial.running} onClick={ask}>
          {k('run')}
        </button>
        {asking && <TrialConfirm commands={asking.commands} file={asking.file} configSha={asking.configSha} onConfirm={() => confirm(asking)} onReturnFocus={() => (started.current ? status : button).current?.focus()} />}
      </AlertDialog.Root>
      <div ref={status} tabIndex={-1}>
        {trial.running && <p><span role="status">{k('running')}</span> <StopRun projectId={projectId} /></p>}
        {trial.errorCode !== null && <p className="pj-error" role="alert">{trial.errorCode === 'conflict' ? k('conflict') : k('error', { code: trial.errorCode })}</p>}
        {result && (
          <section aria-label={k('result')}>
            <p role="status">{k('resultAt', { sha: result.headSha.slice(0, 7) })}{input?.yaml !== yaml && ` ${k('stale')}`}</p>
            {envErrors.length > 0 && <p className="pj-warn">{k('envError', { names: envErrors.join(', ') })}</p>}
            <RunResults results={result.results} />
            {notRun.length > 0 && <p className="sh-hint">{k('notRun', { names: notRun.join(', ') })}</p>}
          </section>
        )}
      </div>
    </div>
  );
}
