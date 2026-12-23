// Registry provider của engine (T-04-16, 01 §3.3). Engine-host gọi `createProviders` một lần lúc nối runtime.
// - `provider-claude` luôn có; đường dẫn `claude.exe` theo ADR-001:
//   đóng gói → `<resourcesPath>/app.asar.unpacked/out/vendor/claude/claude.exe`;
//   dev → gói nền tảng `@anthropic-ai/claude-agent-sdk-win32-x64` resolve đi từ `@aidev/provider-claude`.
//   Có `aidevHome` → CLI chạy với thư mục cấu hình riêng `<AIDEV_HOME>/claude` (F06 R17, T-06-47): file phiên của aidev
//   không lẫn với `~/.claude` của dev; đăng nhập vẫn dùng chung với Claude Code của dev.
// - `provider-codex` (T-06-30) luôn có, chỉ đọc; luôn truyền `codexPathOverride` (ADR-001):
//   đóng gói → `<resourcesPath>/app.asar.unpacked/out/vendor/codex/x86_64-pc-windows-msvc/bin/codex.exe` (T-06-31 chép vendor);
//   dev → file chạy native resolve qua `@openai/codex-sdk` (`codexBinary`). Provider tự thêm `codex-path/` vào PATH.
// - `provider-fake` CHỈ ở bản đóng gói E2E (`__AIDEV_E2E__` define lúc build, README Phase 1 §8 Q6) hoặc khi chạy
//   từ mã nguồn (headless / test, không qua esbuild), và chỉ khi người gọi bật `e2e`. Bản phát hành define
//   `__AIDEV_E2E__ = false` → điều kiện gấp thành `false`, esbuild bỏ cả nhánh lẫn `import()` của provider-fake.
import { createRequire } from 'node:module';
import path from 'node:path';
import type { AgentEvent, AgentProvider, AgentRunInput } from '@aidev/contracts';
import { createProviderRegistry, type ProviderRegistry } from '@aidev/kernel';
import { type ClaudeProviderOptions, createClaudeProvider } from '@aidev/provider-claude';
import { type CodexProviderOptions, codexBinary, createCodexProvider } from '@aidev/provider-codex';

/** Hằng số build (desktop `build/bundle.ts`); không bundle thì không tồn tại. */
declare const __AIDEV_E2E__: boolean;

/** Đường dẫn tương đối của `claude.exe` trong app (khớp `apps/desktop/build/vendor.ts`). */
export const CLAUDE_EXE_PACKAGED = ['app.asar.unpacked', 'out', 'vendor', 'claude', 'claude.exe'] as const;

/** Đường dẫn tương đối của `codex.exe` trong app (ADR-001, khớp vendor của T-06-31). */
export const CODEX_EXE_PACKAGED = ['app.asar.unpacked', 'out', 'vendor', 'codex', 'x86_64-pc-windows-msvc', 'bin', 'codex.exe'] as const;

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
  fakeScript?: (input: AgentRunInput) => readonly { kind: 'event'; event: AgentEvent }[];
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

/** `claude.exe` theo ADR-001; dev không tìm thấy (máy không phải win32-x64) → `undefined`, SDK tự tìm. */
export function claudeExecutable(o: Pick<CreateProvidersOptions, 'resourcesPath' | 'isPackaged'>): string | undefined {
  if (o.isPackaged) return path.join(o.resourcesPath, ...CLAUDE_EXE_PACKAGED);
  try {
    const providerEntry = createRequire(import.meta.url).resolve('@aidev/provider-claude');
    const sdkEntry = createRequire(providerEntry).resolve('@anthropic-ai/claude-agent-sdk');
    return createRequire(sdkEntry).resolve('@anthropic-ai/claude-agent-sdk-win32-x64/claude.exe');
  } catch {
    return undefined;
  }
}

/** `codex.exe` theo ADR-001; dev không tìm thấy (nền tảng không có gói native) → `undefined`, SDK tự tìm. */
export function codexExecutable(o: Pick<CreateProvidersOptions, 'resourcesPath' | 'isPackaged'>): string | undefined {
  return o.isPackaged ? path.join(o.resourcesPath, ...CODEX_EXE_PACKAGED) : codexBinary();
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
  const registry = createProviderRegistry();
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
