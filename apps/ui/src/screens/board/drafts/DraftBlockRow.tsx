// Khối thẻ nháp trong hội thoại (F04 R11, F17 R43): "8 thẻ nháp · [Xem và tạo]", hoặc khối sai ở đâu và nút "Nhờ AI sửa lỗi".
import type { DraftBlockProblem, DraftBlockRead } from '@aidev/contracts';
import { useContext, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toApiError } from '../../../engine/transport.ts';
import { DraftActionsContext, type DraftActions, type OpenedDrafts } from './draft-actions.ts';
import { useProblemText } from './useProblemText.ts';
import './drafts.css';

/** Số lỗi hiện và gửi cho agent; còn lại chỉ báo số. */
const SHOWN = 8;

export interface DraftBlockRowProps {
  stepRunId: string;
  turn: number;
  read: Exclude<DraftBlockRead, { state: 'none' }>;
  latest: boolean;
}

function Broken({ problems, latest, actions }: { problems: readonly DraftBlockProblem[]; latest: boolean; actions: DraftActions }) {
  const { t } = useTranslation('f17');
  const problemText = useProblemText();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const lines = problems.slice(0, SHOWN).map(problemText);
  if (problems.length > SHOWN) lines.push(t('drafts.moreProblems', { count: problems.length - SHOWN }));
  const fix = async () => {
    setBusy(true);
    setFailed(null);
    try {
      await actions.ask([t('drafts.fixMessage'), ...lines.map((l) => `- ${l}`)].join('\n'));
    } catch (err) {
      setFailed(toApiError(err).code);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="dr-block dr-block-broken" role="group" aria-label={t('drafts.broken')}>
      <p>{t('drafts.broken')}</p>
      <ul>
        {lines.map((l, i) => (
          <li key={i}>{l}</li>
        ))}
      </ul>
      {latest && (
        <button type="button" className="sh-btn" disabled={busy || !actions.canSend} onClick={() => void fix()}>
          {t('drafts.fix')}
        </button>
      )}
      {failed !== null && (
        <p className="sh-error-line" role="alert">
          {t('drafts.fixFailed', { code: failed })}
        </p>
      )}
    </div>
  );
}

function OpenButton({ drafts, actions: { open, answering = false, returnTo } }: { drafts: OpenedDrafts; actions: DraftActions & Required<Pick<DraftActions, 'open'>> }) {
  const { t } = useTranslation('f17');
  const button = useRef<HTMLButtonElement>(null);
  // Chạy sau mỗi lần vẽ: lúc màn thẻ nháp đóng, dòng này có thể vừa được dựng lại.
  useEffect(() => {
    if (!returnTo?.current || JSON.stringify(returnTo.current) !== JSON.stringify(drafts.source)) return;
    returnTo.current = null;
    button.current?.focus({ preventScroll: true });
  });
  return (
    <button ref={button} type="button" className={drafts.latest ? 'sh-btn sh-btn-primary' : 'sh-btn'} disabled={answering} onClick={() => open(drafts)}>
      {t(drafts.latest ? 'drafts.open' : 'drafts.view')}
    </button>
  );
}

export function DraftBlockRow({ stepRunId, turn, read, latest }: DraftBlockRowProps) {
  const { t } = useTranslation('f17');
  const actions = useContext(DraftActionsContext);
  if (!actions) return null;
  if (read.state === 'broken') return <Broken problems={read.problems} latest={latest} actions={actions} />;
  const { open } = actions;
  return (
    <div className="dr-block">
      <span>{t('drafts.count', { count: read.cards.length })}</span>
      {open && (
        <OpenButton drafts={{ source: { kind: 'chat', sessionId: actions.sessionId, stepRunId, turn }, cards: read.cards, latest }} actions={{ ...actions, open }} />
      )}
      {!latest && <span className="sh-hint">{t('drafts.old')}</span>}
    </div>
  );
}
