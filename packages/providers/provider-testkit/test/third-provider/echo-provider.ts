// Provider thứ ba giả lập (S9): một "package provider" chỉ đọc, không SDK, viết như thể là providers/provider-echo.
// Mục đích: chứng minh thêm provider = cài AgentProvider + manifest + listModels, qua provider-testkit, rồi một dòng
// `register` — không sửa kernel / steps / UI (01 §3.3).
import {
  agentError,
  classifyErrorText,
  type AgentEvent,
  type AgentProvider,
  type AgentRunInput,
  type ModelInfo,
  type ProviderManifest,
} from '@aidev/contracts';

export const ECHO_MANIFEST: ProviderManifest = {
  id: 'echo',
  displayName: 'provider.echo',
  roles: ['planner', 'assistant'],
  capabilities: { write: false, readScope: 'none', resume: false, slashCommands: false, maxTurns: false, isolationLevels: ['A'] },
  auth: { methods: ['env-key'], envKeys: ['ECHO_API_KEY'], loginHintKey: 'provider.echo.loginHint' },
};

export const ECHO_MODELS: ModelInfo[] = [
  { id: 'echo-1', alias: 'echo', family: 'echo', capabilities: { structuredOutput: false, effort: [], contextTokens: 8_000, image: false }, costTier: 'low' },
];

/** "Vendor": trả lại prompt từng từ, mỗi từ cách `delayMs`; prompt `!fail <msg>` → lỗi vendor. */
export interface EchoOptions {
  delayMs?: number;
  env?: Readonly<Record<string, string | undefined>>;
}

function wait(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const t = setTimeout(resolve, ms);
    signal.addEventListener('abort', () => (clearTimeout(t), resolve()), { once: true });
  });
}

export function createEchoProvider(opts: EchoOptions = {}): AgentProvider {
  return {
    manifest: ECHO_MANIFEST,
    listModels: () => Promise.resolve(ECHO_MODELS),
    authStatus: () =>
      Promise.resolve(opts.env?.['ECHO_API_KEY'] ? { state: 'ok', method: 'env-key' } : { state: 'missing', detail: 'Đặt ECHO_API_KEY' }),
    run: (input) => echoTurn(input, opts.delayMs ?? 0),
  };
}

async function* echoTurn(input: AgentRunInput, delayMs: number): AsyncGenerator<AgentEvent> {
  const ac = new AbortController();
  let why: 'aborted' | 'timeout' | undefined;
  const onAbort = () => ((why ??= 'aborted'), ac.abort());
  if (input.signal.aborted) onAbort();
  input.signal.addEventListener('abort', onAbort, { once: true });
  const timer = setTimeout(() => ((why ??= 'timeout'), ac.abort()), input.limits.timeoutMin * 60_000);
  if (input.profile === 'workspace-write') {
    clearTimeout(timer);
    yield { type: 'usage', scope: 'call', input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
    yield agentError('internal', 'echo: profile workspace-write không được hỗ trợ');
    return;
  }
  // "Vendor" chỉ nhớ phiên `echo-session`; resume phiên khác → báo rõ phiên không tồn tại (AC-06-36).
  if (input.resumeSessionId !== undefined && input.resumeSessionId !== 'echo-session') {
    clearTimeout(timer);
    yield { type: 'usage', scope: 'call', input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
    yield agentError('session_not_found', `echo: không có phiên ${input.resumeSessionId}`);
    return;
  }
  const words = input.prompt.split(/\s+/).filter(Boolean);
  let out = 0;
  try {
    if (words[0] === '!fail') throw new Error(words.slice(1).join(' '));
    for (const w of words) {
      await wait(delayMs, ac.signal);
      if (ac.signal.aborted) break;
      out++;
      yield { type: 'text', text: w };
    }
    yield { type: 'usage', scope: 'call', input: words.length, output: out, cacheRead: 0, cacheWrite: 0 };
    yield why ? agentError(why, `echo: ${why}`) : { type: 'done', sdkSessionId: 'echo-session', finalText: words.join(' ') };
  } catch (e) {
    yield { type: 'usage', scope: 'call', input: words.length, output: out, cacheRead: 0, cacheWrite: 0 };
    const msg = e instanceof Error ? e.message : String(e);
    yield agentError(classifyErrorText(msg), `echo: ${msg}`);
  } finally {
    clearTimeout(timer);
    input.signal.removeEventListener('abort', onAbort);
  }
}
