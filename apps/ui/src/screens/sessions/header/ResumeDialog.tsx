// Nút + hộp thoại "Chạy tiếp…" của session `failed` resumable (F03 R1, AC-03-05; 02 §2.5): chọn bước đang dở hoặc một
// bước đứng trước nó (từ `session.steps`), ghi chú cho bước agent kế tiếp, budget chỉ tăng (≤ trần đang đặt), rồi gọi
// `session.resume`. `conflict` vì worktree (HEAD lệch commit cuối engine đã ghi) → gợi ý chạy lại từ đầu bằng session mới.
import { APP_BUDGET_CAP, type ApiError, type SessionDetail } from '@aidev/contracts';
import { useQuery } from '@tanstack/react-query';
import { Dialog } from 'radix-ui';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CountInput } from '../../../components/CountInput.tsx';
import { useNewSessionDialog } from '../../../dialogs/new-session/index.ts';
import { useEngine } from '../../../engine/EngineProvider.tsx';
import { toApiError } from '../../../engine/transport.ts';
import { STEP_STATE_LABEL, STEP_SYMBOL } from '../steps/model.ts';
import { useSessionSteps } from '../steps/useSessionSteps.ts';
import { SETTINGS_KEY } from '../tree/useCollapsedProjects.ts';
import type { RunButtonProps } from './RunButtons.tsx';
import { buildResumeInput, checkBudget, RESUME_BUDGET_FIELDS, resumeTargets, serverBudgetError, worktreeConflict, type ResumeBudgetField } from './resume-model.ts';

const NOTE_MAX = 4000;

export function ResumeFromButton({ session, onChanged }: RunButtonProps) {
  const { t } = useTranslation('f03');
  const [open, setOpen] = useState(false);
  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Trigger asChild>
        <button type="button" className="sh-btn">
          {t('header.resumeFrom')}
        </button>
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="dlg-overlay" />
        <Dialog.Content className="dlg-content dlg-wide">
          {open && <ResumeForm session={session} onDone={(s) => (setOpen(false), onChanged(s))} onClose={() => setOpen(false)} />}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function ResumeForm({ session, onDone, onClose }: { session: SessionDetail; onDone(s: SessionDetail): void; onClose(): void }) {
  const { t, i18n } = useTranslation('f03');
  const engine = useEngine();
  const ids = useId();
  const newSession = useNewSessionDialog();
  const steps = useSessionSteps(session.id);
  // Trần đọc lại mỗi lần mở (có thể vừa đổi ở cửa sổ khác, F16 R12); chưa đọc được → trần của app.
  const settings = useQuery({ queryKey: SETTINGS_KEY, queryFn: () => engine.call('settings.get', {}), refetchOnMount: 'always' });
  const sc = settings.data?.budget.session;
  const cap = { tokens: sc?.tokens ?? APP_BUDGET_CAP.tokens, turns: sc?.turns ?? APP_BUDGET_CAP.turns, minutes: sc?.minutes ?? APP_BUDGET_CAP.minutes };
  const targets = resumeTargets(steps.data ?? [], session.currentStepId);
  const [picked, setPicked] = useState<string | null>(null);
  const stepId = picked ?? targets.current;
  const [note, setNote] = useState('');
  const str = (v: number | null) => (v === null ? '' : String(v));
  const [raw, setRaw] = useState({ tokens: str(session.budget.tokens), turns: str(session.budget.turns), minutes: str(session.budget.minutes) });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const checks = checkBudget(raw, session.budget, cap);
  const input = buildResumeInput({ sessionId: session.id, stepId, current: targets.current, note, checks, budget: session.budget });
  const num = (n: number) => n.toLocaleString(i18n.language);

  const submit = async () => {
    if (!input || busy) return;
    setBusy(true);
    setError(null);
    try {
      onDone((await engine.call('session.resume', input)).session);
    } catch (err) {
      setError(toApiError(err));
      setBusy(false);
    }
  };
  const rerun = () => {
    onClose();
    newSession.open({ projectId: session.projectId, workflowId: session.workflow.id, request: session.request ?? '', params: session.params });
  };
  const fieldHint = (f: ResumeBudgetField) => {
    const c = checks[f];
    if ('unlimited' in c) return { text: t('resume.unlimited'), invalid: false };
    const e = 'error' in c ? c.error : serverBudgetError(error, f);
    if (e) return { text: t(`resume.error.${e}`, { current: num(session.budget[f] ?? 0), cap: num(cap[f]) }), invalid: true };
    return { text: t('resume.cap', { cap: num(cap[f]) }), invalid: false };
  };

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <Dialog.Title className="dlg-title">{t('resume.title')}</Dialog.Title>
      <Dialog.Description>{t('resume.description', { title: session.title })}</Dialog.Description>
      <StepPicker query={steps} targets={targets} stepId={stepId} name={`${ids}-step`} onPick={setPicked} />
      <NoteField id={`${ids}-note`} value={note} onChange={setNote} />
      <fieldset className="rs-group">
        <legend>{t('resume.budget')}</legend>
        {RESUME_BUDGET_FIELDS.map((f) => (
          <BudgetField key={f} id={`${ids}-${f}`} field={f} value={raw[f]} locked={'unlimited' in checks[f]} hint={fieldHint(f)} onChange={(v) => setRaw({ ...raw, [f]: v })} />
        ))}
      </fieldset>
      {error && <ResumeError error={error} onRerun={rerun} />}
      <div className="dlg-actions">
        <Dialog.Close asChild>
          <button type="button" className="sh-btn">
            {t('resume.cancel')}
          </button>
        </Dialog.Close>
        <button type="submit" className="sh-btn" disabled={!input || stepId === null || busy}>
          {busy ? t('resume.busy') : t('resume.submit')}
        </button>
      </div>
    </form>
  );
}

function StepPicker(p: {
  query: ReturnType<typeof useSessionSteps>; targets: ReturnType<typeof resumeTargets>; stepId: string | null; name: string; onPick(id: string): void;
}) {
  const { t } = useTranslation('f03');
  return (
    <fieldset className="rs-group">
      <legend>{t('resume.step')}</legend>
      {p.query.isPending && <p>{t('resume.stepsLoading')}</p>}
      {p.query.isError && (
        <p className="sh-error" role="alert">
          {t('resume.stepsFailed', { code: toApiError(p.query.error).code })}
        </p>
      )}
      {p.targets.steps.map((s) => (
        <label key={s.stepId} className="rs-step">
          <input type="radio" name={p.name} value={s.stepId} checked={p.stepId === s.stepId} onChange={() => p.onPick(s.stepId)} />
          <span aria-hidden="true" className="state-symbol">
            {STEP_SYMBOL[s.state]}
          </span>{' '}
          <code>{s.stepId}</code> · {t(STEP_STATE_LABEL[s.state])}
          {s.auto && ` · ${t('steps.auto')}`}
          {s.stepId === p.targets.current && ` · ${t('resume.current')}`}
        </label>
      ))}
    </fieldset>
  );
}

/** Một ô budget; lỗi gắn với ô qua `aria-describedby` + `aria-invalid` (NFR-09). */
function BudgetField(p: { id: string; field: ResumeBudgetField; value: string; locked: boolean; hint: { text: string; invalid: boolean }; onChange(v: string): void }) {
  const { t } = useTranslation('f03');
  return (
    <div className="rs-field">
      <label htmlFor={p.id}>{t(`resume.field.${p.field}`)}</label>
      <CountInput id={p.id} value={p.value} disabled={p.locked} aria-invalid={p.hint.invalid} aria-describedby={`${p.id}-hint`} onChange={p.onChange} />
      <span id={`${p.id}-hint`} className={p.hint.invalid ? 'sh-error' : 'rs-hint'}>
        {p.hint.text}
      </span>
    </div>
  );
}

function NoteField({ id, value, onChange }: { id: string; value: string; onChange(v: string): void }) {
  const { t } = useTranslation('f03');
  return (
    <div className="rs-field">
      <label htmlFor={id}>{t('resume.note')}</label>
      <textarea id={id} rows={3} maxLength={NOTE_MAX} value={value} aria-describedby={`${id}-hint`} onChange={(e) => onChange(e.target.value)} />
      <span id={`${id}-hint`} className="rs-hint">
        {t('resume.noteHint')}
      </span>
    </div>
  );
}

/** Lỗi của `session.resume`; lệch worktree → nút chạy lại từ đầu bằng session mới (02 §2.5). */
function ResumeError({ error, onRerun }: { error: ApiError; onRerun(): void }) {
  const { t } = useTranslation('f03');
  const worktree = worktreeConflict(error);
  return (
    <div role="alert" className="rs-alert">
      <p className="sh-error">{worktree ? t(`resume.${worktree}`) : t('resume.failed', { code: error.code })}</p>
      {worktree && (
        <button type="button" className="sh-btn" onClick={onRerun}>
          {t('resume.rerunNew')}
        </button>
      )}
    </div>
  );
}
