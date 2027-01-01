// Nối phần gửi ghi nhớ (ADR-043) vào kết nối, lần giữ thẻ và bản sao bảng của máy này.
import type { Links } from '@aidev/service-board-claims';
import { createNoteSender, type NoteSender } from '@aidev/service-board-notes';
import { type Connection, createStationLessons } from '@aidev/service-station-link';
import { newId } from '@aidev/kernel';
import type { Mirror } from './mirror.ts';
import type { BoardDeps, BoardServices } from './ports.ts';

/** `null` = bên gọi không nối bảng ghi nhớ. */
export function createBoardNotes(services: BoardServices, deps: BoardDeps, { connection, links, mirror, onChange }: { connection: Connection; links: Links; mirror: Mirror; onChange(): void }): NoteSender | null {
  if (!deps.notes) return null;
  const { store, attach, enabled, onOnline } = deps.notes;
  const send: Parameters<typeof createStationLessons>[0]['send'] = (id, command) => connection.use((c) => c.note(id, command));
  const sender = createNoteSender(services, {
    notes: store, onChange, send, enabled,
    session: (sessionId) => ({ claim: links.cardOf(sessionId), fromPr: deps.sessions.fixes.ids().includes(sessionId) }),
    linked: (projectId) => deps.settings.get().joined !== null && (deps.projects.get(projectId)?.linkedId ?? null) !== null,
    place(projectId, cardId) {
      const board = mirror.last(projectId);
      const card = board?.cards.find((c) => c.card.id === cardId)?.card;
      const sprintId = card?.sprintId ?? board?.sprints.find((s) => s.state === 'open')?.id;
      return sprintId === undefined ? null : { cardId: card?.id ?? null, sprintId };
    },
    onError: (err) => deps.onError?.(err),
  });
  const lessons = createStationLessons({
    send, newId: () => newId(services.now()),
    read: (sprintId) => connection.use((c) => c.sprintNotes(sprintId)),
    board: (projectId) => mirror.board(projectId, 'app'),
    me() {
      const { joined } = deps.settings.get();
      return joined && { id: joined.memberId, name: joined.memberName };
    },
  });
  attach({ ...sender, lessons });
  return { ...sender, wake: () => (sender.wake(), onOnline?.()) };
}
