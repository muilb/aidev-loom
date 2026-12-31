// Màn nhận việc (F17 R10, R10b, AC-17-32; T-17-28): đọc trọn chữ sẽ đưa cho agent rồi nhận từng thẻ. Thay chỗ của bảng, vì chữ
// dài và phải đọc hết, không đặt trong hộp nhỏ.
import type { BoardSnapshot } from '@aidev/contracts';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useEngine } from '../../engine/EngineProvider.tsx';
import { toApiError } from '../../engine/transport.ts';
import { AcceptCard } from './AcceptCard.tsx';
import { acceptRows, versionKey, type AcceptChoice, type AcceptPreview } from './accept-model.ts';
import { useBoardCommand } from './useBoardCommand.ts';

export interface AcceptViewProps {
  projectId: string;
  board: BoardSnapshot;
  readOnly: boolean;
  onClose(): void;
}

function AcceptList({ projectId, board, readOnly, onClose, items }: AcceptViewProps & { items: readonly AcceptPreview[] }) {
  const { t } = useTranslation('f17');
  const [opened] = useState(() => new Set(items.map(versionKey)));
  const [choices, setChoices] = useState<ReadonlyMap<string, AcceptChoice>>(new Map());
  const [refused, setRefused] = useState(0);
  const { run, pending, error } = useBoardCommand('board.card.accept', projectId, (_, { changed }) => {
    if (changed.length === 0) onClose();
    else setRefused(changed.length);
  });
  const cards = new Map(board.cards.map(({ card }) => [card.id, card]));
  const rows = acceptRows(items, opened, choices);
  const chosen = rows.flatMap((r) => (r.checked && r.sent ? [r.sent] : []));
  const blocked = readOnly || pending || chosen.length === 0;
  return (
    <form
      className="bd-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (blocked) return;
        setRefused(0);
        run({ projectId, items: chosen });
      }}
    >
      {rows.length === 0 && <p>{t('accept.empty')}</p>}
      <ul className="bd-log">
        {rows.map((row) => {
          const card = cards.get(row.item.cardId);
          return card && (
            <AcceptCard
              key={row.item.cardId}
              row={row}
              card={card}
              code={`${board.project.key}-${card.number}`}
              hasOpenSprint={board.sprints.some((s) => s.state === 'open')}
              disabled={readOnly || pending}
              onChoose={(next) => setChoices((old) => new Map(old).set(row.key, { ...old.get(row.key), ...next }))}
            />
          );
        })}
      </ul>
      <div className="bd-actions bd-accept-bar">
        {rows.length > 0 && (
          <button type="submit" className="sh-btn sh-btn-primary" disabled={blocked}>
            {t('accept.submit', { count: chosen.length })}
          </button>
        )}
        <button type="button" className="sh-btn" onClick={onClose}>
          {t('accept.back')}
        </button>
        {(error !== undefined || refused > 0) && <span className="sh-error-line" role="alert">{error ?? t('accept.refused', { count: refused })}</span>}
      </div>
    </form>
  );
}

export function AcceptView(props: AcceptViewProps) {
  const { t } = useTranslation('f17');
  const { projectId } = props;
  const engine = useEngine();
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => void title.current?.focus({ preventScroll: true }), []);
  // Không giữ bản cũ: mở lại màn thì đọc bản mới trước khi hiện.
  const q = useQuery({ queryKey: ['board.acceptPreview', { projectId }], queryFn: () => engine.call('board.acceptPreview', { projectId }), gcTime: 0 });
  return (
    <section className="bd-accepts" aria-labelledby="bd-accept-title">
      <h2 id="bd-accept-title" ref={title} tabIndex={-1}>
        {t('accept.title')}
      </h2>
      <p className="sh-hint">{t('accept.hint')}</p>
      {q.data ? (
        <AcceptList {...props} items={q.data.items} />
      ) : (
        <>
          {q.isError ? <p className="sh-error-line" role="alert">{t('accept.loadError', { code: toApiError(q.error).code })}</p> : <p role="status">{t('common:status.loading')}</p>}
          <button type="button" className="sh-btn" onClick={props.onClose}>
            {t('accept.back')}
          </button>
        </>
      )}
    </section>
  );
}
