// Agent provider Claude trên `query()` của Claude Agent SDK (02 §5).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { query as sdkQuery, type ModelInfo as SdkModelInfo, type Options, type SDKMessage, type SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';
import {
  agentError,
  type AgentEvent,
  type AgentProvider,
  type AgentRunInput,
  type AuthStatus,
  type Effort,
  type ModelInfo,
} from '@aidev/contracts';
import { CLAUDE_AUTH_ENV, CLAUDE_MANIFEST, CLAUDE_STATIC_MODELS, claudeModel } from './manifest.ts';
import { classified, mapMessage, newTurnState, turnUsage } from './map.ts';
import { buildClaudeOptions, type ToolGuard } from './options.ts';
import { turnControl, untilStopped } from './turn-control.ts';

/** Phần của `Query` mà provider dùng — chỗ cắm cho fixture replay. */
export interface ClaudeQueryHandle extends AsyncIterable<SDKMessage> {
  close(): void;
  supportedModels?(): Promise<SdkModelInfo[]>;
}
export type ClaudeQueryFn = (params: { prompt: string | AsyncIterable<SDKUserMessage>; options?: Options }) => ClaudeQueryHandle;

export interface ClaudeProviderOptions {
  /** Mặc định `query` của SDK. Test replay truyền hàm phát lại fixture. */
  query?: ClaudeQueryFn;
  env?: Readonly<Record<string, string | undefined>>;
  /** Biến env thêm vào allowlist (project settings, biến hệ thống Windows — xem ghi chú S9). */
  envAllow?: readonly string[];
  guard?: ToolGuard;
  pathToClaudeCodeExecutable?: string;
  homeDir?: string;
  /** Hạn chờ `supportedModels()` (ms). */
  listModelsTimeoutMs?: number;
}

const STDERR_TAIL = 2_000;

export function createClaudeProvider(opts: ClaudeProviderOptions = {}): AgentProvider {
  const query: ClaudeQueryFn = opts.query ?? (sdkQuery as ClaudeQueryFn);
  const env = opts.env ?? process.env;
  let models: Promise<ModelInfo[]> | undefined;
  return {
    manifest: CLAUDE_MANIFEST,
    listModels() {
      models ??= fetchModels(query, env, opts).catch(() => CLAUDE_STATIC_MODELS);
      return models;
    },
    authStatus: () => Promise.resolve(claudeAuthStatus(env, opts.homeDir ?? os.homedir())),
    run: (input) => runClaude(input, query, env, opts),
  };
}

/**
 * Model của tài khoản qua `supportedModels()` — mở process Claude Code với prompt rỗng (không gửi lượt nào nên
 * không tốn token), rồi đóng. Không được → danh sách tĩnh.
 */
async function fetchModels(query: ClaudeQueryFn, env: Readonly<Record<string, string | undefined>>, opts: ClaudeProviderOptions): Promise<ModelInfo[]> {
  // eslint-disable-next-line require-yield
  const idle = async function* (): AsyncGenerator<SDKUserMessage> {
    await new Promise<void>((r) => setTimeout(r, opts.listModelsTimeoutMs ?? 30_000));
  };
  const ac = new AbortController();
  const q = query({ prompt: idle(), options: { abortController: ac, settingSources: [], env: { ...pickEnv(env, opts), CLAUDE_AGENT_SDK_CLIENT_APP: 'aidev' } } });
  try {
    if (!q.supportedModels) return CLAUDE_STATIC_MODELS;
    const list = await withTimeout(q.supportedModels(), opts.listModelsTimeoutMs ?? 30_000);
    const out = list.map(toModelInfo).filter((m): m is ModelInfo => m !== undefined);
    return out.length ? out : CLAUDE_STATIC_MODELS;
  } finally {
    ac.abort();
    q.close();
  }
}

function pickEnv(env: Readonly<Record<string, string | undefined>>, opts: ClaudeProviderOptions): Record<string, string> {
  const keep = new Set(['PATH', 'HOME', 'USERPROFILE', 'LANG', 'TEMP', 'TMP', ...CLAUDE_AUTH_ENV, ...(opts.envAllow ?? [])].map((k) => k.toUpperCase()));
  return Object.fromEntries(Object.entries(env).filter((e): e is [string, string] => e[1] !== undefined && keep.has(e[0].toUpperCase())));
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  let t: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([p, new Promise<never>((_, rej) => (t = setTimeout(() => rej(new Error('timeout')), ms)))]).finally(() => clearTimeout(t));
}

/** ModelInfo của SDK → ModelInfo contract. Dòng `default` (không phải model) bị bỏ. */
export function toModelInfo(m: SdkModelInfo): ModelInfo | undefined {
  if (m.value === 'default') return undefined;
  const effort = (m.supportedEffortLevels ?? []).filter((e): e is Effort => e === 'low' || e === 'medium' || e === 'high');
  const id = m.resolvedModel ?? m.value;
  return claudeModel(id, m.value !== id ? m.value : undefined, effort);
}

/** Không tốn token: chỉ xem biến môi trường có mặt và file đăng nhập có tồn tại (không đọc nội dung). */
export function claudeAuthStatus(env: Readonly<Record<string, string | undefined>>, home: string): AuthStatus {
  const key = CLAUDE_AUTH_ENV.find((k) => (env[k] ?? '').trim() !== '');
  if (key) return { state: 'ok', method: 'env-key', detail: `${key} đã đặt (không hiển thị giá trị)` };
  const dir = env['CLAUDE_CONFIG_DIR']?.trim() || path.join(home, '.claude');
  if (fs.existsSync(path.join(dir, '.credentials.json'))) return { state: 'ok', method: 'cli-login', detail: 'Có đăng nhập Claude Code' };
  return { state: 'missing', detail: CLAUDE_MANIFEST.auth.loginHint };
}

async function* runClaude(
  input: AgentRunInput,
  query: ClaudeQueryFn,
  env: Readonly<Record<string, string | undefined>>,
  opts: ClaudeProviderOptions,
): AsyncGenerator<AgentEvent> {
  const st = newTurnState(input.outputSchema !== undefined, { resumed: input.resumeSessionId !== undefined });
  const pending: AgentEvent[] = [];
  let stderr = '';
  let handle: ClaudeQueryHandle | undefined;
  const ctl = turnControl(input, () => handle?.close());
  let failure: string | undefined;
  try {
    if (!ctl.reason()) {
      const options = buildClaudeOptions(input, {
        abortController: ctl.controller,
        onBlocked: (b) => {
          st.blocked.add(b.id);
          pending.push({ type: 'tool_blocked', ...b });
        },
        stderr: (s) => (stderr = (stderr + s).slice(-STDERR_TAIL)),
        env,
        envAllow: opts.envAllow ?? [],
        ...(opts.guard ? { guard: opts.guard } : {}),
        ...(opts.pathToClaudeCodeExecutable ? { pathToClaudeCodeExecutable: opts.pathToClaudeCodeExecutable } : {}),
      });
      handle = query({ prompt: input.prompt, options });
      for await (const msg of untilStopped(handle, ctl)) {
        const events = mapMessage(msg, st);
        yield* pending.splice(0);
        yield* events;
        if (st.terminal) break;
      }
    }
  } catch (e) {
    if (!ctl.reason()) failure = `claude: ${e instanceof Error ? e.message : String(e)}${stderr ? `\n${stderr.trim()}` : ''}`;
  } finally {
    ctl.dispose();
    try {
      handle?.close();
    } catch {
      // đã đóng
    }
  }
  yield* pending.splice(0);
  const usage = turnUsage(st);
  if (usage) yield usage;
  const why = ctl.reason();
  if (why) yield agentError(why, why === 'timeout' ? `claude: hết ${input.limits.timeoutMin} phút` : 'claude: aborted');
  else if (failure !== undefined) yield classified(failure, st);
  else yield st.terminal ?? classified(`claude: lượt kết thúc mà không có result${stderr ? `\n${stderr.trim()}` : ''}`, st);
}
