// Registry provider của engine (T-04-16, 01 §3.3). Engine-host gọi `createProviders` một lần lúc nối runtime.
// - `provider-claude` luôn có; đường dẫn file chạy theo ADR-001, tên file theo hệ lấy ở `platform.ts`:
//   đóng gói → `<resourcesPath>/app.asar.unpacked/out/vendor/claude/claude[.exe]`;
//   dev → gói nền tảng `@anthropic-ai/claude-agent-sdk-<platform>-<arch>` resolve đi từ `@aidev/provider-claude`.
//   Bản dev chạy bằng `pnpm start` (engine là bundle `apps/desktop/out/engine.mjs`) tìm qua `devAnchors` (T-04-31).
//   Có `aidevHome` → CLI chạy với thư mục cấu hình riêng `<AIDEV_HOME>/claude` (F06 R17, T-06-47): file phiên của aidev
//   không lẫn với `~/.claude` của dev; đăng nhập vẫn dùng chung với Claude Code của dev.
// - `provider-codex` (T-06-30) luôn có, chỉ đọc; luôn truyền `codexPathOverride` (ADR-001):
//   đóng gói → `<resourcesPath>/app.asar.unpacked/out/vendor/codex/<triple>/bin/codex[.exe]` (T-06-31 chép vendor);
//   dev → file chạy native resolve qua `@openai/codex-sdk` (`codexBinary`). Provider tự thêm `codex-path/` vào PATH.
// - `provider-fake` CHỈ ở bản đóng gói E2E (`__AIDEV_E2E__` define lúc build, README Phase 1 §8 Q6) hoặc khi chạy
//   từ mã nguồn (headless / test, không qua esbuild), và chỉ khi người gọi bật `e2e`. Bản phát hành define
//   `__AIDEV_E2E__ = false` → điều kiện gấp thành `false`, esbuild bỏ cả nhánh lẫn `import()` của provider-fake.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import type { AgentEvent, AgentProvider, AgentRunInput } from '@aidev/contracts';
import { createProviderRegistry, type ProviderRegistry } from '@aidev/kernel';
import { type ClaudeProviderOptions, createClaudeProvider } from '@aidev/provider-claude';
import { type CodexProviderOptions, codexBinary, createCodexProvider } from '@aidev/provider-codex';
import type { FakeStep } from '@aidev/provider-fake';
import { createModelLists } from '@aidev/service-agents';
import { createModelStore } from './model-store.ts';
import { claudeExePath, codexExePath, type DesktopPlatform, HOST, platformById, WINDOWS } from './platform.ts';

/** Hằng số build (desktop `build/bundle.ts`); không bundle thì không tồn tại. */
declare const __AIDEV_E2E__: boolean;

/** Đường dẫn của file `rel` (tương đối gốc app) trong gói: binary nằm ngoài asar để chạy được (ADR-001). */
const packagedPath = (rel: readonly string[]): string[] => ['app.asar.unpacked', ...rel];

/** Đường dẫn tương đối của `claude.exe` trong gói Windows. */
export const CLAUDE_EXE_PACKAGED: readonly string[] = packagedPath(claudeExePath(WINDOWS));

/** Đường dẫn tương đối của `codex.exe` trong gói Windows. */
export const CODEX_EXE_PACKAGED: readonly string[] = packagedPath(codexExePath(WINDOWS));

export interface CreateProvidersOptions {
  /** Bật provider giả. Chỉ có tác dụng ở bản đóng gói E2E hoặc khi chạy từ mã nguồn (headless test). */
  e2e: boolean;
  /** `process.resourcesPath` của Electron (init `resourcesPath`). */
  resourcesPath: string;
  isPackaged: boolean;
  /**
   * `<AIDEV_HOME>` (01 §5.1). Có → provider-claude dùng `<AIDEV_HOME>/claude` làm `CLAUDE_CONFIG_DIR` (F06 R17, T-06-47).
   * Vắng (test cũ) → CLI dùng thư mục cấu hình mặc định.
   */
  aidevHome?: string;
  /** Kịch bản của provider giả; mặc định trả lời lặp lại tin nhắn (`fake: <prompt>`). */
  fakeScript?: (input: AgentRunInput) => readonly FakeStep[];
  /**
   * Tuỳ chọn thêm cho provider-claude (test tiêm `query` / `env`; project settings sau này: `envAllow`). Env của
   * process agent luôn qua allowlist 02 §5 (`pickAgentEnv`): `GH_TOKEN`, khoá decision… không bao giờ lọt (AC-06-06).
   */
  claude?: ClaudeProviderOptions;
  /** Tuỳ chọn thêm cho provider-codex (test tiêm `codex` / `env` / `catalog`); env cũng qua allowlist 02 §5. */
  codex?: CodexProviderOptions;
  /** Cùng `e2e`: CHỈ đăng ký provider giả (aidev-cli `--fake-agent`, test headless) để chuỗi agent không chọn Claude thật. */
  fakeOnly?: boolean;
}

/** Thư mục con của `<AIDEV_HOME>` làm `CLAUDE_CONFIG_DIR` của provider-claude (F06 R17). */
export const CLAUDE_CONFIG_SUBDIR = 'claude';

/**
 * Binary CLI của SDK Claude cho bản chạy từ mã nguồn: gói tuỳ chọn `@anthropic-ai/claude-agent-sdk-<platform>-<arch>`
 * (pnpm chỉ cài gói khớp máy). Bản phát hành chỉ có các hệ ở `PLATFORMS`; nền tảng khác dùng khi chạy test / aidev-cli.
 */
export function claudeNativeBinary(platform: string = HOST.platform, arch: string = HOST.arch): string {
  return `@anthropic-ai/claude-agent-sdk-${platform}-${arch}/${platform === 'win32' ? 'claude.exe' : 'claude'}`;
}

/**
 * Điểm xuất phát để tìm gói provider ở bản chạy từ mã nguồn (T-04-31).
 * - Chạy thẳng file TypeScript (vitest, aidev-cli): chính file này tìm được `@aidev/provider-*`.
 * - `pnpm start` của apps/desktop: engine là bundle `apps/desktop/out/engine.mjs`, `import.meta.url` trỏ vào file bundle;
 *   pnpm không đưa `@aidev/provider-claude` lên `apps/desktop/node_modules` và Electron bỏ `NODE_PATH` mà shim của pnpm đặt,
 *   nên tìm từ đó luôn hỏng (trước đây trả `undefined`, SDK tự tìm từ file bundle cũng hỏng → lượt Claude nào cũng báo
 *   không thấy file chạy). Khi đó đi qua `@aidev/engine-host` (apps/desktop khai báo) để về `packages/engine-host/src`
 *   rồi tìm tiếp như chạy từ mã nguồn.
 */
export function devAnchors(from: string = import.meta.url): string[] {
  const anchors = [from];
  try {
    anchors.push(createRequire(from).resolve('@aidev/engine-host'));
  } catch {
    // Không nằm trong workspace (bản đóng gói không gọi tới đây): chỉ còn `from`.
  }
  return anchors;
}

/** Chỗ tìm file chạy của CLI. `platform`: hệ của gói đang chạy, vắng thì là máy này. */
export type ExecutableOptions = Pick<CreateProvidersOptions, 'resourcesPath' | 'isPackaged'> & { platform?: DesktopPlatform };

const packagedExe = (o: ExecutableOptions, rel: (p: DesktopPlatform) => string[]): string =>
  path.join(o.resourcesPath, ...packagedPath(rel(o.platform ?? platformById(`${HOST.platform}-${HOST.arch}`))));

/** File chạy của Claude theo ADR-001; dev không tìm thấy gói nền tảng (máy không có binary) → `undefined`, SDK tự tìm. */
export function claudeExecutable(o: ExecutableOptions, from: string = import.meta.url): string | undefined {
  if (o.isPackaged) return packagedExe(o, claudeExePath);
  for (const anchor of devAnchors(from)) {
    try {
      const providerEntry = createRequire(anchor).resolve('@aidev/provider-claude');
      const sdkEntry = createRequire(providerEntry).resolve('@anthropic-ai/claude-agent-sdk');
      return createRequire(sdkEntry).resolve(claudeNativeBinary());
    } catch {
      // Thử điểm xuất phát sau.
    }
  }
  return undefined;
}

/** `package.json` của `@openai/codex-sdk` mà gói chứa `entry` khai báo (symlink pnpm, như `apps/desktop/build/vendor.ts`). */
function codexSdkPackageJson(entry: string): string {
  let dir = path.dirname(entry);
  while (!fs.existsSync(path.join(dir, 'package.json'))) {
    const up = path.dirname(dir);
    if (up === dir) throw new Error(`không thấy package.json phía trên ${entry}`);
    dir = up;
  }
  return fs.realpathSync(path.join(dir, 'node_modules', '@openai', 'codex-sdk', 'package.json'));
}

/** File chạy của Codex theo ADR-001; dev không tìm thấy (nền tảng không có gói native) → `undefined`, SDK tự tìm. */
export function codexExecutable(o: ExecutableOptions, from: string = import.meta.url): string | undefined {
  if (o.isPackaged) return packagedExe(o, codexExePath);
  const direct = codexBinary();
  if (direct) return direct;
  // Từ bundle (T-04-31): `codexBinary()` tìm từ file bundle nên hỏng; chỉ cho nó gói SDK đi từ `@aidev/provider-codex`.
  for (const anchor of devAnchors(from)) {
    try {
      const bin = codexBinary(codexSdkPackageJson(createRequire(anchor).resolve('@aidev/provider-codex')));
      if (bin) return bin;
    } catch {
      // Thử điểm xuất phát sau.
    }
  }
  return undefined;
}

/** Kịch bản mặc định của provider giả: một lượt trả lời ngắn, usage cộng dồn theo phiên. */
export function echoScript(input: AgentRunInput): { kind: 'event'; event: AgentEvent }[] {
  const text = `fake: ${input.prompt.slice(-200)}`;
  const events: AgentEvent[] = [
    { type: 'text', text },
    { type: 'usage', scope: 'call', input: 10, output: 5, cacheRead: 0, cacheWrite: 0 },
    { type: 'usage', scope: 'session_total', input: 10, output: 5, cacheRead: 0, cacheWrite: 0 },
    { type: 'done', sdkSessionId: input.resumeSessionId ?? 'fake-session', finalText: text },
  ];
  return events.map((event) => ({ kind: 'event', event }));
}

export async function createProviders(o: CreateProvidersOptions): Promise<ProviderRegistry> {
  const registry = createProviderRegistry(createModelLists(o.aidevHome ? { store: createModelStore(o.aidevHome) } : {}));
  let fake: AgentProvider | undefined;
  if (typeof __AIDEV_E2E__ === 'undefined' || __AIDEV_E2E__) {
    if (o.e2e) {
      const { createFakeProvider } = await import('@aidev/provider-fake');
      fake = createFakeProvider({ script: o.fakeScript ?? echoScript });
    }
  }
  // `fakeOnly` chỉ có tác dụng khi provider giả đã được bật (bản phát hành không bao giờ bỏ Claude).
  if (!(fake && o.fakeOnly)) {
    const exe = claudeExecutable(o);
    registry.register(
      createClaudeProvider({
        ...(exe ? { pathToClaudeCodeExecutable: exe } : {}),
        ...(o.aidevHome ? { configDir: path.join(o.aidevHome, CLAUDE_CONFIG_SUBDIR) } : {}),
        ...o.claude,
      }),
    );
    const codexExe = codexExecutable(o);
    registry.register(createCodexProvider({ ...(codexExe ? { codexPathOverride: codexExe } : {}), ...o.codex }));
  }
  if (fake) registry.register(fake);
  return registry;
}
