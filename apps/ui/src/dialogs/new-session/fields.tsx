// Các trường của hộp thoại Session mới: project (R5), yêu cầu (R2, R8, R11), danh sách workflow (R3).
import { findShortcut, type Project, type RequestMode, type WorkflowSummary } from '@aidev/contracts';
import { useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import type { useRequestHistory } from './hooks.ts';
import { filterWorkflows } from './model.ts';

export const DIALOG_SCOPES = ['new-session-dialog'] as const;

export function ProjectSelect({ id, value, projects, onChange }: { id: string; value: string | null; projects: readonly Project[]; onChange(id: string | null): void }) {
  const { t } = useTranslation('f02');
  return (
    <div className="ns-row ns-project">
      <label htmlFor={id}>{t('project.label')}</label>
      <select id={id} value={value ?? ''} onChange={(e) => onChange(e.target.value === '' ? null : e.target.value)}>
        <option value="">{t('project.none')}</option>
        {projects.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
      </select>
    </div>
  );
}

export interface RequestFieldProps {
  id: string;
  mode: RequestMode;
  label: string | undefined;
  value: string;
  onChange(v: string): void;
  isChat: boolean;
  error: string | undefined;
  history: ReturnType<typeof useRequestHistory>;
  onSubmit(): void;
}

export function RequestField({ id, mode, label, value, onChange, isChat, error, history, onSubmit }: RequestFieldProps) {
  const { t } = useTranslation('f02');
  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.nativeEvent.isComposing) return; // IME tiếng Nhật: Enter xác nhận chuyển đổi, không gửi.
    const action = findShortcut(e, DIALOG_SCOPES)?.id;
    const el = e.currentTarget;
    let next: string | undefined;
    if (action === 'newSession.startChat' && isChat) {
      e.preventDefault();
      onSubmit();
      return;
    }
    if (action === 'newSession.historyPrev' && el.selectionStart === 0 && el.selectionEnd === 0) next = history.prev(value);
    else if (e.key === 'ArrowDown' && history.browsing && el.selectionStart === el.value.length && !e.shiftKey && !e.ctrlKey && !e.altKey) next = history.next(value);
    if (next !== undefined) {
      e.preventDefault();
      onChange(next);
    }
  }
  return (
    <div className="ns-field">
      <label htmlFor={id}>
        {label ?? t('request.label')}
        {mode === 'required' && <span className="ns-required">{t('field.requiredMark')}</span>}
      </label>
      <textarea
        id={id}
        className="ns-request"
        rows={4}
        value={value}
        autoFocus
        aria-invalid={error !== undefined}
        aria-required={mode === 'required'}
        aria-describedby={`${id}-hint${error ? ` ${id}-error` : ''}`}
        onChange={(e) => {
          onChange(e.target.value);
          history.reset();
        }}
        onKeyDown={onKeyDown}
      />
      <p id={`${id}-hint`} className="ns-hint">
        {isChat ? t('request.hintChat') : t('request.hint')}
      </p>
      {error && (
        <p id={`${id}-error`} className="ns-error" role="alert">
          {t(`field.${error}`, { defaultValue: t('field.invalid') })}
        </p>
      )}
    </div>
  );
}

export interface WorkflowPickerProps {
  name: string;
  workflows: readonly WorkflowSummary[];
  selected: WorkflowSummary | undefined;
  onSelect(id: string): void;
  pending: boolean;
  errorCode: string | undefined;
}

export function WorkflowPicker({ name, workflows, selected, onSelect, pending, errorCode }: WorkflowPickerProps) {
  const { t } = useTranslation('f02');
  const [filter, setFilter] = useState('');
  const shown = filterWorkflows(workflows, filter);
  return (
    <fieldset className="ns-workflows">
      <legend>{t('workflow.label')}</legend>
      <input type="search" className="ns-filter" aria-label={t('workflow.filter')} placeholder={t('workflow.filter')} value={filter} onChange={(e) => setFilter(e.target.value)} />
      {errorCode !== undefined ? (
        <p className="ns-error" role="alert">
          {t('error.load', { code: errorCode })}
        </p>
      ) : shown.length === 0 && !pending ? (
        <p className="ns-hint">{t('workflow.empty')}</p>
      ) : (
        <ul className="ns-workflow-list">
          {shown.map((w) => (
            <li key={w.id}>
              <label className="ns-workflow">
                <input type="radio" name={name} value={w.id} checked={selected?.id === w.id} onChange={() => onSelect(w.id)} />
                <span className="ns-workflow-title">{w.title}</span>
                <span className="ns-workflow-desc">{w.description ?? ''}</span>
                <span className="ns-workflow-meta">
                  <span>{t('workflow.steps', { count: w.stepCount })}</span>
                  <span>{t(`source.${w.source}`)}</span>
                  {w.overridden && <span>{t('workflow.overridden')}</span>}
                </span>
              </label>
            </li>
          ))}
        </ul>
      )}
    </fieldset>
  );
}
