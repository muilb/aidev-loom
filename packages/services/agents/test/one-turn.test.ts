// Một lượt AI không có session (F12 R6, F15 R38): mã lỗi khi hết giờ và khi bị dừng.
import type { AgentEvent, AgentProvider, AgentRunInput } from '@aidev/contracts';
import { expect, it } from 'vitest';
import { oneTurn } from '../src/index.ts';

const INPUT = { cwd: '.', prompt: 'x', model: 'm', profile: 'none', limits: { maxTurns: 1, timeoutMin: 1 } } as const;
const provider = (run: (input: AgentRunInput) => AsyncIterable<AgentEvent>) => ({ run }) as AgentProvider;
const error = (code: 'aborted' | 'quota'): AgentEvent => ({ type: 'error', code, message: code, retryable: false });
const halted = (i: AgentRunInput) => new Promise<void>((done) => (i.signal as AbortSignal).addEventListener('abort', () => done()));
const run = (p: AgentProvider, timeoutMs: number, signal?: AbortSignal) => oneTurn(p, INPUT, { timeoutMs, signal, now: Date.now, onError: () => {} });
const says = provider(async function* (i) {
  await halted(i);
  yield error('aborted');
});
const throws = provider(async function* (i) {
  await halted(i);
  if (i.cwd) throw new Error('dừng');
  yield error('aborted');
});

it.each([['phát event lỗi', says], ['ném lỗi', throws]])('provider %s lúc bị ngắt: hết giờ → `timeout`, nơi gọi dừng → `aborted`', async (_, p) => {
  expect(await run(p, 30)).toMatchObject({ ok: false, code: 'timeout' });
  const stop = new AbortController();
  setTimeout(() => stop.abort(), 30);
  expect(await run(p, 60_000, stop.signal)).toMatchObject({ ok: false, code: 'aborted' });
});

it('lỗi của provider giữ nguyên mã', async () => {
  expect(await run(provider(async function* () { yield await Promise.resolve(error('quota')); }), 60_000)).toMatchObject({ ok: false, code: 'quota' });
});
