// Cột nào vào ô nào (F17 R48): ví dụ dưới mỗi cột, và phần chưa dùng tới liệt kê riêng để không mất gì trong im lặng.
import { redactSecrets, type ColumnUse, type TableRead } from '@aidev/contracts';
import { useTranslation } from 'react-i18next';
import { DialogField } from '../../../components/DialogField.tsx';
import { HiddenText } from '../../../components/HiddenText.tsx';
import { visibleName } from '../../sessions/common/visibleText.ts';
import type { Matched } from './table-model.ts';

const USES = ['title', 'request', 'criteria', 'size', 'assignee', 'workflow', 'append'] as const satisfies readonly ColumnUse[];

export interface TableColumnsProps {
  table: TableRead;
  matched: Matched;
  onAssign(column: number, use: ColumnUse): void;
}

export function TableColumns({ table: { columns, rows }, matched: { uses, unused, cards }, onAssign }: TableColumnsProps) {
  const { t } = useTranslation('f17');
  // Hàng đầu tiên thành thẻ, để ví dụ không phải là một tiêu đề nhóm.
  const sample = rows.find((r) => r.at === cards[0]?.at) ?? rows[0];
  const name = (i: number) => (columns[i] ? visibleName(redactSecrets(columns[i])) : t('table.unnamed', { n: i + 1 }));
  const example = (i: number) => redactSecrets(sample?.cells[i] ?? '').trim();
  return (
    <>
      <h3>{t('table.columns')}</h3>
      <p className="sh-hint">{t('table.columnsHint', { at: sample?.at ?? 0 })}</p>
      <ul className="dr-columns">
        {columns.map((_c, i) => (
          <li key={i}>
            <DialogField label={name(i)}>
              {(c) => (
                <select {...c} value={uses[i] ?? ''} onChange={(e) => onAssign(i, (e.target.value || null) as ColumnUse)}>
                  <option value="">{t('table.use.none')}</option>
                  {USES.map((u) => (
                    <option key={u} value={u}>
                      {t(`table.use.${u}`)}
                    </option>
                  ))}
                </select>
              )}
            </DialogField>
            <div className="dr-example">{example(i) === '' ? <span className="sh-hint">{t('table.blank')}</span> : <HiddenText text={example(i)} />}</div>
          </li>
        ))}
      </ul>
      {unused.length > 0 && (
        <section aria-label={t('table.unused')}>
          <h3>{t('table.unused')}</h3>
          <ul className="dr-plain">
            {unused.map((i) => (
              <li key={i} className="dr-actions">
                <span>{name(i)}</span>
                <button type="button" className="sh-btn" aria-label={t('table.appendColumn', { column: name(i) })} onClick={() => onAssign(i, 'append')}>
                  {t('table.use.append')}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
