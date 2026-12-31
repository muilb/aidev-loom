// Tên không khớp đúng một thành viên: hỏi một lần cho mỗi tên (F17 R48, AC-17-60).
import { redactSecrets } from '@aidev/contracts';
import { useTranslation } from 'react-i18next';
import { DialogField } from '../../../components/DialogField.tsx';
import { visibleName } from '../../sessions/common/visibleText.ts';
import type { Matched, TableChoices } from './table-model.ts';

const NOBODY = 'nobody';

export interface TableNamesProps {
  names: Matched['names'];
  people: TableChoices['people'];
  members: readonly { id: string; name: string }[];
  /** `undefined` = chưa trả lời. */
  onAnswer(name: string, memberId: string | null | undefined): void;
}

export function TableNames({ names, people, members, onAnswer }: TableNamesProps) {
  const { t } = useTranslation('f17');
  if (names.length === 0) return null;
  const valueOf = (name: string) => ((p) => (p === undefined ? '' : (p ?? NOBODY)))(people.get(name));
  return (
    <section aria-label={t('table.names')}>
      <h3>{t('table.names')}</h3>
      <p className="sh-hint">{t('table.namesHint')}</p>
      <div className="dr-read">
        {names.map(({ name, count }) => (
          <DialogField key={name} label={t('table.nameIn', { name: visibleName(redactSecrets(name)), count })}>
            {(c) => (
              <select {...c} value={valueOf(name)} onChange={(e) => onAnswer(name, e.target.value === '' ? undefined : e.target.value === NOBODY ? null : e.target.value)}>
                <option value="">{t('form.choose')}</option>
                <option value={NOBODY}>{t('table.nobody')}</option>
                {members.map((m) => (
                  <option key={m.id} value={m.id}>
                    {visibleName(m.name)}
                  </option>
                ))}
              </select>
            )}
          </DialogField>
        ))}
      </div>
    </section>
  );
}
