// Bước hai: cách đọc, ghép cột, tên lạ và các hàng bị bỏ (F17 R47, R48; T-17-93).
import { DRAFT_LIMITS, redactSecrets, TABLE_LIMITS } from '@aidev/contracts';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { intlLocale, isLanguage } from '../../../i18n/i18n.ts';
import { visibleName } from '../../sessions/common/visibleText.ts';
import type { OpenedDrafts } from './draft-actions.ts';
import {
  answerName, assignColumn, headerRows, keepRow, matchBlock, matchTable, readAgain, readChosen, sha256, sourceText,
  type Decoded, type Matched, type MatchBlock, type TableChoices,
} from './table-model.ts';
import { TableAside } from './TableAside.tsx';
import { TableColumns } from './TableColumns.tsx';
import { TableNames } from './TableNames.tsx';
import { TableReadAs } from './TableReadAs.tsx';

export interface TableMatchProps {
  read: Exclude<Decoded, { problem: unknown }>;
  fileName: string | null;
  choices: TableChoices;
  onChoices(next: TableChoices): void;
  members: readonly { id: string; name: string }[];
  onDrafts(drafts: OpenedDrafts): void;
  onBack(): void;
}

function useBlockText() {
  const { t, i18n } = useTranslation('f17');
  const n = (v: number) => new Intl.NumberFormat(intlLocale(isLanguage(i18n.language) ? i18n.language : 'vi')).format(v);
  return (block: MatchBlock, m: Matched) =>
    t(`table.block.${block}`, {
      count: block === 'names' ? m.unknownNames.length : (m.tooMany ?? 0),
      max: n(block === 'too_many' ? DRAFT_LIMITS.file : block === 'columns' ? TABLE_LIMITS.columns : TABLE_LIMITS.chars),
    });
}

export function TableMatch({ read: { text, encoding, damaged }, fileName, choices, onChoices, members, onDrafts, onBack }: TableMatchProps) {
  const { t } = useTranslation('f17');
  const { format, headerAt } = choices;
  const table = useMemo(() => readChosen(text, { ...(format && { format }), ...(headerAt !== undefined && { headerAt }) }), [text, format, headerAt]);
  const heads = useMemo(() => headerRows(text, table.format), [text, table.format]);
  const matched = useMemo(() => matchTable(table, choices, members), [table, choices, members]);
  const [busy, setBusy] = useState(false);
  const blockText = useBlockText();
  const block = matchBlock(table, matched);
  const next = async () => {
    setBusy(true);
    try {
      const { cards } = matched;
      const [hash, version] = await Promise.all([sha256(sourceText(text, table, matched)), sha256(JSON.stringify(cards))]);
      onDrafts({ source: { kind: 'file', hash }, cards, latest: true, version });
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      {fileName !== null && <p className="sh-hint">{t('table.fileName', { name: visibleName(redactSecrets(fileName)) })}</p>}
      <TableReadAs table={table} encoding={encoding} heads={heads} onChange={(c) => onChoices(readAgain(choices, c))} />
      {damaged && <p className="sh-warn-line">{t('table.damaged')}</p>}
      {table.rows.length > 0 && (
        <>
          <TableColumns table={table} matched={matched} onAssign={(i, use) => onChoices(assignColumn(choices, matched.uses, i, use))} />
          <TableNames names={matched.names} people={choices.people} members={members} onAnswer={(name, id) => onChoices(answerName(choices, name, id))} />
        </>
      )}
      <TableAside rows={matched.aside} onKeep={(at, on) => onChoices(keepRow(choices, at, on))} />
      <div className="dr-bar">
        <button type="button" className="sh-btn sh-btn-primary" disabled={block !== null || busy} onClick={() => void next()}>
          {t('table.view', { count: matched.cards.length })}
        </button>
        <button type="button" className="sh-btn" onClick={onBack}>
          {t('table.back')}
        </button>
        <span role="status">{block && blockText(block, matched)}</span>
      </div>
    </>
  );
}
