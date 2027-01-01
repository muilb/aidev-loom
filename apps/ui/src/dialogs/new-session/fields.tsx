// Các trường của hộp thoại Session mới: project (R5), yêu cầu (R2, R8, R11), danh sách workflow (R3).
import { findShortcut, type Project, type RequestMode, type WorkflowSummary } from '@aidev/contracts';
import { useRef, useState, type KeyboardEvent } from 'react';
import { flushSync } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { MentionList, mentionOptionId } from '../../screens/sessions/chat/MentionList.tsx';
import { useMention } from '../../screens/sessions/chat/useMention.ts';
import type { PrWorkflowLock } from './from-pr/model.ts';
import type { useRequestHistory } from './hooks.ts';
import { filterWorkflows, groupBySource } from './model.ts';

export const DIALOG_SCOPES = ['new-session-dialog'] as const;

/** Id danh sách gợi ý `@` của ô yêu cầu (chỉ có trong `aria-controls` khi đang mở). */
export const REQUEST_MENTION_ID = 'ns-mention-list';

export interface ProjectSelectProps {
  id: string;
  value: string | null;
  projects: readonly Project[];
  /** Cửa sổ project (F16 R24): hiện project nhưng không đổi được. */
  locked?: boolean | undefined;
  onChange(id: string | null): void;
}

export function ProjectSelect({ id, value, projects, locked, onChange }: ProjectSelectProps) {
  const { t } = useTranslation('f02');
  return (
    <div className="ns-row">
      <label htmlFor={id}>{t('project.label')}</label>
      <select id={id} className="sh-input" value={value ?? ''} disabled={locked} onChange={(e) => onChange(e.target.value === '' ? null : e.target.value)}>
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
  /** Project đang chọn: gợi ý đường dẫn file bằng `@` (R2); null → không gợi ý. */
  projectId: string | null;
  onSubmit(): void;
}

export function RequestField({ id, mode, label, value, onChange, isChat, error, history, projectId, onSubmit }: RequestFieldProps) {
  const { t } = useTranslation('f02');
  const ref = useRef<HTMLTextAreaElement>(null);
  const mention = useMention(projectId, value, onChange, ref);
  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.nativeEvent.isComposing) return; // IME tiếng Nhật: Enter xác nhận chuyển đổi, không gửi.
    // Danh sách gợi ý đang mở nhận ↑ / ↓ / Enter / Tab / Esc trước; Ctrl+Enter vẫn là Bắt đầu.
    if (!e.ctrlKey && mention.onKeyDown(e)) return;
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
      mention.track(next, 0);
    }
  }
  return (
    <div className="ns-field">
      <label htmlFor={id}>
        {label ?? t('request.label')}
        {mode === 'required' && <span className="ns-required">{t('field.requiredMark')}</span>}
      </label>
      <textarea
        ref={ref}
        id={id}
        className="sh-input ns-request"
        rows={4}
        value={value}
        autoFocus
        aria-invalid={error !== undefined}
        aria-required={mode === 'required'}
        aria-autocomplete="list"
        aria-controls={mention.open ? REQUEST_MENTION_ID : undefined}
        aria-activedescendant={mention.open ? mentionOptionId(mention.active, REQUEST_MENTION_ID) : undefined}
        aria-describedby={`${id}-hint${error ? ` ${id}-error` : ''}`}
        onChange={(e) => {
          onChange(e.target.value);
          mention.track(e.target.value, e.target.selectionStart);
          history.reset();
        }}
        onSelect={(e) => mention.track(e.currentTarget.value, e.currentTarget.selectionStart)}
        onKeyDown={onKeyDown}
      />
      <MentionList mention={mention} label={t('f04:mention.label')} id={REQUEST_MENTION_ID} />
      <p id={`${id}-hint`} className="ns-hint">
        {isChat ? t('request.hintChat') : t('request.hint')}
        {projectId !== null && ` · ${t('request.hintFile')}`}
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
  /** Id workflow điền sẵn mà danh sách không có. */
  missing: string | undefined;
  onSelect(id: string): void;
  pending: boolean;
  errorCode: string | undefined;
  /** Không đọc được workflow của project: danh sách chỉ còn built-in. */
  projectErrorCode?: string | undefined;
  /** Lý do một workflow bị khoá khi bắt đầu từ PR (F10 R20); `null` = chọn được. */
  lockOf?: (w: WorkflowSummary) => PrWorkflowLock | null;
  /** Gợi ý của Jev (R10): chỉ hiện, bấm mới đổi lựa chọn. */
  suggested?: { id: string; title: string; probability: number } | null;
}

export function WorkflowPicker({ name, workflows, selected, missing, onSelect, pending, errorCode, projectErrorCode, lockOf = () => null, suggested = null }: WorkflowPickerProps) {
  const { t } = useTranslation('f02');
  const [filter, setFilter] = useState('');
  const shown = filterWorkflows(workflows, filter);
  const box = useRef<HTMLFieldSetElement>(null);
  const take = (id: string) => {
    flushSync(() => (setFilter(''), onSelect(id)));
    box.current?.querySelector<HTMLInputElement>('input[type=radio]:checked')?.focus(); // chip vừa biến mất (NFR-09)
  };
  return (
    <fieldset ref={box} className="ns-workflows">
      <legend>{t('workflow.label')}</legend>
      <input type="search" className="sh-input ns-filter" aria-label={t('workflow.filter')} placeholder={t('workflow.filter')} value={filter} onChange={(e) => setFilter(e.target.value)} />
      <div role="status">
        {suggested && (
          <button type="button" className="sh-btn ns-chip" onClick={() => take(suggested.id)}>
            {t('suggest.chip', { title: suggested.title, p: suggested.probability.toFixed(2) })}
          </button>
        )}
      </div>
      {missing !== undefined && (
        <p className="ns-warn" role="status">
          {t('workflow.missing', { id: missing })}
        </p>
      )}
      {projectErrorCode !== undefined && (
        <p className="ns-warn" role="status">
          {t('f05:list.projectFailed', { code: projectErrorCode })}
        </p>
      )}
      {errorCode !== undefined ? (
        <p className="ns-error" role="alert">
          {t('error.load', { code: errorCode })}
        </p>
      ) : shown.length === 0 && !pending ? (
        <p className="ns-hint">{t('workflow.empty')}</p>
      ) : (
        <div className="ns-workflow-list">
          {groupBySource(shown).map(({ source, items }) => (
            <section key={source} aria-labelledby={`${name}-${source}`}>
              <h3 id={`${name}-${source}`} className="ns-workflow-group">
                {t(`source.${source}`)}
              </h3>
              <ul>
                {items.map((w) => [w, lockOf(w)] as const).map(([w, lock]) => (
                  <li key={w.id}>
                    <label className="ns-workflow" data-locked={lock !== null}>
                      <input type="radio" name={name} value={w.id} disabled={lock !== null} checked={selected?.id === w.id} onChange={() => onSelect(w.id)} />
                      <span>{w.title}</span>
                      <span className="ns-workflow-desc">{w.description ?? ''}</span>
                      <span className="ns-workflow-meta">
                        <span>{t('workflow.steps', { count: w.stepCount })}</span>
                        <span>{t(`source.${w.source}`)}</span>
                        {w.overridden && <span>{t('workflow.overridden')}</span>}
                      </span>
                      {/* Danh sách chỉ có dòng có hiệu lực: bản `user` có nhãn ghi đè là đang thay bản có sẵn (F05 R1, plan F05 §12.5). */}
                      {w.source === 'user' && w.overridden && <span className="ns-workflow-note">{t('workflow.replacesBuiltIn')}</span>}
                      {lock !== null && (
                        <span className="ns-workflow-note">
                          {t(`f10:start.lock.${lock}`)} {lock === w.fromPr?.block && w.fromPr.step && t('f10:start.lockStep', w.fromPr.step)}
                        </span>
                      )}
                    </label>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
    </fieldset>
  );
}

/** Tiêu đề session (R9); để trống thì dùng tiêu đề mặc định đang hiện mờ. */
export function TitleField({ id, value, placeholder, onChange }: { id: string; value: string; placeholder: string; onChange(v: string): void }) {
  const { t } = useTranslation('f02');
  return (
    <div className="ns-field">
      <label htmlFor={id}>{t('title.label')}</label>
      <input id={id} className="sh-input" type="text" value={value} maxLength={200} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />
    </div>
  );
}
