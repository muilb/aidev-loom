// Engine thật trên thư mục dữ liệu thật với `provider-fake`, dùng chung cho test lượt bị ngắt (T-06-60): test mở engine
// ngay trong tiến trình, hoặc chạy tệp này như tiến trình con (`node interrupted-engine.ts <home>`) để giết hẳn nó giữa lượt.
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import type { ApiInput, ApiName, ApiOutput, AuditKeyring } from '@aidev/contracts';
import { createProviderRegistry, listTurnFiles, readTurn } from '@aidev/kernel';
import { createFakeProvider, type FakeStep } from '@aidev/provider-fake';
import { type Engine, startEngine } from '../src/index.ts';

const RING: AuditKeyring = { activeKeyId: 'k1', keys: [{ id: 'k1', keyHex: '22'.repeat(32) }] };
export const REQUEST = 'việc dài';

/** Hai lần gọi model đã xong rồi treo: lượt đang chạy dở khi engine chết. */
export const HANGING: FakeStep[] = [
  { kind: 'event', event: { type: 'text', text: 'đang làm…' } },
  { kind: 'event', event: { type: 'usage', scope: 'call', input: 100, output: 7, cacheRead: 40, cacheWrite: 10 } },
  { kind: 'event', event: { type: 'usage', scope: 'call', input: 200, output: 9, cacheRead: 100, cacheWrite: 0 } },
  { kind: 'hang' },
];

export const FINISHED: FakeStep[] = [
  { kind: 'event', event: { type: 'text', text: 'xong' } },
  { kind: 'event', event: { type: 'usage', scope: 'session_total', input: 300, output: 20, cacheRead: 0, cacheWrite: 0 } },
  { kind: 'event', event: { type: 'done', sdkSessionId: 'fake-session', finalText: 'xong' } },
];

export interface RunningEngine {
  engine: Engine;
  call<N extends ApiName>(kind: 'query' | 'command', name: N, input: ApiInput<N>): Promise<ApiOutput<N>>;
}

export function openEngine(home: string, script: FakeStep[]): RunningEngine {
  const providers = createProviderRegistry();
  providers.register(createFakeProvider({ script }));
  const engine = startEngine({ aidevHome: home, keyring: RING, providers });
  let seq = 0;
  return {
    engine,
    async call(kind, name, input) {
      const r = (await engine.dispatch({ apiVersion: 1, id: `c${seq++}`, kind, name, input } as never)) as { ok: boolean; output?: never; error?: unknown };
      if (!r.ok) throw new Error(`${name}: ${JSON.stringify(r.error)}`);
      return r.output as never;
    },
  };
}

export async function until(cond: () => boolean | Promise<boolean>, what: string): Promise<void> {
  const deadline = Date.now() + 15_000;
  while (!(await cond())) {
    if (Date.now() > deadline) throw new Error(`hết giờ chờ ${what}`);
    await new Promise((r) => setTimeout(r, 10));
  }
}

/** Mở chat và chờ tới khi transcript đã có đủ usage của các lần gọi model trước chỗ treo. */
export async function startHangingTurn(home: string): Promise<RunningEngine & { sessionId: string }> {
  const e = openEngine(home, HANGING);
  await e.call('command', 'settings.update', { agents: { roles: { assistant: { chain: [{ provider: 'fake', model: 'fake-large' }] } } } });
  const { session } = await e.call('command', 'session.create', { workflowId: 'chat', request: REQUEST });
  const calls = () => listTurnFiles(home, session.id).flatMap(readTurn).filter((t) => t.item.type === 'usage').length;
  await until(() => fs.existsSync(home) && calls() === 2, 'lượt chạy tới chỗ treo');
  return { ...e, sessionId: session.id };
}

const [, self, home] = process.argv;
if (self && home && import.meta.url === pathToFileURL(self).href) {
  const { sessionId } = await startHangingTurn(home);
  process.stdout.write(`${JSON.stringify({ sessionId })}\n`);
}
