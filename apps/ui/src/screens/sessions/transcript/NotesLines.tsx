// Dưới hội thoại: bước ghi nhớ bị bỏ qua vì sao, và ghi nhớ bị bỏ bớt vì session đã đủ (F15 R36). Bước chạy bình thường thì không có dòng nào.
import { MEMORY_NOTE_LIMITS, type Id, type StepView } from '@aidev/contracts';
import { useTranslation } from 'react-i18next';
import { visibleName } from '../common/visibleText.ts';

export function NotesLines({ steps, stepRunId }: { steps: readonly StepView[] | undefined; /** Đang lọc theo bước. */ stepRunId?: Id | undefined }) {
  const { t } = useTranslation('f03');
  const shown = steps?.filter((s) => s.notes && (stepRunId === undefined || s.lastStepRunId === stepRunId)) ?? [];
  return shown.map(({ stepId, notes, attempts }) => {
    const step = visibleName(stepId);
    // Chạy lại mà bị bỏ qua: ghi nhớ của lần trước vẫn còn, nên chỉ nói là không lưu thêm.
    return (
      <p key={stepId} className="tr-note">
        {notes && 'off' in notes ? t(attempts > 1 ? 'transcript.notes.offAgain' : 'transcript.notes.off', { step, why: t(`transcript.notes.why.${notes.off}`) }) : t('transcript.notes.extra', { step, saved: notes?.saved, extra: notes?.extra, max: MEMORY_NOTE_LIMITS.perSession })}
      </p>
    );
  });
}
