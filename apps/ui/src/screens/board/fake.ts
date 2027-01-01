// Engine giả của bảng việc (F17 §6; T-17-18) cho dev server và test của làn giao diện; mã lỗi như 02 §13. Không giả: hàng chờ
// gửi, máy tự lấy việc.
import type { Card } from '@aidev/contracts';
import { cardHandlers, createWriter, sprintHandlers } from './fake-commands.ts';
import { FAKE_MEMBERS } from './fake-data.ts';
import { draftHandlers } from './fake-drafts.ts';
import { noteHandlers } from './fake-notes.ts';
import { planHandlers } from './fake-plan.ts';
import { createStore, queryHandlers, stationHandlers, type FakeBoardOptions } from './fake-store.ts';

export function createFakeBoard(opts: FakeBoardOptions = {}) {
  const s = createStore(opts);
  const w = createWriter(s);
  const cards = cardHandlers(s, w);
  const sprints = sprintHandlers(s, w);
  const plans = planHandlers(s, { ...cards, ...sprints, write: w.write }, (projectId) => opts.emit?.([{ type: 'plan', projectId }]), opts.planStepMs ?? 0);
  const drafts = draftHandlers(s, cards, (projectId, source) => opts.emit?.([{ type: 'drafts', projectId, source }]), opts.planStepMs ?? 0);
  const notes = noteHandlers(s, (projectId) => opts.emit?.([{ type: 'notes', projectId }]), opts.notes);
  return {
    handlers: { ...queryHandlers(s), ...stationHandlers(s), ...cards, ...sprints, ...plans, ...drafts, ...notes.handlers },
    setStatus: s.setStatus,
    stationNotes: notes.notes,
    lessonPr: notes.lessonPr,
    /** Thành viên khác vừa sửa ghi nhớ của sprint (AC-17-67). */
    editNoteElsewhere: notes.editElsewhere,
    decideNoteElsewhere: notes.decideElsewhere,
    /** Thành viên khác vừa sửa thẻ ở trạm: tăng số bản và báo màn hình (AC-17-29). */
    editElsewhere: (projectId: string, cardId: string, patch: Partial<Card>) => void w.write(projectId, cardId, null, 'card.update', patch, { memberId: FAKE_MEMBERS.binh }),
  };
}
