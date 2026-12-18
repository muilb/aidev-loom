// T-14-03: decision-jev mức sản phẩm — model ghim (R1, R3, R21), thử lại trong provider (E4, R8), lỗi gọn có
// `request-id` (R8, ADR-010), `status()` bốn trạng thái (R2). Chỉ phát lại fixture; không gọi mạng.
import { describe, expect, it } from 'vitest';
import { DEFAULT_DECISIONS_APP_SETTINGS } from '@aidev/contracts';
import type { DecisionRequest } from '@aidev/contracts';
import { errorRequestId, STATE_MARKER } from '@aidev/decision-testkit';
import { AIMLAPI, createJevProvider, LATEST_ALIAS, MAX_ERROR_MESSAGE, modelProblem, PINNED_MODEL, TYPESAFE } from '../src/index.ts';
import type { JevOptions } from '../src/index.ts';
import { FAKE_KEY, fixture, replayFetch } from './replay.ts';
import type { Reply, SentRequest } from './replay.ts';

const sig = (): AbortSignal => new AbortController().signal;
const reply = (name: string, headers: Record<string, string> = {}): Reply => {
  const r = fixture(name).response;
  return { status: r.status, headers: { ...r.headers, ...headers }, body: r.body };
};
const PINNED_REQ = fixture('typesafe-pinned-model-200').request.body as DecisionRequest;

async function failure(p: Promise<unknown>): Promise<Error & { code?: string; status?: number }> {
  try {
    await p;
  } catch (e) {
    return e as Error & { code?: string };
  }
  throw new Error('mong đợi lỗi');
}

function jev(replies: (Reply | 'hang')[], extra: Partial<JevOptions> = {}): { p: ReturnType<typeof createJevProvider>; sent: SentRequest[]; waits: number[] } {
  const sent: SentRequest[] = [];
  const waits: number[] = [];
  const p = createJevProvider({
    env: { TYPESAFE_API_KEY: FAKE_KEY },
    fetch: replayFetch(replies, sent),
    backoffBaseMs: 1,
    sleep: async (ms) => void waits.push(ms),
    ...extra,
  });
  return { p, sent, waits };
}

describe('T-14-03 model ghim (R1, R3, R21)', () => {
  it('AC-14-20 hằng số jev-1.14.0 = bản ghim profile typesafe = mặc định của cài đặt', () => {
    expect(PINNED_MODEL).toBe('jev-1.14.0');
    expect(TYPESAFE.pinnedModel).toBe(PINNED_MODEL);
    expect(DEFAULT_DECISIONS_APP_SETTINGS.model).toBe(PINNED_MODEL);
    expect(LATEST_ALIAS).toBe('jev-latest');
  });
  it('AC-14-20 fixture typesafe-pinned-model-200 → request gửi jev-1.14.0, response.model là bản thực tế', async () => {
    const { p, sent } = jev([reply('typesafe-pinned-model-200')]);
    const res = await p.ask(PINNED_REQ, sig());
    expect(JSON.parse(sent[0]?.body ?? '{}').model).toBe('jev-1.14.0');
    expect(res.model).toBe('jev-1.14.0');
  });
  it('AC-14-20 model jev-1.14 (rút gọn) → lỗi cấu hình invalid, không gửi request', async () => {
    const { p, sent } = jev([reply('typesafe-pinned-model-200')]);
    const e = await failure(p.ask({ ...PINNED_REQ, model: 'jev-1.14' }, sig()));
    expect(e.code).toBe('invalid');
    expect(e.message).toMatch(/Cấu hình Jev sai/);
    expect(sent).toHaveLength(0);
  });
  it('R21 jev-latest chỉ hợp lệ ở bản playground (allowLatest) — bản thường: invalid, không gửi request', async () => {
    const normal = jev([reply('typesafe-pinned-model-200')]);
    expect((await failure(normal.p.ask({ ...PINNED_REQ, model: LATEST_ALIAS }, sig()))).code).toBe('invalid');
    expect(normal.sent).toHaveLength(0);
    const playground = jev([reply('typesafe-pinned-model-200')], { allowLatest: true });
    await playground.p.ask({ ...PINNED_REQ, model: LATEST_ALIAS }, sig());
    expect(JSON.parse(playground.sent[0]?.body ?? '{}').model).toBe(LATEST_ALIAS);
  });
  it('R3 quy tắc ghim theo profile (dùng chung PINNED_MODEL_PATTERNS của contracts)', () => {
    expect(modelProblem(TYPESAFE, 'jev-1.14.0')).toBeUndefined();
    expect(modelProblem(TYPESAFE, 'jev-1.14')).toBeDefined();
    expect(modelProblem(TYPESAFE, 'jev-preview', true)).toBeDefined();
    expect(modelProblem(AIMLAPI, 'typesafe/jev-1.14')).toBeUndefined();
    expect(modelProblem(AIMLAPI, 'typesafe/jev')).toBeDefined();
    expect(modelProblem(AIMLAPI, 'typesafe/jev', true)).toBeUndefined();
  });
});

describe('T-14-03 thử lại trong provider (E4, R8)', () => {
  it('AC-14-05 429 hai lần rồi 200 → thành công, 3 lần gọi, chờ theo Retry-After của fixture', async () => {
    const { p, sent, waits } = jev([reply('synthetic-429'), reply('synthetic-429'), reply('typesafe-pinned-model-200')]);
    await p.ask(PINNED_REQ, sig());
    expect(sent).toHaveLength(3);
    expect(waits).toEqual([1000, 1000]);
  });
  it('không có Retry-After → backoff mũ (lần 2 chờ lâu hơn lần 1)', async () => {
    const { p, sent, waits } = jev([reply('synthetic-503'), reply('synthetic-503'), reply('typesafe-pinned-model-200')], { backoffBaseMs: 100 });
    await p.ask(PINNED_REQ, sig());
    expect(sent).toHaveLength(3);
    expect(waits).toHaveLength(2);
    expect(waits[1]).toBeGreaterThan(waits[0] ?? Infinity);
  });
  it('AC-14-21 502 / 503 (fixture) được thử lại tối đa 2 lần → transient / overloaded sau 3 lần gọi', async () => {
    for (const [name, code] of [['synthetic-502', 'transient'], ['synthetic-503', 'overloaded']] as const) {
      const { p, sent } = jev([reply(name)]);
      const e = await failure(p.ask(PINNED_REQ, sig()));
      expect(e.code).toBe(code);
      expect(sent).toHaveLength(3);
    }
  });
  it('AC-14-21 415 (fixture) → invalid, không thử lại', async () => {
    const { p, sent } = jev([reply('typesafe-415')]);
    const e = await failure(p.ask(PINNED_REQ, sig()));
    expect([e.code, e.status]).toEqual(['invalid', 415]);
    expect(sent).toHaveLength(1);
  });
  it('lỗi mạng = transient: được thử lại, hết lượt → transient đã che khoá', async () => {
    let n = 0;
    const flaky = async (...a: Parameters<ReturnType<typeof replayFetch>>) => {
      n++;
      if (n <= 2) throw new TypeError(`fetch failed ECONNRESET Bearer ${FAKE_KEY}`);
      return replayFetch([reply('typesafe-pinned-model-200')])(...a);
    };
    const ok = createJevProvider({ env: { TYPESAFE_API_KEY: FAKE_KEY }, fetch: flaky, sleep: async () => undefined });
    await ok.ask(PINNED_REQ, sig());
    expect(n).toBe(3);
    let m = 0;
    const down = createJevProvider({
      env: { TYPESAFE_API_KEY: FAKE_KEY },
      fetch: async () => Promise.reject(new TypeError(`connect ECONNREFUSED ${FAKE_KEY} ${(m++, 'x')}`)),
      sleep: async () => undefined,
    });
    const e = await failure(down.ask(PINNED_REQ, sig()));
    expect(e.code).toBe('transient');
    expect(m).toBe(3);
    expect(e.message).not.toContain(FAKE_KEY);
  });
  it('Retry-After quá hạn tổng 15 s → dừng ngay, không chờ; Retry-After kịp → chờ đúng số giây', async () => {
    const late = jev([reply('synthetic-429', { 'retry-after': '20' }), reply('typesafe-pinned-model-200')]);
    expect((await failure(late.p.ask(PINNED_REQ, sig()))).code).toBe('rate_limited');
    expect([late.sent.length, late.waits.length]).toEqual([1, 0]);
    const soon = jev([reply('synthetic-429', { 'retry-after': '2' }), reply('typesafe-pinned-model-200')]);
    await soon.p.ask(PINNED_REQ, sig());
    expect(soon.waits).toEqual([2000]);
  });
});

describe('T-14-03 lỗi gọn (R8, ADR-010)', () => {
  it('AC-14-21 lỗi giữ status, mã, request-id của lần gọi cuối', async () => {
    const { p } = jev([reply('synthetic-503', { 'x-typesafe-request-id': 'req_a' }), reply('synthetic-503', { 'x-typesafe-request-id': 'req_b' }), reply('synthetic-529')]);
    const e = await failure(p.ask(PINNED_REQ, sig()));
    expect([e.code, e.status]).toEqual(['overloaded', 529]);
    expect(errorRequestId(e)).toBeUndefined(); // synthetic-529 không có request-id: không lấy nhầm của lần trước
    const one = jev([reply('typesafe-422-missing-questions')]);
    const e422 = await failure(one.p.ask(PINNED_REQ, sig()));
    expect(errorRequestId(e422)).toBe(fixture('typesafe-422-missing-questions').response.headers['x-typesafe-request-id']);
    expect(e422.message).not.toContain(STATE_MARKER);
  });
  it('timeout sau một lần 429 vẫn giữ request-id đã biết', async () => {
    const { p } = jev([reply('synthetic-429', { 'x-typesafe-request-id': 'req_429', 'retry-after': '0' }), 'hang'], { timeoutMs: 100 });
    const e = await failure(p.ask(PINNED_REQ, sig()));
    expect(e.code).toBe('timeout');
    expect(errorRequestId(e)).toBe('req_429');
  });
  it('message ≤ 200 ký tự, che khoá TRƯỚC khi cắt (khoá nằm vắt qua ký tự 200 không lọt nửa nào)', async () => {
    const message = `${'y'.repeat(170)}${FAKE_KEY}${'z'.repeat(500)}`;
    const { p } = jev([{ status: 400, headers: {}, body: { detail: { error_type: 'api_usage_error', message } } }]);
    const e = await failure(p.ask(PINNED_REQ, sig()));
    expect(e.message.length).toBeLessThanOrEqual(MAX_ERROR_MESSAGE);
    expect(e.message).not.toContain(FAKE_KEY.slice(0, 12));
  });
});

describe('T-14-03 status() bốn trạng thái (R2)', () => {
  it('AC-14-04 ok / chưa có khoá / khoá sai (401, 403) / không kết nối (5xx, lỗi mạng)', async () => {
    const st = async (r: Reply | Error, env: Record<string, string> = { TYPESAFE_API_KEY: FAKE_KEY }) =>
      createJevProvider({ env, fetch: r instanceof Error ? async () => Promise.reject(r) : replayFetch([r]) }).status();
    expect((await st(reply('typesafe-models-200'))).state).toBe('ok');
    expect(await st(reply('typesafe-models-200'), {})).toMatchObject({ state: 'missing', detail: expect.stringContaining('TYPESAFE_API_KEY') });
    expect(await st(reply('typesafe-models-401'))).toMatchObject({ state: 'invalid', detail: expect.stringMatching(/Khoá sai.*401/) });
    expect((await st(reply('typesafe-models-noauth'))).state).toBe('invalid');
    expect(await st({ status: 502, headers: {}, body: 'Bad Gateway' })).toMatchObject({ state: 'unknown', detail: expect.stringMatching(/Không kết nối/) });
    const down = await st(new TypeError(`fetch failed ${FAKE_KEY}`));
    expect(down).toMatchObject({ state: 'unknown', detail: expect.stringMatching(/Không kết nối/) });
    expect(down.detail).not.toContain(FAKE_KEY);
  });
});
