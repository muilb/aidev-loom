// T-06-60: mỗi lượt đã mở có đúng một dòng `agent_turns`, bị ngắt kiểu nào cũng vậy. Lượt dừng khi engine còn sống do gateway
// ghi; lượt bị cắt khi engine chết do `recover` ghi từ transcript: token của các `call` đã báo (02 §5), không đoán phần còn lại.
import fs from 'node:fs';
import path from 'node:path';
import type { AgentEvent, SessionDetail } from '@aidev/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { recover } from '../src/recover/index.ts';
import { chatState, latestStepRun, transcriptFile } from '../src/runner/index.ts';
import { openTranscript, transcriptDir, type TranscriptItem } from '../src/runner/transcript.ts';
import { recordTurn } from '../src/runner/turn-record.ts';
import { chatHarness, type ChatHarness } from './helpers/chat-harness.ts';
import { fail, hang, reply, type Turn } from './helpers/fake-agent.ts';
import { PROJECT_ID } from './helpers/runtime-stub.ts';

let ch: ChatHarness;
afterEach(() => ch?.dispose());

const AGENT = { provider: 'fake', model: 'fake-large' };
const OPEN: TranscriptItem = { type: 'turn', agent: AGENT };
const call = (input: number, output: number, cacheRead = 0): AgentEvent => ({ type: 'usage', scope: 'call', input, output, cacheRead, cacheWrite: 0 });

interface Row { i: number; o: number; cr: number; sdk: string | null; error: string | null; started: number; ended: number; compactions: number }
const rows = () =>
  ch.db.prepare(`SELECT input_tokens AS i, output_tokens AS o, cache_read AS cr, sdk_session_id AS sdk, error_code AS error, started_at AS started,
    ended_at AS ended, compactions FROM agent_turns ORDER BY id`).all<Row>();
const brief = () => rows().map(({ i, o, error }) => ({ i, o, error }));
const agentTurns = () => ch.committed.filter((e) => e.type === 'agent_turn');
const stepRun = (sessionId: string, stepId = 'chat') => {
  const sr = latestStepRun(ch.db, sessionId, stepId);
  if (!sr) throw new Error(`không có step run ${stepId}`);
  return sr;
};

/** Transcript của một lượt bị cắt giữa chừng: mỗi mục cách nhau 1 giây. */
function writeTurn(sessionId: string, stepRunId: string, turn: number, items: TranscriptItem[], at = 1_000): string {
  const w = openTranscript(ch.rt.home, sessionId, stepRunId, turn);
  items.forEach((item, n) => w.append(item, at + n * 1_000));
  return w.file;
}

/** Đưa session về trạng thái mà engine chết để lại: `running`, lease của executor cũ. */
function engineDied(id: string, state = 'running'): void {
  ch.db.prepare('UPDATE sessions SET state = ?, waiting_for = NULL WHERE id = ?').run(state, id);
  ch.db.prepare('INSERT OR REPLACE INTO leases (session_id, executor_id, acquired_at) VALUES (?, ?, 0)').run(id, 'exec-dead');
}

/** Chat đã xong lượt 1, engine chết ở lượt trả lời tin `text`. */
async function chatKilledAt(text: string, items: TranscriptItem[]): Promise<{ id: string; file: string }> {
  ch = chatHarness();
  ch.fake.push(() => reply('một', { sdk: 'sdk-1', total: { input: 1_000, output: 50 } }));
  const { id } = await ch.create('a');
  await ch.settle();
  const sr = stepRun(id);
  ch.db.prepare('UPDATE step_runs SET output_json = ? WHERE id = ?').run(JSON.stringify({ ...chatState(sr), pendingInput: text }), sr.id);
  engineDied(id);
  return { id, file: writeTurn(id, sr.id, 2, items) };
}

describe('lượt bị ngắt khi engine còn chạy → gateway ghi đúng một dòng (T-06-60)', () => {
  const thrown: Turn = async function* () {
    yield call(10, 0);
    await Promise.reject(new Error('luồng SDK đứt'));
  };
  const noEnd: Turn = () => [call(10, 0)];
  it.each<[string, Turn, string]>([
    ['hết giờ', fail('timeout'), 'timeout'],
    ['mất mạng', fail('transient'), 'transient'],
    ['luồng của provider ném lỗi', thrown, 'internal'],
    ['luồng kết thúc mà không báo xong hay lỗi', noEnd, 'internal'],
  ])('%s', async (_name, turn, error) => {
    ch = chatHarness();
    ch.fake.push(turn);
    const { id } = await ch.create('a');
    await ch.settle();
    expect(brief()).toEqual([{ i: 10, o: 0, error }]);
    expect(ch.row(id).usage).toMatchObject({ turns: 1, inputTokens: 10 });
  });

  it('AC-06-27: lượt lỗi, bị dừng hay vừa mở phiên đã đứt → `agent_turns` vẫn có mã phiên; hãng chưa báo phiên thì để trống', async () => {
    ch = chatHarness();
    const opened = (id: string): AgentEvent => ({ type: 'provider_session', sdkSessionId: id });
    let started = false;
    const stopped: Turn = async function* (input) {
      yield opened('dừng');
      yield* hang(() => (started = true))(input);
    };
    ch.fake.push(() => [opened('lỗi'), call(1, 0), { type: 'error', code: 'internal', message: 'x', retryable: false }], fail('internal'));
    const { id } = await ch.create('a');
    await ch.settle();
    await ch.create('b');
    await ch.settle();
    ch.fake.push(stopped);
    const third = await ch.create('c');
    await expect.poll(() => started).toBe(true);
    ch.engine.runner.abort(third.id, 'cancel_turn');
    await ch.settle();
    expect(rows().map((r) => [r.sdk, r.error])).toEqual([['lỗi', 'internal'], [null, 'internal'], ['dừng', 'aborted']]);
    expect(id).not.toBe(third.id);
  });

  it('người dùng Dừng lượt; mở lại app sau đó không ghi thêm', async () => {
    ch = chatHarness();
    let started = false;
    ch.fake.push(hang(() => (started = true)));
    const { id } = await ch.create('a');
    await expect.poll(() => started).toBe(true);
    ch.engine.runner.abort(id, 'cancel_turn');
    await ch.settle();
    expect(brief()).toEqual([{ i: 50, o: 5, error: 'aborted' }]);
    recover(ch.services, 'exec-moi');
    expect(rows()).toHaveLength(1);
  });
});

describe('kernel/recover — lượt bị cắt khi engine chết (T-06-60)', () => {
  it('NFR-06: dựng lại từ transcript: tổng các call, số lần nén, mốc thời gian của event cuối, event agent_turn đúng vai trò', async () => {
    const compacted: AgentEvent = { type: 'compacted', trigger: 'auto', preTokens: 900, postTokens: 100 };
    const { id } = await chatKilledAt('b', [OPEN, { type: 'user', text: 'b' }, call(100, 7, 40), compacted, call(200, 9)]);
    const before = ch.row(id).usage;
    recover(ch.services, 'exec-moi');
    expect(rows()[1]).toEqual({ i: 300, o: 16, cr: 40, sdk: null, error: 'aborted', started: 1_000, ended: 5_000, compactions: 1 });
    const { usage } = ch.row(id);
    expect(usage).toMatchObject({ turns: 2, inputTokens: before.inputTokens + 300, outputTokens: before.outputTokens + 16 });
    expect(usage.minutes - before.minutes).toBeCloseTo(4 / 60, 10);
    expect(agentTurns()[1]).toMatchObject({ actor: 'agent:assistant', payload: { turn: 2, ...AGENT, ok: false, errorCode: 'aborted', inputTokens: 300, cachePercent: 13 } });
    recover(ch.services, 'exec-moi');
    expect(rows()).toHaveLength(2);
  });

  it('AC-06-27: app tắt đột ngột giữa lượt → mã phiên lấy từ transcript; chat vẫn tiếp tục phiên của lượt đã xong', async () => {
    const { id } = await chatKilledAt('b', [OPEN, { type: 'user', text: 'b' }, { type: 'provider_session', sdkSessionId: 'sdk-đứt' }, call(100, 7)]);
    recover(ch.services, 'exec-moi');
    expect(rows().map((r) => [r.sdk, r.error])).toEqual([['sdk-1', null], ['sdk-đứt', 'aborted']]);
    await ch.call('session.resume', { sessionId: id });
    await ch.settle();
    expect(ch.fake.inputs[1]).toMatchObject({ prompt: 'b', resumeSessionId: 'sdk-1' });
  });

  it('session_total đã có trong transcript mà lượt chưa kịp ghi → vẫn lấy tổng các call, không lấy số cộng dồn của phiên', async () => {
    await chatKilledAt('b', [OPEN, ...reply('hai', { calls: [{ input: 200, output: 5 }], total: { input: 1_200, output: 55 } })]);
    recover(ch.services, 'exec-moi');
    expect(brief()[1]).toEqual({ i: 200, o: 5, error: 'aborted' });
  });

  it('chạy tiếp cùng phiên SDK: mốc vẫn là lượt xong gần nhất, lượt chạy lại không cộng lại phần đã ghi của lượt trước', async () => {
    const { id } = await chatKilledAt('b', [OPEN, { type: 'user', text: 'b' }, call(100, 7)]);
    recover(ch.services, 'exec-moi');
    ch.fake.push(() => reply('hai', { sdk: 'sdk-1', total: { input: 1_600, output: 80 } }));
    await ch.call<{ session: SessionDetail }>('session.resume', { sessionId: id });
    await ch.settle();
    expect(ch.fake.inputs[1]).toMatchObject({ prompt: 'b', resumeSessionId: 'sdk-1' });
    expect(brief()).toEqual([{ i: 1_000, o: 50, error: null }, { i: 100, o: 7, error: 'aborted' }, { i: 600, o: 30, error: null }]);
    expect(agentTurns().map((e) => (e.payload as { turn: number }).turn)).toEqual([1, 2, 3]);
    expect(ch.row(id).usage).toMatchObject({ turns: 3, inputTokens: 1_700, outputTokens: 87 });
  });

  it('lượt đầu của chat bị cắt → chạy tiếp gửi lại đúng tin đó, không kèm trích đoạn chứa chính nó', async () => {
    ch = chatHarness();
    const { id } = await ch.create('a');
    await ch.settle();
    // Trả chat về lúc lượt đầu đang chạy: chưa có lượt nào được ghi, chưa có phiên SDK.
    const sr = stepRun(id);
    ch.db.prepare('DELETE FROM agent_turns').run();
    ch.db.prepare('UPDATE step_runs SET output_json = NULL WHERE id = ?').run(sr.id);
    fs.rmSync(transcriptFile(ch.rt.home, id, sr.id, 1));
    engineDied(id);
    writeTurn(id, sr.id, 1, [OPEN, { type: 'user', text: ch.fake.inputs[0]?.prompt ?? '' }, call(100, 7)]);
    recover(ch.services, 'exec-moi');
    await ch.call('session.resume', { sessionId: id });
    await ch.settle();
    expect(ch.fake.inputs[1]?.prompt).toBe(ch.fake.inputs[0]?.prompt);
    expect(ch.committed.filter((e) => e.type === 'chat_context_reset')).toEqual([]);
    expect(rows()).toHaveLength(2);
  });

  it('bước thường: chỉ thêm lượt chưa ghi, các lượt đã ghi của step run giữ nguyên; step run failed: interrupted', async () => {
    ch = chatHarness();
    const { session } = await ch.call<{ session: SessionDetail }>('session.create', { workflowId: 'ticket', params: { ticket: 'WEB-1' }, projectId: PROJECT_ID });
    await ch.settle();
    const sr = stepRun(session.id, 'plan');
    ch.db.prepare(`UPDATE step_runs SET state = 'running', ended_at = NULL WHERE id = ?`).run(sr.id);
    ch.db.prepare(`UPDATE sessions SET current_step_id = 'plan', ended_at = NULL WHERE id = ?`).run(session.id);
    const recorded = rows();
    const n = ch.db.prepare('SELECT COUNT(*) AS n FROM agent_turns WHERE step_run_id = ?').get<{ n: number }>(sr.id)?.n ?? 0;
    engineDied(session.id);
    writeTurn(session.id, sr.id, n + 1, [OPEN, call(100, 7)]);
    recover(ch.services, 'exec-moi');
    expect(rows().slice(0, -1)).toEqual(recorded);
    expect(brief().at(-1)).toEqual({ i: 100, o: 7, error: 'aborted' });
    expect(agentTurns().at(-1)).toMatchObject({ actor: 'agent:planner', payload: { stepRunId: sr.id, turn: n + 1 } });
    expect(stepRun(session.id, 'plan')).toMatchObject({ state: 'failed', reason: 'interrupted' });
  });

  describe('nhiều lượt cùng lúc trong một step run (T-07-21)', () => {
    /** Step run `plan` đang chạy, chưa có lượt nào ghi; engine chết ở trạng thái `state`. */
    async function planRunning(state?: string): Promise<{ id: string; srId: string }> {
      ch = chatHarness();
      const { session } = await ch.call<{ session: SessionDetail }>('session.create', { workflowId: 'ticket', params: { ticket: 'WEB-1' }, projectId: PROJECT_ID });
      await ch.settle();
      const sr = stepRun(session.id, 'plan');
      ch.db.prepare('DELETE FROM agent_turns').run();
      ch.db.prepare(`UPDATE step_runs SET state = 'running', ended_at = NULL WHERE id = ?`).run(sr.id);
      ch.db.prepare(`UPDATE sessions SET current_step_id = 'plan', ended_at = NULL, usage_json = NULL WHERE id = ?`).run(session.id);
      fs.rmSync(transcriptDir(ch.rt.home, session.id), { recursive: true, force: true });
      engineDied(session.id, state);
      return { id: session.id, srId: sr.id };
    }
    const turnsOf = (srId: string) => ch.db.prepare('SELECT input_tokens AS i, error_code AS e FROM agent_turns WHERE step_run_id = ? ORDER BY transcript_path').all(srId);
    /** Ghi lượt `turn` như gateway ghi lúc lượt xong. */
    const finished = (id: string, srId: string, turn: number, input: number) =>
      ch.services.events.transact((emit) => recordTurn(ch.services, emit, {
        sessionId: id, stepRunId: srId, turn, role: 'planner', agent: AGENT, sdkSessionId: 'sdk-x', usage: { total: { input, output: 0, cacheRead: 0, cacheWrite: 0 } }, compactions: 0,
        transcriptPath: path.relative(ch.rt.home, writeTurn(id, srId, turn, [OPEN, call(input, 0)])), startedAt: 1_000, endedAt: 2_000, errorCode: null,
      }));

    it.each([['session đang chạy', 'running'], ['session đã huỷ', 'cancelled']])('NFR-06, INV-09: lượt 1 và 2 đều đang chạy, %s → ghi cả hai, usage cộng đủ', async (_name, state) => {
      const { id, srId } = await planRunning(state);
      writeTurn(id, srId, 1, [OPEN, call(100, 0)]);
      writeTurn(id, srId, 2, [OPEN, call(30, 0)]);
      recover(ch.services, 'exec-moi');
      expect(turnsOf(srId)).toEqual([{ i: 100, e: 'aborted' }, { i: 30, e: 'aborted' }]);
      expect(ch.row(id).usage).toMatchObject({ turns: 2, inputTokens: 130 });
      expect(agentTurns().slice(-2).map((e) => (e.payload as { turn: number }).turn)).toEqual([1, 2]);
      recover(ch.services, 'exec-moi-nua');
      expect(turnsOf(srId)).toHaveLength(2);
    });

    it('NFR-06, INV-09: lượt 2 đã xong và đã ghi, lượt 1 còn chạy → chỉ ghi thêm lượt 1, không ghi lại lượt 2', async () => {
      const { id, srId } = await planRunning();
      writeTurn(id, srId, 1, [OPEN, call(100, 0)]);
      finished(id, srId, 2, 30);
      recover(ch.services, 'exec-moi');
      expect(turnsOf(srId)).toEqual([{ i: 100, e: 'aborted' }, { i: 30, e: null }]);
      expect(ch.row(id).usage).toMatchObject({ turns: 2, inputTokens: 130 });
    });

    it('một tệp không đọc được → báo lỗi đúng tệp đó, lượt kia vẫn được ghi', async () => {
      const { id, srId } = await planRunning();
      const errors: unknown[] = [];
      ch.rt.onError = (e) => errors.push(e);
      const file = writeTurn(id, srId, 1, [OPEN]);
      fs.rmSync(file);
      fs.mkdirSync(file);
      writeTurn(id, srId, 2, [OPEN, call(30, 0)]);
      expect(recover(ch.services, 'exec-moi').interrupted).toEqual([id]);
      expect([turnsOf(srId), errors.length]).toEqual([[{ i: 30, e: 'aborted' }], 1]);
    });
  });

  it('session đã huỷ mà engine chết trước khi lượt dừng → vẫn ghi lượt đó, đóng step run', async () => {
    const { id } = await chatKilledAt('b', [OPEN, call(100, 7)]);
    engineDied(id, 'cancelled');
    expect(recover(ch.services, 'exec-moi').interrupted).toEqual([]);
    expect(brief()[1]).toEqual({ i: 100, o: 7, error: 'aborted' });
    expect(stepRun(id).state).toBe('cancelled');
    expect(ch.row(id).state).toBe('cancelled');
  });

  it('event lỗi đã kịp vào transcript → giữ mã lỗi đó; dòng cuối ghi dở bị bỏ qua', async () => {
    const { file } = await chatKilledAt('b', [OPEN, call(100, 7), { type: 'error', code: 'quota', message: 'hết hạn mức', retryable: false }]);
    fs.appendFileSync(file, '{"ts":9000,"item":{"type":"usage","scope":"ca');
    recover(ch.services, 'exec-moi');
    expect(brief()[1]).toEqual({ i: 100, o: 7, error: 'quota' });
  });

  it('T-03-42: lượt dở kết thúc bằng mục có loại chưa biết → giờ kết thúc là giờ của chính mục đó', async () => {
    const { file } = await chatKilledAt('b', [OPEN, call(100, 7)]);
    fs.appendFileSync(file, `${JSON.stringify({ ts: 9_000, item: { type: 'loai_moi' } })}\n`);
    recover(ch.services, 'exec-moi');
    expect(rows()[1]).toMatchObject({ i: 100, o: 7, started: 1_000, ended: 9_000 });
  });

  it('tệp có hai lần mở lượt (bản app cũ chạy lại vào cùng tệp) → chỉ tính lần cuối', async () => {
    await chatKilledAt('b', [OPEN, call(900, 90), OPEN, call(100, 7)]);
    recover(ch.services, 'exec-moi');
    expect(brief()[1]).toEqual({ i: 100, o: 7, error: 'aborted' });
  });

  it('không đọc được transcript → báo lỗi, engine vẫn khôi phục session', async () => {
    const errors: unknown[] = [];
    const { id, file } = await chatKilledAt('b', [OPEN]);
    ch.rt.onError = (e) => errors.push(e);
    fs.rmSync(file);
    fs.mkdirSync(file);
    expect(recover(ch.services, 'exec-moi').interrupted).toEqual([id]);
    expect(rows()).toHaveLength(1);
    expect(errors).toHaveLength(1);
  });
});
