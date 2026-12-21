// T-14-05: điều phối với port giả — thứ tự kiểm, khe memo / file state / ngân sách, bản ghi giao cho `DecisionLedger`, câu trả
// lời hỏng, huỷ. Kịch bản trên lõi thật + `decision-fake` ở `packages/engine-host/test/decisions-gateway.test.ts`.
import {
  type Answer, DecisionError, type DecisionAsk, type DecisionProvider, type DecisionRecord, DecisionRecordSchema, type DecisionRequest,
} from '@aidev/contracts';
import { describe, expect, it, vi } from 'vitest';
import { createDecisionGateway, type DecisionMemoKey, type DecisionPorts, sha256Hex } from '../src/index.ts';

const AT = { sessionId: '01JFSESS000000000000000001', stepRunId: '01JFSTEP000000000000000001', projectId: '01JFPR0J000000000000000001' };
const ASK: DecisionAsk = {
  point: 'step:triage', state: [{ title: 'Task', text: 'sửa lỗi' }], rule: { threshold: 0.8, labels: ['a', 'b', 'other'] }, onUncertain: 'human',
  question: { type: 'choice', instructions: 'Which?', criteria: { a: null, b: null } },
};
const good: Answer = { type: 'choice', choice: 'a', probabilities: { a: 0.9, b: 0.1, other: 0 }, confidence: 0.9 };

function setup(over: Partial<DecisionPorts> = {}, reply: (r: DecisionRequest) => unknown = () => good, at: typeof AT | (Omit<typeof AT, 'projectId'> & { projectId: null }) = AT) {
  const log: string[] = [];
  const records: DecisionRecord[] = [];
  const requests: DecisionRequest[] = [];
  let t = 1000;
  const provider: DecisionProvider = {
    manifest: { id: 'p' } as DecisionProvider['manifest'], status: () => Promise.resolve({ state: 'ok' }),
    ask: async (r) => {
      log.push('ask');
      requests.push(r);
      t += 400;
      const a = (await reply(r)) as Answer;
      return { model: 'jev-1.14.0', answers: { [Object.keys(r.questions)[0] ?? '']: a }, usage: { inputTokens: 300, outputTokens: 61 }, latencyMs: 1 };
    },
  };
  const ports: DecisionPorts = {
    now: () => t,
    providers: { get: (id) => (id === 'p' ? provider : undefined) },
    settings: () => (log.push('settings'), { project: { mode: 'on', shadow: false }, provider: 'p', profile: 'typesafe', model: 'jev-1.14.0', maxStateChars: 60_000 }),
    teamDenied: () => (log.push('team'), false),
    memo: () => (log.push('memo'), null),
    saveState: (x) => (log.push('saveState'), `sessions/${x.sessionId}/decisions/${x.decisionId}.json`),
    ...over,
    ledger: {
      stage: (r) => (log.push('stage'), void records.push(DecisionRecordSchema.parse(r))),
      reserve: () => (log.push('reserve'), 'ok'),
      ...over.ledger,
    },
  };
  return { gw: createDecisionGateway(ports, at), log, records, requests };
}

describe('service-decisions — thứ tự và khe port (T-14-05)', () => {
  it('đủ port: bật → nhóm → memo → reserve → file state → provider → bản ghi', async () => {
    const s = setup();
    const out = await s.gw.ask(ASK);
    expect(s.log).toEqual(['settings', 'team', 'memo', 'reserve', 'saveState', 'ask', 'stage']);
    const id = s.records[0]?.id;
    expect(out).toEqual({ kind: 'decided', label: 'a', source: 'jev', decisionId: id, answer: good });
    expect(s.records).toEqual([{
      id, sessionId: AT.sessionId, stepRunId: AT.stepRunId, point: 'step:triage', questionKey: 'triage', questionHash: expect.any(String) as string,
      question: s.requests[0]?.questions['triage'], stateHash: sha256Hex(s.requests[0]?.state as string), statePath: `sessions/${AT.sessionId}/decisions/${id}.json`,
      truncated: false, provider: 'p', profile: 'typesafe', model: 'jev-1.14.0', optionSeed: expect.any(Number) as number, answer: good, label: 'a',
      probability: 0.9, confidence: 0.9, threshold: 0.8, source: 'jev', cause: null, error: null, latencyMs: 400,
      usage: { inputTokens: 300, outputTokens: 61 }, subject: null, createdAt: 1400,
    }]);
  });

  it('chỉ port bắt buộc (chưa có reserve, memo, file state): vẫn hỏi như còn ngân sách', async () => {
    const s = setup({ memo: undefined, saveState: undefined, ledger: { reserve: undefined } } as never);
    expect(await s.gw.ask(ASK)).toMatchObject({ kind: 'decided', label: 'a' });
    expect(s.records[0]?.statePath).toBeNull();
  });

  it.each<[string, Partial<DecisionPorts>, string[], string]>([
    ['project tắt', { settings: () => ({ project: { mode: 'off', shadow: false }, provider: 'p', profile: null, model: 'm', maxStateChars: 1000 }) }, ['stage'], 'disabled'],
    ['nhóm cấm', { teamDenied: () => true }, ['settings', 'stage'], 'disabled'],
  ])('INV-17: %s → dừng trước khi dựng state', async (_n, over, log, cause) => {
    const s = setup(over);
    const text = vi.fn(() => 'code của project');
    const out = await s.gw.ask({ ...ASK, state: [{ title: 'Task', get text() { return text(); } }] });
    expect(out).toMatchObject({ kind: 'escalate_human', cause });
    expect(text).not.toHaveBeenCalled();
    expect(s.log).toEqual(log);
    expect(s.records).toMatchObject([{ cause, source: 'default', stateHash: sha256Hex(''), provider: null, usage: null }]);
  });

  it('INV-17: session không có project → tắt, không đọc cài đặt', async () => {
    const s = setup({}, () => good, { ...AT, projectId: null });
    expect(await s.gw.ask(ASK)).toMatchObject({ kind: 'escalate_human', cause: 'disabled' });
    expect(s.log).toEqual(['stage']);
  });

  it('memo trúng: không reserve, không gọi provider, không cộng usage; ngưỡng áp lại', async () => {
    const keys: DecisionMemoKey[] = [];
    const s = setup({ memo: (k) => (keys.push(k), { answer: good, model: 'jev-1.14.0' }) });
    expect(await s.gw.ask(ASK)).toMatchObject({ kind: 'decided', label: 'a', source: 'memo' });
    expect(s.log).toEqual(['settings', 'team', 'stage']);
    expect(s.records).toMatchObject([{ source: 'memo', model: 'jev-1.14.0', usage: null, latencyMs: null, statePath: null }]);
    expect(keys).toEqual([{
      sessionId: AT.sessionId, stepRunId: AT.stepRunId, model: 'jev-1.14.0', questionHash: s.records[0]?.questionHash, stateHash: s.records[0]?.stateHash,
    }]);
    expect(await s.gw.ask({ ...ASK, rule: { ...ASK.rule, threshold: 0.95 } })).toMatchObject({ kind: 'escalate_human', cause: 'uncertain' });
  });

  it('hết ngân sách nhưng trúng memo → dùng lại, không gọi reserve; memo trượt + exhausted → cause budget, không ghi file, không gửi', async () => {
    const reserve = vi.fn(() => 'exhausted' as const);
    const hit = setup({ memo: () => ({ answer: good, model: 'jev-1.14.0' }), ledger: { reserve } as never });
    expect(await hit.gw.ask(ASK)).toMatchObject({ kind: 'decided', label: 'a', source: 'memo' });
    expect(reserve).not.toHaveBeenCalled();
    const miss = setup({ ledger: { reserve } as never });
    expect(await miss.gw.ask(ASK)).toMatchObject({ kind: 'escalate_human', cause: 'budget' });
    expect(reserve).toHaveBeenCalledTimes(1);
    expect(miss.log).toEqual(['settings', 'team', 'memo', 'stage']);
    expect(miss.records).toMatchObject([{ cause: 'budget', source: 'default', provider: null, statePath: null }]);
  });

  it('câu hỏi cặp (A, B) và (B, A) gửi cùng nội dung', async () => {
    const s = setup({ memo: undefined } as never);
    const part = (text: string) => ({ title: 'Finding', text });
    await s.gw.ask({ ...ASK, state: [part('A'), part('B')], pair: ['1', '2'] });
    await s.gw.ask({ ...ASK, state: [part('B'), part('A')], pair: ['2', '1'] });
    expect(JSON.stringify(s.requests[0])).toBe(JSON.stringify(s.requests[1]));
  });

  it('score: ngưỡng là min_confidence, nhãn là mức', async () => {
    const s = setup({}, () => ({ type: 'score', score: 1.9, probabilities: { 0: 0, 1: 0.1, 2: 0.9 }, confidence: 0.6 }));
    const ask: DecisionAsk = { ...ASK, question: { type: 'score', instructions: 'Risk?', criteria: ['low', 'mid', 'high'] }, rule: {} };
    expect(await s.gw.ask(ask)).toMatchObject({ kind: 'decided', label: '2' });
    expect(await s.gw.ask({ ...ask, rule: { minConfidence: 0.7 } })).toMatchObject({ kind: 'escalate_human', hints: { 2: 0.9 } });
    expect(s.records.map((r) => r.threshold)).toEqual([0.5, 0.7]);
  });
});

describe('service-decisions — mọi lỗi đi on_uncertain (T-14-05)', () => {
  const boom = () => { throw new Error('đọc hỏng: code của project'); };
  it.each<[string, Partial<DecisionPorts>]>([
    ['settings', { settings: boom }], ['teamDenied', { teamDenied: () => Promise.reject(new Error('x')) }],
    ['memo', { memo: boom }], ['saveState', { saveState: boom }], ['reserve', { ledger: { reserve: boom } as never }],
    ['chưa đăng ký provider', { providers: { get: () => undefined } }],
  ])('port lỗi: %s → cause error, không gọi provider, message không chép nội dung lạ', async (_n, over) => {
    const s = setup(over);
    expect(await s.gw.ask({ ...ASK, onUncertain: { default: 'b' } })).toMatchObject({ kind: 'decided', label: 'b', source: 'default', cause: 'error' });
    expect(s.requests).toEqual([]);
    expect(s.records).toMatchObject([{ cause: 'error', error: { code: 'internal' }, source: 'default' }]);
    expect(s.records[0]?.error?.message).not.toContain('code của project');
  });

  it('lỗi provider: bản ghi có mã, status, request-id, message ≤ 200 ký tự đã che, độ trễ', async () => {
    const token = `ghp_${'a1B2'.repeat(9)}`;
    const err = Object.assign(new DecisionError('invalid', `HTTP 422 ${token} ${'x'.repeat(400)}`, 422), { requestId: 'req_1' });
    const s = setup({}, () => Promise.reject(err));
    expect(await s.gw.ask(ASK)).toMatchObject({ kind: 'escalate_human', cause: 'error' });
    const r = s.records[0];
    expect(r).toMatchObject({ cause: 'error', source: 'jev', provider: 'p', model: null, latencyMs: 400, error: { code: 'invalid', status: 422, requestId: 'req_1' } });
    expect(r?.error?.message).toHaveLength(200);
    expect(r?.error?.message).not.toContain(token);
  });

  it.each<[string, unknown]>([
    ['nhãn ngoài tập', { ...good, choice: 'c', probabilities: { c: 1 } }], ['nhãn ngoài tập, xác suất hợp lệ', { ...good, choice: 'c' }], ['xác suất cho nhãn lạ', { ...good, probabilities: { a: 0.9, c: 0.1 } }],
    ['xác suất ngoài [0, 1]', { ...good, probabilities: { a: 7 } }], ['sai loại', { type: 'noul', p: 0.99 }], ['vắng', undefined],
  ])('INV-15: câu trả lời hỏng (%s) → on_uncertain, không lưu câu trả lời', async (_n, bad) => {
    const s = setup({}, () => bad);
    const out = await s.gw.ask(ASK);
    expect(out).toMatchObject({ kind: 'escalate_human', cause: 'error' });
    expect(out).not.toHaveProperty('hints');
    expect(s.records).toMatchObject([{ answer: null, label: null, error: { code: 'internal' } }]);
  });

  it('AC-14-10, INV-15: mọi câu trả lời × on_uncertain × trúng memo → nhãn trả ra và nhãn bản ghi thuộc tập đã khai báo hoặc nhãn dự phòng', async () => {
    const choice = (c: string, p: number) => ({ type: 'choice', choice: c, probabilities: { [c]: p }, confidence: p });
    const labels = ['a', 'b', 'other', 'approve', '__proto__', 'constructor', ''];
    const replies: unknown[] = [undefined, null, {}, { type: 'noul', p: 1 }, ...labels.flatMap((l) => [choice(l, 1), choice(l, 0.3)])];
    for (const r of replies) for (const viaMemo of [false, true]) for (const onUncertain of ['human', 'fail', { default: 'b' }] as const) {
      const s = setup(viaMemo ? { memo: () => ({ answer: r as Answer, model: 'jev-1.14.0' }) } : {}, () => r);
      const out = await s.gw.ask({ ...ASK, onUncertain });
      const why = JSON.stringify({ r, viaMemo, onUncertain });
      if (out.kind === 'decided') expect(['a', 'b'], why).toContain(out.label);
      if (out.kind === 'escalate_human') expect(Object.keys(out.hints ?? {}).every((l) => ['a', 'b', 'other'].includes(l)), why).toBe(true);
      expect(['a', 'b', null], why).toContain(s.records[0]?.label);
      if (r === null || r === undefined || !['a', 'b'].includes((r as { choice?: string }).choice ?? '')) expect(out.kind === 'decided' && out.source !== 'default', why).toBe(false);
    }
  });

  it('`safe` ở step (nơi gọi sai) → failed, không tự chọn nhãn', async () => {
    const s = setup({}, () => ({ ...good, probabilities: { a: 0.5 } }));
    expect(await s.gw.ask({ ...ASK, onUncertain: 'safe' })).toMatchObject({ kind: 'failed', cause: 'uncertain' });
  });

  it('INV-15: score ngoài thang → on_uncertain', async () => {
    const s = setup({}, () => ({ type: 'score', score: 5, probabilities: {}, confidence: 1 }));
    expect(await s.gw.ask({ ...ASK, question: { type: 'score', instructions: 'Risk?', criteria: ['l', 'h'] }, rule: {} })).toMatchObject({ cause: 'error' });
  });

  it('huỷ: ném đúng lý do, không ghi bản ghi, không gửi nếu đã huỷ trước đó', async () => {
    const ac = new AbortController();
    const why = new Error('huỷ');
    const s = setup({}, () => (ac.abort(why), good));
    await expect(s.gw.ask(ASK, ac.signal)).rejects.toBe(why);
    await expect(s.gw.ask(ASK, ac.signal)).rejects.toBe(why);
    expect(s.requests).toHaveLength(1);
    expect(s.records).toEqual([]);
  });

  it('lỗi lập trình thì ném: câu hỏi sai dạng, stage ngoài step run', async () => {
    const s = setup();
    await expect(s.gw.ask({ ...ASK, question: { type: 'score', instructions: 'x', criteria: ['one'] } })).rejects.toThrow();
    expect(s.log).toEqual([]);
    const bad = setup({ ledger: { reserve: () => 'ok', stage: () => { throw new Error('ngoài step run'); } } });
    await expect(bad.gw.ask(ASK)).rejects.toThrow('ngoài step run');
  });
});

describe('recordHuman (T-14-06)', () => {
  const pending = async () => {
    const s = setup({}, () => ({ ...good, probabilities: { a: 0.5 } }));
    await s.gw.ask({ ...ASK, subject: { type: 'step', id: 'triage' } });
    return s.records[0] as DecisionRecord;
  };

  it('INV-16: một bản ghi `source: human` cho đúng câu hỏi, không chép câu trả lời / xác suất của Jev', async () => {
    const p = await pending();
    const s = setup({ escalated: (id) => (id === p.id ? p : null) });
    const id = s.gw.recordHuman(p.id, 'other');
    expect(id).not.toBe(p.id);
    expect(s.log).toEqual(['stage']);
    expect(s.records).toEqual([{
      ...p, id, label: 'other', source: 'human', cause: null, answer: null, probability: null, confidence: null, threshold: null,
      provider: null, profile: null, model: null, statePath: null, latencyMs: null, usage: null, createdAt: 1000,
    }]);
  });

  it.each<[string, Partial<DecisionRecord> | null, string, RegExp]>([
    ['không có bản ghi', null, 'a', /không phải quyết định đang chờ/], ['đã quyết, không leo thang', { cause: null, label: 'a' }, 'a', /không phải quyết định đang chờ/],
    ['đã dùng nhãn mặc định', { label: 'a' }, 'a', /không phải quyết định đang chờ/], ['step run khác', { stepRunId: AT.sessionId }, 'a', /step run khác/],
    ['session khác', { sessionId: AT.stepRunId }, 'a', /step run khác/], ['INV-15: nhãn ngoài tập', {}, 'c', /ngoài phương án/],
  ])('%s → ném, không stage', async (_n, over, label, message) => {
    const p = await pending();
    const s = setup({ escalated: () => (over ? { ...p, ...over } : null) });
    expect(() => s.gw.recordHuman(p.id, label)).toThrow(message);
    expect(s.records).toEqual([]);
  });

  it('chưa nối port đọc bản ghi → ném', () => {
    expect(() => setup().gw.recordHuman('x', 'a')).toThrow(/không phải quyết định đang chờ/);
  });
});
