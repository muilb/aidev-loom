// Chỗ cắm replay: `ClaudeQueryFn` phát lại fixture (SDKMessage đã ghi) thay cho process Claude Code thật.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ModelInfo as SdkModelInfo, Options, SDKMessage, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';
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
  /** Prompt của lần gọi cuối: chuỗi, hoặc các message đã đọc từ luồng prompt. */
  lastPrompt(): string | SDKUserMessage[] | undefined;
  /** Luồng prompt của lần gọi cuối đã kết thúc (provider đã `end()`; SDK mới đóng stdin). */
  inputEnded(): boolean;
}

export interface ReplayOptions {
  /** Sau message cuối: chờ abort (giả lập agent đang chạy). */
  hang?: boolean;
  /** Ném lỗi sau message cuối (giả lập process chết). */
  throwAfter?: Error;
  models?: SdkModelInfo[];
  /** Gọi hook PreToolUse của provider cho từng tool_use (giả lập Claude Code gọi hook). */
  runHooks?: boolean;
  /** Nhận kết quả hook PreCompact; SDK gọi hook ba lần cho một lần nén, trước khi phát `compact_boundary` (S1). */
  onPreCompact?: (out: unknown) => void;
  /**
   * `getContextUsage().totalTokens` cuối lượt; `Error` = lời gọi lỗi; `'never'` = lời gọi không bao giờ được trả lời;
   * vắng = handle không có `getContextUsage` (fixture cũ). Như SDK 0.3.337 thật: query đã đóng → từ chối ngay
   * `Query closed before response received` — đóng khi stream bị `return()` (rời vòng lặp), khi `close()`, và với prompt
   * chuỗi (lượt đơn) ngay khi có `result` (SDK đóng stdin lúc lượt kết thúc).
   */
  contextUsage?: number | Error | 'never';
}

export function replayQuery(messages: readonly SDKMessage[], ro: ReplayOptions = {}): ReplaySpy {
  let last: Options | undefined;
  let lastPrompt: string | SDKUserMessage[] | undefined;
  let inputEnded = false;
  let closed = false;
  let interrupted = false;
  const query: ClaudeQueryFn = ({ prompt, options }) => {
    last = options;
    const single = typeof prompt === 'string';
    let queryClosed = false;
    // Lời gọi control đang chờ trả lời: query đóng trước khi có trả lời → bị từ chối (như cleanup() của SDK).
    const pending = new Set<(e: Error) => void>();
    const closeQuery = () => {
      queryClosed = true;
      for (const reject of pending) reject(new Error('Query closed before response received'));
      pending.clear();
    };
    inputEnded = single;
    if (typeof prompt === 'string') lastPrompt = prompt;
    else {
      const read: SDKUserMessage[] = [];
      lastPrompt = read;
      void (async () => {
        for await (const m of prompt) read.push(m);
        inputEnded = true;
      })();
    }
    // Lượt dừng khi interrupt(), close() hoặc abortController (giống CLI thật).
    const stop = new AbortController();
    options?.abortController?.signal.addEventListener('abort', () => stop.abort(), { once: true });
    const stream = async function* () {
      try {
        for await (const m of replay(messages, { signal: stop.signal, hang: ro.hang ?? false })) {
          if (ro.runHooks) await runPreToolUse(m, options);
          if (ro.onPreCompact && m.type === 'system' && m.subtype === 'compact_boundary') await runPreCompact(options, ro.onPreCompact);
          if (single && m.type === 'result') closeQuery();
          yield m;
        }
        if (ro.throwAfter) throw ro.throwAfter;
      } finally {
        closeQuery(); // như readSdkMessages của SDK: return() / hết stream → cleanup()
      }
    };
    return {
      [Symbol.asyncIterator]: () => stream(),
      close() {
        closed = true;
        closeQuery();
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
              if (queryClosed) return Promise.reject(new Error('Query closed before response received'));
              // Trả lời sau một vòng đi về (5 ms); query đóng trước đó → từ chối. `'never'` = không bao giờ trả lời.
              return new Promise<{ totalTokens: number; maxTokens: number; percentage: number }>((resolve, reject) => {
                pending.add(reject);
                if (u === 'never') return;
                setTimeout(() => {
                  if (!pending.delete(reject)) return;
                  // Như S1: `maxTokens` / `percentage` đổi trong phiên — provider không được dùng.
                  if (u instanceof Error) reject(u);
                  else resolve({ totalTokens: u ?? 0, maxTokens: 400_000, percentage: 99 });
                }, 5);
              });
            },
          }),
    };
  };
  return {
    query,
    lastOptions: () => last,
    closed: () => closed,
    interrupted: () => interrupted,
    released: () => closed || interrupted,
    lastPrompt: () => lastPrompt,
    inputEnded: () => inputEnded,
  };
}

async function runPreCompact(options: Options | undefined, say: (out: unknown) => void): Promise<void> {
  for (let i = 0; i < 3; i++) {
    for (const { hooks } of options?.hooks?.PreCompact ?? []) {
      for (const hook of hooks) say(await hook({ hook_event_name: 'PreCompact', trigger: 'auto', custom_instructions: null, session_id: 's', transcript_path: '', cwd: '' } as never, undefined, { signal: new AbortController().signal }));
    }
  }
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
