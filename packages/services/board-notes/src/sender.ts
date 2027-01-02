// Ghi nhớ của máy này lên trạm: tự gửi khi đủ điều kiện, hoặc khi người dùng bấm, và vì sao chưa lên (F15 R37, F17 R50).
import { type MemoryNote, type MemoryNoteHold, type StationNoteCommandInput } from '@aidev/contracts';
import type { KernelRouter } from '@aidev/kernel';
import { boardFail } from '@aidev/service-station-link';
import { autoSendTo, type NoteSession } from './auto-send.ts';
import { createNoteOutbox, type NoteOutboxHooks } from './outbox.ts';

/** Ghi nhớ trên máy; `service-memory-notes` giữ bảng, `engine-host` nối. */
export interface SendableNotes {
  find(noteId: string): MemoryNote | undefined;
  /** Được tự gửi, xét riêng ghi nhớ và prompt của bước. */
  sendable(onStation: boolean, sessionId?: string): MemoryNote[];
  /** `ok`, mã lý do, hoặc null = không biết. */
  autoSend(noteId: string): string | null;
  sent(noteId: string): void;
  refused(noteId: string, why: string): void;
}
export interface NotePorts {
  notes: SendableNotes;
  send: NoteOutboxHooks['send'];
  session(sessionId: string): NoteSession;
  /** Project đang ghép với trạm và máy đã tham gia. */
  linked(projectId: string): boolean;
  /** Project còn bật ghi nhớ tạm và nhóm không cấm; không đọc được thì ném. */
  enabled(projectId: string): Promise<boolean>;
  /** Nơi nhận khi người dùng bấm: sprint của thẻ đó, không có thì sprint đang mở. null = không có sprint nào. */
  place(projectId: string, cardId: string | null): { cardId: string | null; sprintId: string } | null;
  onChange(): void;
  onError(err: unknown): void;
}

/** Trạm từ chối vì sao, theo mã màn hình hiện. */
const REFUSED: ReadonlySet<string> = new Set<MemoryNoteHold>(['limit_reached', 'too_old']);
/** Chữ `notesAutoSend` của bước `agent` → nhóm màn hình hiện. Chữ chưa biết thì là "kết quả bước khác", không bao giờ thành được gửi. */
const PROMPT: Readonly<Record<string, MemoryNoteHold>> = {
  memory: 'memory', memoryBlock: 'memory',
  profile: 'repo', skills: 'repo', project_instructions: 'repo', command: 'repo', changes: 'repo',
  summary: 'feedback', feedback: 'feedback', humanFeedback: 'feedback', open: 'feedback',
  attachments: 'attachments', edited: 'edited', disabled: 'disabled', limit_reached: 'limit_reached', too_old: 'too_old', refused: 'refused',
};
const NO_SESSION: NoteSession = { claim: null, fromPr: false };
const WATCHED = new Set(['memory_noted', 'board_card_claimed']);

const toInput = (n: MemoryNote, to: { cardId: string | null; sprintId: string }): StationNoteCommandInput<'note.add'> =>
  ({ noteId: n.id, ...to, origin: n.origin, content: n.content, stop: n.stop, commit: n.source.commit, prUrl: n.source.prUrl });

export function createNoteSender(services: Pick<KernelRouter['services'], 'db' | 'now' | 'bus' | 'events'>, ports: NotePorts) {
  const { notes } = ports;
  /** Giữa lúc xếp hàng và lúc gửi có thể lâu: project đã bỏ ghép, ghi nhớ đã chốt hay bỏ, hoặc project đã tắt ghi nhớ (chỉ chặn phần tự gửi). */
  async function allowed(noteId: string, byUser: boolean): Promise<boolean> {
    const n = notes.find(noteId);
    if (!n || n.state !== 'open' || !ports.linked(n.projectId)) return false;
    if (byUser || (await ports.enabled(n.projectId))) return true;
    notes.refused(noteId, 'disabled');
    return false;
  }
  const outbox = createNoteOutbox(services, {
    allowed, send: ports.send, onChange: ports.onChange,
    onSent(id, byUser) {
      const sessionId = notes.find(id)?.source.sessionId ?? null;
      notes.sent(id);
      services.events.transact((emit) => emit({ type: 'board_notes_sent', actor: byUser ? 'user' : 'system', ...(sessionId === null ? {} : { sessionId }), payload: { count: 1 } }));
    },
    onRefused: (id, code) => notes.refused(id, REFUSED.has(code) ? code : 'refused'),
  });
  const sessionOf = (n: MemoryNote): NoteSession => (n.source.sessionId === null ? NO_SESSION : ports.session(n.source.sessionId));

  /** Ghi nhớ hỏng thì bỏ qua nó: cái khác vẫn đi, và lỗi không được chạm tới việc đang chạy của session. */
  function queue(list: readonly MemoryNote[]): void {
    for (const n of list) {
      const to = ports.linked(n.projectId) ? autoSendTo(n.origin, sessionOf(n), 'ok') : null;
      if (to === null) continue;
      try {
        outbox.enqueue(toInput(n, to));
      } catch (err) {
        notes.refused(n.id, 'refused');
        ports.onError(err);
      }
    }
  }
  /** Mọi ghi nhớ đủ điều kiện mà chưa xếp hàng: gọi lại bao nhiêu lần cũng được, kể cả sau khi app tắt ngang. */
  const sync = (): void => queue(notes.sendable(false).filter((n) => !outbox.has(n.id)));
  const guarded = (work: () => void): void => {
    try {
      work();
    } catch (err) {
      ports.onError(err);
    }
  };
  const stop = services.bus.subscribe((events) => {
    if (events.some((e) => WATCHED.has(e.type))) guarded(sync);
    // Bước ghi nhớ có thể đứng trước bước tạo PR: session xong thì gửi lại kèm link, trạm thay bản chưa ai đụng tới.
    for (const e of events) {
      if (e.type !== 'session_state' || (e.payload as { to?: string }).to !== 'succeeded' || e.sessionId === null) continue;
      const id = e.sessionId;
      guarded(() => queue(notes.sendable(true, id).filter((n) => n.source.prUrl !== null)));
    }
  });
  guarded(sync);

  return {
    sync: () => guarded(sync),
    wake: outbox.wake,
    linked: ports.linked,
    forget: outbox.forget,
    send(note: MemoryNote): void {
      if (!ports.linked(note.projectId)) throw boardFail('conflict', 'project_not_linked');
      const { claim } = sessionOf(note);
      const to = claim?.sprintId ? { cardId: claim.cardId, sprintId: claim.sprintId } : ports.place(note.projectId, note.source.cardId);
      if (to === null) throw boardFail('conflict', 'no_open_sprint');
      outbox.enqueue(toInput(note, to), true);
    },
    hold(note: MemoryNote): MemoryNoteHold | undefined {
      if (note.onStation || note.state !== 'open' || !ports.linked(note.projectId)) return undefined;
      if (outbox.has(note.id)) return outbox.state().stationOld ? 'station_old' : 'queued';
      const auto = notes.autoSend(note.id);
      if (auto === null) return note.origin === 'user' ? 'typed' : 'unknown';
      const { claim, fromPr } = sessionOf(note);
      if (auto !== 'ok') return Object.hasOwn(PROMPT, auto) ? PROMPT[auto] : 'output';
      if (claim === null) return 'no_card';
      return fromPr ? 'from_pr' : claim.sprintId === null ? 'no_sprint' : 'queued';
    },
    close: (): void => (stop(), outbox.close()),
  };
}
export type NoteSender = ReturnType<typeof createNoteSender>;
