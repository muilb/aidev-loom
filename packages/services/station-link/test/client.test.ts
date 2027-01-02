// T-17-14: gọi trạm qua HTTPS đã ghim chứng chỉ (F17 R2, R2b, R33; plan F17 §4).
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readStationCert, StationClient } from '../src/index.ts';
import { outgoing, outgoingJoin, outgoingNote } from '../src/outgoing.ts';
import { HELLO, fakeStation, json, testCert } from './station.ts';

const COMMENT = outgoing('card.comment', { cardId: '01J0000000000000000000000A', text: 'x' });
const ID = '01J0000000000000000000000A';
const KEY = `aidst_${'ab'.repeat(32)}`;
const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  vi.unstubAllEnvs();
  for (const c of cleanups.splice(0)) await c();
});

type Station = Awaited<ReturnType<typeof fakeStation>>;
async function station(...args: Parameters<typeof fakeStation>): Promise<Station> {
  const s = await fakeStation(...args);
  cleanups.push(s.close);
  return s;
}
function client(address: string, cert: Station['cert'], key: string | null = KEY): StationClient {
  const c = new StationClient({ address, cert, deviceKey: () => key });
  cleanups.push(() => c.close());
  return c;
}
/** Trạm trả `hello` đúng và `answer` cho mọi đường khác. */
const answering = (answer: unknown, status = 200, hello: unknown = HELLO) => (r: { path: string }, res: Parameters<typeof json>[0]) =>
  r.path === '/v1/hello' ? json(res, hello) : json(res, answer, status);
const problem = (p: Promise<unknown>) => p.then(() => 'không lỗi', (e: { problem?: unknown }) => e.problem ?? e);

describe('T-17-14 — ghim chứng chỉ', () => {
  it('AC-17-20: đọc chứng chỉ lần đầu → đúng dấu, trạm không nhận yêu cầu nào', async () => {
    const s = await station(answering([]));
    const cert = await readStationCert(s.address);
    expect(cert.fingerprint).toBe(s.cert.fingerprint);
    await expect(client(s.address, { ...s.cert, pem: cert.pem }).projects()).resolves.toEqual([]);
    expect(s.paths()).toEqual(['/v1/hello', '/v1/projects']);
  });

  it('AC-17-21: cùng địa chỉ, chứng chỉ khác → không gửi gì, kể cả khi env tắt kiểm TLS hay chứng chỉ mới do chứng chỉ cũ ký', async () => {
    vi.stubEnv('NODE_TLS_REJECT_UNAUTHORIZED', '0');
    const confirmed = testCert();
    for (const other of [testCert(), testCert(confirmed)]) {
      const s = await station(answering([]), other);
      expect(await problem(client(s.address, confirmed).projects())).toEqual({ kind: 'cert_changed' });
      expect(s.seen).toEqual([]);
    }
  });

  it('R2: đổi địa chỉ, cùng chứng chỉ → nối được, không cần xác nhận lại', async () => {
    const cert = testCert();
    for (const host of ['127.0.0.1', '127.0.0.2']) {
      const s = await station(answering([]), cert, host);
      await expect(client(s.address, cert).projects()).resolves.toEqual([]);
    }
  });

  it('không nối được → unreachable; lần sau trạm chạy lại thì dùng tiếp', async () => {
    const a = await station(answering([]));
    const c = client(a.address, a.cert);
    await c.projects();
    await a.close();
    expect(await problem(c.projects())).toEqual({ kind: 'unreachable' });
    await station(answering([]), a.cert, '127.0.0.1', a.port);
    await expect(c.projects()).resolves.toEqual([]);
  });
});

describe('T-17-14 — yêu cầu và phiên bản', () => {
  it('AC-17-30: lệch phiên bản → nói bên cần cập nhật, chỉ hỏi hello, không gửi lệnh hay khoá', async () => {
    const s = await station(answering([], 200, { ...HELLO, protocol: HELLO.protocol + 1, version: '9.0.0', truongMoi: true }));
    const c = client(s.address, s.cert);
    const failure = { kind: 'version', outdated: 'app', stationVersion: '9.0.0' };
    expect(await problem(c.command(ID, COMMENT))).toEqual(failure);
    expect(await problem(c.projects())).toEqual(failure);
    expect(s.seen.map((r) => [r.path, r.key])).toEqual([['/v1/hello', undefined], ['/v1/hello', undefined]]);
  });

  it('lệnh gửi kèm khoá và phiên bản; hello chỉ hỏi một lần; tham gia thì không gửi khoá', async () => {
    const s = await station((r, res) => answering(r.path === '/v1/join'
      ? { member: { id: ID, name: 'An' }, deviceId: ID, deviceKey: KEY } : { ok: true, seq: 7 })(r, res));
    const c = client(s.address, s.cert);
    await expect(c.command(ID, COMMENT)).resolves.toEqual({ ok: true, seq: 7 });
    await expect(c.join(outgoingJoin('0'.repeat(26), 'Máy A'))).resolves.toMatchObject({ deviceKey: KEY });
    expect(s.seen.map((r) => [r.path, r.key])).toEqual([['/v1/hello', undefined], ['/v1/commands', `Bearer ${KEY}`], ['/v1/join', undefined]]);
    expect(s.seen[1]).toMatchObject({ protocol: String(HELLO.protocol), body: { commandId: ID, name: 'card.comment', input: { cardId: ID, text: 'x' } } });
  });

  it('INV-23: lệnh có trường ngoài khai báo → không gửi; chưa có khoá → không gửi', async () => {
    const s = await station(answering({ ok: true, seq: 1 }));
    expect(() => outgoing('card.comment', { cardId: ID, text: 'x', path: 'C:/x' } as never)).toThrow();
    expect(await problem(client(s.address, s.cert, null).projects())).toEqual({ kind: 'refused', error: { code: 'unauthorized' } });
    expect(s.paths().filter((p) => p !== '/v1/hello')).toEqual([]);
  });

  it('trạm từ chối → giữ nguyên mã lỗi; trả lời sai dạng → bad_reply', async () => {
    const cases: [unknown, number, unknown][] = [
      [{ ok: false, error: { code: 'revoked' } }, 401, { kind: 'refused', error: { code: 'revoked' } }],
      [{ ok: false, error: { code: 'claim_expired' } }, 200, { kind: 'refused', error: { code: 'claim_expired' } }],
      [{ ok: true, seq: 1, khoa: 'x' }, 200, { kind: 'bad_reply' }],
      ['lỗi máy chủ', 500, { kind: 'bad_reply' }],
    ];
    for (const [answer, status, expected] of cases) {
      const s = await station(answering(answer, status));
      expect(await problem(client(s.address, s.cert).command(ID, COMMENT))).toEqual(expected);
    }
  });
});

describe('T-17-100 — gửi ghi nhớ', () => {
  const NOTE = outgoingNote('note.add', {
    noteId: ID, sprintId: ID, cardId: ID, origin: 'agent', stop: null, commit: null, prUrl: null,
    content: { outcome: 'success', title: `dùng ${KEY}`, what: '', why: '', next: '', paths: [], tags: [] },
  });

  it('AC-17-64: trạm cũ không nói nhận ghi nhớ → không gửi gì, và lệnh của thẻ vẫn đi', async () => {
    const s = await station((r, res) => json(res, r.path === '/v1/hello' ? HELLO : { ok: true, seq: 1, result: {} }));
    const c = client(s.address, s.cert);
    expect(await c.note(ID, NOTE)).toBeNull();
    expect(await c.sprintNotes(ID)).toBeNull();
    expect(new Set(s.paths())).toEqual(new Set(['/v1/hello']));
    await problem(c.command(ID, COMMENT));
    expect(s.paths().at(-1)).toBe('/v1/commands');
  });

  it('R50: trạm vừa cập nhật mà kết nối chưa đứt lần nào → lần gửi sau nhận ra ngay', async () => {
    let hello: object = HELLO;
    const s = await station((r, res) => json(res, r.path === '/v1/hello' ? hello : { ok: true, notes: [] }));
    const c = client(s.address, s.cert);
    expect(await c.note(ID, NOTE)).toBeNull();
    hello = { ...HELLO, features: ['notes'] };
    expect(await c.note(ID, NOTE)).toEqual({ ok: true, notes: [] });
  });

  it('trạm mới → gửi đúng đường riêng, chữ đã che khoá; trạm từ chối thì trả lý do, không ném', async () => {
    const no = { ok: false, error: { code: 'limit_reached' }, notes: [] };
    const s = await station(answering(no, 200, { ...HELLO, features: ['notes'] }));
    expect(await client(s.address, s.cert).note(ID, NOTE)).toEqual(no);
    expect(s.seen.at(-1)).toMatchObject({ path: '/v1/notes/commands', body: { commandId: ID, name: 'note.add', input: { noteId: ID } } });
    expect(JSON.stringify(s.seen.map((x) => x.body))).not.toContain(KEY);
  });
});
