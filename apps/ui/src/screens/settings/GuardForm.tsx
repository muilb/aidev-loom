// Form thêm / sửa một guard cấp app (F12 R17; T-12-38). Lệnh là argv, mỗi dòng một tham số, không qua shell; bên dưới hiện
// đúng mảng sẽ chạy để thấy ranh giới tham số và ký tự lạ.
import { type AppGuard, GUARD_TIMEOUT_MAX_SEC } from '@aidev/contracts';
import { type ReactNode, useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { visibleCommand } from '../sessions/common/visibleText.ts';
import { type GuardDraft, type GuardErrors, type GuardField, argvOf, parseDraft } from './guard-model.ts';

function Field({ id, field, errors, hint, children }: { id: string; field: GuardField; errors: GuardErrors; hint?: string; children: ReactNode }) {
  const { t } = useTranslation('f12');
  const error = errors[field];
  return (
    <div className="st-number">
      <label htmlFor={`${id}-${field}`}>{t(`security.guards.field.${field}`)}</label>
      {children}
      {hint && <p className="st-hint">{hint}</p>}
      {error && (
        <p className="st-error" id={`${id}-${field}-error`} role="alert">
          {t(`security.guards.error.${field}.${error}`)}
        </p>
      )}
    </div>
  );
}

export interface GuardFormProps {
  /** null = thêm guard mới. */
  guard: AppGuard | null;
  /** Tên các guard cấp app khác. */
  names: readonly string[];
  /** Nội dung các ô; nơi gọi giữ để rời danh mục không mất (R25). */
  fields: GuardDraft;
  onFields(next: GuardDraft): void;
  saving: boolean;
  onSave(guard: AppGuard): void;
  onCancel(): void;
}

export function GuardForm({ guard, names, fields: draft, onFields, saving, onSave, onCancel }: GuardFormProps) {
  const { t } = useTranslation('f12');
  const id = useId();
  const [errors, setErrors] = useState<GuardErrors>({});
  const set = (p: Partial<GuardDraft>) => onFields({ ...draft, ...p });
  const argv = argvOf(draft.run, guard);
  const aria = (f: GuardField) => ({ id: `${id}-${f}`, 'aria-invalid': errors[f] !== undefined, 'aria-describedby': errors[f] ? `${id}-${f}-error` : undefined });

  return (
    <form
      noValidate
      className="st-group"
      aria-label={guard ? t('security.guards.editTitle', { name: guard.name }) : t('security.guards.addTitle')}
      onSubmit={(e) => {
        e.preventDefault();
        const r = parseDraft(draft, guard, names);
        setErrors('errors' in r ? r.errors : {});
        if ('guard' in r) onSave(r.guard);
      }}
    >
      <Field id={id} field="name" errors={errors} hint={t('security.guards.hint.name')}>
        <input className="sh-input" {...aria('name')} value={draft.name} maxLength={64} spellCheck={false} onChange={(e) => set({ name: e.target.value })} />
      </Field>
      <Field id={id} field="tools" errors={errors} hint={t('security.guards.hint.tools')}>
        <input {...aria('tools')} className="sh-input st-guard-wide" value={draft.tools} spellCheck={false} onChange={(e) => set({ tools: e.target.value })} />
      </Field>
      <Field id={id} field="run" errors={errors} hint={t('security.guards.hint.run')}>
        <textarea {...aria('run')} className="sh-input st-guard-wide" rows={3} value={draft.run} spellCheck={false} onChange={(e) => set({ run: e.target.value })} />
        {argv.length > 0 && (
          <p className="st-hint">
            {t('security.guards.willRun')} <code>{visibleCommand(JSON.stringify(argv))}</code>
          </p>
        )}
      </Field>
      <div className="st-number">
        <label htmlFor={`${id}-mode`}>{t('security.guards.field.mode')}</label>
        <select className="sh-input" id={`${id}-mode`} value={draft.mode} onChange={(e) => set({ mode: e.target.value === 'spawn' ? 'spawn' : 'persistent' })}>
          <option value="persistent">{t('security.guards.mode.persistent')}</option>
          <option value="spawn">{t('security.guards.mode.spawn')}</option>
        </select>
        {draft.mode === 'spawn' && <p className="st-warn">{t('security.guards.spawnWarn')}</p>}
      </div>
      <Field id={id} field="timeout" errors={errors} hint={t('security.guards.hint.timeout', { max: GUARD_TIMEOUT_MAX_SEC })}>
        <input className="sh-input" {...aria('timeout')} type="number" min={1} max={GUARD_TIMEOUT_MAX_SEC} value={draft.timeout} onChange={(e) => set({ timeout: e.target.value })} />
      </Field>
      <div className="st-actions">
        <button type="button" className="sh-btn" onClick={onCancel}>
          {t('security.guards.cancel')}
        </button>
        <button type="submit" className="sh-btn sh-btn-primary" disabled={saving}>
          {t('security.guards.save')}
        </button>
      </div>
    </form>
  );
}
