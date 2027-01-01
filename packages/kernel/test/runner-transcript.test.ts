// T-06-02: transcript qua bộ che secret (INV-12), `agent_turns` + usage không cộng đôi, cache % của thẻ lượt.
import fs from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { cachePercent } from '@aidev/contracts';
import { listTurnFiles } from '../src/runner/index.ts';
import { chatHarness, type ChatHarness } from './helpers/chat-harness.ts';
import { reply } from './helpers/fake-agent.ts';
import { PROJECT_ID } from './helpers/runtime-stub.ts';

let ch: ChatHarness;
afterEach(() => ch?.dispose());

// Ghép lúc chạy để bộ quét secret của repo không coi là khoá thật.
const SECRET = ['sk', 'ant', 'api03', 'AbCdEfGhIjKlMnOpQrStUvWx'].join('-');
const GH = ['ghp', '0123456789abcdefghijABCDEFGHIJ'].join('_');

interface TurnRow { i: number; o: number; cr: number; cw: number }
const turnRows = () =>
  ch.db.prepare('SELECT input_tokens AS i, output_tokens AS o, cache_read AS cr, cache_write AS cw FROM agent_turns ORDER BY started_at, id').all<TurnRow>();
const agentTurnPayloads = () => ch.committed.filter((e) => e.type === 'agent_turn').map((e) => e.payload as Record<string, unknown>);

describe('kernel/runner — transcript & agent_turns (T-06-02)', () => {
  it('AC-06-07 / INV-12: secret trong text, tool_call, tin người dùng bị che trước khi ghi đĩa và trước khi đẩy topic', async () => {
    ch = chatHarness();
    ch.fake.push(() => [
      { type: 'tool_call', id: 't1', name: 'Bash', input: { command: `curl -H "Authorization: Bearer ${SECRET}"`, env: { GH_TOKEN: GH } } },
      { type: 'tool_result', id: 't1', ok: true, summary: `token=${GH}` },
      ...reply(`khoá của bạn là ${SECRET}`),
    ]);
    const s = await ch.create(`dùng khoá ${SECRET} giúp mình`);
    await ch.settle();
    const files = listTurnFiles(ch.rt.home, s.id);
    expect(files).toHaveLength(1);
    const raw = fs.readFileSync(files[0]?.file ?? '', 'utf8');
    expect(raw).not.toContain(SECRET);
    expect(raw).not.toContain(GH);
    expect(raw).not.toContain('AbCdEfGhIjKl');
    expect(raw).toContain('[REDACTED]');
    const pushed = JSON.stringify(
      ch.published.filter((p) => p.topic === `session:${s.id}`).flatMap((p) => (p.events as { type: string }[]).filter((e) => e.type === 'transcript')),
    );
    expect(pushed).toContain('[REDACTED]');
    expect(pushed).not.toContain(SECRET);
    expect(pushed).not.toContain(GH);
  });

  it('AC-06-08: usage lấy theo session_total một lần — nhiều event `call` trong lượt không bị cộng thêm', async () => {
    ch = chatHarness();
    // Provider đã gộp message trùng id thành các `call` tăng dần; tổng chốt của lượt là session_total.
    ch.fake.push(() =>
      reply('xong', {
        calls: [{ input: 100, output: 5 }, { input: 120, output: 7, cacheRead: 80 }, { input: 30, output: 8 }],
        total: { input: 250, output: 20, cacheRead: 80 },
      }),
    );
    const s = await ch.create('a');
    await ch.settle();
    expect(turnRows()).toEqual([{ i: 250, o: 20, cr: 80, cw: 0 }]);
    expect(ch.row(s.id).usage).toMatchObject({ turns: 1, inputTokens: 250, outputTokens: 20, cacheReadTokens: 80 });
  });

  it('AC-06-08: lượt không có session_total (lỗi giữa chừng) → cộng các `call` một lần', async () => {
    ch = chatHarness();
    ch.fake.push(() => [
      { type: 'usage', scope: 'call', input: 40, output: 2, cacheRead: 0, cacheWrite: 0 },
      { type: 'usage', scope: 'call', input: 60, output: 3, cacheRead: 10, cacheWrite: 5 },
      { type: 'error', code: 'internal', message: 'hỏng', retryable: false },
    ]);
    await ch.create('a');
    await ch.settle();
    expect(turnRows()).toEqual([{ i: 100, o: 5, cr: 10, cw: 5 }]);
  });

  it('AC-06-24: cacheRead lưu đúng, thẻ lượt có cache %; resume cùng sdkSessionId → lượt 2 = tổng lượt 2 − tổng lượt 1 (gồm chi phí, ghi cả agent_turns.cost_usd_estimate)', async () => {
    ch = chatHarness();
    ch.fake.push(() => reply('một', { sdk: 'sdk-R', total: { input: 1000, output: 50, cacheRead: 0, cacheWrite: 600, costUsd: 0.00079 } }));
    ch.fake.push(() => reply('hai', { sdk: 'sdk-R', total: { input: 2600, output: 90, cacheRead: 1200, cacheWrite: 600, costUsd: 0.00094 } }));
    const s = await ch.create('a', { projectId: PROJECT_ID });
    await ch.settle();
    await ch.submit(s.id, 'b');
    await ch.settle();
    expect(turnRows()).toEqual([{ i: 1000, o: 50, cr: 0, cw: 600 }, { i: 1600, o: 40, cr: 1200, cw: 0 }]);
    const [p1, p2] = agentTurnPayloads();
    expect(p1).toMatchObject({ cachePercent: 0, cacheReadTokens: 0 });
    expect(p2).toMatchObject({ cachePercent: 75, cacheReadTokens: 1200, inputTokens: 1600 });
    expect(p1?.['costUsd']).toBeCloseTo(0.00079, 10);
    expect(p2?.['costUsd']).toBeCloseTo(0.00015, 10);
    expect(ch.row(s.id).usage.costUsd).toBeCloseTo(0.00094, 10);
    const cost = ch.services.db.prepare('SELECT cost_usd_estimate AS c FROM agent_turns ORDER BY started_at, id').all<{ c: number }>().map((r) => r.c);
    expect(cost[0]).toBeCloseTo(0.00079, 10);
    expect(cost[1]).toBeCloseTo(0.00015, 10);
  });

  it('AC-06-24: provider không báo chi phí (kiểu Codex) → không có costUsd ở lượt lẫn session, agent_turns.cost_usd_estimate NULL', async () => {
    ch = chatHarness();
    ch.fake.push(() => reply('một', { sdk: 'sdk-C', total: { input: 500, output: 20, cacheRead: 100 } }));
    const s = await ch.create('a');
    await ch.settle();
    expect(agentTurnPayloads()[0]).not.toHaveProperty('costUsd');
    expect(ch.row(s.id).usage).not.toHaveProperty('costUsd');
    expect(ch.services.db.prepare('SELECT cost_usd_estimate AS c FROM agent_turns').all()).toEqual([{ c: null }]);
  });

  it('F06 R14: cache % = cacheRead / input (input đã gồm cache), lượt không input → null', () => {
    expect(cachePercent({ input: 1600, cacheRead: 1200 })).toBe(75);
    expect(cachePercent({ input: 3, cacheRead: 1 })).toBe(33);
    expect(cachePercent({ input: 0, cacheRead: 0 })).toBeNull();
  });
});
