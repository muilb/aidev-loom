import { describe, expect, it } from 'vitest';
import type { DecisionError, DecisionRequest } from '@aidev/contracts';
import { CONTRACT_REQUEST } from '@aidev/decision-testkit';
import { AIMLAPI, codeForStatus, createJevProvider, mapHttpError, MAX_STATE_CHARS, PACKAGE_NAME, parseResponse, redact, TYPESAFE } from '../src/index.ts';
import { FAKE_KEY, fixture, listFixtures, replayFetch } from './replay.ts';
import type { SentRequest } from './replay.ts';

const sig = (): AbortSignal => new AbortController().signal;

describe('@aidev/decision-jev', () => {
  it('exposes its package name', () => {
    expect(PACKAGE_NAME).toBe('@aidev/decision-jev');
  });
});

describe('fixture S10 (an toàn)', () => {
  it('không fixture nào chứa khoá thật hay header Authorization chưa che', () => {
    for (const name of listFixtures()) {
      const f = fixture(name);
      const auth = f.request.headers['authorization'];
      if (auth) expect(auth).toBe('Bearer <redacted>');
      if (process.env['TYPESAFE_API_KEY']) expect(JSON.stringify(f)).not.toContain(process.env['TYPESAFE_API_KEY']);
    }
  });
  it('request chuẩn của testkit trùng request đã ghi (phát lại hợp lệ)', () => {
    const f = fixture('typesafe-mixed-200');
    expect(f.request.body).toEqual(CONTRACT_REQUEST);
  });
});

describe('wire typesafe (fixture thật)', () => {
  const asReq = (name: string): DecisionRequest => fixture(name).request.body as DecisionRequest;
  it('noul → {p}, model thực tế khác alias, usage có output token', () => {
    const f = fixture('typesafe-noul-200');
    const res = parseResponse(asReq('typesafe-noul-200'), f.response.body, 5);
    expect(res.model).toBe('jev-1.14.0');
    expect(res.answers['is_urgent']).toEqual({ type: 'noul', p: 0.9 });
    expect(res.usage.outputTokens).toBeGreaterThan(0);
  });
  it('mixed: choice + score (bỏ legend, probabilities theo chỉ số mức)', () => {
    const res = parseResponse(asReq('typesafe-mixed-200'), fixture('typesafe-mixed-200').response.body, 5);
    expect(res.answers['department']).toMatchObject({ type: 'choice', choice: 'billing' });
    const score = res.answers['frustration'];
    expect(score?.type === 'score' && Object.keys(score.probabilities)).toEqual(['0', '1', '2']);
    expect(score && 'legend' in score).toBe(false);
  });
  it('state dạng mảng, choice 1 phương án, model ghim jev-1.14.0', () => {
    expect(parseResponse(asReq('typesafe-array-state-200'), fixture('typesafe-array-state-200').response.body, 1).answers['resolved']?.type).toBe('noul');
    expect(parseResponse(asReq('typesafe-choice-1-option-200'), fixture('typesafe-choice-1-option-200').response.body, 1).answers['dept']).toMatchObject({ choice: 'billing' });
    expect(parseResponse(asReq('typesafe-pinned-model-200'), fixture('typesafe-pinned-model-200').response.body, 1).model).toBe('jev-1.14.0');
  });
  it('INV-15: thiếu answer / sai loại / score ngoài thang → internal', () => {
    const req = asReq('typesafe-mixed-200');
    const body = structuredClone(fixture('typesafe-mixed-200').response.body) as { answers: Record<string, Record<string, unknown>> };
    const broken = (mut: (b: typeof body) => void): unknown => {
      const b = structuredClone(body);
      mut(b);
      try {
        parseResponse(req, b, 1);
      } catch (e) {
        return e;
      }
      return undefined;
    };
    expect((broken((b) => delete b.answers['is_urgent']) as DecisionError).code).toBe('internal');
    expect((broken((b) => ((b.answers['is_urgent'] as Record<string, unknown>)['type'] = 'choice')) as DecisionError).code).toBe('internal');
    expect((broken((b) => ((b.answers['frustration'] as Record<string, unknown>)['score'] = 7)) as DecisionError).code).toBe('internal');
  });
});

describe('map lỗi từ fixture thật', () => {
  const cases: [string, string][] = [
    ['typesafe-systemone-401', 'auth'],
    ['typesafe-models-401', 'auth'],
    ['typesafe-models-noauth', 'auth'],
    ['typesafe-bad-model', 'invalid'],
    ['typesafe-422-missing-questions', 'invalid'],
    ['typesafe-422-256-options', 'invalid'],
    ['typesafe-422-score-11-levels', 'invalid'],
    ['typesafe-413-body-too-large', 'too_large'],
    ['typesafe-400-max-tokens', 'too_large'],
    ['typesafe-415', 'invalid'],
    ['synthetic-502', 'transient'],
    ['synthetic-503', 'overloaded'],
    ['typesafe-state-400k-chars', 'too_large'],
  ];
  for (const [name, code] of cases) {
    it(`AC-14-21 ${name} → ${code}`, () => {
      const f = fixture(name);
      expect(mapHttpError(f.response.status, f.response.body).code).toBe(code);
    });
  }
  it('422 không chép lại `input` (state có thể chứa code) vào message', () => {
    const f = fixture('typesafe-422-missing-questions');
    const msg = mapHttpError(f.response.status, f.response.body).message;
    expect(msg).toContain('body.questions');
    expect(msg).not.toContain('Ticket #4411');
  });
  it('mã khác: 503 → overloaded, 502 → transient, 418 → internal', () => {
    expect(codeForStatus(503, '', '')).toBe('overloaded');
    expect(codeForStatus(502, '', '')).toBe('transient');
    expect(codeForStatus(418, '', '')).toBe('internal');
  });
  it('che khoá và Bearer trong message', () => {
    expect(redact(`x ${FAKE_KEY} Bearer abc.def`, FAKE_KEY)).toBe('x <redacted> Bearer <redacted>');
    expect(redact('a'.repeat(500)).length).toBeLessThanOrEqual(200);
  });
});

describe('client', () => {
  it('status(): GET /v1/models — 200 ok, 401 invalid, mạng lỗi unknown, thiếu khoá missing', async () => {
    const ok = fixture('typesafe-models-200').response;
    const bad = fixture('typesafe-models-401').response;
    const sent: SentRequest[] = [];
    const p = createJevProvider({ env: { TYPESAFE_API_KEY: FAKE_KEY }, fetch: replayFetch([ok, bad], sent) });
    expect((await p.status()).state).toBe('ok');
    expect((await p.status()).state).toBe('invalid');
    expect(sent[0]?.url).toBe(TYPESAFE.modelsUrl);
    expect(sent[0]?.method).toBe('GET');
    const down = createJevProvider({ env: { TYPESAFE_API_KEY: FAKE_KEY }, fetch: async () => Promise.reject(new Error(`ECONNRESET ${FAKE_KEY}`)) });
    const st = await down.status();
    expect(st.state).toBe('unknown');
    expect(st.detail).not.toContain(FAKE_KEY);
    expect((await createJevProvider({ env: {} }).status()).state).toBe('missing');
  });
  it('gửi đúng URL, header Bearer, body {model,state,questions}', async () => {
    const sent: SentRequest[] = [];
    const f = fixture('typesafe-mixed-200');
    const p = createJevProvider({ env: { TYPESAFE_API_KEY: FAKE_KEY }, allowLatest: true, fetch: replayFetch([f.response], sent) });
    await p.ask(CONTRACT_REQUEST, sig());
    expect(sent[0]?.url).toBe('https://api.typesafe.ai/v1/systemone');
    expect(sent[0]?.headers['authorization']).toBe(`Bearer ${FAKE_KEY}`);
    expect(JSON.parse(sent[0]?.body ?? '{}')).toEqual(f.request.body);
  });
  it('state > 400 000 ký tự → too_large, không gọi mạng', async () => {
    const sent: SentRequest[] = [];
    const p = createJevProvider({ env: { TYPESAFE_API_KEY: FAKE_KEY }, allowLatest: true, fetch: replayFetch([], sent) });
    await expect(p.ask({ ...CONTRACT_REQUEST, state: 'x'.repeat(MAX_STATE_CHARS + 1) }, sig())).rejects.toMatchObject({ code: 'too_large' });
    expect(sent).toHaveLength(0);
  });
  it('profile aimlapi: URL /v1/decisions, biến khoá cấu hình được, chưa xác nhận bằng fixture thật', async () => {
    const sent: SentRequest[] = [];
    const p = createJevProvider({ profile: 'aimlapi', envKey: 'MY_AIML_KEY', env: { MY_AIML_KEY: FAKE_KEY }, fetch: replayFetch([fixture('typesafe-noul-200').response], sent) });
    await p.ask({ model: AIMLAPI.pinnedModel, state: 'x', questions: { is_urgent: { type: 'noul', instructions: 'Is this urgent?' } } }, sig());
    expect(sent[0]?.url).toBe('https://api.aimlapi.com/v1/decisions');
    expect(p.manifest.auth.envKeys).toEqual(['MY_AIML_KEY']);
    expect(AIMLAPI.verified).toBe(false);
  });
});

// Gọi Jev thật — chỉ khi AIDEV_REAL=1 (tốn token, cần TYPESAFE_API_KEY).
describe.skipIf(process.env['AIDEV_REAL'] !== '1')('real (AIDEV_REAL=1)', () => {
  it('status ok + một câu hỏi noul', async () => {
    const p = createJevProvider();
    expect((await p.status()).state).toBe('ok');
    const res = await p.ask({ model: TYPESAFE.pinnedModel, state: 'Refund please, charged twice.', questions: { q: { type: 'noul', instructions: 'Does the customer ask for a refund?' } } }, sig());
    expect(res.model).toBe('jev-1.14.0');
    expect(res.answers['q']?.type).toBe('noul');
  });
});
