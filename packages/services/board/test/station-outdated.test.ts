// T-17-65: app mới hơn trạm (F17 R33; AC-17-30, AC-17-36). Hiện mới có phiên bản kết nối 1, nên test cho app nói phiên bản 2.
import type * as Contracts from '@aidev/contracts';
import { type Card, cardHashInput } from '@aidev/contracts';
import { kernelEnv } from '@aidev/kernel/testing';
import { HELLO } from '@aidev/service-station-link/testing';
import { createHash } from 'node:crypto';
import { expect, it, vi } from 'vitest';
import { ID, JOINED, KEY, LOCAL, board, card, engine, station } from './setup.ts';

vi.mock('@aidev/contracts', async (load) => {
  const real = await load<typeof Contracts>();
  return { ...real, STATION_PROTOCOL: 2, outdatedSide: (theirs: number) => real.outdatedSide(theirs, 2) };
});

const FLOW = { source: 'project' as const, hash: '1'.repeat(64) };
const READY: Partial<Card> = { mode: 'agent', state: 'ready', assigneeId: ID, request: 'Thêm nút', criteria: ['Có nút'], size: 'S' };
const sprints = [{ id: ID, projectId: ID, name: 'S1', goal: '', startsOn: '2026-01-01', endsOn: '2026-01-14', state: 'open' as const }];

it('AC-17-30: trạm cũ hơn app → nói trạm cần cập nhật, vẫn xem bảng cũ, không gửi lệnh và không lấy thẻ đã nhận', async () => {
  const s = await station();
  s.hello = { ...HELLO, protocol: 1, version: '0.9.0' };
  const env = kernelEnv();
  env.db.exec('CREATE TABLE approvals (id TEXT PRIMARY KEY, session_id TEXT, step_run_id TEXT, kind TEXT, state TEXT, payload_json TEXT)');
  const e = engine({ address: s.address, cert: s.cert, joined: JOINED, level: 1 }, KEY, env, { get: () => ({ remote: null, linkedId: ID }), linked: () => [LOCAL] },
    () => Promise.resolve({ version: FLOW, blocked: null, params: {}, agentReady: true }));
  const old = board([card(1, READY)], { sprints });
  const hash = createHash('sha256').update(cardHashInput(card(1, READY).card), 'utf8').digest('hex');
  env.db.prepare('INSERT INTO board_cache (project_id, epoch, last_seq, board_json, fetched_at) VALUES (?, ?, ?, ?, ?)').run(LOCAL, old.epoch, old.seq, JSON.stringify(old), env.services.now());
  env.db.prepare("INSERT INTO board_accept (card_id, project_id, content_hash, workflow_source, workflow_hash, mode, accepted_at) VALUES (?, ?, ?, ?, ?, 'normal', 1)").run(card(1).card.id, LOCAL, hash, FLOW.source, FLOW.hash);
  await e.until('version_mismatch');

  await vi.waitFor(async () => expect(await env.call('board.status', {})).toMatchObject({ outdated: 'station', stationVersion: '0.9.0', waiting: [{ reason: 'version_mismatch' }] }), { timeout: 5000 });
  const view = await env.call('board.get', { projectId: LOCAL });
  expect([view.board?.cards.length, view.local[0]?.accept]).toEqual([1, 'accepted']);
  expect(await env.callError('board.card.comment', { projectId: LOCAL, cardId: card(1).card.id, text: 'x' })).toMatchObject({ code: 'unsupported', reason: 'station_version' });
  expect(new Set(s.paths())).toEqual(new Set(['/v1/hello']));
});
