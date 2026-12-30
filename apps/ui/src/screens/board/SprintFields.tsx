// Các ô của một sprint (F17 R8; T-17-21), dùng chung cho hộp mở sprint và phần "sprint sau" của hộp đóng.
import { CARD_LIMITS } from '@aidev/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { DialogField } from '../../components/DialogField.tsx';
import { invalidSprint, type SprintDraft } from './sprint-model.ts';

export function SprintFields({ value, onChange }: { value: SprintDraft; onChange(value: SprintDraft): void }) {
  const { t, i18n } = useTranslation('f17');
  const [edited, setEdited] = useState(false);
  const invalid = invalidSprint(value);
  const set = (patch: Partial<SprintDraft>) => {
    setEdited(true);
    onChange({ ...value, ...patch });
  };
  const nameError = t('sprint.nameError', { max: CARD_LIMITS.sprintName });
  const error = (key: keyof SprintDraft, text: string) => (edited && invalid.has(key) ? text : undefined);
  return (
    <>
      {/* Chưa gõ gì thì chỉ là gợi ý, đủ để biết vì sao nút gửi bị khoá. */}
      <DialogField label={t('sprint.name')} hint={!edited && invalid.has('name') ? nameError : undefined} error={error('name', nameError)}>
        {(control) => <input {...control} type="text" value={value.name} onChange={(e) => set({ name: e.target.value })} />}
      </DialogField>
      <DialogField label={t('sprint.goal')} error={error('goal', t('sprint.goalError', { max: CARD_LIMITS.sprintGoal.toLocaleString(i18n.language) }))}>
        {(control) => <textarea {...control} rows={2} value={value.goal} onChange={(e) => set({ goal: e.target.value })} />}
      </DialogField>
      <div className="sh-dialog-pair">
        <DialogField label={t('sprint.startsOn')} error={error('startsOn', t('sprint.dateError'))}>
          {(control) => <input {...control} type="date" value={value.startsOn} onChange={(e) => set({ startsOn: e.target.value })} />}
        </DialogField>
        <DialogField label={t('sprint.endsOn')} error={error('endsOn', t(value.endsOn === '' ? 'sprint.dateError' : 'sprint.orderError'))}>
          {(control) => <input {...control} type="date" value={value.endsOn} onChange={(e) => set({ endsOn: e.target.value })} />}
        </DialogField>
      </div>
    </>
  );
}
