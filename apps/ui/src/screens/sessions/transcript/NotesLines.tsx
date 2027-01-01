// Dưới hội thoại: ghi nhớ không được lưu vì sao (bước bị bỏ qua, hay bước chạy mà app không lưu), và ghi nhớ bị bỏ bớt vì session đã đủ (F15 R36). Bước chạy bình thường thì không có dòng nào.
import { MEMORY_NOTE_LIMITS, type Id, type StepView } from '@aidev/contracts';
import { useTranslation } from 'react-i18next';
import { visibleName } from '../common/visibleText.ts';

export function NotesLines({ steps, stepRunId }: { steps: readonly StepView[] | undefined; /** Đang lọc theo bước. */ stepRunId?: Id | undefined }) {
  const { t } = useTranslation('f03');
  const shown = steps?.filter((s) => s.notes && (stepRunId === undefined || s.lastStepRunId === stepRunId)) ?? [];
  // Chạy lại mà bị bỏ qua: ghi nhớ của lần trước vẫn còn, nên chỉ nói là không lưu thêm.
  const offKey = ({ state, attempts }: StepView) => (state !== 'skipped' ? 'notSaved' : attempts > 1 ? 'offAgain' : 'off');
  return shown.map((s) => {
    const { stepId, notes } = s;
    const step = visibleName(stepId);
    return (
      <p key={stepId} className="tr-note">
        {notes && 'off' in notes ? t(`transcript.notes.${offKey(s)}`, { step, why: t(`transcript.notes.why.${notes.off}`) }) : t('transcript.notes.extra', { step, saved: notes?.saved, extra: notes?.extra, max: MEMORY_NOTE_LIMITS.perSession })}
      </p>
    );
  });
}
