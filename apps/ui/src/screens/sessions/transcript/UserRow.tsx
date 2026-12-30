// Tin của người dùng. Tin "Soạn thẻ" (F04 R11) hiện câu người dùng gõ; phần app gửi kèm gập sau nhãn, bấm nhãn thì xem trọn.
import { splitDraftMessage } from '@aidev/contracts';
import { useId, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

export function UserRow({ text }: { text: string }) {
  const { t } = useTranslation('f03');
  const id = useId();
  const [open, setOpen] = useState(false);
  const draft = useMemo(() => splitDraftMessage(text), [text]);
  return (
    <div className="tr-user">
      <p className="tr-label">{t('transcript.you')}</p>
      {draft?.text === '' ? <p className="tr-user-text tr-user-implied">{t('transcript.draftImplied')}</p> : <p className="tr-user-text">{draft?.text ?? text}</p>}
      {draft && (
        <>
          <button type="button" className="tr-draft-tag" aria-label={`${t('transcript.draftTag')}: ${t('transcript.draftExtra')}`} aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>
            <span aria-hidden="true">{open ? '▾' : '▸'}</span> {t('transcript.draftTag')}
          </button>
          {open && (
            <pre id={id} className="tr-draft-extra" tabIndex={0} role="group" aria-label={t('transcript.draftExtra')}>
              {draft.attachment}
            </pre>
          )}
        </>
      )}
    </div>
  );
}
