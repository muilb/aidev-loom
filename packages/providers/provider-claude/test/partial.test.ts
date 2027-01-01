// T-04-34 (AC-06-40, F06 R6b, 02 §5 "Chữ dở"): `stream_event` → `onPartialText`.
// Fixture `partial-*` ghi từ Claude Code bản ghim (SDK 0.3.337) với model giả trên máy, `includePartialMessages: true`:
// - partial-blocks: suy nghĩ, hai khối chữ, tool call, rồi message thứ hai có hai khối chữ;
// - partial-retry: stream đứt sau một mẩu chữ → `api_retry` → `message_start` mới (SDK viết lại);
// - partial-nonstream: stream lỗi → CLI hỏi lại không stream, bản đầy đủ tới mà không có `message_start` mới.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import { describe, expect, it } from 'vitest';
import type { AgentEvent, AgentPartialText, AgentRunInput } from '@aidev/contracts';
import { runTurn } from '@aidev/provider-testkit';
import { createClaudeProvider } from '../src/index.ts';
import { mapStreamEvent, newPartialState } from '../src/partial.ts';
import { fakeModel } from './fake-model.ts';
import { loadFixture, replayQuery } from './replay-query.ts';

const CWD = path.resolve('replay-cwd');
const INPUT: Omit<AgentRunInput, 'signal'> = { cwd: CWD, prompt: 'hi', model: 'haiku', profile: 'read-only', limits: { maxTurns: 4, timeoutMin: 1 } };

type Logged = { partial: AgentPartialText } | { event: AgentEvent };

/** Một lượt replay; `log` ghi chữ dở và event theo đúng thứ tự provider phát. */
async function turn(messages: SDKMessage[], listen = true) {
  const spy = replayQuery(messages);
  const log: Logged[] = [];
  const provider = createClaudeProvider({ query: spy.query, env: { PATH: 'x' }, homeDir: CWD });
  const onPartialText = (partial: AgentPartialText) => log.push({ partial });
  const { events } = await runTurn(provider, { ...INPUT, ...(listen ? { onPartialText } : {}) });
  return { events, spy, partials: log.flatMap((l) => ('partial' in l ? [l.partial] : [])) };
}

/** Thứ tự gọn để so: `+chữ` = delta, `x` = discard, `[text: …]` = event text, `·` = event khác. */
async function sequence(messages: SDKMessage[]): Promise<string[]> {
  const spy = replayQuery(messages);
  const out: string[] = [];
  const provider = createClaudeProvider({ query: spy.query, env: { PATH: 'x' }, homeDir: CWD });
  const run = provider.run({ ...INPUT, signal: new AbortController().signal, onPartialText: (p) => out.push(p.type === 'delta' ? `+${p.text}` : 'x') });
  for await (const e of run) out.push(e.type === 'text' ? `[text: ${e.text}]` : '·');
  return out.filter((s, i) => s !== '·' || out[i - 1] !== '·');
}

const sub = (m: Record<string, unknown>) => ({ session_id: 's', uuid: 'u', parent_tool_use_id: null, ...m }) as unknown as SDKMessage;
const se = (event: Record<string, unknown>, parent: string | null = null) => sub({ type: 'stream_event', event, parent_tool_use_id: parent });
const blockStart = (index: number, type = 'text') => se({ type: 'content_block_start', index, content_block: { type, text: '' } });
const delta = (index: number, text: string, parent: string | null = null) => se({ type: 'content_block_delta', index, delta: { type: 'text_delta', text } }, parent);
const assistant = (id: string, text: string) => sub({ type: 'assistant', message: { id, content: [{ type: 'text', text }] } });
const result = sub({ type: 'result', subtype: 'success', is_error: false, result: 'x', usage: { input_tokens: 1, output_tokens: 1 }, errors: [] });

describe('provider-claude — chữ dở (AC-06-40)', () => {
  it('AC-06-40: chỉ text_delta của khối chữ, đúng thứ tự; không suy nghĩ, không JSON của tool; delta khối sau tới sau event text của khối trước', async () => {
    expect(await sequence(loadFixture('partial-blocks', CWD))).toEqual([
      '·',
      '+Xin ', '+chào, ', '+để tôi xem file.', '[text: Xin chào, để tôi xem file.]',
      '·',
      '+Có ', '+một ', '+file.', '[text: Có một file.]',
      '·',
      '+Hết ', '+rồi.', '[text: Hết rồi.]',
      '·',
    ]);
    const { partials } = await turn(loadFixture('partial-blocks', CWD));
    expect(JSON.stringify(partials)).not.toContain('nghi-kin');
    expect(JSON.stringify(partials)).not.toContain('pattern');
  });

  it('AC-06-40: dãy AgentEvent giống hệt khi không truyền onPartialText; includePartialMessages chỉ bật khi có', async () => {
    for (const name of ['partial-blocks', 'partial-retry', 'partial-nonstream', 'basic', 'tool']) {
      const on = await turn(loadFixture(name, CWD));
      const off = await turn(loadFixture(name, CWD), false);
      expect(on.events, name).toEqual(off.events);
      expect(on.spy.lastOptions()?.includePartialMessages, name).toBe(true);
      expect(off.spy.lastOptions()?.includePartialMessages, name).toBeUndefined();
    }
  });

  it('AC-06-40: stream đứt, SDK thử lại → message_start mới khi khối còn mở → discard, rồi khối viết lại', async () => {
    expect(await sequence(loadFixture('partial-retry', CWD))).toEqual(['·', '+Bị cắt ', 'x', '+Viết ', '+lại.', '[text: Viết lại.]', '·']);
  });

  it('hỏi lại không stream: không có message_start mới, bản đầy đủ là event kế tiếp (kernel đóng khối `final`)', async () => {
    expect(await sequence(loadFixture('partial-nonstream', CWD))).toEqual(['·', '+Đang viết ', '[text: Viết lại (không stream).]', '·']);
  });

  it('AC-06-40: chữ của agent con (parent_tool_use_id) không thành chữ dở', async () => {
    const { partials } = await turn([se({ type: 'message_start', message: {} }, 'toolu_1'), blockStart(0), delta(0, 'agent con ', 'toolu_1'), delta(0, 'chính '), assistant('m', 'chính'), result]);
    expect(partials).toEqual([{ type: 'delta', text: 'chính ' }]);
  });

  it('T-04-37: message của agent con tới giữa lúc viết → không phát event nào, chữ khối chính vẫn liền', async () => {
    const child = [
      { type: 'assistant', message: { id: 'c', content: [{ type: 'text', text: 'agent con' }, { type: 'tool_use', id: 't1', name: 'Read', input: {} }], usage: { input_tokens: 5, output_tokens: 5 } } },
      { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: 'ok' }] } },
    ].map((m) => sub({ ...m, parent_tool_use_id: 'toolu_1' }));
    const seq = await sequence([blockStart(0), delta(0, 'một '), ...child, delta(0, 'hai'), assistant('m', 'một hai'), result]);
    expect(seq).toEqual(['+một ', '+hai', '[text: một hai]', '·']);
  });

  it('khối chữ kế tiếp tới trước event text của khối trước → giữ lại, gửi ngay sau event đó', async () => {
    const seq = await sequence([blockStart(0), delta(0, 'một '), blockStart(1), delta(1, 'hai '), delta(1, 'ba'), assistant('m', 'một'), assistant('m', 'hai ba'), result]);
    expect(seq).toEqual(['+một ', '[text: một]', '+hai ba', '[text: hai ba]', '·']);
  });

  it('T-04-37: bản đầy đủ kèm usage của khối trước tới khi khối sau đang viết → usage không đóng khối sau, chữ khối kế tiếp vẫn chờ', async () => {
    const withUsage = sub({ type: 'assistant', message: { id: 'm', content: [{ type: 'text', text: 'một' }], usage: { input_tokens: 1, output_tokens: 1 } } });
    const seq = await sequence([blockStart(0), delta(0, 'một '), blockStart(1), delta(1, 'hai '), withUsage, blockStart(2), delta(2, 'bốn'), assistant('m', 'hai'), assistant('m', 'bốn'), result]);
    expect(seq).toEqual(['+một ', '[text: một]', '+hai ', '·', '[text: hai]', '+bốn', '[text: bốn]', '·']);
  });

  it('T-04-37: khối chỉ có khoảng trắng (không có event text) → khối sau được gửi ngay, không giữ lại', async () => {
    const seq = await sequence([blockStart(0), delta(0, ' \n'), blockStart(1), delta(1, 'hai '), assistant('m', ' \n'), delta(1, 'ba'), assistant('m', 'hai ba'), result]);
    expect(seq).toEqual(['+ \n', '+hai ', '+ba', '[text: hai ba]', '·']);
  });

  it('mapStreamEvent: bỏ delta rỗng, input_json_delta, thinking_delta; message_start khi chưa mở khối → không discard', () => {
    const st = newPartialState();
    const map = (m: SDKMessage) => mapStreamEvent(m as Parameters<typeof mapStreamEvent>[0], st);
    expect(map(se({ type: 'message_start', message: {} }))).toEqual([]);
    expect(map(delta(0, ''))).toEqual([]);
    expect(map(se({ type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: 'nghĩ' } }))).toEqual([]);
    expect(map(se({ type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: '{}' } }))).toEqual([]);
    expect(st.open).toBe(false);
  });
});

describe('provider-claude — chữ dở với Claude Code bản ghim (model giả trên máy)', () => {
  it('AC-06-40: CLI thật phát stream_event khi có onPartialText; mỗi khối chữ tới đủ trước event text của nó', { timeout: 180_000 }, async () => {
    const model = await fakeModel();
    const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'aidev-partial-')));
    try {
      model.replies.push([{ type: 'text', text: 'Xin chào ' }, { type: 'text', text: 'lần hai' }]);
      const env = { ...process.env, HOME: root, USERPROFILE: root, APPDATA: root, LOCALAPPDATA: root, ANTHROPIC_API_KEY: 'x', ANTHROPIC_BASE_URL: model.url, NO_PROXY: '127.0.0.1', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' };
      const provider = createClaudeProvider({ homeDir: root, env, envAllow: ['ANTHROPIC_BASE_URL', 'NO_PROXY', 'CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC'] });
      const out: string[] = [];
      const run = provider.run({ ...INPUT, cwd: root, model: 'claude-haiku-5-5', signal: new AbortController().signal, onPartialText: (p) => out.push(p.type === 'delta' ? `+${p.text}` : 'x') });
      for await (const e of run) if (e.type === 'text' || e.type === 'done' || e.type === 'error') out.push(e.type === 'text' ? `[text: ${e.text}]` : e.type);
      expect(out).toEqual(['+Xin chào ', '[text: Xin chào ]', '+lần hai', '[text: lần hai]', 'done']);
    } finally {
      await model.close();
      try {
        fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
      } catch (e) {
        // Windows có thể còn khoá thư mục ngay sau lượt (review #235): không che kết quả của ca test.
        console.warn(`không dọn được ${root}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
  });
});
