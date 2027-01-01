// T-17-57: mở app lúc trạm không nối được và bản sao bảng đã cũ (F17 R14, R24; AC-17-36, AC-17-39), trên lõi thật và trạm giả.
import { type Card, cardHashInput } from '@aidev/contracts';
import { kernelEnv } from '@aidev/kernel/testing';
import { createHash } from 'node:crypto';
import { expect, it, vi } from 'vitest';
import { ID, JOINED, KEY, LOCAL, board, card, engine, station } from './setup.ts';

const T0 = 1_700_000_000_000;
const FLOW = { source: 'project' as const, hash: '1'.repeat(64) };
const READY: Partial<Card> = { mode: 'agent', state: 'ready', assigneeId: ID, request: 'Thêm nút', criteria: ['Có nút'], size: 'S' };
const sprints = [{ id: ID, projectId: ID, name: 'S1', goal: '', startsOn: '2026-01-01', endsOn: '2026-01-14', state: 'open' as const }];

it('dòng "Chờ" ghi ngay mất kết nối, dù bản sao cũ 10 phút; nối lại thì chỉ lấy theo bảng mới của trạm', async () => {
  const s = await station();
  await s.close();
  const env = kernelEnv();
  env.setNow(T0);
  const e = engine({ address: s.address, cert: s.cert, joined: JOINED, level: 1 }, KEY, env, { get: () => ({ remote: null, linkedId: ID }), linked: () => [LOCAL] }, () => Promise.resolve({ version: FLOW, blocked: null, params: {}, agentReady: true }));
  env.db.exec('CREATE TABLE approvals (id TEXT PRIMARY KEY, session_id TEXT, step_run_id TEXT, kind TEXT, state TEXT, payload_json TEXT)');
  // Lần mở trước: đã tải bảng và đã nhận thẻ 1.
  const old = board([card(1, READY)], { sprints });
  const hash = createHash('sha256').update(cardHashInput(card(1, READY).card), 'utf8').digest('hex');
  env.db.prepare('INSERT INTO board_cache VALUES (?, ?, ?, ?, ?)').run(LOCAL, old.epoch, old.seq, JSON.stringify(old), T0 - 600_000);
  env.db.prepare("INSERT INTO board_accept VALUES (?, ?, ?, ?, ?, 'normal', 1, '01J0000000000000000000000E', 5, NULL, NULL)").run(card(1).card.id, LOCAL, hash, FLOW.source, FLOW.hash);
  await e.until('offline');
  const waiting = async () => (await env.call('board.status', {})).waiting;
  await vi.waitFor(async () => expect(await waiting()).toEqual([{ reason: 'offline' }]), { timeout: 2000 });

  // Trong lúc mất nối, thẻ 1 đã bị trả về backlog.
  const back = await station(s.cert, s.port);
  back.board = board([card(1, { ...READY, state: 'backlog' })], { sprints });
  await vi.waitFor(async () => expect((await env.call('board.status', {})).connection).toBe('online'), { timeout: 8000 });
  await vi.waitFor(async () => expect(await waiting()).toEqual([]), { timeout: 3000 });
  expect([s, back].flatMap((x) => x.seen.filter((r) => r.path === '/v1/commands'))).toEqual([]);
}, 20_000);
