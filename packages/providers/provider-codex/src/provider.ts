// Agent provider Codex trên `@openai/codex-sdk` (Codex → Thread.runStreamed), chỉ đọc ở v1 (02 §5, 02 §7.1).
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Codex, type CodexOptions, type ThreadEvent, type ThreadOptions, type TurnOptions } from '@openai/codex-sdk';
import {
  agentError,
  pickAgentEnv,
  type AgentEvent,
  type AgentProvider,
  type AgentRunInput,
  type AuthStatus,
  type ModelInfo,
} from '@aidev/contracts';
import { CODEX_AUTH_ENV, CODEX_MANIFEST, CODEX_SANDBOX, CODEX_STATIC_MODELS, codexSupportsProfile, toModelInfo, type CodexCatalogModel } from './manifest.ts';
import { codexError, codexTerminal, codexTurnUsage, isResumeMissing, mapThreadEvent, newCodexState } from './map.ts';
import { codexSessionFiles, type CodexThreadDelete } from './session-files.ts';
import { turnControl, untilStopped } from './turn-control.ts';

/** Phần của Thread / Codex mà provider dùng — chỗ cắm cho fixture replay. */
export interface CodexThreadLike {
  runStreamed(input: string, turnOptions?: TurnOptions): Promise<{ events: AsyncGenerator<ThreadEvent> }>;
}
export interface CodexClientLike {
  startThread(options?: ThreadOptions): CodexThreadLike;
  resumeThread(id: string, options?: ThreadOptions): CodexThreadLike;
}
export type CodexFactory = (options: CodexOptions) => CodexClientLike;

export interface CodexProviderOptions {
  codex?: CodexFactory;
  env?: Readonly<Record<string, string | undefined>>;
  envAllow?: readonly string[];
  /** Thêm `--config` (ví dụ `model_auto_compact_token_limit`). Không ghi đè được sandbox / approval. */
  config?: CodexOptions['config'];
  codexPathOverride?: string;
  homeDir?: string;
  /** Catalog model (mặc định `codex debug models`, không tốn token). */
  catalog?: () => Promise<CodexCatalogModel[]>;
  /** Xoá một thread khi dọn file phiên (mặc định `codex delete --force <threadId>`, F06 R17). */
  deleteThread?: CodexThreadDelete;
}

export function createCodexProvider(opts: CodexProviderOptions = {}): AgentProvider {
  const env = opts.env ?? process.env;
  let models: Promise<ModelInfo[]> | undefined;
  return {
    manifest: CODEX_MANIFEST,
    listModels() {
      models ??= (opts.catalog ?? (() => codexCatalog(env)))()
        .then((list) => list.map(toModelInfo).filter((m): m is ModelInfo => m !== undefined))
        .then((list) => (list.length ? list : CODEX_STATIC_MODELS))
        .catch(() => CODEX_STATIC_MODELS);
      return models;
    },
    authStatus: () => Promise.resolve(codexAuthStatus(env, opts.homeDir ?? os.homedir())),
    run: (input) => runCodex(input, opts, env),
    // F06 R17, F13 R9: dọn rollout của các thread aidev đã ghi (T-06-43).
    ...codexSessionFiles({
      env,
      ...(opts.homeDir ? { homeDir: opts.homeDir } : {}),
      ...(opts.deleteThread ? { deleteThread: opts.deleteThread } : {}),
      ...(opts.codexPathOverride ? { codexPathOverride: opts.codexPathOverride } : {}),
      launcher: codexLauncher,
    }),
  };
}

/**
 * Không tốn token: biến môi trường có mặt, hoặc file đăng nhập tồn tại (không đọc nội dung). `detail` chỉ là tên biến env
 * (nguyên văn); hướng dẫn đăng nhập do UI dịch từ `manifest.auth.loginHintKey` kèm `loginCommand` (NFR-10, AC-12-41).
 */
export function codexAuthStatus(env: Readonly<Record<string, string | undefined>>, home: string): AuthStatus {
  const key = ['OPENAI_API_KEY', 'CODEX_API_KEY'].find((k) => (env[k] ?? '').trim() !== '');
  if (key) return { state: 'ok', method: 'env-key', detail: key };
  const dir = env['CODEX_HOME']?.trim() || path.join(home, '.codex');
  if (fs.existsSync(path.join(dir, 'auth.json'))) return { state: 'ok', method: 'cli-login' };
  return { state: 'missing' };
}

/** Launcher `codex.js` đi kèm @openai/codex-sdk (không cần Codex CLI trên PATH). */
export function codexLauncher(): string | undefined {
  try {
    // `@openai/codex-sdk` chỉ khai báo export `import`, nên `require.resolve` luôn lỗi (launcher luôn vắng, `listModels`
    // luôn rơi về danh sách tĩnh). Tìm theo điều kiện ESM rồi đi tiếp từ chỗ SDK nằm.
    const sdk = fileURLToPath(import.meta.resolve('@openai/codex-sdk'));
    const pkg = createRequire(sdk).resolve('@openai/codex/package.json');
    const js = path.join(path.dirname(pkg), 'bin', 'codex.js');
    return fs.existsSync(js) ? js : undefined;
  } catch {
    return undefined;
  }
}

/** `codex debug models`: catalog model thô (JSON), không gửi lượt nào. */
export function codexCatalog(env: Readonly<Record<string, string | undefined>>, timeoutMs = 30_000): Promise<CodexCatalogModel[]> {
  const js = codexLauncher();
  if (!js) return Promise.reject(new Error('không tìm thấy launcher codex'));
  return new Promise((resolve, reject) => {
    execFile(
      process.execPath,
      [js, 'debug', 'models'],
      { env: pickAgentEnv(env, CODEX_AUTH_ENV), timeout: timeoutMs, windowsHide: true, maxBuffer: 64 * 1024 * 1024 },
      (err, stdout) => {
        if (err) return reject(err);
        try {
          resolve((JSON.parse(stdout) as { models?: CodexCatalogModel[] }).models ?? []);
        } catch (e) {
          reject(e instanceof Error ? e : new Error(String(e)));
        }
      },
    );
  });
}

export function buildCodexClientOptions(input: AgentRunInput, opts: CodexProviderOptions, env: Readonly<Record<string, string | undefined>>): CodexOptions {
  return {
    env: pickAgentEnv(env, [...CODEX_AUTH_ENV, ...(opts.envAllow ?? [])]),
    config: {
      ...opts.config,
      // Lớp 2 của sandbox (config), giữ cả khi resume; đặt SAU opts.config để không bị ghi đè.
      sandbox_mode: CODEX_SANDBOX.sandboxMode,
      approval_policy: CODEX_SANDBOX.approvalPolicy,
      // Tương đương systemAppend: chỉ dẫn developer, đứng trước message của người dùng (F06 R13).
      ...(input.systemAppend ? { developer_instructions: input.systemAppend } : {}),
    },
    ...(opts.codexPathOverride ? { codexPathOverride: opts.codexPathOverride } : {}),
  };
}

export function buildThreadOptions(input: AgentRunInput, cwd: string = input.cwd): ThreadOptions {
  return {
    ...CODEX_SANDBOX,
    workingDirectory: cwd,
    // Engine quyết định cwd (worktree hoặc thư mục project / tạm cho chat) — không cần Codex kiểm git.
    skipGitRepoCheck: true,
    model: input.model,
    ...(input.effort ? { modelReasoningEffort: input.effort } : {}),
  };
}

async function* runCodex(input: AgentRunInput, opts: CodexProviderOptions, env: Readonly<Record<string, string | undefined>>): AsyncGenerator<AgentEvent> {
  const st = newCodexState();
  if (!codexSupportsProfile(input.profile)) {
    yield codexTurnUsage(st);
    yield agentError('internal', `codex: profile ${input.profile} không được hỗ trợ (chỉ đọc, 01 §3.3)`);
    return;
  }
  const ctl = turnControl(input);
  let thrown: string | undefined;
  // Profile `none` (02 §7.1): read-only trong thư mục trống riêng — không thấy file nào của project.
  const emptyDir = input.profile === 'none' ? fs.mkdtempSync(path.join(os.tmpdir(), 'aidev-codex-none-')) : undefined;
  // persistSession: Codex SDK không tắt được ghi phiên (S9) — kernel dọn bằng `codex delete --force <threadId>` (F06 R17).
  try {
    if (!ctl.reason()) {
      const client = (opts.codex ?? ((o: CodexOptions) => new Codex(o)))(buildCodexClientOptions(input, opts, env));
      const thread = input.resumeSessionId ? client.resumeThread(input.resumeSessionId, buildThreadOptions(input, emptyDir)) : client.startThread(buildThreadOptions(input, emptyDir));
      const { events } = await thread.runStreamed(input.prompt, {
        signal: ctl.controller.signal,
        ...(input.outputSchema ? { outputSchema: input.outputSchema } : {}),
      });
      for await (const ev of untilStopped(events, ctl)) {
        yield* mapThreadEvent(ev, st);
        if (st.failure) break;
      }
    }
  } catch (e) {
    if (!ctl.reason()) thrown = `codex: ${e instanceof Error ? e.message : String(e)}${st.lastStreamError ? ` (stream: ${st.lastStreamError})` : ''}`;
  } finally {
    ctl.dispose();
    if (emptyDir) fs.rmSync(emptyDir, { recursive: true, force: true });
  }
  yield codexTurnUsage(st);
  const why = ctl.reason();
  if (why) yield agentError(why, why === 'timeout' ? `codex: hết ${input.limits.timeoutMin} phút` : 'codex: aborted');
  else if (thrown !== undefined && !st.failure) {
    yield isResumeMissing(thrown, input.resumeSessionId) ? agentError('session_not_found', thrown) : codexError(thrown);
  }
  else yield codexTerminal(st, input.outputSchema !== undefined);
}
