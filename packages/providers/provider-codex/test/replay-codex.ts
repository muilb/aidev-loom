// Chỗ cắm replay: `CodexFactory` phát lại fixture (ThreadEvent đã ghi) thay cho process Codex CLI thật.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { CodexOptions, Input, ThreadEvent, ThreadOptions, TurnOptions } from '@openai/codex-sdk';
import { hydrate, parseJsonl, replay } from '@aidev/provider-testkit';
import type { CodexFactory } from '../src/index.ts';

export const FIXTURE_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');

export function loadFixture(name: string, cwd = '<CWD>'): ThreadEvent[] {
  return hydrate(parseJsonl<ThreadEvent>(fs.readFileSync(path.join(FIXTURE_DIR, `${name}.jsonl`), 'utf8')), { '<CWD>': cwd });
}

export interface CodexSpy {
  factory: CodexFactory;
  clientOptions(): CodexOptions | undefined;
  threadOptions(): ThreadOptions | undefined;
  turnOptions(): TurnOptions | undefined;
  resumedId(): string | undefined;
  /** Prompt của lượt cuối; `undefined` = lượt chưa mở. */
  lastInput(): Input | undefined;
  /** Signal của lượt đã bị abort (SDK thật kill process theo signal này). */
  released(): boolean;
}

export function replayCodex(events: readonly ThreadEvent[], ro: { hang?: boolean; throwAfter?: Error; throwOnStart?: Error } = {}): CodexSpy {
  let client: CodexOptions | undefined;
  let thread: ThreadOptions | undefined;
  let turn: TurnOptions | undefined;
  let resumed: string | undefined;
  let prompt: Input | undefined;
  const mk = (to?: ThreadOptions) => {
    thread = to;
    return {
      runStreamed(input: Input, t?: TurnOptions) {
        prompt = input;
        turn = t;
        if (ro.throwOnStart) return Promise.reject(ro.throwOnStart);
        const signal = t?.signal;
        const gen = async function* () {
          yield* replay(events, { ...(signal ? { signal } : {}), hang: ro.hang ?? false });
          if (ro.throwAfter) throw ro.throwAfter;
        };
        return Promise.resolve({ events: gen() });
      },
    };
  };
  const factory: CodexFactory = (o) => {
    client = o;
    return {
      startThread: mk,
      resumeThread: (id, to) => {
        resumed = id;
        return mk(to);
      },
    };
  };
  return {
    factory,
    clientOptions: () => client,
    threadOptions: () => thread,
    turnOptions: () => turn,
    resumedId: () => resumed,
    lastInput: () => prompt,
    released: () => turn?.signal?.aborted === true,
  };
}
