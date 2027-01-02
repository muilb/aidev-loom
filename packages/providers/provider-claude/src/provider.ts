// Agent provider Claude trên `query()` của Claude Agent SDK (02 §5).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { query as sdkQuery, type ModelInfo as SdkModelInfo, type Options, type SDKMessage, type SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';
import {
  agentError,
  markDied,
  pickAgentEnv,
  readImages,
  type AgentEvent,
  type AgentProvider,
  type AgentRunInput,
  type AuthStatus,
  type Effort,
  type ModelInfo,
} from '@aidev/contracts';
import { withFixedEnv } from './fixed-env.ts';
import { claudeAccountMark } from './account.ts';
import { CLAUDE_AUTH_ENV, CLAUDE_MANIFEST, CLAUDE_STATIC_MODELS, claudeModel } from './manifest.ts';
import { classified, finalUsageEvents, mapMessage, newTurnState } from './map.ts';
import { buildClaudeOptions, pluginName, withClaudeDirs, type ClaudeDirs } from './options.ts';
import { partialRelay } from './partial.ts';
import { claudeSessionFiles } from './session-files.ts';
import { turnControl, untilStopped, type TurnControl } from './turn-control.ts';

/** Phần của `Query` mà provider dùng — chỗ cắm cho fixture replay. */
export interface ClaudeQueryHandle extends AsyncIterable<SDKMessage> {
  close(): void;
  /** Dừng lượt đang chạy, giữ process (≈ 1 s, S1). */
  interrupt?(): Promise<unknown>;
  supportedModels?(): Promise<SdkModelInfo[]>;
  /** Context của phiên SDK (S1): chỉ dùng `totalTokens`; `percentage` / `maxTokens` đổi trong phiên nên không dùng. */
  getContextUsage?(opts?: { detail?: 'summary' | 'full' }): Promise<{ totalTokens: number }>;
}
export type ClaudeQueryFn = (params: { prompt: string | AsyncIterable<SDKUserMessage>; options?: Options }) => ClaudeQueryHandle;

export interface ClaudeProviderOptions {
  /** Mặc định `query` của SDK. Test replay truyền hàm phát lại fixture. */
  query?: ClaudeQueryFn;
  env?: Readonly<Record<string, string | undefined>>;
  /** Biến env thêm vào allowlist (project settings, biến hệ thống Windows — xem ghi chú S9). */
  envAllow?: readonly string[];
  /** Sau `interrupt()` chờ bao lâu thì `close()` (F06 R8; mặc định 3 000 ms). */
  stopGraceMs?: number;
  pathToClaudeCodeExecutable?: string;
  homeDir?: string;
  /**
   * Thư mục cấu hình Claude riêng của aidev, `<AIDEV_HOME>/claude` (F06 R17, H8, T-06-47): CLI chạy với
   * `CLAUDE_CONFIG_DIR` = thư mục này nên file phiên, `.claude.json`, backup của aidev không lẫn với `~/.claude` của dev.
   * Đăng nhập vẫn đọc ở thư mục đăng nhập của dev qua `CLAUDE_SECURESTORAGE_CONFIG_DIR` (xem `claudeLoginDir`).
   * Vắng (test cũ, công cụ ngoài engine) → CLI dùng thư mục mặc định như trước.
   */
  configDir?: string;
  /** Hạn chờ `supportedModels()` (ms). */
  listModelsTimeoutMs?: number;
}

const STDERR_TAIL = 2_000;
/** Hạn chờ `getContextUsage()` cuối lượt; quá hạn / lỗi → `done` không có `contextTokens` (F06 R15, Q6-F06-6). */
export const CONTEXT_USAGE_TIMEOUT_MS = 1_500;
/** F06 R8: `interrupt()` trước, quá ~3 s thì `close()`. */
export const STOP_GRACE_MS = 3_000;

type Blocked = { id: string; name: string; rule: string; reason: string; input: unknown; guard?: string };

/** Giữ `tool_blocked` cho tới khi `tool_call` cùng id đã phát (bất biến testkit: blocked trỏ tới call đã có). */
class BlockedQueue {
  #waiting: Blocked[] = [];
  readonly #announced = new Set<string>();
  push(b: Blocked): void {
    this.#waiting.push(b);
  }
  /** Phát `events` của một message, chèn tool_blocked ngay sau tool_call của nó. */
  *after(events: readonly AgentEvent[]): Generator<AgentEvent> {
    yield* this.#ready();
    for (const e of events) {
      yield e;
      if (e.type === 'tool_call') {
        this.#announced.add(e.id);
        yield* this.#ready();
      }
    }
  }
  /** Cuối lượt: call chưa từng xuất hiện (process chết giữa chừng) → phát tool_call tổng hợp trước. */
  *flush(): Generator<AgentEvent> {
    for (const b of this.#waiting.splice(0)) {
      if (!this.#announced.has(b.id)) yield { type: 'tool_call', id: b.id, name: b.name, input: b.input };
      yield blockedEvent(b);
    }
  }
  *#ready(): Generator<AgentEvent> {
    const keep: Blocked[] = [];
    for (const b of this.#waiting.splice(0)) {
      if (this.#announced.has(b.id)) yield blockedEvent(b);
      else keep.push(b);
    }
    this.#waiting = keep;
  }
}

function blockedEvent(b: Blocked): AgentEvent {
  return { type: 'tool_blocked', id: b.id, name: b.name, rule: b.rule, reason: b.reason, ...(b.guard ? { guard: b.guard } : {}) };
}

function safeClose(h: ClaudeQueryHandle | undefined, ac?: AbortController): void {
  try {
    h?.close();
  } catch {
    // đã đóng — đường cuối: abortController
    ac?.abort();
  }
}

export function createClaudeProvider(opts: ClaudeProviderOptions = {}): AgentProvider {
  const sdk: ClaudeQueryFn = opts.query ?? (sdkQuery as ClaudeQueryFn);
  // Một chỗ cho mọi lần mở Claude Code, sau khi env của lượt đã dựng xong: không nguồn nào ghi đè được biến cố định.
  const query: ClaudeQueryFn = ({ prompt, options }) => sdk({ prompt, options: { ...options, env: withFixedEnv(options?.env ?? {}) } });
  const env = opts.env ?? process.env;
  let models: Promise<ModelInfo[]> | undefined;
  return {
    manifest: CLAUDE_MANIFEST,
    listModels() {
      models ??= fetchModels(query, env, opts).catch(() => CLAUDE_STATIC_MODELS);
      return models;
    },
    readModels: () => fetchModels(query, env, opts),
    fallbackModels: CLAUDE_STATIC_MODELS,
    accountMark: claudeAccountMark(env, opts.homeDir ?? os.homedir()),
    authStatus: () => Promise.resolve(claudeAuthStatus(env, opts.homeDir ?? os.homedir(), opts.configDir)),
    run: (input) => oncePerCompact(input, (i) => runClaude(i, query, env, opts)),
    // F06 R17, F13 R9 (T-06-43): chỉ có cổng dọn khi file phiên nằm trong thư mục riêng của aidev; vắng `configDir` thì
    // CLI ghi vào `~/.claude` của dev, nơi aidev không được xoá gì.
    ...(opts.configDir ? claudeSessionFiles(opts.configDir) : {}),
  };
}

/**
 * Model của tài khoản qua `supportedModels()` — mở process Claude Code với prompt rỗng (không gửi lượt nào nên
 * không tốn token), rồi đóng. Không đọc được, hoặc danh sách rỗng → ném lỗi.
 */
async function fetchModels(query: ClaudeQueryFn, env: Readonly<Record<string, string | undefined>>, opts: ClaudeProviderOptions): Promise<ModelInfo[]> {
  // eslint-disable-next-line require-yield
  const idle = async function* (): AsyncGenerator<SDKUserMessage> {
    await new Promise<void>((r) => setTimeout(r, opts.listModelsTimeoutMs ?? 30_000));
  };
  const ac = new AbortController();
  const q = query({
    prompt: idle(),
    options: { abortController: ac, settingSources: [], env: withClaudeDirs({ ...pickEnv(env, opts), CLAUDE_AGENT_SDK_CLIENT_APP: 'aidev' }, claudeDirs(env, opts)) },
  });
  try {
    if (!q.supportedModels) throw new Error('CLI không có supportedModels');
    const list = await withTimeout(q.supportedModels(), opts.listModelsTimeoutMs ?? 30_000);
    const out = list.map(toModelInfo).filter((m): m is ModelInfo => m !== undefined);
    if (!out.length) throw new Error('supportedModels trả danh sách rỗng');
    return out;
  } finally {
    ac.abort();
    q.close();
  }
}

/** Thư mục cấu hình / đăng nhập cho một lần mở CLI; vắng `configDir` → `undefined` (CLI dùng mặc định). Tạo thư mục nếu chưa có. */
function claudeDirs(env: Readonly<Record<string, string | undefined>>, opts: ClaudeProviderOptions): ClaudeDirs | undefined {
  if (!opts.configDir) return undefined;
  fs.mkdirSync(opts.configDir, { recursive: true });
  return { configDir: opts.configDir, loginDir: claudeLoginDir(env, opts.homeDir ?? os.homedir()) };
}

function pickEnv(env: Readonly<Record<string, string | undefined>>, opts: ClaudeProviderOptions): Record<string, string> {
  return pickAgentEnv(env, [...CLAUDE_AUTH_ENV, ...(opts.envAllow ?? [])]);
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

/**
 * Thư mục đăng nhập Claude của dev: nơi `claude` chạy trong terminal ghi `.credentials.json` (Windows / Linux) —
 * `CLAUDE_CONFIG_DIR` của dev nếu có, không thì `~/.claude`. Khi aidev đổi `CLAUDE_CONFIG_DIR` sang thư mục riêng, CLI
 * vẫn đọc đăng nhập ở đây nhờ `CLAUDE_SECURESTORAGE_CONFIG_DIR` (F06 R17, S1).
 */
export function claudeLoginDir(env: Readonly<Record<string, string | undefined>>, home: string): string {
  return env['CLAUDE_CONFIG_DIR']?.trim() || path.join(home, '.claude');
}

/**
 * Không tốn token: chỉ xem biến môi trường có mặt và file đăng nhập có tồn tại (không đọc nội dung). Không có câu chữ
 * cứng (NFR-10, 01 §3.3): `detail` chỉ là tên biến env, hoặc (khi chưa đăng nhập) đường dẫn thư mục đã tìm — nguyên văn;
 * hướng dẫn đăng nhập do UI dịch từ `manifest.auth.loginHintKey` kèm `loginCommand` (AC-12-41).
 *
 * Có `configDir` (T-06-47): đăng nhập CLI vẫn chỉ tính ở thư mục đăng nhập của dev — chính nơi CLI của aidev đọc qua
 * `CLAUDE_SECURESTORAGE_CONFIG_DIR`. File `.credentials.json` lỡ nằm trong `configDir` (đăng nhập bằng `CLAUDE_CONFIG_DIR`
 * trỏ thẳng vào thư mục của aidev) CLI không đọc, nên không tính là đã đăng nhập.
 */
export function claudeAuthStatus(env: Readonly<Record<string, string | undefined>>, home: string, configDir?: string): AuthStatus {
  const key = CLAUDE_AUTH_ENV.find((k) => (env[k] ?? '').trim() !== '');
  if (key) return { state: 'ok', method: 'env-key', detail: key };
  const dir = claudeLoginDir(env, home);
  if (fs.existsSync(path.join(dir, '.credentials.json'))) return { state: 'ok', method: 'cli-login' };
  return configDir ? { state: 'missing', detail: dir } : { state: 'missing' };
}

type UserContent = Exclude<SDKUserMessage['message']['content'], string>;

/**
 * Nội dung message của lượt: chữ, rồi các ảnh đính kèm theo thứ tự hiển thị (F18 R15). Chữ đứng trước vì lệnh `/…` phải mở đầu message;
 * T-18-01 đo cả hai thứ tự, đổi thì chỉ đổi ở đây. Đọc lỗi thì ném: không gửi thiếu ảnh.
 */
export async function userContent(text: string, images: AgentRunInput['attachments'] = []): Promise<UserContent> {
  const blocks = await readImages(images, async (a) => ({
    type: 'image' as const, source: { type: 'base64' as const, media_type: a.mediaType, data: await fs.promises.readFile(a.path, 'base64') },
  }));
  return [{ type: 'text', text }, ...blocks];
}

/**
 * Prompt của lượt dạng luồng một message (cùng dạng SDK tự dựng cho prompt chuỗi), giữ stdin mở tới khi `end()`.
 * Prompt chuỗi làm SDK coi là lượt đơn và đóng stdin ngay khi lượt kết thúc, nên control request `getContextUsage`
 * gửi sau `result` bị từ chối `Query closed before response received` (chạy thật SDK 0.3.337, review #194).
 */
export function promptInput(content: UserContent): { messages: AsyncIterable<SDKUserMessage>; end(): void } {
  let end!: () => void;
  const ended = new Promise<void>((r) => (end = r));
  const messages = async function* (): AsyncGenerator<SDKUserMessage> {
    yield { type: 'user', session_id: '', message: { role: 'user', content }, parent_tool_use_id: null } as SDKUserMessage;
    await ended;
  };
  return { messages: messages(), end };
}

/**
 * Token đang chiếm context cuối lượt (`getContextUsage().totalTokens`); không đọc được → `undefined`. Gọi khi vừa có
 * `result`, trước khi rời vòng lặp message (rời vòng = `return()` của stream SDK = đóng query) và khi stdin còn mở
 * (`promptInput`). Vẫn chạy đua với hạn chờ và với tín hiệu dừng, để lời chờ không giữ lượt quá
 * `CONTEXT_USAGE_TIMEOUT_MS` hay sau khi người dùng bấm Dừng.
 */
async function contextTokensOf(h: ClaudeQueryHandle, ctl: TurnControl): Promise<number | undefined> {
  if (!h.getContextUsage) return undefined;
  try {
    const call = h.getContextUsage({ detail: 'summary' });
    call.catch(() => undefined); // thua cuộc đua mà bị reject sau đó: không thành unhandled rejection
    const stopped = ctl.stopped.then(() => Promise.reject(new Error('stopped')));
    const u = await withTimeout(Promise.race([call, stopped]), CONTEXT_USAGE_TIMEOUT_MS);
    return Number.isFinite(u.totalTokens) && u.totalTokens >= 0 ? Math.round(u.totalTokens) : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Lượt cần plugin mà `init` không liệt kê nó (thư mục hỏng, máy có chính sách tắt `--plugin-dir`) → dừng trước lời gọi model:
 * chạy tiếp là chạy thiếu lệnh / skill mà không ai biết.
 */
function pluginNotLoaded(msg: SDKMessage, input: AgentRunInput): string | null {
  if (!input.plugin || msg.type !== 'system' || msg.subtype !== 'init') return null;
  const name = pluginName(input.plugin.path);
  if (msg.plugins?.some((p) => p.name === name)) return null;
  const why = (msg.plugin_errors ?? []).map((e) => `${e.plugin}: ${e.message}`).join('; ');
  return `claude: không nạp được plugin snapshot "${name}"${why ? ` (${why})` : ''}`;
}

/**
 * SDK gọi hook nén nhiều lần cho một lần nén (S1): các lần đó nhận cùng một nội dung (F06 R16). Nén xong thì lần sau đọc lại, vì danh sách
 * file đã khác.
 */
async function* oncePerCompact(input: AgentRunInput, run: (input: AgentRunInput) => AsyncIterable<AgentEvent>): AsyncGenerator<AgentEvent> {
  const read = input.compactNote;
  let held: Promise<string> | undefined;
  for await (const e of run(read ? { ...input, compactNote: () => (held ??= read()) } : input)) {
    if (e.type === 'compacted') held = undefined;
    yield e;
  }
}

async function* runClaude(
  input: AgentRunInput,
  query: ClaudeQueryFn,
  env: Readonly<Record<string, string | undefined>>,
  opts: ClaudeProviderOptions,
): AsyncGenerator<AgentEvent> {
  const st = newTurnState(input.outputSchema !== undefined);
  // tool_blocked từ hook có thể tới TRƯỚC assistant message chứa tool_call của nó → giữ lại tới khi call đã phát.
  const blockedQueue = new BlockedQueue();
  const partial = partialRelay(input.onPartialText); // chữ dở (F06 R6b): mọi event đi qua `partial.after`
  let stderr = '';
  let handle: ClaudeQueryHandle | undefined;
  let closeTimer: ReturnType<typeof setTimeout> | undefined;
  // Dừng vendor (F06 R8): interrupt() ngay, close() sau thời gian chờ. Lượt vẫn kết thúc ngay cho kernel (untilStopped).
  const ctl = turnControl(input, () => {
    const h = handle;
    if (!h) return;
    void Promise.resolve()
      .then(() => h.interrupt?.())
      .catch(() => undefined);
    closeTimer = setTimeout(() => safeClose(h, ctl.controller), opts.stopGraceMs ?? STOP_GRACE_MS);
    closeTimer.unref?.();
  });
  let failure: string | undefined;
  // Đã có `result` thành công trước khi bị dừng → lượt xong, vẫn phát `done` dù dừng tới trong lúc chờ context.
  let doneBeforeStop = false;
  let prompt: ReturnType<typeof promptInput> | undefined;
  try {
    prompt = promptInput(await userContent(input.prompt, input.attachments));
    if (!ctl.reason()) {
      const dirs = claudeDirs(env, opts);
      const options = buildClaudeOptions(input, {
        abortController: ctl.controller,
        onBlocked: (b) => {
          st.blocked.add(b.id);
          blockedQueue.push(b);
        },
        stderr: (s) => (stderr = (stderr + s).slice(-STDERR_TAIL)),
        env,
        envAllow: opts.envAllow ?? [],
        ...(dirs ? { dirs } : {}),
        ...(opts.pathToClaudeCodeExecutable ? { pathToClaudeCodeExecutable: opts.pathToClaudeCodeExecutable } : {}),
      });
      const h = query({ prompt: prompt.messages, options });
      handle = h;
      for await (const msg of untilStopped(h, ctl)) {
        if (partial.take(msg)) continue;
        // `init` → `plugins_loaded` phát trước cả khi plugin snapshot không nạp được: transcript vẫn ghi cái đã nạp.
        const events = mapMessage(msg, st);
        yield* partial.after(blockedQueue.after(events));
        const notLoaded = pluginNotLoaded(msg, input);
        if (notLoaded) {
          st.terminal = agentError('internal', notLoaded);
          break;
        }
        if (!st.terminal) continue;
        if (st.terminal.type === 'done' && !ctl.reason()) {
          doneBeforeStop = true;
          const contextTokens = await contextTokensOf(h, ctl);
          if (contextTokens !== undefined) st.terminal = { ...st.terminal, contextTokens };
        }
        break;
      }
    }
  } catch (e) {
    if (!ctl.reason()) failure = `claude: ${e instanceof Error ? e.message : String(e)}${stderr ? `\n${stderr.trim()}` : ''}`;
  } finally {
    prompt?.end();
    ctl.dispose();
    if (!ctl.reason()) {
      clearTimeout(closeTimer);
      safeClose(handle, ctl.controller);
    }
  }
  yield* partial.after([...blockedQueue.flush(), ...finalUsageEvents(st)]);
  const why = doneBeforeStop ? undefined : ctl.reason();
  if (why) yield agentError(why, why === 'timeout' ? `claude: hết ${input.limits.timeoutMin} phút` : 'claude: aborted');
  else if (failure === undefined && st.terminal) yield st.terminal;
  else yield markDied(classified(failure ?? `claude: lượt kết thúc mà không có result${stderr ? `\n${stderr.trim()}` : ''}`, st), st.sessionId !== undefined);
}
