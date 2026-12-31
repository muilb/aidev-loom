// Form tạo và sửa thẻ (F17 R5, R28; T-17-20). Ô mà nơi khác vừa đổi cùng lúc thì hiện bản mới cạnh chữ đang viết; chọn xong mới lưu.
import { CARD_LIMITS, CARD_TOKENS, MAX_REQUEST_CHARS, STATION_LIMITS, type BoardSnapshot, type Card, type CardDraft, type ReadyGap } from '@aidev/contracts';
import { useQuery } from '@tanstack/react-query';
import { useId, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { DialogField, type FieldControl } from '../../components/DialogField.tsx';
import { SaveBar } from '../../components/SaveBar.tsx';
import { engineQuery } from '../../dialogs/new-session/hooks.ts';
import { CHAT_WORKFLOW_ID } from '../../dialogs/new-session/model.ts';
import { useEngine } from '../../engine/EngineProvider.tsx';
import { toApiError } from '../../engine/transport.ts';
import { intlLocale, isLanguage } from '../../i18n/i18n.ts';
import { visibleCode, visibleName } from '../sessions/common/visibleText.ts';
import type { CardField, CardForm } from './card-form.ts';
import { useCardForm, type CardFormState } from './useCardForm.ts';
import { useCardOptions } from './useCardOptions.ts';
import { useGapsText } from './useGapsText.ts';

interface FieldProps {
  f: CardFormState;
  name: CardField;
  hint?: string | undefined;
  error?: string | undefined;
  describedBy?: readonly string[];
  /** Chữ hiện cho một giá trị, khi ô là danh sách chọn. */
  shown?: (value: string) => string;
  children(control: FieldControl): ReactNode;
}

function Field({ f, name, hint, error, describedBy, shown = visibleCode, children }: FieldProps) {
  const { t } = useTranslation('f17');
  const field = (
    <DialogField label={t(`field.${name}`)} hint={hint} describedBy={describedBy} error={f.changes > 0 && f.invalid.has(name) ? error : undefined}>
      {children}
    </DialogField>
  );
  if (!f.clash.includes(name)) return field;
  return (
    <div className="bd-clash" role="group" aria-label={t('form.clash', { field: t(`field.${name}`) })}>
      {field}
      <div>
        <div>{t('form.theirs')}</div>
        <p className="bd-text">{shown(f.now[name]) || t('detail.none')}</p>
        <button type="button" className="sh-btn" onClick={() => f.edit(name, f.now[name])}>
          {t('form.useTheirs')}
        </button>{' '}
        <button type="button" className="sh-btn" onClick={() => f.keepMine(name)}>
          {t('form.keepMine')}
        </button>
      </div>
    </div>
  );
}

function Choice<K extends 'assigneeId' | 'size' | 'mode' | 'workflow'>({ f, name, options, hint, disabled = false }: { f: CardFormState; name: K; options: readonly (readonly [CardForm[K], string])[]; hint?: string; disabled?: boolean }) {
  return (
    <Field f={f} name={name} hint={hint} shown={(v) => options.find(([value]) => value === v)?.[1] ?? visibleName(v)}>
      {(control) => (
        <select {...control} disabled={disabled} value={f.form[name]} onChange={(e) => f.edit(name, e.target.value as CardForm[K])}>
          {options.map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      )}
    </Field>
  );
}

/** Workflow của project; giá trị đang có mà danh sách không có (đã xoá, chưa tải được) vẫn giữ. */
function useWorkflowOptions(projectId: string, current: string) {
  const engine = useEngine();
  const items = useQuery(engineQuery(engine, 'workflow.list', { projectId })).data?.items.filter((w) => w.id !== CHAT_WORKFLOW_ID) ?? [];
  const options = items.map((w) => [w.id, `${visibleName(w.title)} (${w.id})`] as const);
  return options.some(([id]) => id === current) ? options : [[current, current] as const, ...options];
}

/** Vì sao chưa lưu được; `undefined` = lần lưu gần nhất không lỗi. */
function useSaveError(error: unknown): string | undefined {
  const { t, i18n } = useTranslation('f17');
  if (!error) return undefined;
  const { code, reason } = toApiError(error);
  if (reason === 'card_changed') return t('form.changed');
  if (reason === 'limit_reached') return t('form.limit', { max: new Intl.NumberFormat(intlLocale(isLanguage(i18n.language) ? i18n.language : 'vi')).format(STATION_LIMITS.cards) });
  return t('form.failed', { code: reason ?? code });
}

export interface CardFormViewProps {
  projectId: string;
  /** `null` = thẻ mới. */
  card: Card | null;
  code: string;
  board: BoardSnapshot;
  readOnly: boolean;
  /** Thẻ đang ở kế hoạch sprint: người và cỡ đặt ở kế hoạch, nên form không hỏi lại hai ô đó (R37). */
  planned?: boolean;
  onSaved(cardId: string, sent: CardDraft): void;
}

/** Mục mà kế hoạch sprint tự lo. */
const PLAN_GAPS: readonly ReadyGap[] = ['assignee', 'size', 'size_too_large', 'sprint'];

export function CardFormView({ projectId, card, code, board, readOnly, planned = false, onSaved }: CardFormViewProps) {
  const { t, i18n } = useTranslation('f17');
  const gapsText = useGapsText();
  const f = useCardForm(projectId, card, board, onSaved);
  const workflows = useWorkflowOptions(projectId, f.form.workflow);
  const number = new Intl.NumberFormat(intlLocale(isLanguage(i18n.language) ? i18n.language : 'vi'));
  const lengthId = useId();
  const options = useCardOptions(board.members);
  // Còn chữ chưa lưu ở hai ô này thì vẫn hiện, để không lưu thứ người dùng không thấy.
  const asks = (name: 'assigneeId' | 'size') => !planned || f.form[name] !== f.now[name];
  const gaps = planned ? f.gaps.filter((g) => !PLAN_GAPS.includes(g)) : f.gaps;
  const failed = useSaveError(f.save.error);
  const state = f.clash.length > 0 ? t('form.pick') : (failed ?? (readOnly ? t('form.offline') : undefined));
  return (
    <form
      className="bd-form"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        if (!readOnly) f.submit();
      }}
    >
      <Field f={f} name="title" error={t('form.titleError', { max: CARD_LIMITS.title })}>
        {(control) => <input {...control} type="text" value={f.form.title} onChange={(e) => f.edit('title', e.target.value)} />}
      </Field>
      <Field f={f} name="request" describedBy={f.length === null ? [] : [lengthId]} error={t('form.requestError', { max: number.format(CARD_LIMITS.request) })}>
        {(control) => <textarea {...control} rows={8} value={f.form.request} onChange={(e) => f.edit('request', e.target.value)} />}
      </Field>
      <Field f={f} name="criteria" describedBy={f.length === null ? [] : [lengthId]} hint={t('form.criteriaHint')} error={t('form.criteriaError', { lines: CARD_LIMITS.criteria, max: number.format(CARD_LIMITS.criterion) })}>
        {(control) => <textarea {...control} rows={4} value={f.form.criteria} onChange={(e) => f.edit('criteria', e.target.value)} />}
      </Field>
      {f.length !== null && (
        <p id={lengthId} className={f.length > MAX_REQUEST_CHARS ? 'sh-error-line' : 'sh-hint'}>
          {t('form.length', { used: number.format(f.length), max: number.format(MAX_REQUEST_CHARS) })}
        </p>
      )}
      {planned && <p className="sh-hint">{t('plan.formHint')}</p>}
      {asks('assigneeId') && <Choice f={f} name="assigneeId" options={options.assigneeId} disabled={card !== null && card.state !== 'backlog' && card.state !== 'ready'} />}
      {asks('size') && <Choice f={f} name="size" options={options.size} hint={t('form.sizeHint', { s: number.format(CARD_TOKENS.S), m: number.format(CARD_TOKENS.M) })} />}
      <Choice f={f} name="mode" options={[['agent', t('mode.agent')], ['self', t('mode.self')]]} />
      {f.form.mode === 'agent' && <Choice f={f} name="workflow" options={workflows} />}
      {gaps.length > 0 && <p className="sh-hint">{gapsText(code, gaps)}</p>}
      <SaveBar changes={f.changes} saving={f.save.isPending} valid={f.invalid.size === 0 && f.clash.length === 0 && !readOnly} onUndo={f.undo}>
        {state !== undefined && <span className={readOnly && failed === undefined ? 'sh-hint' : 'sh-error-line'}>{state}</span>}
      </SaveBar>
    </form>
  );
}
