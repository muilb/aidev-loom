// T-17-14 phần 2: nghe thay đổi trạm đẩy xuống, tự nối lại (F17 R24, R32; plan F17 §5.1).
import https from 'node:https';
import { STATION_NOTES_LINE } from '@aidev/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { listenChanges, readStationCert, RETRY_MS, SILENCE_MS, STABLE_MS, StationClient } from '../src/index.ts';
import { HELLO, fakeStation, json } from './station.ts';

const ID = '01J0000000000000000000000A';
const KEY = `aidst_${'ab'.repeat(32)}`;
const change = (seq: number) => ({ seq, change: { type: 'comment', cardId: ID } });
const line = (seq: number): string => `data: ${JSON.stringify(change(seq))}\n\n`;
type Res = Parameters<typeof json>[0];

const cleanups: (() => unknown)[] = [];
/** Đồng hồ thật cho mạng, chỉ thay thời gian chờ nối lại bằng 5 ms và ghi lại số đã xin. */
let waits: number[] = [];
beforeEach(() => {
  waits = [];
  const real = globalThis.setTimeout;
  vi.spyOn(globalThis, 'setTimeout').mockImplementation(((fn: () => void, ms?: number) => {
    if (!(RETRY_MS as readonly number[]).includes(ms ?? 0)) return real(fn, ms);
    waits.push(ms ?? 0);
    return real(fn, 5);
  }) as typeof setTimeout);
});
afterEach(async () => {
  for (const c of cleanups.splice(0)) await c();
  vi.restoreAllMocks();
});

/** `streams[i]` trả lời lần nghe thứ i; hết danh sách thì giữ mở, không gửi gì. */
async function setup(streams: ((res: Res) => void)[], hello: () => unknown = () => HELLO, before: () => void = () => undefined) {
  const s = await fakeStation((r, res) => {
    // Không giữ kết nối, nên một lần đứt là một lần đứt: gửi lại trên kết nối cũ có test riêng ở `client-resend.test.ts`.
    res.setHeader('connection', 'close');
    if (r.path === '/v1/hello') return json(res, hello());
    const answer = streams.shift();
    if (answer) return answer(res);
    res.writeHead(200).flushHeaders();
  });
  const client = new StationClient({ address: s.address, cert: s.cert, deviceKey: () => KEY });
  const got: unknown[] = [];
  const stop = listenChanges(client, { projectId: ID, epoch: ID, after: 4 }, {
    onOnline: () => got.push('nối'), onChange: (c) => (before(), got.push(c.change.type === 'members' ? c.change.members[0]?.name : c.seq)), onNotes: () => got.push('ghi nhớ'), onOffline: (p) => got.push(p), onEnd: (p) => got.push({ dừng: p }),
  });
  cleanups.push(stop, () => client.close(), s.close);
  return { got, stop, asked: () => s.paths().filter((p) => p !== '/v1/hello').map((p) => p.split('after=')[1]) };
}
const events = (text: string) => (res: Res) => void res.writeHead(200).end(text);
const refuse = (code: string) => (res: Res) => json(res, { ok: false, error: { code } }, 409);
const lost = { kind: 'unreachable' };

describe('T-17-14 — nghe thay đổi của trạm', () => {
  it('nhận từng thay đổi, kể cả dòng bị cắt giữa chữ có dấu; bỏ nhịp giữ nối và thay đổi đã có', async () => {
    const renamed = { seq: 5, change: { type: 'members', members: [{ id: ID, name: 'Đỗ Bình', devices: [] }] } };
    const raw = Buffer.from(`: nhịp đều\n\n${line(4)}data: ${JSON.stringify(renamed)}\n\n${line(6)}`);
    const cut = raw.indexOf(Buffer.from('ỗ')) + 1; // giữa các byte của một chữ, cũng là giữa một dòng
    const t = await setup([(res) => {
      res.writeHead(200).write(raw.subarray(0, cut));
      setTimeout(() => res.write(raw.subarray(cut)), 20);
    }]);
    await vi.waitFor(() => expect(t.got).toEqual(['nối', 'Đỗ Bình', 6]), { timeout: 10_000 });
  });

  it('R50: tin báo ghi nhớ không có nội dung, tới giữa các thay đổi; không đổi số đang nghe', async () => {
    const t = await setup([events(`${line(5)}${STATION_NOTES_LINE}\n\n${line(6)}`)]);
    await vi.waitFor(() => expect(t.got).toEqual(['nối', 5, 'ghi nhớ', 6, lost, 'nối']), { timeout: 10_000 });
    expect(t.asked()).toEqual(['4', '6']);
  });

  it('R24: đứt → báo mất nối, nối lại và nghe tiếp từ thay đổi cuối đã nhận', async () => {
    const t = await setup([events(line(5) + line(6)), (res) => void res.writeHead(200).write(line(7))]);
    await vi.waitFor(() => expect(t.got).toEqual(['nối', 5, 6, lost, 'nối', 7]), { timeout: 10_000 });
    expect(t.asked()).toEqual(['4', '6']);
  });

  it('không nối được, hoặc nối được rồi đứt ngay → chờ lâu dần; đã nối ổn một lúc thì tính lại từ đầu', async () => {
    let now = 0;
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    const down = (res: Res): void => void res.destroy();
    /** Có nhịp giữ nối rồi mới đứt: nhận được dòng đầu chưa phải là nối ổn. */
    const lasting = (ms: number) => (res: Res) => {
      res.writeHead(200).write(':\n\n');
      setTimeout(() => ((now += ms), res.end()), 20);
    };
    const t = await setup([down, down, lasting(0), lasting(STABLE_MS - 1), down, lasting(STABLE_MS), down]);
    await vi.waitFor(() => expect(waits).toHaveLength(7), { timeout: 10_000 });
    expect(waits).toEqual([1000, 3000, 10_000, 30_000, 30_000, 1000, 3000]);
    expect(t.got.filter((g) => g === 'nối').length).toBeGreaterThanOrEqual(3);
  });

  it('trạm gộp nhiều lần đổi nên số nhảy cóc → vẫn áp; bên nhận lỗi → dừng để tải lại cả bảng, không nối lại liên tục', async () => {
    const reload = { dừng: { kind: 'refused', error: { code: 'epoch_changed' } } };
    const gap = await setup([(res) => void res.writeHead(200).write(line(5) + line(9))]);
    await vi.waitFor(() => expect(gap.got).toEqual(['nối', 5, 9]), { timeout: 10_000 });
    const broken = await setup([events(line(5))], () => HELLO, () => { throw new Error('không ghi được bản sao'); });
    await vi.waitFor(() => expect(broken.got).toEqual(['nối', reload]), { timeout: 10_000 });
    expect([gap.asked(), broken.asked(), waits]).toEqual([['4'], ['4'], []]);
  });

  it('trạm im lặng quá hạn → coi như mất nối', async () => {
    expect(SILENCE_MS).toBeGreaterThan(2 * 20_000);
    const s = await fakeStation((r, res) => (r.path === '/v1/hello' ? json(res, HELLO) : res.writeHead(200).flushHeaders()));
    const client = new StationClient({ address: s.address, cert: s.cert, deviceKey: () => KEY });
    cleanups.push(() => client.close(), s.close);
    const chunks = await client.stream('/v1/x', 50, new AbortController().signal);
    const started = Date.now();
    await expect((async () => { for await (const _ of chunks); })()).rejects.toThrow();
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it('R32, R4: trạm đổi đợt dữ liệu, khoá bị thu hồi, trả lời sai dạng → dừng hẳn, không thử lại', async () => {
    for (const [answer, problem] of [
      [refuse('epoch_changed'), { kind: 'refused', error: { code: 'epoch_changed' } }],
      [refuse('revoked'), { kind: 'refused', error: { code: 'revoked' } }],
      [events('data: {"seq":5}\n\n'), { kind: 'bad_reply' }],
    ] as const) {
      const t = await setup([answer]);
      await vi.waitFor(() => expect(t.got.at(-1)).toEqual({ dừng: problem }), { timeout: 10_000 });
      expect([t.asked().length, waits]).toEqual([1, []]);
    }
  });

  it('AC-17-30: lệch phiên bản → chưa nghe, vẫn thử lại; trạm cập nhật xong thì tự nối', async () => {
    const versions = [HELLO.protocol + 1, HELLO.protocol];
    const t = await setup([], () => ({ ...HELLO, protocol: versions.shift() ?? HELLO.protocol }));
    await vi.waitFor(() => expect(t.got).toEqual([{ kind: 'version', outdated: 'app', stationVersion: HELLO.version }, 'nối']), { timeout: 10_000 });
    expect(t.asked()).toEqual(['4']);
  });

  it('plan F17 §4: đọc chứng chỉ, gọi và nghe trạm đều không mở cổng nào ở phía engine', async () => {
    const s = await fakeStation((r, res) => {
      if (r.path === '/v1/hello') return json(res, HELLO);
      if (r.path === '/v1/projects') return json(res, []);
      res.writeHead(200).write(line(5));
    });
    // `listen` nằm ở lớp gốc `net.Server`: https → tls → net, nên bắt được mọi loại máy chủ mạng.
    const netServer = Object.getPrototypeOf(Object.getPrototypeOf(https.Server.prototype)) as https.Server;
    const listen = vi.spyOn(netServer, 'listen');
    await readStationCert(s.address);
    const client = new StationClient({ address: s.address, cert: s.cert, deviceKey: () => KEY });
    await client.projects();
    const got: number[] = [];
    const nothing = (): void => undefined;
    const stop = listenChanges(client, { projectId: ID, epoch: ID, after: 4 }, { onOnline: nothing, onChange: (c) => got.push(c.seq), onOffline: nothing, onEnd: nothing });
    cleanups.push(stop, () => client.close(), s.close);
    await vi.waitFor(() => expect(got).toEqual([5]), { timeout: 10_000 });
    expect(listen).not.toHaveBeenCalled();
  });

  it('dừng → không báo gì thêm và không nối lại', async () => {
    const t = await setup([]);
    await vi.waitFor(() => expect(t.got).toEqual(['nối']), { timeout: 10_000 });
    t.stop();
    await new Promise((ok) => setTimeout(ok, 40));
    expect([t.got, t.asked().length, waits]).toEqual([['nối'], 1, []]);
  });
});
