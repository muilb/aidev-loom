// Tin của người dùng. Tin "Soạn thẻ" (F04 R11), "Soạn workflow" (F04 R12), tin nhờ đọc kit (F05 R14) và "Nhờ AI gợi ý" (F17 R49) hiện câu người dùng gõ; phần app gửi kèm gập sau nhãn, bấm nhãn thì xem trọn.
import { type AttachmentRef, splitDraftMessage } from '@aidev/contracts';
import { useId, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { SentAttachments } from '../../../components/attachments/index.ts';

const LABELS = {
  'draft-cards': { tag: 'transcript.draftTag', implied: 'transcript.draftImplied' },
  'sprint-suggestion': { tag: 'transcript.suggestTag', implied: 'transcript.suggestImplied' },
  'workflow-draft': { tag: 'transcript.workflowTag', implied: 'transcript.draftImplied' },
  'workflow-kit': { tag: 'transcript.kitTag', implied: 'transcript.draftImplied' },
} as const;

export function UserRow({ text, attachments }: { text: string; attachments?: readonly AttachmentRef[] | undefined }) {
  const { t } = useTranslation('f03');
  const id = useId();
  const [open, setOpen] = useState(false);
  const draft = useMemo(() => splitDraftMessage(text), [text]);
  return (
    <div className="tr-user">
      <p className="tr-label">{t('transcript.you')}</p>
      {draft?.text === '' ? <p className="tr-user-text tr-user-implied">{t(LABELS[draft.kind].implied)}</p> : <p className="tr-user-text">{draft?.text ?? text}</p>}
      {draft && (
        <>
          <button type="button" className="tr-draft-tag" aria-label={`${t(LABELS[draft.kind].tag)}: ${t('transcript.draftExtra')}`} aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>
            <span aria-hidden="true">{open ? '▾' : '▸'}</span> {t(LABELS[draft.kind].tag)}
          </button>
          {open && (
            <pre id={id} className="tr-draft-extra" tabIndex={0} role="group" aria-label={t('transcript.draftExtra')}>
              {draft.attachment}
            </pre>
          )}
        </>
      )}
      {attachments && <SentAttachments files={attachments} />}
    </div>
  );
}
