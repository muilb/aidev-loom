// Màn xem bản nháp workflow do AI viết (F05 R12, AC-05-21, AC-05-22, AC-05-35; T-05-46). Chỉ để xem: không có nút nào ở đây ghi file hay chạy
// workflow. Nơi gọi lo việc gửi tin "Nhờ AI sửa lỗi" và chuyển bản nháp sang ô soạn.
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { toApiError } from '../../../engine/transport.ts';
import { visibleCode, visibleName } from '../../sessions/common/visibleText.ts';
import { WorkflowFullText } from '../editor/WorkflowFullText.tsx';
import { readField } from '../editor/yaml-text.ts';
import { StepsTable } from '../StepsPreview.tsx';
import { AllowedBox } from './AllowedBox.tsx';
import { DraftRun } from './DraftRun.tsx';
import { MappingBox } from './MappingBox.tsx';
import type { OpenDraft } from './useOpenDraft.ts';
import { useDraftReview, type AiDraft, type DraftReviewState } from './useDraftReview.ts';
import '../workflows.css';
import './ai-draft.css';

/** Số lỗi gửi cho AI trong một tin; còn lại chỉ báo số. */
const SENT = 20;

export interface DraftReviewProps {
  /** Project của chat: bản nháp được kiểm theo project này. */
  projectId: string;
  draft: AiDraft;
  /** Chat đang nhận tin. */
  canSend: boolean;
  opened: OpenDraft;
  onFix(problems: readonly string[]): Promise<void>;
  onClose(): void;
}

function FixButton({ errors, canSend, onFix }: Pick<DraftReviewProps, 'canSend' | 'onFix'> & { errors: readonly string[] }) {
  const { t } = useTranslation('f05');
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const send = async () => {
    setBusy(true);
    setFailed(null);
    try {
      await onFix(errors.length > SENT ? [...errors.slice(0, SENT), t('aiDraft.moreErrors', { count: errors.length - SENT })] : errors);
    } catch (err) {
      setFailed(toApiError(err).code);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <button type="button" className="sh-btn" disabled={busy || !canSend} onClick={() => void send()}>
        {t('aiBlock.fix')}
      </button>
      {failed !== null && (
        <p className="sh-error-line" role="alert">
          {t('aiBlock.fixFailed', { code: failed })}
        </p>
      )}
    </>
  );
}

function Problems({ review, fix }: { review: DraftReviewState; fix: Pick<DraftReviewProps, 'canSend' | 'onFix'> }) {
  const { t } = useTranslation('f05');
  const { errors, warnings, checkError } = review;
  return (
    <>
      {checkError !== null && (
        <p className="sh-error-line" role="alert">
          {t('aiDraft.checkFailed', { code: toApiError(checkError).code })}{' '}
          <button type="button" className="sh-btn" onClick={review.recheck}>
            {t('list.retry')}
          </button>
        </p>
      )}
      {errors.length > 0 && (
        <section className="sh-card wf-draft-errors" aria-label={t('aiDraft.errors', { count: errors.length })}>
          <h3>{t('aiDraft.errors', { count: errors.length })}</h3>
          <ul>{errors.map((e, i) => <li key={i}>{e}</li>)}</ul>
          <FixButton errors={errors} {...fix} />
        </section>
      )}
      {warnings.length > 0 && (
        <ul className="wf-draft-warnings" aria-label={t('aiDraft.warnings')}>
          {warnings.map((w, i) => <li key={i} className="sh-warn-line">⚠ {w}</li>)}
        </ul>
      )}
    </>
  );
}

function Missing({ items }: { items: readonly string[] }) {
  const { t } = useTranslation('f05');
  if (items.length === 0) return null;
  return (
    <section className="sh-card" aria-label={t('aiBlock.missing')}>
      <h3>{t('aiBlock.missing')}</h3>
      <ul>{items.map((m, i) => <li key={i}>{visibleCode(m)}</li>)}</ul>
    </section>
  );
}

export function DraftReview({ projectId, draft, canSend, opened, onFix, onClose }: DraftReviewProps) {
  const { t } = useTranslation('f05');
  const title = useRef<HTMLHeadingElement>(null);
  const full = useRef<HTMLHeadingElement>(null);
  useEffect(() => void title.current?.focus({ preventScroll: true }), []);
  const review = useDraftReview(projectId, draft);
  const { steps, grants } = review;
  const closed = !review.canOpen && !review.checking && review.checkError === null;
  const name = readField(draft.yaml, 'title') ?? readField(draft.yaml, 'id');
  // Phím Esc lúc đang chọn chữ của bộ gõ là để bỏ chữ đó, không phải đóng màn.
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && !e.defaultPrevented && !e.nativeEvent.isComposing) onClose();
  };
  return (
    <section className="wf-draft" aria-labelledby="wf-draft-title" onKeyDown={onKeyDown}>
      <h2 id="wf-draft-title" ref={title} tabIndex={-1}>
        {name === null ? t('aiDraft.untitled') : t('aiDraft.title', { title: visibleName(name) })}
      </h2>
      <p className="sh-hint">{t('aiDraft.about')}</p>
      <Problems review={review} fix={{ canSend, onFix }} />
      <Missing items={draft.missing} />
      <MappingBox mapping={draft.mapping} state={review.mapping} />
      <AllowedBox grants={grants} steps={steps} promptFiles={draft.prompts.length} onShowText={() => full.current?.focus()} />
      {steps !== null && (
        <section className="wf-preview" aria-label={t('f02:preview.steps')}>
          <h3>{t('f02:preview.summary')}</h3>
          <StepsTable steps={steps} reasons={draft.reasons} />
        </section>
      )}
      <DraftRun review={review} />
      <section aria-labelledby="wf-draft-text">
        <h3 id="wf-draft-text" ref={full} tabIndex={-1}>
          {t('aiDraft.fullText')}
        </h3>
        <WorkflowFullText text={draft} />
      </section>
      {opened.error !== null && (
        <p className="sh-error-line" role="alert">
          {t('aiDraft.openFailed', { code: toApiError(opened.error).code })}
        </p>
      )}
      <div className="wf-draft-bar">
        <button type="button" className="sh-btn" onClick={onClose}>
          {t('aiDraft.back')}
        </button>
        <button type="button" className="sh-btn sh-btn-primary" disabled={opened.opening || !review.canOpen} aria-describedby={closed ? 'wf-draft-closed' : undefined} onClick={() => opened.open(draft)}>
          {t('aiDraft.open')}
        </button>
        {closed && (
          <p id="wf-draft-closed" className="sh-hint">
            {t('aiDraft.cannotOpen')}
          </p>
        )}
      </div>
    </section>
  );
}
