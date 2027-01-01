// Workflow của thẻ đã nhận đổi mà trạm không có tin gì (F17 R11, AC-17-05): máy tự thấy thì báo đúng thẻ đó, để màn không đứng ở bản cũ.
import type { Card } from '@aidev/contracts';
import { kernelEnv } from '@aidev/kernel/testing';
import { expect, it, vi } from 'vitest';
import type { WorkflowVersion } from '../src/index.ts';
import { ID, JOINED, KEY, LOCAL, board, card, engine, station } from './setup.ts';

const READY: Partial<Card> = { mode: 'agent', state: 'ready', assigneeId: ID, request: 'Thêm nút', criteria: ['Có nút'], size: 'S' };
const version = (n: number): WorkflowVersion => ({ version: { source: 'project', hash: String(n).repeat(64) }, blocked: null, params: {}, agentReady: true });
const [ONE, TWO] = [card(1).card.id, card(2).card.id];

it('hai thẻ đã nhận, workflow của từng thẻ đổi lần lượt → mỗi lần báo đúng thẻ đó một lần, thẻ "Cần nhận lại" và số thẻ cần nhận đều đúng', async () => {
  const s = await station();
  s.board = board([card(1, { ...READY, workflow: 'mot' }), card(2, { ...READY, workflow: 'hai' })], {
    sprints: [{ id: ID, projectId: ID, name: 'S1', goal: '', startsOn: '2026-01-01', endsOn: '2026-01-14', state: 'open' }],
  });
  const env = kernelEnv();
  env.db.exec('CREATE TABLE approvals (id TEXT PRIMARY KEY, session_id TEXT, step_run_id TEXT, kind TEXT, state TEXT, payload_json TEXT)');
  const flows: Record<string, WorkflowVersion> = { mot: version(1), hai: version(1) };
  let looks = 0;
  const e = engine({ address: s.address, cert: s.cert, joined: JOINED, level: 1, paused: true }, KEY, env, { get: () => ({ remote: null, linkedId: ID }), link: () => true, linked: () => [LOCAL] },
    (_project, id) => (looks++, Promise.resolve(flows[id] ?? version(9))));
  await e.until('online');
  const offered = async () => (await env.call('board.acceptPreview', { projectId: LOCAL })).items;
  await env.call('board.card.accept', { projectId: LOCAL, items: (await offered()).map(({ cardId, contentHash, fromBase }) => ({ cardId, contentHash, fromBase, workflow: { source: 'project' as const, hash: '1'.repeat(64) } })) });
  await vi.waitFor(() => expect(s.streams).toHaveLength(1), { timeout: 10_000 });

  /** Màn: `changed` của thẻ nào thì đọc lại, còn không thì giữ bản cũ. */
  const read = async () => ({ accept: (await env.call('board.get', { projectId: LOCAL })).local.map((c) => c.accept), toAccept: (await offered()).length });
  const changed = () => env.published.flatMap((p) => p.events as { type: string; cardId?: string }[]).flatMap((x) => (x.type === 'changed' ? [x.cardId] : []));
  /** Máy xét lại thêm vài lượt: đủ để mọi tin của lượt trước đã ra. */
  const turns = async () => {
    for (let i = 0; i < 3; i++) {
      const before = looks;
      e.edit({});
      await vi.waitFor(() => expect(looks).toBeGreaterThan(before), { timeout: 5000 });
      await new Promise((ok) => setTimeout(ok, 50));
    }
  };
  await turns();
  expect(await read()).toEqual({ accept: ['accepted', 'accepted'], toAccept: 0 });

  const steps = [
    ['mot', version(2), [ONE], { accept: ['stale', 'accepted'], toAccept: 1 }],
    ['hai', version(2), [TWO], { accept: ['stale', 'stale'], toAccept: 2 }],
    // Workflow về lại bản đã nhận thì lần nhận dùng được tiếp.
    ['mot', version(1), [ONE], { accept: ['accepted', 'stale'], toAccept: 1 }],
  ] as const;
  for (const [id, flow, told, shown] of steps) {
    const before = changed().length;
    flows[id] = flow;
    await turns();
    expect([changed().slice(before), await read()]).toEqual([told, shown]);
  }
}, 20_000);
