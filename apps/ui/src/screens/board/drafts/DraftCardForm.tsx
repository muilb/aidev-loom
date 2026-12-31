// Các ô sửa một thẻ nháp (F17 R44). Không hỏi người phụ trách hay sprint: agent không đề xuất, và Backlog chưa cần (R43).
import type { DraftProblem } from '@aidev/contracts';
import { useTranslation } from 'react-i18next';
import { DialogField } from '../../../components/DialogField.tsx';
import type { CardForm } from '../card-form.ts';
import { useCardOptions } from '../useCardOptions.ts';
import type { DraftFormField, DraftRow } from './drafts-model.ts';

export interface DraftCardFormProps {
  row: DraftRow;
  workflows: readonly (readonly [id: string, label: string])[];
  problemText(p: DraftProblem): string;
  onEdit<K extends DraftFormField>(key: K, value: CardForm[K]): void;
}

export function DraftCardForm({ row: { form, problems }, workflows, problemText, onEdit }: DraftCardFormProps) {
  const { t } = useTranslation('f17');
  const { size } = useCardOptions([]);
  const error = (field: DraftProblem['field']) => {
    const p = problems.find((x) => x.field === field);
    return p && problemText(p);
  };
  const flows = workflows.some(([id]) => id === form.workflow) ? workflows : [[form.workflow, form.workflow] as const, ...workflows];
  return (
    <div className="dr-form">
      <DialogField label={t('field.title')} error={error('title')}>
        {(c) => <input {...c} type="text" value={form.title} onChange={(e) => onEdit('title', e.target.value)} />}
      </DialogField>
      <DialogField label={t('field.request')} error={error('request')}>
        {(c) => <textarea {...c} rows={8} value={form.request} onChange={(e) => onEdit('request', e.target.value)} />}
      </DialogField>
      <DialogField label={t('field.criteria')} hint={t('form.criteriaHint')} error={error('criteria')}>
        {(c) => <textarea {...c} rows={4} value={form.criteria} onChange={(e) => onEdit('criteria', e.target.value)} />}
      </DialogField>
      <DialogField label={t('field.size')}>
        {(c) => (
          <select {...c} value={form.size} onChange={(e) => onEdit('size', e.target.value as CardForm['size'])}>
            {size.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        )}
      </DialogField>
      <DialogField label={t('field.workflow')} error={error('workflow')}>
        {(c) => (
          <select {...c} value={form.workflow} onChange={(e) => onEdit('workflow', e.target.value)}>
            {flows.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        )}
      </DialogField>
    </div>
  );
}
