// Engine kernel đầy đủ cho test kịch bản chat: session + scheduler + runner trên DB migration 001 và provider giả.
import type { SessionDetail } from '@aidev/contracts';
import { registerRunnerHandlers, sessionEngine, type SessionEngine } from '../../src/runner/index.ts';
import { attachRuntime, registerSessionHandlers } from '../../src/session/index.ts';
import { type ScriptedProvider, scriptedProvider } from './fake-agent.ts';
import { harness, type Harness } from './phase1-db.ts';
import { PROJECT_ID, type StubOptions, type StubRuntime, stubRuntime } from './runtime-stub.ts';

export interface ChatHarness extends Harness {
  rt: StubRuntime;
  engine: SessionEngine;
  fake: ScriptedProvider;
  /** Chờ tới khi không còn lượt nào chạy và scheduler đã tick xong. */
  settle(): Promise<void>;
  create(request: string, o?: { projectId?: string; budget?: Record<string, number> }): Promise<SessionDetail>;
  submit(sessionId: string, text: string): Promise<SessionDetail>;
  row(id: string): { state: string; stateReason: string | null; waitingFor: string | null; resumable: number; usage: SessionDetail['usage'] };
  dispose(): void;
}

const tickOnce = () => new Promise<void>((r) => setImmediate(r));

export function chatHarness(opts: StubOptions & { register?: (h: Harness) => void } = {}): ChatHarness {
  const h = harness();
  h.db.prepare('INSERT INTO projects (id, name, path, created_at) VALUES (?, ?, ?, 0)').run(PROJECT_ID, 'web-shop', 'C:/repo/web-shop');
  const fake = scriptedProvider('fake');
  const rt = stubRuntime({ providers: [fake], ...opts });
  attachRuntime(h.services, rt);
  registerSessionHandlers(h.router);
  registerRunnerHandlers(h.router);
  opts.register?.(h);
  const engine = sessionEngine(h.router);
  if (!engine) throw new Error('engine chưa tạo');
  const ch: ChatHarness = {
    ...h, rt, engine, fake,
    async settle() {
      for (let i = 0; i < 200; i++) {
        await tickOnce();
        await engine.runner.idle();
        await tickOnce();
        const busy = h.db.prepare(`SELECT COUNT(*) AS n FROM sessions WHERE state IN ('running')`).get<{ n: number }>()?.n ?? 0;
        const queued = h.db.prepare(`SELECT COUNT(*) AS n FROM sessions WHERE state = 'queued'`).get<{ n: number }>()?.n ?? 0;
        if (busy === 0 && (queued === 0 || engine.scheduler.slots().running >= rt.settings.maxParallel())) return;
      }
      throw new Error('settle: không ổn định');
    },
    async create(request, o = {}) {
      const { session } = await h.call<{ session: SessionDetail }>('session.create', { workflowId: 'chat', request, ...o });
      return session;
    },
    async submit(sessionId, text) {
      const { session } = await h.call<{ session: SessionDetail }>('input.submit', { sessionId, text });
      return session;
    },
    row(id) {
      const r = h.db
        .prepare('SELECT state, state_reason AS stateReason, waiting_for AS waitingFor, resumable, usage_json AS u FROM sessions WHERE id = ?')
        .get<{ state: string; stateReason: string | null; waitingFor: string | null; resumable: number; u: string }>(id);
      if (!r) throw new Error(`không có session ${id}`);
      return { state: r.state, stateReason: r.stateReason, waitingFor: r.waitingFor, resumable: r.resumable, usage: JSON.parse(r.u) as SessionDetail['usage'] };
    },
    dispose() {
      rt.close();
      h.db.close();
    },
  };
  return ch;
}
