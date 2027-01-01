// Hộp hỏi trước khi đưa kế hoạch đi (F17 R40, AC-17-50; T-17-80): vào sprint nào, và hai cách bỏ một thẻ đã "Sẵn sàng".
import { STATION_NOTE_LIMITS, type ApiError, type BoardSnapshot, type Sprint } from '@aidev/contracts';
import { Dialog } from 'radix-ui';
import { useId, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { DialogFrame } from '../../../components/DialogFrame.tsx';
import { shortDay } from '../../../i18n/day.ts';
import { visibleName } from '../../sessions/common/visibleText.ts';
import { useSprintNotes } from '../notes/useSprintNotes.ts';
import { useSprintPlaces } from '../SprintPlaces.tsx';
import type { PlanRowData } from './plan-model.ts';
import { canSendPlan } from './plan-ready.ts';
import type { StartWhat } from './plan-starter.ts';
import type { PlanState } from './usePlan.ts';
import { useSendReason } from './useSendReason.ts';

export interface SendPlanDialogProps {
  projectId: string;
  /** Mở phần chọn bài học của sprint sắp đóng. */
  onLessons(sprintId: string): void;
  state: PlanState;
  rows: readonly PlanRowData[];
  board: BoardSnapshot;
  offline: boolean;
  onClose(): void;
  onReturnFocus(): void;
}

type Into = Exclude<StartWhat, 'resume'>;

/** Đang có sprint mở thì người lập phải tự chọn: một trong hai cách sẽ đóng sprint của cả nhóm. */
function useInto(board: BoardSnapshot, sprint: Sprint | undefined, next: string, lessons: ReactNode) {
  const { t } = useTranslation('f17');
  const name = useId();
  /** Chọn cho đúng sprint đang hiện; sprint khác vừa được mở thì phải chọn lại. */
  const [choice, setChoice] = useState<{ sprintId: string; kind: Into['sprint'] } | null>(null);
  const { places, list } = useSprintPlaces(board, sprint?.id ?? '');
  if (!sprint) return { into: { sprint: 'new', close: null } satisfies Into, fields: null };
  const kind = choice?.sprintId === sprint.id ? choice.kind : null;
  const into: Into | null = kind === null ? null : kind === 'open' ? { sprint: 'open', sprintId: sprint.id } : { sprint: 'new', close: { sprintId: sprint.id, ...places } };
  const open = visibleName(sprint.name);
  const option = (value: Into['sprint'], label: string) => (
    <label>
      <input type="radio" name={name} checked={kind === value} onChange={() => setChoice({ sprintId: sprint.id, kind: value })} /> {label}
    </label>
  );
  const fields = (
    <fieldset className="bd-plan-into">
      <legend>{t('send.choose', { name: open })}</legend>
      {option('open', t('send.intoOpen', { name: open }))}
      {kind === 'open' && <p className="sh-hint">{t('send.intoOpenHint')}</p>}
      {option('new', t('send.intoNew', { name: open, next }))}
      {kind === 'new' && <>{list}{lessons}</>}
    </fieldset>
  );
  return { into, fields };
}

/** Đóng sprint cũ từ đây cũng chọn được bài học (F17 R52), nhưng không bắt buộc: ghi nhớ còn ở "Ghi nhớ" của sprint đó. */
function LessonsFirst({ projectId, sprintId, offline, onOpen }: { projectId: string; sprintId: string; offline: boolean; onOpen(): void }) {
  const { t } = useTranslation('f17');
  const count = useSprintNotes(projectId, sprintId, !offline).data?.sprint?.notes.filter((n) => n.state === 'open').length ?? 0;
  if (count === 0) return null;
  return <p>{t('send.hasNotes', { count, days: STATION_NOTE_LIMITS.keepDays })} <button type="button" className="sh-btn" disabled={offline} onClick={onOpen}>{t('close.choose')}</button></p>;
}

export function SendPlanDialog({ projectId, onLessons, state, rows, board, offline, onClose, onReturnFocus }: SendPlanDialogProps) {
  const { t, i18n } = useTranslation('f17');
  const { plan, locked, start } = state;
  /** Lệnh đang chờ engine trả lời: chưa huỷ được nữa, nên hộp ở lại để báo kết quả. */
  const pending = state.save.starting;
  const [failed, setFailed] = useState<ApiError | null>(null);
  const reasonText = useSendReason();
  const name = visibleName(plan.sprint.name.trim());
  const old = board.sprints.find((s) => s.state === 'open');
  const { into, fields } = useInto(board, old, name, old && <LessonsFirst projectId={projectId} sprintId={old.id} offline={offline} onOpen={() => onLessons(old.id)} />);
  const ready = canSendPlan(plan, rows);
  const { startsOn, endsOn } = plan.sprint;
  const submit = async () => {
    if (into === null) return;
    setFailed(null);
    const error = await start(into);
    if (error) setFailed(error);
    else onClose();
  };
  const reason = failed ? (failed.reason ?? failed.code) : offline ? 'station_offline' : ready || locked ? null : 'plan_not_ready';
  return (
    <Dialog.Root open onOpenChange={(open) => !open && !pending && onClose()}>
      <DialogFrame
        title={t('send.title', { count: plan.items.length })}
        description={t('send.text')}
        cancel={t('sprint.cancel')}
        submit={t('send.submit', { count: plan.items.length })}
        blocked={locked || offline || !ready || into === null}
        locked={pending}
        error={reason === null ? undefined : reasonText(reason)}
        onSubmit={() => void submit()}
        onReturnFocus={onReturnFocus}
      >
        {fields ?? (startsOn && endsOn && <p>{t('send.newSprint', { name, from: shortDay(startsOn, i18n.language), to: shortDay(endsOn, i18n.language) })}</p>)}
        <div className="bd-plan-undo">
          <p>{t('send.undo')}</p>
          <ul>
            <li>{t('send.undoCancel')}</li>
            <li>{t('send.undoClose')}</li>
          </ul>
        </div>
      </DialogFrame>
    </Dialog.Root>
  );
}
