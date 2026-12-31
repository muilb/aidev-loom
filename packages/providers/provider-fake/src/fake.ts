// Agent giả theo kịch bản + record/replay transcript (01 §3). Offline, xác định — nền cho test kernel / step.
import fs from 'node:fs';
import {
  agentError,
  classifyErrorText,
  redactSecrets,
  type AgentErrorCode,
  type AgentEvent,
  type AgentPartialText,
  type AgentProvider,
  type AgentRunInput,
  type AuthStatus,
  type ModelInfo,
  type ProviderManifest,
  type ProviderToolProfile,
} from '@aidev/contracts';

export type FakeStep =
  | { kind: 'event'; event: AgentEvent }
  /** Chữ dở (02 §5 "Chữ dở"): gọi `input.onPartialText` nếu engine nghe; không thì bỏ qua như provider không hỗ trợ. */
  | { kind: 'partial'; partial: AgentPartialText }
  | { kind: 'delay'; ms: number }
  /** Chờ tới khi `ready()` đúng (test tự mở cổng, không đoán bằng thời gian) hoặc lượt bị dừng. */
  | { kind: 'until'; ready: () => boolean }
  /** Chờ tới khi bị abort (hoặc hết `limits.timeoutMin`). */
  | { kind: 'hang' }
  /** Lỗi kiểu SDK ném ra: không có `code` thì phân loại theo văn bản. */
  | { kind: 'fail'; message: string; code?: AgentErrorCode; retryAfterMs?: number };

export type FakeScript = readonly FakeStep[] | ((input: AgentRunInput) => readonly FakeStep[]);

export interface FakeProviderOptions {
  id?: string;
  manifest?: Partial<Omit<ProviderManifest, 'id'>>;
  models?: ModelInfo[];
  auth?: AuthStatus;
  script: FakeScript;
}

export const FAKE_MODELS: ModelInfo[] = [
  { id: 'fake-large', alias: 'large', family: 'fake-large', capabilities: { structuredOutput: true, effort: ['low', 'medium', 'high'], contextTokens: 200_000, image: true }, costTier: 'high' },
  { id: 'fake-small', alias: 'small', family: 'fake-small', capabilities: { structuredOutput: false, effort: [], contextTokens: 32_000, image: false }, costTier: 'low' },
];

/** Tool của fake theo profile — cùng cách ánh xạ như provider thật (02 §7.1). */
export const FAKE_PROFILE_TOOLS: Readonly<Record<ProviderToolProfile, readonly string[]>> = {
  'read-only': ['Read', 'Glob', 'Grep'],
  'workspace-write': ['Read', 'Glob', 'Grep', 'Write', 'Edit', 'Bash', 'PowerShell'],
  none: [],
};

export function fakeManifest(id = 'fake', over: Partial<Omit<ProviderManifest, 'id'>> = {}): ProviderManifest {
  return {
    id,
    displayName: `provider.${id}`,
    roles: ['implementer', 'reviewer', 'planner', 'assistant'],
    capabilities: { write: true, readScope: 'enforced', resume: true, slashCommands: false, maxTurns: true, isolationLevels: ['A'], prSource: true },
    auth: { methods: ['env-key'], envKeys: [], loginHintKey: 'provider.fake.loginHint' },
    ...over,
  };
}

/** Các mẩu chữ dở rồi bản `text` đầy đủ của khối (bản đầy đủ = các mẩu nối lại), như provider hiện dần được. */
export function partialTextSteps(chunks: readonly string[]): FakeStep[] {
  return [...chunks.map((text): FakeStep => ({ kind: 'partial', partial: { type: 'delta', text } })), { kind: 'event', event: { type: 'text', text: chunks.join('') } }];
}

/** Dựng kịch bản phát lại từ một transcript đã ghi (chuỗi AgentEvent). */
export function scriptFromTranscript(events: readonly AgentEvent[]): FakeStep[] {
  return events.map((event) => ({ kind: 'event', event }));
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve();
    const t = setTimeout(done, ms);
    function done() {
      clearTimeout(t);
      signal.removeEventListener('abort', done);
      resolve();
    }
    signal.addEventListener('abort', done, { once: true });
  });
}

/** Nhịp hỏi lại `ready()` của bước `until`. */
const UNTIL_POLL_MS = 50;

async function waitUntil(ready: () => boolean, signal: AbortSignal): Promise<void> {
  while (!signal.aborted && !ready()) await sleep(UNTIL_POLL_MS, signal);
}

/** Che secret ở mọi chỗ có văn bản tự do của event (02 §5). */
function redactEvent(e: AgentEvent): AgentEvent {
  switch (e.type) {
    case 'text':
      return { ...e, text: redactSecrets(e.text) };
    case 'tool_result':
      return { ...e, summary: redactSecrets(e.summary) };
    case 'tool_blocked':
      return { ...e, reason: redactSecrets(e.reason) };
    case 'error':
      return { ...e, message: redactSecrets(e.message) };
    default:
      return e;
  }
}

/** Ghép signal của lượt với timeout `limits.timeoutMin`; `reason()` cho biết vì sao dừng. */
function turnSignal(input: AgentRunInput): { signal: AbortSignal; reason(): 'aborted' | 'timeout' | undefined; dispose(): void } {
  const ac = new AbortController();
  let why: 'aborted' | 'timeout' | undefined;
  const onAbort = () => {
    why ??= 'aborted';
    ac.abort();
  };
  if (input.signal.aborted) onAbort();
  else input.signal.addEventListener('abort', onAbort, { once: true });
  const timer = setTimeout(() => {
    why ??= 'timeout';
    ac.abort();
  }, input.limits.timeoutMin * 60_000);
  return {
    signal: ac.signal,
    reason: () => why,
    dispose() {
      clearTimeout(timer);
      input.signal.removeEventListener('abort', onAbort);
    },
  };
}

export interface FakeImage {
  mediaType: string;
  bytes: Uint8Array;
}

export interface FakeProvider extends AgentProvider {
  /** Input của các lượt đã chạy (để test kiểm). */
  readonly calls: readonly AgentRunInput[];
  /** Ảnh từng lượt đã nhận, đọc lúc lượt bắt đầu như provider thật (F18 R15). Lượt không có ảnh → mảng rỗng. */
  readonly images: readonly (readonly FakeImage[])[];
}

export function createFakeProvider(opts: FakeProviderOptions): FakeProvider {
  const manifest = fakeManifest(opts.id, opts.manifest);
  const calls: AgentRunInput[] = [];
  const images: FakeImage[][] = [];
  return {
    manifest,
    calls,
    images,
    listModels: () => Promise.resolve(opts.models ?? FAKE_MODELS),
    authStatus: () => Promise.resolve(opts.auth ?? { state: 'ok', method: 'env-key', detail: 'fake' }),
    run(input) {
      calls.push(input);
      const got: FakeImage[] = [];
      images.push(got);
      for (const [i, a] of (input.attachments ?? []).entries()) {
        try {
          got.push({ mediaType: a.mediaType, bytes: fs.readFileSync(a.path) });
        } catch {
          return runScript([{ kind: 'fail', message: `fake: không đọc được ảnh thứ ${i + 1}`, code: 'internal' }], input);
        }
      }
      return runScript(typeof opts.script === 'function' ? opts.script(input) : opts.script, input);
    },
  };
}

async function* runScript(steps: readonly FakeStep[], input: AgentRunInput): AsyncGenerator<AgentEvent> {
  const turn = turnSignal(input);
  let usageSeen = false;
  let terminal: AgentEvent | undefined;
  /** tool_call bị `toolGuard` chặn → bỏ tool_result của nó (như provider thật). */
  const blocked = new Set<string>();
  try {
    for (const step of steps) {
      if (turn.signal.aborted) break;
      if (step.kind === 'delay') await sleep(step.ms, turn.signal);
      else if (step.kind === 'until') await waitUntil(step.ready, turn.signal);
      else if (step.kind === 'hang') await sleep(2_147_483_647, turn.signal);
      else if (step.kind === 'partial') input.onPartialText?.(step.partial);
      else if (step.kind === 'fail') {
        terminal = agentError(step.code ?? classifyErrorText(step.message), step.message, step.retryAfterMs);
        break;
      } else if (step.event.type === 'done' || step.event.type === 'error') {
        terminal = redactEvent(step.event);
        break;
      } else {
        const e = step.event;
        if (e.type === 'usage') usageSeen = true;
        if (e.type === 'tool_result' && blocked.has(e.id)) continue;
        yield redactEvent(e);
        if (e.type === 'tool_call' && input.toolGuard) {
          const d = await input.toolGuard({ tool: e.name, input: e.input });
          if (d.decision === 'deny') {
            blocked.add(e.id);
            yield redactEvent({ type: 'tool_blocked', id: e.id, name: e.name, rule: d.rule, reason: d.reason, ...(d.guard ? { guard: d.guard } : {}) });
          }
        }
      }
    }
    const why = turn.reason();
    if (why) terminal = agentError(why, why === 'timeout' ? `fake: hết ${input.limits.timeoutMin} phút` : 'fake: aborted');
    if (!usageSeen) yield { type: 'usage', scope: 'call', input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
    yield terminal ?? agentError('internal', 'fake: kịch bản kết thúc mà không có done/error');
  } finally {
    turn.dispose();
  }
}
