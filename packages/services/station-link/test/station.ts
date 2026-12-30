// Trạm giả cho test: máy chủ HTTPS thật với chứng chỉ tự ký, ghi lại mọi yêu cầu nhận được. Trạm thật tự tạo chứng chỉ ở T-17-11.
import { type KeyObject, createHash, generateKeyPairSync, sign } from 'node:crypto';
import https from 'node:https';
import type { Duplex } from 'node:stream';
import { STATION_PROTOCOL } from '@aidev/contracts';

export { MAX_REPLY } from '../src/client.ts';

const der = (tag: number, ...parts: (Buffer | string)[]): Buffer => {
  const body = Buffer.concat(parts.map((p) => (typeof p === 'string' ? Buffer.from(p, 'hex') : p)));
  // Độ dài phải viết ngắn nhất: OpenSSL của Node bỏ qua, BoringSSL của Electron thì từ chối.
  const n = body.length;
  const size = n < 128 ? [n] : n < 256 ? [0x81, n] : [0x82, n >> 8, n & 255];
  return Buffer.concat([Buffer.from([tag, ...size]), body]);
};

export interface TestCert {
  key: KeyObject;
  pem: string;
  fingerprint: string;
}

/** Chứng chỉ X.509 tối thiểu, ECDSA P-256, tự ký hoặc do `issuer` ký; tên trong chứng chỉ không khớp máy nào. */
export function testCert(issuer?: TestCert): TestCert {
  const pair = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const ecdsaSha256 = der(0x30, '06082a8648ce3d040302');
  const name = (cn: string): Buffer => der(0x30, der(0x31, der(0x30, '0603550403', der(0x0c, Buffer.from(cn)))));
  const valid = der(0x30, der(0x17, Buffer.from('200101000000Z')), der(0x17, Buffer.from('490101000000Z')));
  const spki = pair.publicKey.export({ type: 'spki', format: 'der' });
  const tbs = der(0x30, der(0x02, '01'), ecdsaSha256, name('tram-gia'), valid, name(issuer ? 'tram-khac' : 'tram-gia'), spki);
  const cert = der(0x30, tbs, ecdsaSha256, der(0x03, '00', sign('sha256', tbs, issuer?.key ?? pair.privateKey)));
  return {
    key: pair.privateKey, fingerprint: createHash('sha256').update(cert).digest('hex'),
    pem: `-----BEGIN CERTIFICATE-----\n${cert.toString('base64').replace(/.{64}/g, '$&\n')}\n-----END CERTIFICATE-----\n`,
  };
}

export const HELLO = { protocol: STATION_PROTOCOL, name: 'Trạm nhóm', version: '1.0.0' };
type Response = Parameters<NonNullable<Parameters<typeof https.createServer>[1]>>[1];
type Handler = (req: { path: string; key: string | undefined; body: unknown }, res: Response) => void;
export const json = (res: Response, body: unknown, status = 200): void => void res.writeHead(status).end(JSON.stringify(body));

export async function fakeStation(handle: Handler, cert = testCert(), host = '127.0.0.1', port = 0) {
  const seen: { path: string; key: string | undefined; body: unknown; protocol: unknown }[] = [];
  const server = https.createServer({ key: cert.key.export({ type: 'pkcs8', format: 'pem' }), cert: cert.pem }, (req, res) => {
    let text = '';
    req.on('data', (d: Buffer) => (text += d.toString()));
    req.on('end', () => {
      const r = { path: req.url ?? '', key: req.headers.authorization, body: text ? (JSON.parse(text) as unknown) : null };
      seen.push({ ...r, protocol: req.headers['x-aidev-station-protocol'] });
      handle(r, res);
    });
  });
  server.on('tlsClientError', () => undefined);
  await new Promise<void>((ok) => server.listen(port, host, ok));
  // `closeAllConnections` chỉ biết kết nối đã bắt tay TLS xong. App nối lại đúng lúc trạm đóng thì kết nối đó còn sống, xin luồng
  // nghe, và `close` chờ mãi: giữ mọi kết nối từ lúc mở để đóng được hết.
  const open = new Set<Duplex>();
  server.on('connection', (c: Duplex) => (open.add(c), c.once('close', () => open.delete(c))));
  const close = (): Promise<void> => new Promise((ok) => (server.close(() => ok()), open.forEach((c) => c.destroy())));
  const at = (server.address() as { port: number }).port;
  return { address: `https://${host}:${at}`, port: at, cert, seen, paths: () => seen.map((s) => s.path), close, sockets: () => new Promise<number>((ok) => server.getConnections((_e, n) => ok(n))) };
}
