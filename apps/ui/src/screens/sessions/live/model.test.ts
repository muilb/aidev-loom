// T-03-30: dòng "đang làm gì" (F03 R4b, F04 R5b) suy từ state session, dải bước và transcript.
import type { SessionDetail, StepView, TranscriptEntry } from '@aidev/contracts';
import { describe, expect, it } from 'vitest';
import { fakeSession } from '../fake/sessions.ts';
import { fakeStep } from '../fake/steps.ts';
import { fakeId } from '../fake/transcript.ts';
import { liveOf, ulidTime, type LiveInput } from './model.ts';

const RUN = fakeId(7, '01R');
const AT = ulidTime(RUN);
const AGENT = { provider: 'codex', model: 'gpt' };
const entries = (...items: TranscriptEntry['item'][]): TranscriptEntry[] => items.map((item, i) => ({ id: `e${i}`, stepRunId: RUN, turn: 1, ts: AT + (i + 1) * 1000, item }));
const TURN = { type: 'turn', agent: AGENT } as const;
const call = (id: string, name = 'Bash') => ({ type: 'tool_call', id, name, input: { command: `lệnh ${id}` } }) as const;
const result = (id: string) => ({ type: 'tool_result', id, ok: true, summary: '' }) as const;
const DONE = { type: 'done', sdkSessionId: 's', finalText: '' } as const;
const error = (code: 'transient' | 'auth') => ({ type: 'error', code, message: '', retryable: code === 'transient' }) as const;

const chat = (patch: Partial<SessionDetail> = {}) => fakeSession({ chat: true, updatedAt: AT, ...patch });
const flow = (patch: Partial<SessionDetail> = {}) => fakeSession({ updatedAt: AT, currentStepId: 'code', ...patch });
const steps = (patch: Partial<StepView> = {}): StepView[] => [fakeStep('plan', { run: 1, state: 'passed', attempts: 1 }), fakeStep('code', { run: 7, state: 'running', attempts: 1, ...patch }), fakeStep('pr', { uses: 'git.pr' })];
const kind = (i: Partial<LiveInput> & Pick<LiveInput, 'session'>) => liveOf({ entries: [], ...i })?.kind ?? null;

describe('liveOf: chat', () => {
  it('lượt đang chạy: chưa có mục → chuẩn bị; có mục → suy nghĩ, tính từ mục cuối; tool chưa có kết quả → chạy công cụ', () => {
    expect(kind({ session: chat() })).toBe('preparing');
    expect(liveOf({ session: chat(), entries: entries(TURN, { type: 'text', text: 'a' }) })).toMatchObject({ kind: 'thinking', agent: AGENT, since: AT + 2000, waiting: false });
    expect(liveOf({ session: chat(), entries: entries(TURN, call('1')) })).toMatchObject({ kind: 'tool', since: AT + 2000, tool: { name: 'Bash', target: 'lệnh 1' } });
    expect(kind({ session: chat(), entries: entries(TURN, call('1'), result('1')) })).toBe('thinking');
  });

  it('tool song song: báo cái chạy lâu nhất còn chưa xong; tool dở của lượt trước không tính', () => {
    expect(liveOf({ session: chat(), entries: entries(TURN, call('1'), call('2'), call('3'), result('1')) })?.tool?.target).toBe('lệnh 2');
    expect(kind({ session: chat(), entries: entries(TURN, call('1'), TURN) })).toBe('thinking');
  });

  it('trang đang có không còn dòng mở lượt (lượt rất dài) → lấy agent của session', () => {
    expect(liveOf({ session: chat(), entries: entries(result('x')) })).toMatchObject({ kind: 'thinking', agent: { provider: 'claude' } });
  });

  it('lượt xong, lỗi không thử lại, chat rảnh, dừng, lỗi → không có dòng; lỗi tạm thời → đang chờ chạy lại', () => {
    expect(kind({ session: chat(), entries: entries(TURN, DONE) })).toBeNull();
    expect(kind({ session: chat(), entries: entries(TURN, error('auth')) })).toBeNull();
    expect(kind({ session: chat(), entries: entries(TURN, error('transient')) })).toBe('retrying');
    for (const patch of [{ state: 'waiting', waitingFor: 'input' }, { state: 'paused' }, { state: 'failed' }, { state: 'cancelled' }] as const) {
      expect(kind({ session: chat(patch), entries: entries(TURN) })).toBeNull();
    }
  });

  it('tin vừa gửi: đang gửi → chuẩn bị tới khi lượt mở; chờ hạn mức / chờ chỗ chạy là "đang chờ", không phải đang làm', () => {
    const idle = chat({ state: 'waiting', waitingFor: 'input' });
    expect(liveOf({ session: idle, entries: [], outgoing: { sentAt: 5, sending: true, shown: true } })).toMatchObject({ kind: 'sending', since: 5 });
    // Bị dừng trước khi lượt mở: chat đã rảnh, tin không bao giờ vào transcript → không được báo đang chuẩn bị mãi.
    expect(kind({ session: idle, outgoing: { sentAt: 5, sending: false, shown: true } })).toBeNull();
    expect(kind({ session: chat(), entries: entries(TURN, DONE), outgoing: { sentAt: 5, sending: false, shown: true } })).toBe('preparing');
    expect(kind({ session: chat({ state: 'queued' }) })).toBe('preparing');
    const slots = { kind: 'slots', running: 2, max: 2 } as const;
    expect(liveOf({ session: chat({ state: 'queued', queueReason: slots }), entries: [] })).toMatchObject({ kind: 'queued', waiting: true, reason: slots });
    const limited = { kind: 'rate_limited', provider: 'claude', retryAt: AT + 60_000 } as const;
    expect(liveOf({ session: chat({ queueReason: limited }), entries: entries(TURN) })).toMatchObject({ kind: 'queued', waiting: true, reason: limited });
  });
});

describe('liveOf: session có workflow', () => {
  it('trước bước đầu → chuẩn bị thư mục làm việc; giữa hai bước → đang chuyển bước', () => {
    expect(kind({ session: flow(), steps: steps().map((s) => fakeStep(s.stepId)) })).toBe('starting');
    expect(kind({ session: flow(), steps: steps({ state: 'passed' }) })).toBe('between');
  });

  it('bước agent: chỉ dùng mục của step run đang chạy; giờ tính từ lúc bước bắt đầu', () => {
    expect(liveOf({ session: flow(), steps: steps(), entries: [] })).toMatchObject({ kind: 'preparing', stepId: 'code', since: AT });
    expect(liveOf({ session: flow(), steps: steps(), entries: entries(TURN) })).toMatchObject({ kind: 'thinking', stepId: 'code' });
    const old = entries(TURN, call('1')).map((e) => ({ ...e, stepRunId: fakeId(1, '01R') }));
    expect(kind({ session: flow(), steps: steps(), entries: old })).toBe('preparing');
    // Lượt xong mà bước chưa đóng (đang kiểm cấu hình git…): vẫn là bước đang chạy.
    expect(kind({ session: flow(), steps: steps(), entries: entries(TURN, DONE) })).toBe('step');
  });

  it('bước không phải agent, tab khác, lọc bước khác (`entries: null`) → tên bước và thời gian của bước', () => {
    expect(liveOf({ session: flow(), steps: steps({ uses: 'check' }), entries: [] })).toMatchObject({ kind: 'step', uses: 'check', since: AT });
    expect(liveOf({ session: flow(), steps: steps(), entries: null })).toMatchObject({ kind: 'step', uses: 'agent', stepId: 'code' });
    expect(liveOf({ session: flow(), entries: null })).toMatchObject({ kind: 'step', stepId: 'code', since: null });
  });

  it('chờ người, chờ session con, xếp hàng → `waiting`, không phải đang làm', () => {
    expect(liveOf({ session: flow({ state: 'waiting', waitingFor: 'approval' }), entries: null })).toMatchObject({ kind: 'human', waiting: true, stepId: 'code' });
    expect(liveOf({ session: flow({ state: 'waiting', waitingFor: 'children' }), entries: null })).toMatchObject({ kind: 'children', waiting: true });
    expect(liveOf({ session: flow({ state: 'queued' }), entries: null })).toMatchObject({ kind: 'queued', waiting: true });
    const lock = { kind: 'exclusive_check', check: 'unit', sessionSeq: 3 } as const;
    expect(liveOf({ session: flow({ queueReason: lock }), steps: steps({ uses: 'check' }), entries: null })).toMatchObject({ kind: 'queued', waiting: true, stepId: 'code', reason: lock });
    for (const state of ['paused', 'succeeded', 'failed', 'cancelled'] as const) expect(kind({ session: flow({ state }), steps: steps() })).toBeNull();
  });
});

describe('liveOf: engine bị ngắt (F16 R29, T-04-35)', () => {
  it('AC-03-24: còn việc dở → engine_down, đang chờ, không đồng hồ, không agent / tool; không có việc dở → vẫn không có dòng', () => {
    const running = liveOf({ session: chat({ state: 'running' }), entries: entries(TURN, call('a')), engineDown: true });
    expect(running).toMatchObject({ kind: 'engine_down', waiting: true, since: null, agent: null, tool: null });
    const step = liveOf({ session: flow({ state: 'running' }), steps: steps(), entries: null, engineDown: true });
    expect(step).toMatchObject({ kind: 'engine_down', stepId: 'code' });
    expect(kind({ session: flow({ state: 'queued', queueReason: { kind: 'slots', running: 2, max: 2 } }), engineDown: true })).toBe('engine_down');
    expect(kind({ session: chat({ state: 'running' }), entries: entries(TURN, DONE), engineDown: true })).toBeNull();
    expect(kind({ session: chat({ state: 'succeeded' }), engineDown: true })).toBeNull();
    expect(kind({ session: chat({ state: 'running' }), entries: entries(TURN), engineDown: false })).toBe('thinking');
  });
});
