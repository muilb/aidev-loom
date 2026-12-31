// Chọn lại cách đọc khi app đoán sai (F17 R47): bảng mã của file, kiểu bảng, dòng tên cột.
import { redactSecrets, rowText, TABLE_ENCODINGS, type TableEncoding, type TableRead, type TableRow } from '@aidev/contracts';
import { useTranslation } from 'react-i18next';
import { DialogField } from '../../../components/DialogField.tsx';
import { visibleName } from '../../sessions/common/visibleText.ts';
import { formatKey, formatOf, FORMATS, type TableChoices } from './table-model.ts';

export interface TableReadAsProps {
  table: TableRead;
  /** `null` = chữ dán, không có bảng mã. */
  encoding: TableEncoding | null;
  /** Các hàng đầu; rỗng = kiểu này không chọn dòng tên cột. */
  heads: readonly TableRow[];
  onChange(next: Partial<Pick<TableChoices, 'encoding' | 'format' | 'headerAt'>>): void;
}

export function TableReadAs({ table, encoding, heads, onChange }: TableReadAsProps) {
  const { t } = useTranslation('f17');
  return (
    <div className="dr-read">
      {encoding !== null && (
        <DialogField label={t('table.encoding')}>
          {(c) => (
            // Đổi bảng mã thì chữ khác hẳn nên bỏ phần đã ghép; kiểu bảng đã chọn tay thì giữ.
            <select {...c} value={encoding} onChange={(e) => onChange({ encoding: e.target.value as TableEncoding })}>
              {TABLE_ENCODINGS.map((v) => (
                <option key={v} value={v}>
                  {t(`table.encodings.${v}`)}
                </option>
              ))}
            </select>
          )}
        </DialogField>
      )}
      <DialogField label={t('table.format')}>
        {(c) => (
          <select {...c} value={formatKey(table.format)} onChange={(e) => ((format) => format && onChange({ format }))(formatOf(e.target.value))}>
            {FORMATS.map(formatKey).map((k) => (
              <option key={k} value={k}>
                {t(`table.formats.${k}`)}
              </option>
            ))}
          </select>
        )}
      </DialogField>
      {heads.length > 0 && (
        <DialogField label={t('table.header')}>
          {(c) => (
            <select {...c} value={table.headerAt ?? ''} onChange={(e) => onChange({ headerAt: e.target.value === '' ? null : Number(e.target.value) })}>
              <option value="">{t('table.noHeader')}</option>
              {heads.map((r) => (
                <option key={r.at} value={r.at}>
                  {t('table.headerRow', { at: r.at, text: visibleName(redactSecrets(rowText(r.cells))).slice(0, 80) })}
                </option>
              ))}
            </select>
          )}
        </DialogField>
      )}
    </div>
  );
}
