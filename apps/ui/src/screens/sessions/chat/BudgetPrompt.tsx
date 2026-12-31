// Chat chạm trần budget (F04 R9, AC-04-10): khung chat hỏi "Tăng budget và tiếp tục" / "Kết thúc".
// - Tăng → `session.resume({sessionId, budget})` (chỉ tăng, không vượt trần; lượt bị dừng không chạy lại).
// - Kết thúc → không gọi lệnh; chat giữ `failed: budget_exceeded`, hộp thu lại thành nút "Tăng budget…" để mở lại sau.
import { type ApiError, type SessionDetail } from '@aidev/contracts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CountInput } from '../../../components/CountInput.tsx';
import { useEngine } from '../../../engine/EngineProvider.tsx';
import { toApiError } from '../../../engine/transport.ts';
import { whileOpen } from '../../../engine/while-open.ts';
import { sessionKey } from '../header/useSessionDetail.ts';
import { SETTINGS_KEY } from '../tree/useCollapsedProjects.ts';
import { BUDGET_FIELDS, budgetCap, proposeRaise, validateRaise, type BudgetField } from './budget.ts';

interface FieldProps {
  id: string;
  field: BudgetField;
  value: string;
  hint: string;
  invalid: boolean;
  onChange(v: string): void;
}

/** Một ô tăng budget; lỗi gắn với ô qua `aria-describedby` + `aria-invalid` (NFR-09). */
function BudgetFieldInput({ id, field, value, hint, invalid, onChange }: FieldProps) {
  const { t } = useTranslation('f04');
  return (
    <div className="ch-budget-field">
      <label htmlFor={id}>{t(`budget.field.${field}`)}</label>
      <CountInput id={id} value={value} aria-invalid={invalid} aria-describedby={`${id}-hint`} onChange={onChange} />
      <span id={`${id}-hint`} className={invalid ? 'ch-error' : 'ch-hint'}>
        {hint}
      </span>
    </div>
  );
}

/** Hộp hỏi; "Kết thúc" thu lại thành nút mở lại (không gọi lệnh). */
export function BudgetPrompt({ session }: { session: SessionDetail }) {
  const { t } = useTranslation('f04');
  const [open, setOpen] = useState(true);
  if (open) return <BudgetForm session={session} onEnd={() => setOpen(false)} />;
  return (
    <div className="ch-budget ch-budget-closed">
      <button type="button" className="sh-btn" onClick={() => setOpen(true)}>
        {t('budget.reopen')}
      </button>
    </div>
  );
}

function BudgetForm({ session, onEnd }: { session: SessionDetail; onEnd(): void }) {
  const { t, i18n } = useTranslation('f04');
  const engine = useEngine();
  const qc = useQueryClient();
  const ids = useId();
  // Đọc lại mỗi lần mở: trần có thể vừa đổi ở cửa sổ khác (F16 R12).
  const settings = useQuery({ queryKey: SETTINGS_KEY, ...whileOpen(() => engine.call('settings.get', {})) });
  const cap = budgetCap(settings.data?.budget.session);
  const current = { tokens: session.budget.tokens, turns: session.budget.turns };
  const [raw, setRaw] = useState<Record<BudgetField, string> | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const proposed = proposeRaise(current, cap);
  const values = raw ?? { tokens: String(proposed.tokens), turns: String(proposed.turns) };
  const num = (n: number) => n.toLocaleString(i18n.language);
  const checked = BUDGET_FIELDS.map((f) => [f, validateRaise(values[f], current[f], cap[f])] as const);
  const ok = checked.every(([, r]) => 'value' in r) && checked.some(([f, r]) => 'value' in r && r.value > current[f]);

  const raise = async () => {
    if (!ok) return;
    setBusy(true);
    setError(null);
    try {
      const pick = (f: BudgetField) => {
        const r = checked.find(([g]) => g === f)?.[1];
        return r && 'value' in r ? r.value : current[f];
      };
      const budget = { tokens: pick('tokens'), turns: pick('turns') };
      const res = await engine.call('session.resume', { sessionId: session.id, budget });
      qc.setQueryData(sessionKey(session.id), res.session);
    } catch (err) {
      setError(toApiError(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="ch-budget" aria-labelledby={`${ids}-title`}>
      <h2 id={`${ids}-title`} className="ch-budget-title">
        {t('budget.title')}
      </h2>
      <p>{t('budget.reached', { tokens: num(session.usage.tokens), maxTokens: num(current.tokens), turns: session.usage.turns, maxTurns: current.turns })}</p>
      <form
        className="ch-budget-form"
        onSubmit={(e) => {
          e.preventDefault();
          void raise();
        }}
      >
        {checked.map(([f, r]) => (
          <BudgetFieldInput
            key={f}
            id={`${ids}-${f}`}
            field={f}
            value={values[f]}
            hint={'error' in r ? t(`budget.error.${r.error}`, { current: num(current[f]), cap: num(cap[f]) }) : t('budget.cap', { cap: num(cap[f]) })}
            invalid={'error' in r}
            onChange={(v) => setRaw({ ...values, [f]: v })}
          />
        ))}
        <div className="ch-budget-actions">
          <button type="submit" className="sh-btn" disabled={!ok || busy}>
            {t('budget.raise')}
          </button>
          <button type="button" className="sh-btn" onClick={onEnd}>
            {t('budget.end')}
          </button>
        </div>
        {error && (
          <p className="ch-error" role="alert">
            {t('budget.failed', { code: error.code })}
          </p>
        )}
      </form>
    </section>
  );
}
