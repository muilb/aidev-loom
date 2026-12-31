// Bảng kiểm của kit (F05 R14, AC-05-25, AC-05-27; T-05-53): mỗi file một dòng, lỗi và những thứ còn thiếu ngay dưới tên. Tên file, `id` là
// dữ liệu của kit.
import type { WorkflowDraftIssue } from '@aidev/contracts';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { visibleName } from '../../sessions/common/visibleText.ts';
import { issueText } from '../editor/issue-text.ts';
import type { KitRow } from './kit-rows.ts';
import type { KitImport } from './useKitImport.ts';

/** Lỗi của cả file (không đọc được, tên Windows không nhận) không nằm ở dòng nào. */
const wholeFile = (i: WorkflowDraftIssue) => i.path.length === 0 && i.line === 1 && i.column === 1;

function Issue({ issue }: { issue: WorkflowDraftIssue }) {
  const { t, i18n } = useTranslation('f05');
  const bad = issue.severity === 'error';
  return (
    <li className={bad ? 'sh-error-line' : 'sh-warn-line'}>
      {bad ? '✕' : '⚠'} {!wholeFile(issue) && t(`editor.where.${issue.severity}`, { line: issue.line })} {issueText(i18n, issue)}
    </li>
  );
}

function RowNotes({ row, noteId }: { row: KitRow; noteId: string }) {
  const { t } = useTranslation('f05');
  const { item, id } = row;
  const clashes = id === item.id ? item.clashes : [];
  return (
    <ul id={noteId} className="wf-kit-notes">
      {item.issues.map((issue, i) => (
        <Issue key={`i${i}`} issue={issue} />
      ))}
      {row.importable && item.needs.some((n) => n.severity === 'error') && <li>{t('kit.needs')}</li>}
      {item.needs.map((issue, i) => (
        <Issue key={`n${i}`} issue={issue} />
      ))}
      {item.more > 0 && <li className="wf-hint">{t('kit.more', { count: item.more })}</li>}
      {clashes.map((c) => (
        <li key={c} className="sh-warn-line">
          ⚠ {t(`kit.clash.${c}`)}
        </li>
      ))}
      {item.issues.length + item.needs.length + clashes.length === 0 && <li>✓ {t('kit.ok')}</li>}
    </ul>
  );
}

function Row({ row, kit }: { row: KitRow; kit: KitImport }) {
  const { t } = useTranslation('f05');
  const base = useId();
  const file = visibleName(row.item.path);
  const [notes, error] = [`${base}-notes`, `${base}-error`];
  return (
    <tr>
      <td>
        <input type="checkbox" aria-label={t('kit.pick', { file })} aria-describedby={notes} checked={row.on} disabled={!row.importable || kit.importing} onChange={() => kit.toggle(row)} />
      </td>
      <td>
        <code>
          <bdi>{file}</bdi>
        </code>
        <RowNotes row={row} noteId={notes} />
      </td>
      <td>
        {row.importable && (
          <input
            type="text"
            className="sh-input"
            aria-label={t('kit.id', { file })}
            aria-invalid={row.problem !== null}
            aria-describedby={row.problem === null ? undefined : error}
            value={row.id}
            disabled={!row.on || kit.importing}
            onChange={(e) => kit.rename(row, e.target.value.trim())}
          />
        )}
        {row.problem !== null && (
          <p id={error} className="sh-error-line">
            {t(`kit.idProblem.${row.problem}`)}
          </p>
        )}
      </td>
    </tr>
  );
}

export function KitTable({ rows, kit }: { rows: readonly KitRow[]; kit: KitImport }) {
  const { t } = useTranslation('f05');
  return (
    <table className="sh-table wf-kit-table">
      <thead>
        <tr>
          <th scope="col">{t('kit.col.pick')}</th>
          <th scope="col">{t('kit.col.file')}</th>
          <th scope="col">{t('kit.col.id')}</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <Row key={row.item.path} row={row} kit={kit} />
        ))}
      </tbody>
    </table>
  );
}
