// T-01-16 (F01 R6): engine thật + provider giả — lý do chờ có ngay ở lần đọc `session.tree` đầu tiên (mở app, tải lại cây),
// không đợi lần đẩy kế tiếp của topic `sessions`.
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { ApiOutput, SessionDetail, SessionNode } from '@aidev/contracts';
import { createProviderRegistry } from '@aidev/kernel';
import { createFakeProvider } from '@aidev/provider-fake';
import { afterEach, describe, expect, it } from 'vitest';
import { type Engine, startEngine } from '../src/index.ts';
import { tempHome } from './helpers.ts';

const WORKFLOW = `schema: aidev/workflow@1
id: treo
title: Treo
input: { request: required }
steps:
  - id: code
    uses: agent
    with: { role: planner, profile: read-only, prompt: "x" }
`;
let engine: Engine | undefined;
afterEach(() => engine?.close());

/** Lượt agent không bao giờ xong, nên session giữ nguyên chỗ chạy và lượt của provider. */
function boot() {
  const workflowsDir = tempHome('aidev wf ');
  fs.writeFileSync(path.join(workflowsDir, 'treo.yaml'), WORKFLOW);
  const providers = createProviderRegistry();
  providers.register(createFakeProvider({ script: () => [{ kind: 'hang' }] }));
  const keyring = { activeKeyId: 'k1', keys: [{ id: 'k1', keyHex: randomBytes(32).toString('hex') }] };
  const started = startEngine({ aidevHome: tempHome(), keyring, dbFile: ':memory:', providers, workflowsDir, hiddenWorkflows: [], onError: () => {} });
  engine = started;
  let seq = 0;
  return async <R>(kind: 'command' | 'query', name: string, input: unknown): Promise<R> => {
    const r = (await started.dispatch({ apiVersion: 1, id: `c${seq++}`, kind, name, input } as never)) as { ok: boolean; output: R; error?: unknown };
    if (!r.ok) throw new Error(JSON.stringify(r.error));
    return r.output;
  };
}

describe('SessionPort — lý do chờ của cây session (F01 R6, T-01-16)', () => {
  it('AC-01-11 (engine): đọc cây → session chờ slot và session chờ lượt agent có đúng lý do như session.get; session đang chạy thì không', async () => {
    const call = boot();
    await call('command', 'settings.update', { limits: { maxParallel: 2, providers: { fake: { maxConcurrent: 1 } } }, agents: { roles: { planner: { chain: [{ provider: 'fake', model: 'fake-large' }] } } } });
    const ids: string[] = [];
    for (const request of ['một', 'hai', 'ba']) ids.push((await call<{ session: SessionDetail }>('command', 'session.create', { workflowId: 'treo', request })).session.id);
    const detail = async () => Promise.all(ids.map(async (sessionId) => (await call<SessionDetail>('query', 'session.get', { sessionId })).queueReason));
    const expected = [null, { kind: 'provider', provider: 'fake', running: 1, max: 1 }, { kind: 'slots', running: 2, max: 2 }];
    await expect.poll(detail, { timeout: 10_000 }).toEqual(expected);
    const roots = (await call<ApiOutput<'session.tree'>>('query', 'session.tree', {})).loose.roots;
    const reasons = ids.map((id) => (roots.find((r) => r.id === id) as SessionNode).queueReason);
    expect(reasons).toEqual(expected);
  });
});
