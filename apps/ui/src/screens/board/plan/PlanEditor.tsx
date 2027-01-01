// Thân màn Lập sprint (F17 §5; T-17-79): tên và ngày ở trên, Backlog bên trái, kế hoạch bên phải, khối lượng ở dưới. Thẻ mở ở khung bên phải
// như trên bảng.
import type { ApiOutput, BoardSnapshot } from '@aidev/contracts';
import { useCallback, useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useSettings } from '../../settings/hooks.ts';
import { AskSuggestion } from '../suggest/AskSuggestion.tsx';
import { OpenCard } from '../OpenCard.tsx';
import { SprintFields } from '../SprintFields.tsx';
import { useOpenCard } from '../useOpenCard.ts';
import { CopyPlan } from './CopyPlan.tsx';
import { DiscardPlan } from './DiscardPlan.tsx';
import { sentAhead, settleRows } from './plan-send-model.ts';
import { backlogLeft, cardSaved, planRows, roomIn, toPlanSprint, toSprintDraft } from './plan-model.ts';
import { PlanBacklog } from './PlanBacklog.tsx';
import { PlanFoot } from './PlanFoot.tsx';
import { PlanList } from './PlanList.tsx';
import { PlanSaveState } from './PlanSaveState.tsx';
import { PlanSend } from './PlanSend.tsx';
import type { PlanState } from './usePlan.ts';
import { usePlanEdits } from './usePlanEdits.ts';
import { usePlanNotes } from './usePlanNotes.tsx';

export interface PlanViewProps {
  projectId: string;
  board: BoardSnapshot;
  local: ApiOutput<'board.get'>['local'];
  /** Mình trên trạm. */
  me: string | null;
  /** Mất kết nối: vẫn soạn được, chỉ không sửa được thẻ (R24). */
  offline: boolean;
  /** Chọn bài học của sprint này trước khi kế hoạch đóng nó. */
  onLessons(sprintId: string): void;
  onClose(): void;
}

export function PlanEditor({ projectId, board, local, me, offline, onLessons, onClose, state, heading }: PlanViewProps & { state: PlanState; heading: ReactNode }) {
  const { t } = useTranslation('f17');
  const { plan, edit, send, locked } = state;
  const { openId, open, close, onKeyDown } = useOpenCard('#bd-plan-title');
  /** `times`: mỗi lần bấm một mục còn thiếu là một lần mở form, kể cả khi thẻ đó đang mở ở chế độ xem. */
  const [form, setForm] = useState({ editing: false, times: 0 });
  const show = useCallback((cardId: string, editing = false) => (setForm(({ times }) => ({ editing, times: editing ? times + 1 : times })), open(cardId)), [open]);
  const rows = useMemo(() => settleRows(planRows(plan.items, board.cards), send), [plan.items, board.cards, send]);
  const backlog = useMemo(() => backlogLeft(board.cards, plan.items, sentAhead(send, board)), [plan.items, board, send]);
  const codeOf = (cardId: string) => {
    const card = board.cards.find((c) => c.card.id === cardId)?.card;
    return card ? `${board.project.key}-${card.number}` : t('plan.unknownCard');
  };
  const edits = usePlanEdits(state, codeOf);
  const notes = usePlanNotes({ projectId, send, rows, edits, members: board.members, offline, codeOf });
  const cap = useSettings().data?.budget.session.tokens ?? Infinity;
  return (
    <div className={openId === null ? 'bd-body' : 'bd-body bd-body-open'} onKeyDown={onKeyDown}>
      <section className="bd-plan" aria-labelledby="bd-plan-title">
        <div className="bd-plan-head">
          {heading}
          <div className="bd-actions">
            <AskSuggestion projectId={projectId} board={board} goal={plan.sprint.goal} disabled={locked} />
            <CopyPlan plan={plan} rows={rows} board={board} />
            <DiscardPlan disabled={!state.exists || locked} halfSent={notes.half.size} onDiscard={state.discard} />
            <button type="button" className="sh-btn" onClick={onClose}>
              {t('accept.back')}
            </button>
          </div>
        </div>
        <PlanSaveState state={state} />
        {offline && <p className="sh-hint">{t('plan.offline')}</p>}
        <fieldset className="bd-plan-sprint" disabled={locked}>
          <SprintFields value={toSprintDraft(plan.sprint)} onChange={(sprint) => edit((p) => ({ ...p, sprint: toPlanSprint(sprint) }))} />
        </fieldset>
        <p role="status" className={edits.full ? 'sh-warn-line' : 'visually-hidden'}>{edits.notice}</p>
        <fieldset className="bd-plan-cols" disabled={locked}>
          <PlanBacklog cards={backlog} projectKey={board.project.key} members={board.members} room={roomIn(plan.items)} openId={openId} onAdd={edits.add} onOpen={show} onDrag={edits.drag} />
          <PlanList rows={rows} codeOf={codeOf} members={board.members} openId={openId} edits={edits} onOpen={show} notes={notes} />
        </fieldset>
        <PlanFoot plan={plan} rows={rows} board={board} me={me} sessionCap={cap} quiet={locked || (send !== null && plan.items.length === 0)}>
          <PlanSend projectId={projectId} onLessons={onLessons} state={state} rows={rows} board={board} local={local} offline={offline} codeOf={codeOf} />
        </PlanFoot>
        {notes.dialog}
      </section>
      {openId !== null && (
        <OpenCard
          key={`${openId}/${form.editing}/${form.times}`}
          projectId={projectId}
          openId={openId}
          local={local}
          board={board}
          readOnly={offline || locked}
          onOpen={open}
          onClose={close}
          plan={{ planned: plan.items.some((i) => i.cardId === openId), startEditing: form.editing, onSaved: (before, sent) => edit((p) => cardSaved(p, before, sent)) }}
        />
      )}
    </div>
  );
}
