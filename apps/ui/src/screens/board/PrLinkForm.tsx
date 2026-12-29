// Dán link PR để thẻ sang "Chờ review" (F17 R19, AC-17-26; T-17-23): việc tự làm, hoặc máy này không tự tạo được PR.
import { PrUrlSchema } from '@aidev/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { DialogField } from '../../components/DialogField.tsx';
import { useBoardCommand } from './useBoardCommand.ts';

export function PrLinkForm({ projectId, cardId, hint, readOnly }: { projectId: string; cardId: string; hint: string; readOnly: boolean }) {
  const { t } = useTranslation('f17');
  const [text, setText] = useState('');
  const { run, pending, error } = useBoardCommand('board.card.setPrLink', projectId);
  const url = text.trim();
  const valid = PrUrlSchema.safeParse(url).success;
  return (
    <form
      className="bd-form"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        if (valid && !pending && !readOnly) run({ projectId, cardId, prUrl: url });
      }}
    >
      <DialogField label={t('action.prLink')} hint={hint} error={url !== '' && !valid ? t('action.prError') : error}>
        {(control) => <input {...control} type="url" value={text} onChange={(e) => setText(e.target.value)} />}
      </DialogField>
      <div>
        <button type="submit" className="sh-btn sh-btn-primary" disabled={!valid || pending || readOnly}>
          {t('action.toReview')}
        </button>
      </div>
    </form>
  );
}
