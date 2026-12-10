// T-06-07: huỷ lượt agent — provider nhận abort; provider không chịu dừng thì engine bỏ lượt sau `abortGraceMs`.
import type { AgentEvent, AgentRunInput } from '@aidev/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { ABORT_GRACE_MS, listTurnFiles, readTurn } from '../src/runner/index.ts';
import { chatHarness, type ChatHarness } from './helpers/chat-harness.ts';
import { hang, reply } from './helpers/fake-agent.ts';

let ch: ChatHarness;
afterEach(() => ch?.dispose());

/** Chờ tới khi `cond` đúng (lượt đã vào provider). */
async function until(cond: () => boolean): Promise<void> {
  for (let i = 0; i < 500 && !cond(); i++) await new Promise((r) => setTimeout(r, 2));
  if (!cond()) throw new Error('until: hết giờ');
}

/** Provider bỏ qua tín hiệu huỷ (SDK treo): chỉ xong khi test thả. */
function stubborn(started: () => void, release: Promise<void>) {
  return async function* (_input: AgentRunInput): AsyncIterable<AgentEvent> {
    started();
    yield { type: 'text', text: 'đang chạy…' };
    yield { type: 'usage', scope: 'call', input: 20, output: 1, cacheRead: 0, cacheWrite: 0 };
    await release;
    yield* reply('muộn');
  };
}

const lastItems = (sessionId: string) => {
  const files = listTurnFiles(ch.rt.home, sessionId);
  return readTurn(files[files.length - 1] ?? { stepRunId: '', turn: 0, file: '' }).map((e) => e.item);
};

describe('kernel/runner — huỷ lượt agent (T-06-07)', () => {
  it('AC-04-04: Dừng lượt → provider nhận abort, lượt kết thúc aborted, session waiting(input), gửi tin tiếp được ngay', async () => {
    ch = chatHarness();
    let started = false;
    ch.fake.push(hang(() => (started = true)));
    const s = await ch.create('việc dài');
    await until(() => started);
    const t0 = Date.now();
    expect(ch.engine.runner.abort(s.id, 'cancel_turn')).toBe(true);
    await ch.settle();
    expect(Date.now() - t0).toBeLessThan(5000);
    expect(ch.fake.inputs[0]?.signal.aborted).toBe(true);
    expect(ch.row(s.id)).toMatchObject({ state: 'waiting', waitingFor: 'input' });
    expect(lastItems(s.id).at(-1)).toMatchObject({ type: 'error', code: 'aborted' });
    await ch.submit(s.id, 'tiếp nhé');
    await ch.settle();
    // Lượt đầu bị Dừng trước khi có phiên SDK → lượt sau mở phiên mới kèm trích đoạn có request gốc (F04 R3).
    expect(ch.fake.inputs[1]?.prompt).toMatch(/<user>việc dài<\/user>[\s\S]*tiếp nhé$/);
    expect(ch.committed.find((e) => e.type === 'chat_context_reset')?.payload).toMatchObject({ reason: 'no_sdk_session' });
    expect(ch.row(s.id)).toMatchObject({ state: 'waiting', waitingFor: 'input' });
  });

  it('AC-04-04: provider không chịu dừng → engine bỏ lượt sau abortGraceMs, không chờ provider; usage tạm vẫn được ghi', async () => {
    ch = chatHarness({ abortGraceMs: 30 });
    let started = false;
    let release = () => {};
    ch.fake.push(stubborn(() => (started = true), new Promise<void>((r) => (release = r))));
    const s = await ch.create('treo');
    await until(() => started);
    ch.engine.runner.abort(s.id, 'cancel_turn');
    await ch.settle();
    expect(ch.row(s.id)).toMatchObject({ state: 'waiting', waitingFor: 'input' });
    expect(lastItems(s.id).at(-1)).toMatchObject({ type: 'error', code: 'aborted' });
    expect(ch.db.prepare('SELECT input_tokens AS i, error_code AS e FROM agent_turns').all()).toEqual([{ i: 20, e: 'aborted' }]);
    release();
  });

  it('NFR-05 / F06 R8: hạn chờ mặc định để lượt dừng ≤ 5 s', () => {
    expect(ABORT_GRACE_MS).toBeLessThanOrEqual(4000);
  });
});
