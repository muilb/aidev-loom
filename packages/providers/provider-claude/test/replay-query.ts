// Chỗ cắm replay: `ClaudeQueryFn` phát lại fixture (SDKMessage đã ghi) thay cho process Claude Code thật.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ModelInfo as SdkModelInfo, Options, SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import { hydrate, parseJsonl, replay } from '@aidev/provider-testkit';
import type { ClaudeQueryFn } from '../src/index.ts';

export const FIXTURE_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');

export function loadFixture(name: string, cwd = '<CWD>'): SDKMessage[] {
  const text = fs.readFileSync(path.join(FIXTURE_DIR, `${name}.jsonl`), 'utf8');
  return hydrate(parseJsonl<SDKMessage>(text), { '<CWD>': cwd });
}

export interface ReplaySpy {
  query: ClaudeQueryFn;
  /** Option mà provider đã truyền cho SDK ở lần gọi cuối. */
  lastOptions(): Options | undefined;
  closed(): boolean;
  interrupted(): boolean;
  /** Lượt vendor đã dừng: `interrupt()` hoặc `close()` (F06 R8). */
  released(): boolean;
}

export interface ReplayOptions {
  /** Sau message cuối: chờ abort (giả lập agent đang chạy). */
  hang?: boolean;
  /** Ném lỗi sau message cuối (giả lập process chết). */
  throwAfter?: Error;
  models?: SdkModelInfo[];
  /** Gọi hook PreToolUse của provider cho từng tool_use (giả lập Claude Code gọi hook). */
  runHooks?: boolean;
  /**
   * `getContextUsage().totalTokens` cuối lượt; `Error` = lời gọi lỗi; `'never'` = lời gọi không bao giờ được trả lời
   * (stdin đã đóng); vắng = handle không có `getContextUsage` (fixture cũ).
   */
  contextUsage?: number | Error | 'never';
}

export function replayQuery(messages: readonly SDKMessage[], ro: ReplayOptions = {}): ReplaySpy {
  let last: Options | undefined;
  let closed = false;
  let interrupted = false;
  const query: ClaudeQueryFn = ({ options }) => {
    last = options;
    // Lượt dừng khi interrupt(), close() hoặc abortController (giống CLI thật).
    const stop = new AbortController();
    options?.abortController?.signal.addEventListener('abort', () => stop.abort(), { once: true });
    const stream = async function* () {
      for await (const m of replay(messages, { signal: stop.signal, hang: ro.hang ?? false })) {
        if (ro.runHooks) await runPreToolUse(m, options);
        yield m;
      }
      if (ro.throwAfter) throw ro.throwAfter;
    };
    return {
      [Symbol.asyncIterator]: () => stream(),
      close() {
        closed = true;
        stop.abort();
      },
      interrupt() {
        interrupted = true;
        stop.abort();
        return Promise.resolve(undefined);
      },
      supportedModels: () => (ro.models ? Promise.resolve(ro.models) : Promise.reject(new Error('no models'))),
      ...(ro.contextUsage === undefined
        ? {}
        : {
            getContextUsage: () => {
              const u = ro.contextUsage;
              if (u === 'never') return new Promise<never>(() => undefined);
              // Như S1: `maxTokens` / `percentage` đổi trong phiên — provider không được dùng.
              return u instanceof Error ? Promise.reject(u) : Promise.resolve({ totalTokens: u ?? 0, maxTokens: 400_000, percentage: 99 });
            },
          }),
    };
  };
  return { query, lastOptions: () => last, closed: () => closed, interrupted: () => interrupted, released: () => closed || interrupted };
}

async function runPreToolUse(m: SDKMessage, options: Options | undefined): Promise<void> {
  if (m.type !== 'assistant') return;
  const content = (m.message as { content?: { type?: string; id?: string; name?: string; input?: unknown }[] }).content ?? [];
  for (const b of content) {
    if (b.type !== 'tool_use') continue;
    for (const matcher of options?.hooks?.PreToolUse ?? []) {
      for (const hook of matcher.hooks) {
        await hook(
          { hook_event_name: 'PreToolUse', tool_name: b.name ?? '', tool_input: b.input, tool_use_id: b.id ?? '', session_id: 's', transcript_path: '', cwd: '' } as never,
          b.id,
          { signal: new AbortController().signal },
        );
      }
    }
  }
}
