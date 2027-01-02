// Hook PreCompact (F06 R16, AC-06-26; T-06-66): phát lại fixture thật có chèn `compact_boundary`, không gọi Claude.
import path from 'node:path';
import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import { runTurn } from '@aidev/provider-testkit';
import { describe, expect, it } from 'vitest';
import { createClaudeProvider } from '../src/index.ts';
import { loadFixture, replayQuery } from './replay-query.ts';

const CWD = path.resolve('replay-cwd');
const BOUNDARY = { type: 'system', subtype: 'compact_boundary', session_id: 's', uuid: 'u', compact_metadata: { trigger: 'auto', pre_tokens: 180_000, post_tokens: 20_000, duration_ms: 9000 } } as unknown as SDKMessage;

/** Lượt thật có gọi tool, nén `times` lần sau message mở lượt. */
async function run(times: number, compactNote?: () => Promise<string>) {
  const [init, ...rest] = loadFixture('tool', CWD);
  const outs: unknown[] = [];
  const spy = replayQuery([init as SDKMessage, ...Array.from({ length: times }, () => BOUNDARY), ...rest], { onPreCompact: (o) => outs.push(o) });
  const provider = createClaudeProvider({ query: spy.query, env: { PATH: 'x' }, homeDir: CWD });
  const { events } = await runTurn(provider, { cwd: CWD, prompt: 'hi', model: 'haiku', profile: 'read-only', limits: { maxTurns: 4, timeoutMin: 1 }, ...(compactNote ? { compactNote } : {}) });
  return { outs, events, hooks: spy.lastOptions()?.hooks };
}

describe('hook PreCompact (T-06-66)', () => {
  it('AC-06-26: SDK gọi hook ba lần cho một lần nén → cả ba trả cùng `systemMessage`, nội dung chỉ đọc một lần; lần nén sau đọc lại', async () => {
    let reads = 0;
    const { outs, events } = await run(2, () => Promise.resolve(`giữ lại, bản ${++reads}`));
    const said = (n: number) => ({ systemMessage: `giữ lại, bản ${n}` });
    expect(outs).toEqual([said(1), said(1), said(1), said(2), said(2), said(2)]);
    expect(events.filter((e) => e.type === 'compacted')).toHaveLength(2);
    expect(events.at(-1)?.type).toBe('done');
  });

  it('không dựng được nội dung → để SDK nén như thường, lượt vẫn xong', async () => {
    const { outs, events } = await run(1, () => Promise.reject(new Error('git hỏng')));
    expect(outs).toEqual([{}, {}, {}]);
    expect(events.at(-1)?.type).toBe('done');
  });

  it('lượt không có gì cần giữ (chat) → không gắn hook', async () => {
    const { hooks } = await run(1);
    expect(Object.keys(hooks ?? {})).toEqual(['PreToolUse']);
  });
});
