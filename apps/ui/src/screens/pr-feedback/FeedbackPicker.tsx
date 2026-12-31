// Màn chọn góp ý (F10 R13–R15, F03 R16; T-10-40): chọn góp ý, ghi thêm, chọn nơi sửa, xem trọn chữ agent sẽ nhận rồi giao.
import { MAX_REQUEST_CHARS, PR_FEEDBACK_LIMITS, prFeedbackRequest, type PrFeedbackView, type SessionDetail } from '@aidev/contracts';
import { useMutation } from '@tanstack/react-query';
import { Dialog } from 'radix-ui';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { DialogField } from '../../components/DialogField.tsx';
import { DialogShell } from '../../components/DialogFrame.tsx';
import { Body } from '../../components/HiddenText.tsx';
import { PrLink } from '../../components/PrLink.tsx';
import { teamRulesText } from '../../components/team-rules.ts';
import { useEngine } from '../../engine/EngineProvider.tsx';
import { toApiError } from '../../engine/transport.ts';
import { useShell } from '../../shell/context.tsx';
import { openBoardCard } from '../../shell/open-card.ts';
import { FeedbackItem } from './FeedbackItem.tsx';
import { ForeignCommits } from './ForeignCommits.tsx';
import { entryKey, isPicked, type usePicks } from './picks.ts';
import { ReadError } from './ReadError.tsx';
import { useOpenSession } from './useOpenSession.ts';
import type { usePrFeedback } from './usePrFeedback.ts';
import './pr-feedback.css';

export interface FeedbackPickerProps {
  session: Pick<SessionDetail, 'id' | 'projectId'>;
  view: PrFeedbackView;
  feedback: ReturnType<typeof usePrFeedback>;
  picker: ReturnType<typeof usePicks>;
  onClose(): void;
}

function PickerForm({ session, view, feedback, picker: { picks, patch, pick, reset, renewFrame }, onClose }: FeedbackPickerProps) {
  const { t, i18n } = useTranslation('f10');
  const engine = useEngine();
  const shell = useShell();
  const openSession = useOpenSession();
  const id = useId();
  const { entries, reading, target } = view;
  const num = (n: number) => n.toLocaleString(i18n.language);
  const chosen = entries.filter((e) => isPicked(picks, e)).map((e) => e.item);
  const selected = new Set(chosen.map((i) => i.id));
  const { text, problems } = prFeedbackRequest({ request: view.request, note: picks.note, items: entries.map((e) => e.item), selected, frameId: picks.frameId });
  const newPr = target.newPrReason !== null || picks.newPr;
  // Chưa đọc được PR thì chỉ giao được khi mở PR mới (R15).
  const block = newPr ? target.blockNewPr : (target.blockContinue ?? (reading === null ? { reason: 'pr_unreadable' as const } : null));
  const reasons = [...(block ? [t(`reason.${block.reason}`)] : []), ...problems.map((p) => {
    if (p.reason === 'empty') return t('problem.empty');
    const max = p.reason === 'request_too_long' ? MAX_REQUEST_CHARS : PR_FEEDBACK_LIMITS.given;
    return t(`problem.${p.reason}`, { code: p.reason === 'item_too_long' ? p.code : '', length: num(p.length), over: num(p.length - max) });
  })];
  const give = useMutation({
    mutationFn: () => engine.call('pr.feedback.start', {
      sessionId: session.id, frameId: picks.frameId, headSha: reading?.headSha ?? null, items: chosen.map(({ id: item, contentHash }) => ({ id: item, contentHash })),
      ...(picks.note.trim() !== '' && { note: picks.note }), ...(newPr && { newPr: true as const }),
    }),
    onSuccess: ({ session: next }) => (reset(), onClose(), feedback.reload(), openSession(next.id)),
    onError: (err) => (renewFrame(), toApiError(err).code === 'conflict' && feedback.reload()),
  });
  const failed = give.error && toApiError(give.error);
  const rules = failed && teamRulesText(failed);
  const blocked = reasons.length > 0 || give.isPending;
  return (
    <form onSubmit={(e) => (e.preventDefault(), !blocked && give.mutate())}>
      <div className="sh-dialog-body">
        <div className="sh-line">
          <PrLink url={view.prUrl} />
          <button type="button" className="sh-btn" disabled={feedback.reading} onClick={feedback.reload}>{t('picker.reload')}</button>
          <span role="status">{feedback.reading && t('picker.reading')}</span>
          <ReadError view={view} />
        </div>
        {view.rounds >= PR_FEEDBACK_LIMITS.roundsBeforeHint && <p className="sh-warn-line">{t('picker.rounds', { count: view.rounds })}</p>}
        {view.foreign && <ForeignCommits foreign={view.foreign} runs={target.newPrReason !== 'pr_config_changed'} />}
        {reading !== null && entries.length === 0 && <p>{t('picker.empty')}</p>}
        {entries.length > 0 && <ul className="pf-list" aria-label={t('picker.list')}>
          {entries.map((e) => {
            const at = chosen.indexOf(e.item);
            return <FeedbackItem key={e.item.id} entry={e} code={at < 0 ? undefined : `G${at + 1}`} late={!picks.seen.has(entryKey(e))} onPick={(on) => pick(e, on)} />;
          })}
        </ul>}
        {reading?.hasOlder && <p className="sh-hint">{t('picker.older')}</p>}
        <DialogField label={t('picker.note')}>
          {(control) => <textarea {...control} rows={3} value={picks.note} onChange={(e) => patch({ note: e.target.value })} />}
        </DialogField>
        <div className="sh-dialog-field">
          <span id={`${id}-where`}>{t('where.label')}</span>
          <div className="sh-seg pf-where" role="radiogroup" aria-labelledby={`${id}-where`} aria-describedby={target.newPrReason ? `${id}-why` : undefined}>
            <label><input type="radio" name={id} checked={!newPr} disabled={target.newPrReason !== null} onChange={() => patch({ newPr: false })} />{t('where.continue')}</label>
            <label><input type="radio" name={id} checked={newPr} onChange={() => patch({ newPr: true })} />{t('where.newPr')}</label>
          </div>
          {target.newPrReason && <span id={`${id}-why`} className="sh-hint">{t('where.locked', { reason: t(`reason.${target.newPrReason}`) })}</span>}
        </div>
        <section aria-label={t('picker.preview')}>
          <strong>{t('picker.preview')}</strong> <span className="sh-hint">{t('picker.length', { used: num(text.length), max: num(MAX_REQUEST_CHARS) })}</span>
          {chosen.length > 0 && <p className="sh-hint">{t('picker.escaped')}</p>}
          <Body text={text} />
        </section>
      </div>
      <div className="dlg-actions">
        <div className="pf-why" id={`${id}-blocked`} role="status">{reasons.map((r) => <p key={r} className="sh-warn-line">{r}</p>)}</div>
        {block?.reason === 'fix_running' && <button type="button" className="sh-btn" onClick={() => (onClose(), openSession(block.sessionId))}>{t('line.openRunning')}</button>}
        {block?.reason === 'card_in_review' && <button type="button" className="sh-btn" onClick={() => (onClose(), openBoardCard(shell, block.cardId, session.projectId))}>{t('picker.openCard')}</button>}
        {failed && <p className="sh-error-line" role="alert">{rules ? t(...rules) : failed.code === 'conflict' && failed.reason && i18n.exists(`f10:reason.${failed.reason}`) ? t(`reason.${failed.reason}`) : t('picker.failed', { code: failed.code })}</p>}
        <Dialog.Close asChild><button type="button" className="sh-btn">{t('picker.close')}</button></Dialog.Close>
        <button type="submit" className="sh-btn sh-btn-primary" disabled={blocked} aria-describedby={`${id}-blocked`}>{t('picker.give')}</button>
      </div>
    </form>
  );
}

export function FeedbackPicker(props: FeedbackPickerProps) {
  const { t } = useTranslation('f10');
  return (
    <DialogShell title={t('picker.title')} description={t('picker.hint')} className="sh-dialog-wide pf-dialog">
      <PickerForm {...props} />
    </DialogShell>
  );
}
