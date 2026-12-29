// AC-17-20 (phần trạm), F17 R33: nối TLS thật trên cổng tạm, đúng cách app sẽ nối (plan F17 §4).
import type { Server } from 'node:https';
import { request } from 'node:https';
import type { AddressInfo } from 'node:net';
import { type TLSSocket, connect } from 'node:tls';
import { STATION_PROTOCOL, STATION_PROTOCOL_HEADER, StationErrorSchema, StationHelloSchema } from '@aidev/contracts';
import { afterEach, expect, it, vi } from 'vitest';
import { certFingerprint, createStationCert, type StationCert } from '../../src/cert/index.ts';
import { MAX_BODY_BYTES, readJson } from '../../src/http/body.ts';
import { sendJson } from '../../src/http/replies.ts';
import { createStationServer, type Route, type ServerLimits } from '../../src/http/server.ts';

const cert = createStationCert(Date.now());
const VERSION = { [STATION_PROTOCOL_HEADER]: String(STATION_PROTOCOL) };
const onError = vi.fn<(error: unknown) => void>();
/** Trả lại thân đã nhận; đếm được yêu cầu nào thật sự tới phần xử lý. */
const handled: string[] = [];
const ROUTES: Route[] = [
  { method: 'POST', path: '/v1/echo', handle: async ({ req, res }) => {
    handled.push('echo');
    sendJson(res, { got: await readJson(req) });
  } },
  { method: 'GET', path: /^\/v1\/items\/\d+$/, handle: ({ res, url }) => sendJson(res, { path: url.pathname, after: url.searchParams.get('after') }) },
  { method: 'GET', path: '/v1/slow', handle: async ({ res }) => {
    await new Promise((done) => setTimeout(done, 1_500));
    sendJson(res, { done: true });
  } },
  { method: 'GET', path: '/v1/broken', handle: () => Promise.reject(new Error('chi tiết riêng của trạm')) },
  { method: 'POST', path: '/v1/broken', handle: async ({ req }) => {
    await readJson(req);
    throw new Error('chi tiết riêng của trạm');
  } },
];

let server: Server | undefined;
afterEach(async () => {
  handled.length = 0;
  onError.mockClear();
  server?.closeAllConnections();
  await new Promise((done) => server?.close(done));
});

async function start(limits: Partial<ServerLimits> = {}): Promise<number> {
  const s = createStationServer({ cert, name: 'Trạm thử', version: '1.2.3', routes: ROUTES, onError, limits });
  server = s;
  await new Promise<void>((ready) => s.listen(0, '127.0.0.1', ready));
  return (s.address() as AddressInfo).port;
}

interface CallOptions {
  path: string;
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  pinned?: Pick<StationCert, 'certPem'>;
}
/** Gọi trạm, chỉ tin đúng chứng chỉ đã ghim; không so tên máy. */
function call(port: number, { path, method = 'GET', headers = VERSION, body, pinned = cert }: CallOptions): Promise<{ status: number; json: unknown }> {
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, path, method, headers, ca: pinned.certPem, agent: false, checkServerIdentity: () => undefined }, (res) => {
      let text = '';
      res.setEncoding('utf8').on('data', (part: string) => (text += part)).on('end', () => resolve({ status: res.statusCode ?? 0, json: JSON.parse(text) }));
    });
    req.on('error', reject).end(body);
  });
}
const errorCode = (json: unknown): string => StationErrorSchema.parse((json as { error: unknown }).error).code;

it('AC-17-20: đọc được dấu nhận dạng bằng một kết nối không gửi yêu cầu nào; ghim đúng chứng chỉ thì `hello` trả lời', async () => {
  const port = await start();
  const requests = vi.fn();
  server?.on('request', requests);
  const seen = await new Promise<string>((resolve, reject) => {
    const socket = connect({ host: '127.0.0.1', port, rejectUnauthorized: false }, () => {
      const pem = `-----BEGIN CERTIFICATE-----\n${socket.getPeerCertificate().raw.toString('base64')}\n-----END CERTIFICATE-----`;
      socket.destroy();
      resolve(certFingerprint(pem));
    }).on('error', reject);
  });
  expect(seen).toBe(cert.fingerprint);
  expect(requests).not.toHaveBeenCalled();

  const { status, json } = await call(port, { path: '/v1/hello', headers: {} });
  expect(status).toBe(200);
  expect(StationHelloSchema.parse(json)).toEqual({ protocol: STATION_PROTOCOL, name: 'Trạm thử', version: '1.2.3' });
});

it('AC-17-20: ghim chứng chỉ khác → bị từ chối lúc bắt tay, trạm không nhận được yêu cầu nào', async () => {
  const port = await start();
  await expect(call(port, { path: '/v1/echo', method: 'POST', body: '"mã mời"', pinned: createStationCert(Date.now()) })).rejects.toThrow();
  expect(handled).toEqual([]);
});

it('chỉ nhận TLS 1.3', async () => {
  const port = await start();
  await expect(new Promise((resolve, reject) => {
    connect({ host: '127.0.0.1', port, rejectUnauthorized: false, maxVersion: 'TLSv1.2' }, () => resolve('đã nối')).on('error', reject);
  })).rejects.toThrow();
});

it('R33: app khác phiên bản kết nối hoặc không ghi phiên bản → `station_version`, không tới phần xử lý', async () => {
  const port = await start();
  const wrong: Record<string, string>[] = [{}, { [STATION_PROTOCOL_HEADER]: String(STATION_PROTOCOL + 1) }];
  for (const headers of wrong) {
    const { status, json } = await call(port, { path: '/v1/echo', method: 'POST', body: '{}', headers });
    expect([status, errorCode(json)]).toEqual([426, 'station_version']);
  }
  expect(handled).toEqual([]);
});

it('đúng phiên bản → chọn đường theo cả cách gọi và trọn đường dẫn; ngoài ra là `not_found`', async () => {
  const port = await start();
  expect(await call(port, { path: '/v1/echo', method: 'POST', body: '{"chữ":"thẻ"}' })).toEqual({ status: 200, json: { got: { chữ: 'thẻ' } } });
  expect((await call(port, { path: '/v1/items/7?after=3' })).json).toEqual({ path: '/v1/items/7', after: '3' });
  for (const [method, path] of [['GET', '/v1/echo'], ['GET', '/v1/items/7/x'], ['GET', '/'], ['GET', '//']] as const) {
    const { status, json } = await call(port, { path, method });
    expect([status, errorCode(json)], path).toEqual([404, 'not_found']);
  }
});

it('thân quá trần hoặc không phải JSON → lỗi rõ, trạm vẫn trả lời yêu cầu sau', async () => {
  const port = await start();
  const fits = JSON.stringify('x'.repeat(MAX_BODY_BYTES - 2));
  expect((await call(port, { path: '/v1/echo', method: 'POST', body: fits })).status).toBe(200);
  const over = await call(port, { path: '/v1/echo', method: 'POST', body: `${fits} ` });
  expect([over.status, errorCode(over.json)]).toEqual([413, 'too_large']);
  const broken = await call(port, { path: '/v1/echo', method: 'POST', body: '{' });
  expect([broken.status, errorCode(broken.json)]).toEqual([400, 'invalid_input']);
  expect((await call(port, { path: '/v1/hello' })).status).toBe(200);
  expect(onError).not.toHaveBeenCalled();
});

/** Gửi phần đầu, rồi gửi thân từng khúc tới khi bị đóng kết nối hoặc đủ `limit`. */
function upload(port: number, headers: Record<string, string>, limit: number): Promise<{ status: number | undefined; code: string; sent: number; closedAfter: number }> {
  return new Promise((resolve, reject) => {
    const [chunk, started] = [Buffer.alloc(64 * 1024, 'x'), Date.now()];
    let [sent, open, status, text] = [0, true, undefined as number | undefined, ''];
    const options = { host: '127.0.0.1', port, path: '/v1/echo', method: 'POST', headers, ca: cert.certPem, agent: false, checkServerIdentity: () => undefined };
    const req = request(options, (res) => {
      status = res.statusCode;
      res.setEncoding('utf8').on('data', (part: string) => (text += part));
    });
    req.on('error', (e) => (status === undefined ? reject(e) : undefined)).on('close', () => {
      open = false;
      resolve({ status, code: errorCode(JSON.parse(text)), sent, closedAfter: Date.now() - started });
    });
    req.flushHeaders();
    const more = (): void => {
      while (open && sent < limit) {
        sent += chunk.length;
        if (!req.write(chunk)) return void req.once('drain', more);
      }
    };
    more();
  });
}

it('từ chối khi thân còn đang gửi → trả lỗi ngay, không đọc tiếp, đóng kết nối sau một khoảng ngắn', async () => {
  const port = await start();
  const limit = 64 * 1024 * 1024;
  const over = await upload(port, VERSION, limit);
  expect(over).toMatchObject({ status: 413, code: 'too_large' });
  const declared = await upload(port, { ...VERSION, 'content-length': String(limit) }, 0);
  expect(declared).toMatchObject({ status: 413, code: 'too_large' });
  const wrong = await upload(port, {}, limit);
  expect(wrong).toMatchObject({ status: 426, code: 'station_version' });
  for (const { sent, closedAfter } of [over, declared, wrong]) {
    expect(sent).toBeLessThan(limit);
    expect(closedAfter).toBeLessThan(5_000);
  }
  expect((await call(port, { path: '/v1/hello' })).status).toBe(200);
  expect(onError).not.toHaveBeenCalled();
});

/** Mở kết nối TLS, gửi `text`, trả số mili giây tới khi trạm đóng. */
const untilClosed = (port: number, text: string): Promise<number> => new Promise((resolve) => {
  const started = Date.now();
  const socket = connect({ host: '127.0.0.1', port, ca: cert.certPem, checkServerIdentity: () => undefined }, () => socket.write(text));
  socket.resume().on('error', () => undefined).on('close', () => resolve(Date.now() - started));
});

it('phần đầu hoặc thân gửi quá lâu → trạm đóng kết nối; trả lời xong thì không bị tính giờ', async () => {
  const port = await start({ headersMs: 300, requestMs: 900 });
  const version = `${STATION_PROTOCOL_HEADER}: ${STATION_PROTOCOL}`;
  for (const text of ['', 'GET /v1/hello HTTP/1.1\r\nHost: x\r\n']) expect(await untilClosed(port, text), text).toBeLessThan(850);
  const body = await untilClosed(port, `POST /v1/echo HTTP/1.1\r\nHost: x\r\n${version}\r\nContent-Length: 9\r\n\r\n1`);
  expect(body).toBeGreaterThan(600);
  expect(body).toBeLessThan(2_500);
  expect((await call(port, { path: '/v1/slow' })).json).toEqual({ done: true });
});

it('đủ số kết nối → kết nối mới bị đóng, kết nối đang có vẫn dùng được; nhả ra thì nhận tiếp', async () => {
  const port = await start({ connections: 2 });
  const held = await Promise.all([1, 2].map(() => new Promise<TLSSocket>((resolve, reject) => {
    const socket = connect({ host: '127.0.0.1', port, ca: cert.certPem, checkServerIdentity: () => undefined }, () => resolve(socket)).on('error', reject);
  })));
  await expect(call(port, { path: '/v1/hello' })).rejects.toThrow();
  const answer = new Promise<string>((resolve) => held[0]?.once('data', (data: Buffer) => resolve(data.toString('utf8'))));
  held[0]?.write('GET /v1/hello HTTP/1.1\r\nHost: x\r\n\r\n');
  expect(await answer).toContain('200 OK');
  held[1]?.destroy();
  await expect.poll(() => call(port, { path: '/v1/hello' }).then((r) => r.status, () => 0)).toBe(200);
  held[0]?.destroy();
});

it('lỗi bên trong → người gửi chỉ thấy `internal`, chi tiết vào nhật ký của trạm', async () => {
  const port = await start();
  for (const options of [{ path: '/v1/broken' }, { path: '/v1/broken', method: 'POST', body: '{}' }]) {
    onError.mockClear();
    const { status, json } = await call(port, options);
    expect([status, json]).toEqual([500, { ok: false, error: { code: 'internal' } }]);
    expect(onError).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ message: 'chi tiết riêng của trạm' }));
  }
});
