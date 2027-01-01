// Dưới hội thoại: bước bị bỏ qua vì lúc tạo session chưa có agent cho vai trò của nó (02 §7.2), và bước phụ chưa chạy xong vì app đóng sau khi mọi bước chính
// đã xong (02 §3.7). Tên bước, vai trò là chữ của repo.
import type { Id, StepView } from '@aidev/contracts';
import { useTranslation } from 'react-i18next';
import { visibleName } from '../common/visibleText.ts';

export function SkippedLines({ steps, stepRunId }: { steps: readonly StepView[] | undefined; /** Đang lọc theo bước. */ stepRunId?: Id | undefined }) {
  const { t } = useTranslation('f03');
  return steps?.filter((s) => (s.noAgent !== undefined || s.cutShort) && (stepRunId === undefined || s.lastStepRunId === stepRunId)).map((s) => (
    <p key={s.stepId} className="tr-note">
      {s.cutShort ? t('transcript.cutShort', { step: visibleName(s.stepId) }) : t('transcript.noAgent', { step: visibleName(s.stepId), role: visibleName(s.noAgent ?? '') })}
    </p>
  ));
}
