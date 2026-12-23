// T-06-27 (F06 R2b): event `plugins_loaded` của provider vào transcript nguyên vẹn (đã che secret), đọc lại được qua `session.transcript`.
import { TranscriptEntrySchema, type AgentEvent, type TranscriptEntry } from '@aidev/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { listTurnFiles, readTurn } from '../src/runner/index.ts';
import { chatHarness, type ChatHarness } from './helpers/chat-harness.ts';
import { reply } from './helpers/fake-agent.ts';

let ch: ChatHarness;
afterEach(() => ch?.dispose());

// Secret giả ghép lúc chạy để cổng secret-scan không bắt nhầm.
const FAKE_KEY = ['sk', 'ant', 'api03', 'B'.repeat(30)].join('-');

describe('kernel/runner — plugin / skill đã nạp vào transcript (T-06-27)', () => {
  it('F06 R2b: plugins_loaded ghi vào transcript theo thứ tự, che secret, session.transcript trả đúng schema; không phát event miền', async () => {
    ch = chatHarness();
    const loaded: AgentEvent = { type: 'plugins_loaded', plugins: [{ name: 'repo', path: '/tmp/snap/plugin' }, { name: 'it-tools' }], skills: ['repo:review', `it-tools:${FAKE_KEY}`] };
    ch.fake.push(() => reply('xong', { before: [loaded] }));
    const s = await ch.create('a');
    await ch.settle();
    const items = readTurn(listTurnFiles(ch.rt.home, s.id)[0] ?? { stepRunId: '', turn: 0, file: '' }).map((e) => e.item);
    const i = items.findIndex((x) => x.type === 'plugins_loaded');
    expect(i).toBeGreaterThan(-1);
    expect(i).toBeLessThan(items.findIndex((x) => x.type === 'text'));
    expect(items[i]).toMatchObject({ plugins: [{ name: 'repo', path: '/tmp/snap/plugin' }, { name: 'it-tools' }], skills: ['repo:review', expect.not.stringContaining(FAKE_KEY)] });
    const page = await ch.call<{ items: TranscriptEntry[] }>('session.transcript', { sessionId: s.id });
    const entry = page.items.find((e) => e.item.type === 'plugins_loaded');
    expect(entry && TranscriptEntrySchema.safeParse(entry).success).toBe(true);
    expect(ch.committed.map((e) => e.type)).not.toContain('plugins_loaded');
  });
});
