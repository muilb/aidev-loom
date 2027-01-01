// T-17-67 (ADR-026): thôi giữ thẻ, xoá lần nhận (qua cổng `Returned`) và event audit nằm trong cùng một transaction (F17 R11, R15).
import { type DomainEventPayloads } from '@aidev/contracts';
import { kernelEnv } from '@aidev/kernel/testing';
import { expect, it } from 'vitest';
import { createLinks, type Returned } from '../src/index.ts';

const C = { token: 'T', projectId: '01J0000000000000000000000P', cardId: '01J0000000000000000000000C' };

function setup(returned?: Returned) {
  const env = kernelEnv();
  // Hai bảng của migration 008 tới 010, chỉ phần test này đụng tới.
  env.db.exec(`CREATE TABLE board_link (claim_token TEXT PRIMARY KEY, session_id TEXT, project_id TEXT, card_id TEXT, attempt INTEGER, created_at INTEGER, closed_at INTEGER, asking_mark TEXT, sprint_id TEXT);
    CREATE TABLE board_accept (card_id TEXT PRIMARY KEY); INSERT INTO board_accept VALUES ('${C.cardId}');`);
  const drop: Returned = (cardId) => void env.db.prepare('DELETE FROM board_accept WHERE card_id = ?').run(cardId);
  const links = createLinks(env.router.services, (cardId) => (drop(cardId), returned?.(cardId)));
  links.open(C);
  const release = (cause: DomainEventPayloads['board_card_released']['cause']) => links.released({ ...C, sessionId: null }, cause);
  const left = () => ({ held: links.opened().length, accepted: env.db.prepare('SELECT 1 FROM board_accept').all().length, events: env.events.length });
  return { release, left };
}

it.each([['user', 0], ['claim_expired', 0], ['card_cancelled', 0], ['session_not_created', 1]] as const)('thôi giữ vì %s → lần nhận còn %i', (cause, accepted) => {
  const t = setup();
  t.release(cause);
  expect(t.left()).toEqual({ held: 0, accepted, events: 1 });
});

it('xoá lần nhận hỏng giữa chừng → vẫn còn giữ thẻ, lần nhận còn nguyên, không có event', () => {
  const t = setup(() => {
    throw new Error('hỏng');
  });
  expect(() => t.release('user')).toThrow('hỏng');
  expect(t.left()).toEqual({ held: 1, accepted: 1, events: 0 });
});
