// Nội dung một thẻ, chỉ đọc (F17 §5; T-17-20). Chữ do thành viên khác viết: hiện như văn bản, ký tự vô hình hiện ra, vì đây là
// phần sẽ đưa cho agent. Nút theo trạng thái ở `CardActions`, tiến độ ở `CardProgress`, bình luận và lịch sử ở `CardLog`.
import { readyGaps, type BoardSnapshot, type Card } from '@aidev/contracts';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { visibleCode, visibleName } from '../sessions/common/visibleText.ts';
import { soleReviewer } from './model.ts';
import { PrLink } from '../../components/PrLink.tsx';
import { useGapsText } from './useGapsText.ts';

function Part({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h3>{title}</h3>
      {children}
    </section>
  );
}

export function CardDetail({ card, code, board }: { card: Card; code: string; board: BoardSnapshot }) {
  const { t } = useTranslation('f17');
  const gapsText = useGapsText();
  const none = <p className="sh-hint">{t('detail.none')}</p>;
  const name = (list: readonly { id: string; name: string }[], id: string | null) => visibleName(list.find((x) => x.id === id)?.name ?? t('detail.none'));
  const gaps = card.state === 'backlog' ? readyGaps(card, board.sprints.some((s) => s.state === 'open')) : [];
  const reviewer = soleReviewer(card, board.members);
  const facts: [string, ReactNode][] = [
    [t('field.assigneeId'), name(board.members, card.assigneeId)],
    ...(reviewer === null ? [] : [[t('field.reviewer'), visibleName(reviewer)] as [string, ReactNode]]),
    [t('field.size'), card.size ?? t('detail.none')],
    [t('field.mode'), t(`mode.${card.mode}`)],
    ...(card.mode === 'agent' ? [[t('field.workflow'), <code key="w">{card.workflow}</code>] as [string, ReactNode]] : []),
    [t('sidebar.sprints'), name(board.sprints, card.sprintId)],
  ];
  // Lần sửa là PR mới (R23): ghi rõ PR nào đã được thay. Chưa có PR mới thì link vẫn là PR cũ, chưa thay gì.
  const last = card.rework.at(-1)?.prUrl;
  const replaced = last === card.prUrl ? undefined : last;
  return (
    <>
      {gaps.length > 0 && <p className="sh-hint">{gapsText(code, gaps)}</p>}
      <Part title={t('field.request')}>{card.request.trim() === '' ? none : <p className="bd-text">{visibleCode(card.request)}</p>}</Part>
      <Part title={t('field.criteria')}>
        {card.criteria.length === 0 ? none : <ul>{card.criteria.map((c, i) => <li key={i}>{visibleName(c)}</li>)}</ul>}
      </Part>
      {card.rework.length > 0 && (
        <Part title={t('detail.rework')}>
          <ol>{card.rework.map((r, i) => <li key={i} className="bd-text">{visibleCode(r.reason)}</li>)}</ol>
        </Part>
      )}
      <dl className="bd-facts">
        {facts.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
        {card.prUrl !== null && replaced !== undefined && (
          <div>
            <dt>{t('field.replacedPr')}</dt>
            <dd>
              <PrLink url={replaced} />
            </dd>
          </div>
        )}
        {card.prUrl !== null && (
          <div>
            <dt>{t('field.pr')}</dt>
            <dd>
              <PrLink url={card.prUrl} />
            </dd>
          </div>
        )}
      </dl>
    </>
  );
}
