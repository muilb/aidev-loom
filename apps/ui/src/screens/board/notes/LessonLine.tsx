// Bài học của một sprint đã đóng (F17 R52; T-17-102): chưa chọn thì mời chọn; đã chốt mà chưa có PR thì máy nào cũng tạo được; có PR thì hiện link.
import type { SprintNotes } from '@aidev/contracts';
import { useTranslation } from 'react-i18next';
import { PrLink } from '../../../components/PrLink.tsx';
import { useSettings } from '../../settings/hooks.ts';
import { waitingForPr } from '../close/lessons-model.ts';

export function LessonLine({ sprint: { notes, closedAt }, disabled, onLessons }: { sprint: SprintNotes; disabled: boolean; onLessons(what: 'choose' | 'pr'): void }) {
  const { t } = useTranslation('f17');
  const device = useSettings().data?.board?.joined?.deviceId;
  const waiting = waitingForPr(notes);
  const links = [...new Set(notes.flatMap((n) => n.lessonPrUrl ?? []))];
  const taken = waiting.some((n) => n.making !== null && n.making.deviceId !== device && n.making.until > Date.now());
  const canChoose = closedAt !== null && notes.some((n) => n.state === 'open');
  if (!canChoose && waiting.length === 0 && links.length === 0) return null;
  return (
    <div className="bd-lesson-line">
      {waiting.length > 0 && <span>{t(taken ? 'notes.making' : 'notes.decided', { count: waiting.length })}</span>}
      {waiting.length > 0 && <button type="button" className="sh-btn sh-btn-primary" disabled={disabled || taken} onClick={() => onLessons('pr')}>{t('close.makePr')}</button>}
      {links.length > 0 && <span>{t('notes.lessonPr')} {links.map((url) => <PrLink key={url} url={url} />)}</span>}
      {canChoose && <button type="button" className="sh-btn" disabled={disabled} onClick={() => onLessons('choose')}>{t('close.choose')}</button>}
    </div>
  );
}
