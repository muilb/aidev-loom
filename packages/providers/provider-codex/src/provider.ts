// Agent provider Codex trên `@openai/codex-sdk` (Codex → Thread.runStreamed), chỉ đọc ở v1 (02 §5, 02 §7.1).
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Codex, type CodexOptions, type Input, type ThreadEvent, type ThreadOptions, type TurnOptions } from '@openai/codex-sdk';
import {
  agentError,
  pickAgentEnv,
  readImages,
  type AgentEvent,
  type AgentProvider,
  type AgentRunInput,
  type AuthStatus,
  type ModelInfo,
} from '@aidev/contracts';
import { CODEX_AUTH_ENV, CODEX_MANIFEST, CODEX_SANDBOX, CODEX_STATIC_MODELS, codexModels, codexSupportsProfile, type CodexCatalogModel } from './manifest.ts';
import { codexError, codexTerminal, codexTurnUsage, isResumeMissing, mapThreadEvent, newCodexState } from './map.ts';
import { codexSessionFiles, type CodexThreadDelete } from './session-files.ts';
import { turnControl, untilStopped } from './turn-control.ts';

/** Phần của Thread / Codex mà provider dùng — chỗ cắm cho fixture replay. */
export interface CodexThreadLike {
  runStreamed(input: Input, turnOptions?: TurnOptions): Promise<{ events: AsyncGenerator<ThreadEvent> }>;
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
  const auth = (): AuthStatus => codexAuthStatus(env, opts.homeDir ?? os.homedir());
  const readModels = async (): Promise<ModelInfo[]> => {
    const list = codexModels(await (opts.catalog ?? (() => codexCatalog(env, undefined, opts.codexPathOverride)))());
    if (!list.length) throw new Error('catalog của Codex rỗng');
    return list;
  };
  let models: Promise<ModelInfo[]> | undefined;
  let modelsFor: AuthStatus['state'] | undefined;
  return {
    manifest: CODEX_MANIFEST,
    listModels() {
      // Catalog đọc lúc chưa đăng nhập là bản đi kèm Codex, không phải của tài khoản: đăng nhập / đăng xuất thì đọc lại.
      const { state } = auth();
      if (state !== modelsFor) models = undefined;
      modelsFor = state;
      models ??= readModels().catch(() => CODEX_STATIC_MODELS);
      return models;
    },
    readModels,
    fallbackModels: CODEX_STATIC_MODELS,
    accountMark: () => codexAccountMark(env, opts.homeDir ?? os.homedir()),
    accountMarkCanDrift: envKey(env) === undefined,
    authStatus: () => Promise.resolve(auth()),
    run: (input) => runCodex(input, opts, env),
    // F06 R17, F13 R9: dọn rollout của các thread aidev đã ghi (T-06-43).
    ...codexSessionFiles({
      env,
      ...(opts.homeDir ? { homeDir: opts.homeDir } : {}),
      ...(opts.deleteThread ? { deleteThread: opts.deleteThread } : {}),
      ...(opts.codexPathOverride ? { codexPathOverride: opts.codexPathOverride } : {}),
      binary: codexBinary,
    }),
  };
}

/**
 * Không tốn token: biến môi trường có mặt, hoặc file đăng nhập tồn tại (không đọc nội dung). `detail` chỉ là tên biến env
 * (nguyên văn); hướng dẫn đăng nhập do UI dịch từ `manifest.auth.loginHintKey` kèm `loginCommand` (NFR-10, AC-12-41).
 */
export function codexAuthStatus(env: Readonly<Record<string, string | undefined>>, home: string): AuthStatus {
  const key = envKey(env);
  if (key) return { state: 'ok', method: 'env-key', detail: key };
  if (fs.existsSync(loginFile(env, home))) return { state: 'ok', method: 'cli-login' };
  return { state: 'missing' };
}

const envKey = (env: Readonly<Record<string, string | undefined>>) => ['OPENAI_API_KEY', 'CODEX_API_KEY'].find((k) => (env[k] ?? '').trim() !== '');
const loginFile = (env: Readonly<Record<string, string | undefined>>, home: string) => path.join(env['CODEX_HOME']?.trim() || path.join(home, '.codex'), 'auth.json');

/**
 * Dấu nhận tài khoản (F12 R6). `auth.json` chứa khoá đăng nhập nên không mở ra đọc, chỉ xem lúc ghi và cỡ: CLI tự làm mới đăng nhập thì dấu
 * cũng đổi, khi đó đọc lại danh sách một lần.
 */
export function codexAccountMark(env: Readonly<Record<string, string | undefined>>, home: string): string | null {
  const key = envKey(env);
  const file = key ? undefined : fs.statSync(loginFile(env, home), { throwIfNoEntry: false });
  if (!key && !file) return null;
  return createHash('sha256').update(key ? `${key}:${env[key]}` : `login:${file?.mtimeMs}/${file?.size}`).digest('hex').slice(0, 16);
}

/** Gói native của Codex theo nền tảng, như `@openai/codex-sdk` tìm (`findCodexPath`). */
const CODEX_NATIVE: Readonly<Record<string, { triple: string; pkg: string }>> = {
  'win32-x64': { triple: 'x86_64-pc-windows-msvc', pkg: '@openai/codex-win32-x64' },
  'win32-arm64': { triple: 'aarch64-pc-windows-msvc', pkg: '@openai/codex-win32-arm64' },
  'linux-x64': { triple: 'x86_64-unknown-linux-musl', pkg: '@openai/codex-linux-x64' },
  'linux-arm64': { triple: 'aarch64-unknown-linux-musl', pkg: '@openai/codex-linux-arm64' },
  'darwin-x64': { triple: 'x86_64-apple-darwin', pkg: '@openai/codex-darwin-x64' },
  'darwin-arm64': { triple: 'aarch64-apple-darwin', pkg: '@openai/codex-darwin-arm64' },
};

const isFile = (p: string): boolean => {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
};

/**
 * File chạy native của Codex đi kèm @openai/codex-sdk (không cần Codex CLI trên PATH). Gọi thẳng file này như SDK, không
 * qua `node codex.js`: trong app engine chạy bằng `utilityProcess` nên `process.execPath` là file chạy của Electron, không
 * phải `node` (review #266). Bản đóng gói dùng `codexPathOverride` (T-06-30/31).
 * `sdkEntry`: file bất kỳ trong thư mục gói `@openai/codex-sdk` (ví dụ `package.json` của nó). Người gọi chạy từ bundle
 * (engine-host trong `apps/desktop/out/engine.mjs`, T-04-31) truyền vào vì ở đó `import.meta` là của file bundle, không tìm
 * được SDK. Vắng → tìm từ chính file này.
 */
export function codexBinary(sdkEntry?: string): string | undefined {
  const target = CODEX_NATIVE[`${process.platform}-${process.arch}`];
  if (!target) return undefined;
  try {
    // `@openai/codex-sdk` chỉ khai báo export `import`, nên `require.resolve` luôn lỗi. Tìm theo điều kiện ESM rồi đi tiếp
    // từ chỗ SDK nằm.
    const sdk = sdkEntry ?? fileURLToPath(import.meta.resolve('@openai/codex-sdk'));
    const codexPkg = createRequire(sdk).resolve('@openai/codex/package.json');
    const nativePkg = createRequire(codexPkg).resolve(`${target.pkg}/package.json`);
    const root = path.join(path.dirname(nativePkg), 'vendor', target.triple);
    const name = process.platform === 'win32' ? 'codex.exe' : 'codex';
    return [path.join(root, 'bin', name), path.join(root, 'codex', name)].find(isFile);
  } catch {
    return undefined;
  }
}

/** `codex debug models`: catalog model thô (JSON), không gửi lượt nào. */
export function codexCatalog(
  env: Readonly<Record<string, string | undefined>>,
  timeoutMs = 30_000,
  codexPathOverride?: string,
): Promise<CodexCatalogModel[]> {
  const bin = codexPathOverride || codexBinary();
  if (!bin) return Promise.reject(new Error('không tìm thấy file chạy codex'));
  return new Promise((resolve, reject) => {
    execFile(
      bin,
      ['debug', 'models'],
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

/**
 * ADR-001: có `codexPathOverride` thì SDK KHÔNG thêm `codex-path/` (chứa `rg.exe`) vào PATH, và `env` của SDK thay toàn
 * bộ `process.env` → provider tự thêm. Bố cục gói native: `<vendor>/<triple>/bin/codex.exe` + `<vendor>/<triple>/codex-path`.
 */
export function codexPathDirs(exe: string): string[] {
  const dir = path.join(path.dirname(path.dirname(exe)), 'codex-path');
  try {
    return fs.statSync(dir).isDirectory() ? [dir] : [];
  } catch {
    return [];
  }
}

/** Đặt `dirs` lên đầu PATH; trên Windows gộp mọi khoá `Path` / `PATH` về một khoá (như SDK `prependPathDirs`). */
export function prependPath(env: Record<string, string>, dirs: readonly string[]): Record<string, string> {
  if (dirs.length === 0) return env;
  const keys = Object.keys(env).filter((k) => k.toUpperCase() === 'PATH');
  const key = keys.includes('Path') ? 'Path' : (keys.at(-1) ?? 'PATH');
  const rest = (env[key] ?? '').split(path.delimiter).filter((p) => p && !dirs.includes(p));
  const out = Object.fromEntries(Object.entries(env).filter(([k]) => !keys.includes(k)));
  out[key] = [...dirs, ...rest].join(path.delimiter);
  return out;
}

export function buildCodexClientOptions(input: AgentRunInput, opts: CodexProviderOptions, env: Readonly<Record<string, string | undefined>>): CodexOptions {
  const picked = pickAgentEnv(env, [...CODEX_AUTH_ENV, ...(opts.envAllow ?? [])]);
  return {
    env: opts.codexPathOverride ? prependPath(picked, codexPathDirs(opts.codexPathOverride)) : picked,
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

/** Prompt của lượt; có ảnh đính kèm (F18 R15) thì kèm đường dẫn. Kiểm trước là file đọc được: không gửi thiếu ảnh. */
async function codexInput({ prompt, attachments = [] }: AgentRunInput): Promise<Input> {
  if (attachments.length === 0) return prompt;
  await readImages(attachments, (a) => fs.promises.access(a.path, fs.constants.R_OK));
  return [{ type: 'text', text: prompt }, ...attachments.map((a) => ({ type: 'local_image' as const, path: a.path }))];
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
      const { events } = await thread.runStreamed(await codexInput(input), {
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
