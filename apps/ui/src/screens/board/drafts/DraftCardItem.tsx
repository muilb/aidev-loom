// Một thẻ nháp (F17 R44, R46): hiện trọn chữ sẽ gửi, ô chọn, lý do chưa chọn, lỗi, và phần sửa.
import type { DraftProblem } from '@aidev/contracts';
import { useId, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Body, HiddenText } from '../../../components/HiddenText.tsx';
import type { CardForm } from '../card-form.ts';
import { DraftCardForm } from './DraftCardForm.tsx';
import { fromTable } from './draft-actions.ts';
import type { DraftFormField, DraftRow } from './drafts-model.ts';

export interface DraftCardItemProps {
  row: DraftRow;
  /** Khối cũ: chỉ xem (R43). */
  readOnly: boolean;
  projectKey: string;
  members: ReadonlyMap<string, string>;
  workflows: readonly (readonly [id: string, label: string])[];
  problemText(p: DraftProblem): string;
  /** Nhãn "Đã tạo …" của thẻ đã gửi. */
  created: ReactNode;
  onCheck(on: boolean): void;
  onEdit<K extends DraftFormField>(key: K, value: CardForm[K]): void;
  onReset(): void;
}

/** Dòng để đối chiếu, không lưu vào thẻ. */
function Origin({ source }: Pick<DraftRow, 'source'>) {
  const { t } = useTranslation('f17');
  if (fromTable(source)) return <p className="sh-hint">{t('table.fromRow', { at: source.at })}</p>;
  return (
    <>
      <p className="sh-hint">
        {t('drafts.field.sizeReason')}: <HiddenText text={source.sizeReason} />
      </p>
      <p className="sh-hint">
        {t('drafts.field.from')}: <HiddenText text={source.from} />
      </p>
    </>
  );
}

function Content({ row: { source, draft }, members }: { row: DraftRow } & Pick<DraftCardItemProps, 'members'>) {
  const { t } = useTranslation('f17');
  return (
    <>
      <p className="sh-hint">
        {t('field.size')}: {draft.size ?? t('detail.none')} · {t('field.workflow')}: <code>{draft.workflow}</code>
        {draft.assigneeId !== null && ` · ${t('table.use.assignee')}: ${members.get(draft.assigneeId) ?? draft.assigneeId}`}
      </p>
      <Body text={draft.request} />
      <strong>{t('field.criteria')}</strong>
      <ul className="dr-criteria">
        {draft.criteria.map((c, i) => (
          <li key={i}>
            <HiddenText text={c} />
          </li>
        ))}
      </ul>
      <Origin source={source} />
    </>
  );
}

/** Các dòng báo của thẻ; `aria-describedby` của ô chọn trỏ tới cả khối. */
function Notes({ id, row, projectKey, problemText }: { id: string } & Pick<DraftCardItemProps, 'row' | 'projectKey' | 'problemText'>) {
  const { t, i18n } = useTranslation('f17');
  const list = new Intl.ListFormat(i18n.language, { type: 'conjunction' });
  const { source, draft, same, hidden, problems } = row;
  const gaps = [draft.criteria.length === 0 && t('gap.criteria'), draft.assigneeId === null && t('gap.assignee'), draft.size === null && t('gap.size')].filter((g) => g !== false);
  return (
    <div id={id} className="dr-notes">
      {same.length > 0 && <p className="sh-warn-line">{t('drafts.same', { cards: list.format(same.map((c) => `${projectKey}-${c.number}`)) })}</p>}
      {hidden && <p className="sh-warn-line">{t('drafts.hidden')}</p>}
      {problems.map((p) => (
        <p key={`${p.field} ${p.reason}`} className="sh-error-line">
          {problemText(p)}
        </p>
      ))}
      {fromTable(source) && source.sizeText !== undefined && draft.size === null && (
        <p className="sh-warn-line">
          {t('table.sizeText')} <HiddenText text={source.sizeText} />
        </p>
      )}
      {!fromTable(source) && source.after.length > 0 && <p>{t('drafts.after', { cards: list.format(source.after.map(String)) })}</p>}
      {!row.locked && gaps.length > 0 && <p className="sh-hint">{t('drafts.missing', { gaps: list.format(gaps) })}</p>}
    </div>
  );
}

export function DraftCardItem({ row, readOnly, projectKey, members, workflows, problemText, created, onCheck, onEdit, onReset }: DraftCardItemProps) {
  const { t } = useTranslation('f17');
  const [editing, setEditing] = useState(false);
  const id = useId();
  const fixed = readOnly || row.locked;
  const title = (
    <strong>
      {row.index + 1}. <HiddenText text={row.draft.title} />
    </strong>
  );
  return (
    <li className="sh-card dr-card">
      {readOnly ? (
        title
      ) : (
        <label>
          <input type="checkbox" checked={row.checked} disabled={fixed} aria-describedby={id} onChange={(e) => onCheck(e.target.checked)} /> {title}
        </label>
      )}
      {created}
      <Notes id={id} row={row} projectKey={projectKey} problemText={problemText} />
      {editing && !fixed ? <DraftCardForm row={row} workflows={workflows} problemText={problemText} onEdit={onEdit} /> : <Content row={row} members={members} />}
      {!fixed && (
        <div className="dr-actions">
          <button type="button" className="sh-btn" aria-expanded={editing} onClick={() => setEditing(!editing)}>
            {t(editing ? 'drafts.done' : 'form.edit')}
          </button>
          {editing && (
            <button type="button" className="sh-btn" onClick={onReset}>
              {t(fromTable(row.source) ? 'table.reset' : 'drafts.reset')}
            </button>
          )}
        </div>
      )}
    </li>
  );
}
