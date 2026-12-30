// Thanh cuối màn thẻ nháp (F17 R44, R45; T-17-88): đưa thẻ đang chọn vào Backlog, tiến độ, "Tạo tiếp", hỏi khi trùng tiêu đề, chép ra Markdown.
import type { DraftSend, DraftSource } from '@aidev/contracts';
import { useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CopyMarkdown } from '../CopyMarkdown.tsx';
import { useShell } from '../../../shell/context.tsx';
import { spokenCount } from '../plan/plan-send-model.ts';
import { askedAbout, createdCount, type DraftCards, leftToCreate } from './draft-send-model.ts';
import { SameTitleAsk } from './SameTitleAsk.tsx';
import { useDraftsMarkdown } from './useDraftsMarkdown.ts';
import { useDraftSend } from './useDraftSend.ts';
import { type StationBlock, useStationBlock } from './useStationBlock.ts';
import { useStopText } from './useStopText.ts';
import './draft-create.css';

export interface DraftCreateBarProps {
  projectId: string;
  source: DraftSource;
  /** Các thẻ đang chọn, đúng thứ tự, gồm cả thẻ đã tạo nếu vẫn chọn. */
  cards: DraftCards;
  /** Vì sao màn thẻ nháp chưa cho tạo (thẻ còn lỗi); `null` = được. */
  blocked: string | null;
}

function BlockedLine({ id, reason, fix, projectId }: Pick<StationBlock, 'reason' | 'fix'> & { id: string; projectId: string }) {
  const { t } = useTranslation('f17');
  const { navigate } = useShell();
  return (
    <p id={id} className="sh-hint">
      {reason}{' '}
      {fix !== null && (
        <button type="button" className="sh-btn" onClick={() => (fix === 'station' ? navigate('settings', 'station') : navigate('projects', projectId))}>
          {t(fix === 'station' ? 'guide.openSettings' : 'unlinked.open')}
        </button>
      )}
    </p>
  );
}

/** Đã tạo bao nhiêu và vì sao dừng. Trình đọc màn hình nghe tiến độ thưa hơn, còn dừng và xong thì nghe ngay. */
function Progress({ send, count, online }: { send: DraftSend | null; count: { done: number; total: number }; online: boolean }) {
  const { t } = useTranslation('f17');
  const stopText = useStopText(online);
  // Các thẻ chưa tạo đều đã bỏ chọn thì không còn gì đang dừng.
  const stopped = send?.state === 'stopped' && count.done < count.total;
  const text = (done: number) => {
    if (send === null || (count.done === 0 && send.state !== 'sending' && !stopped)) return '';
    if (stopped) return `${t('draftSend.progress', { ...count, done })} ${stopText(send.reason)}`;
    return send.state === 'sending' || count.done < count.total ? t('draftSend.progress', { ...count, done }) : t('draftSend.finished', { count: done });
  };
  return (
    <>
      <p role="status" className="visually-hidden">{text(send?.state === 'sending' ? spokenCount(count) : count.done)}</p>
      {send?.state === 'sending' ? (
        <label>
          {text(count.done)} <progress value={count.done} max={count.total} />
        </label>
      ) : (
        text(count.done) !== '' && <p className={stopped ? 'bd-band' : undefined}>{text(count.done)}</p>
      )}
    </>
  );
}

export function DraftCreateBar({ projectId, source, cards, blocked }: DraftCreateBarProps) {
  const { t } = useTranslation('f17');
  const why = useId();
  const area = useRef<HTMLElement>(null);
  const { send, ready, pending, error, create } = useDraftSend(projectId, source);
  const station = useStationBlock(projectId);
  const stopText = useStopText(station.online);
  const markdown = useDraftsMarkdown(cards);
  /** Thẻ người dùng đã bấm "Vẫn tạo", kèm tiêu đề lúc đó: sửa tiêu đề thì phải hỏi lại. */
  const [allowed, setAllowed] = useState<ReadonlyMap<number, string>>(new Map());
  const left = leftToCreate(cards, send);
  const reason = station.reason ?? (left.length > 0 ? blocked : null);
  const busy = pending || send?.state === 'sending';
  const disabled = busy || !ready || !station.online || !station.board || reason !== null || left.length === 0;
  const asked = askedAbout(cards, send);
  const start = (ok: ReadonlyMap<number, string>) => {
    // Nút sắp mất chỗ, nên focus đứng ở cả phần này (NFR-09).
    area.current?.focus();
    create(cards.map((c) => ({ ...c, allowSameTitle: c.allowSameTitle === true || ok.get(c.index) === c.draft.title })));
  };
  const createAnyway = () => {
    if (!asked || asked.title === null) return;
    const next = new Map(allowed).set(asked.index, asked.title);
    setAllowed(next);
    start(next);
  };
  const started = send !== null && send.items.some((i) => i.step !== 'waiting');
  return (
    <section ref={area} className="bd-draft-bar" tabIndex={-1} aria-label={t('draftSend.area')}>
      <Progress send={send} count={createdCount(cards, send)} online={station.online} />
      {asked && !busy && <SameTitleAsk asked={asked} board={station.board} disabled={disabled} onCreate={createAnyway} />}
      {error && !busy && <p className="sh-error-line" role="alert">{stopText(error.reason ?? error.code)}</p>}
      {reason !== null && !busy && <BlockedLine id={why} reason={reason} fix={station.fix} projectId={projectId} />}
      <div className="bd-actions">
        <CopyMarkdown text={markdown} disabled={cards.length === 0} />
        {!busy && (left.length > 0 || !started) && (
          <button type="button" className="sh-btn sh-btn-primary" disabled={disabled} aria-describedby={reason === null ? undefined : why} onClick={() => start(allowed)}>
            {t(started ? 'draftSend.resume' : 'draftSend.create', { count: left.length })}
          </button>
        )}
      </div>
    </section>
  );
}
