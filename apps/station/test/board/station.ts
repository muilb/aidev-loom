// Trạm giả lập cho test: DB trong bộ nhớ, đồng hồ đặt tay, hai thành viên An và Bình, một project.
import { StationReplySchema, type Card, type CardDraft, type CardLog, type StationCommandName, type StationError, type StationReply } from '@aidev/contracts';
import { runCommand } from '../../src/board/index.ts';
import { readCard } from '../../src/store/cards.ts';
import { readCardLog } from '../../src/store/changes.ts';
import { openStationStore } from '../../src/store/index.ts';

const id = (n: number): string => String(n).padStart(26, '0');
export const AN = { memberId: id(1), deviceId: id(11) };
export const BINH = { memberId: id(2), deviceId: id(12) };
type Author = typeof AN;

export function draft(over: Partial<CardDraft> = {}): CardDraft {
  return {
    title: 'Lọc theo ngày', request: 'Thêm ô lọc theo ngày.', criteria: ['Lọc được theo ngày'], workflow: 'implement', size: 'S', mode: 'agent',
    assigneeId: AN.memberId, ...over,
  };
}

export function station() {
  const db = openStationStore(':memory:', 1);
  const clock = { now: 1_000 };
  for (const [who, name] of [[AN, 'An'], [BINH, 'Bình']] as const) {
    db.prepare('INSERT INTO members (id, name, created_at) VALUES (?, ?, 1)').run(who.memberId, name);
    db.prepare('INSERT INTO devices (id, member_id, name, key_hash, created_at) VALUES (?, ?, ?, ?, 1)').run(who.deviceId, who.memberId, `Máy ${name}`, name);
  }
  const send = (author: Author, name: StationCommandName, input: object): StationReply =>
    StationReplySchema.parse(runCommand({ db, now: clock.now, author }, name, input));
  const ok = (author: Author, name: StationCommandName, input: object): Extract<StationReply, { ok: true }> => {
    const reply = send(author, name, input);
    if (!reply.ok) throw new Error(`${name}: ${JSON.stringify(reply.error)}`);
    return reply;
  };
  const refused = (author: Author, name: StationCommandName, input: object): StationError => {
    const reply = send(author, name, input);
    if (reply.ok) throw new Error(`${name} đáng ra phải bị từ chối`);
    return reply.error;
  };
  const projectId = ok(AN, 'project.create', { key: 'WS', name: 'web-shop', repoUrl: null }).createdId as string;
  return {
    db, clock, projectId, send, ok, refused,
    /** Thẻ mới ở Backlog, An tạo. */
    newCard: (over: Partial<CardDraft> = {}): Card => ok(AN, 'card.create', { projectId, draft: draft(over) }).card as Card,
    card: (cardId: string): Card => readCard(db, cardId) as Card,
    log: (cardId: string): CardLog => readCardLog(db, cardId),
    openSprint(): string {
      const sprintId = id(21);
      db.prepare("INSERT INTO sprints (id, project_id, name, goal, starts_on, ends_on, state, created_at) VALUES (?, ?, 'Sprint 1', '', '2026-12-29', '2027-01-12', 'open', 1)")
        .run(sprintId, projectId);
      return sprintId;
    },
    /** Đặt thẳng trạng thái mà các lệnh ở đây chưa đi tới được. */
    force: (cardId: string, state: Card['state']) => void db.prepare('UPDATE cards SET state = ? WHERE id = ?').run(state, cardId),
    /** Tiêu đề các thẻ trong một cột, theo thứ tự. */
    column: (state: Card['state']): string[] =>
      db.prepare('SELECT title FROM cards WHERE project_id = ? AND state = ? ORDER BY position').all<{ title: string }>(projectId, state).map((r) => r.title),
  };
}
