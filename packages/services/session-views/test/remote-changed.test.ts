// F10 R5: `session.remoteChanged` — bước `git.pr` mới nhất dừng vì `origin` lúc đẩy khác địa chỉ app đã ghi nhận.
import { ENGINE_QUERIES, type ApiOutput } from '@aidev/contracts';
import { harness, type Harness } from '@aidev/kernel/testing';
import { afterEach, expect, it } from 'vitest';
import { registerRemoteChangedHandlers } from '../src/remote-changed.ts';

const SESSION = '01JF0000000000000000000S01';
const RUN = (n: number) => `01JF0000000000000000000R0${n}`;

let h: Harness | undefined;
afterEach(() => {
  h?.db.close();
  h = undefined;
});

function seed(state = 'failed', reason: string | null = 'workspace_error') {
  const x = (h = harness());
  registerRemoteChangedHandlers(x.router);
  x.db.prepare("INSERT INTO workflow_snapshots (hash, workflow_json, created_at) VALUES ('s', '{}', 1)").run();
  x.db.prepare(`INSERT INTO sessions (id, seq, workflow_snapshot, title, params_json, state, state_reason, created_at, updated_at)
    VALUES (?, 1, 's', 't', '{}', ?, ?, 1, 1)`).run(SESSION, state, reason);
  const run = (n: number, out: unknown, runState = 'failed') =>
    x.db.prepare('INSERT INTO step_runs (id, session_id, step_id, attempt, iteration, state, reason, output_json) VALUES (?, ?, ?, ?, 1, ?, ?, ?)')
      .run(RUN(n), SESSION, 'pr', n, runState, 'workspace_error', out === null ? null : JSON.stringify(out));
  const get = async (sessionId = SESSION) =>
    ENGINE_QUERIES['session.remoteChanged'].output.parse(await x.call<ApiOutput<'session.remoteChanged'>>('session.remoteChanged', { sessionId }));
  return { run, get, x };
}

it('AC-10-71: lần chạy mới nhất có mã remote_changed → trả lần chạy đó; lần sau đã khác, session không dừng vì workspace, hay output khác → null', async () => {
  const a = seed();
  expect(await a.get()).toBeNull();
  a.run(1, { remoteChanged: true });
  expect(await a.get()).toEqual({ stepRunId: RUN(1), stepId: 'pr' });
  a.run(2, { pushBlocked: 'pr_not_open' });
  expect(await a.get()).toBeNull();
  h?.db.close();
  const b = seed('failed', 'step_failed');
  b.run(1, { remoteChanged: true });
  expect(await b.get()).toBeNull();
  h?.db.close();
  const c = seed('running', null);
  c.run(1, { remoteChanged: true });
  expect(await c.get()).toBeNull();
  await expect(c.x.call('session.remoteChanged', { sessionId: '01JF0000000000000000000S09' })).rejects.toMatchObject({ error: { code: 'not_found' } });
});
