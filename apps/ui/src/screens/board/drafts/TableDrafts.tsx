// Dán bảng hoặc mở file, ghép cột, rồi sang màn thẻ nháp (F17 R42, R47, R48; T-17-93). Chữ và file chỉ nằm trong bộ nhớ của màn này.
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { OpenedDrafts } from './draft-actions.ts';
import { CreateDraftsView } from './CreateDraftsView.tsx';
import { decodeSource, NO_CHOICES, type TableSource } from './table-model.ts';
import { TableMatch } from './TableMatch.tsx';
import { TablePaste } from './TablePaste.tsx';
import './drafts.css';

export interface TableDraftsProps {
  projectId: string;
  members: readonly { id: string; name: string }[];
  onClose(): void;
}

export function TableDrafts({ projectId, members, onClose }: TableDraftsProps) {
  const { t } = useTranslation('f17');
  const [pasted, setPasted] = useState('');
  const [source, setSource] = useState<TableSource | null>(null);
  const [choices, setChoices] = useState(NO_CHOICES);
  const [drafts, setDrafts] = useState<OpenedDrafts | null>(null);
  const lastPaste = useRef<string | null>(null);
  const read = useMemo(() => source && decodeSource(source, choices.encoding), [source, choices.encoding]);
  const problem = read && 'problem' in read ? read.problem : null;
  const ready = read && !('problem' in read) ? read : null;
  const title = useRef<HTMLHeadingElement>(null);
  const step = drafts ? 'drafts' : ready ? 'match' : 'paste';
  // Sang bước khác thì trình đọc màn hình đọc tên bước; màn thẻ nháp tự lo phần của nó.
  useEffect(() => void title.current?.focus({ preventScroll: true }), [step]);
  if (drafts) return <CreateDraftsView projectId={projectId} drafts={drafts} onClose={() => setDrafts(null)} />;
  return (
    <section className="dr-view" aria-labelledby="dr-table-title">
      <h2 id="dr-table-title" ref={title} tabIndex={-1}>
        {t(ready ? 'table.matchTitle' : 'table.title')}
      </h2>
      {ready ? (
        <TableMatch
          read={ready}
          fileName={source?.kind === 'file' ? source.name : null}
          choices={choices}
          onChoices={setChoices}
          members={members}
          onDrafts={setDrafts}
          onBack={() => setSource(null)}
        />
      ) : (
        <TablePaste
          text={pasted}
          onText={setPasted}
          problem={problem}
          onClose={onClose}
          onSource={(next) => {
            // Bảng khác thì bỏ phần đã ghép; đưa lại đúng chữ vừa dán thì giữ.
            if (next.kind === 'file' || next.text !== lastPaste.current) setChoices(NO_CHOICES);
            lastPaste.current = next.kind === 'paste' ? next.text : null;
            setSource(next);
          }}
        />
      )}
    </section>
  );
}
