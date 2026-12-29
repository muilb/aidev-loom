// Cổng HTTPS của trạm (F17 R2, R33): chỉ TLS 1.3, trả lời `hello`, từ chối app khác phiên bản kết nối trước mọi việc khác.
import type { IncomingMessage, ServerResponse } from 'node:http';
import { createServer, type Server } from 'node:https';
import { finished } from 'node:stream/promises';
import { STATION_PATHS, STATION_PROTOCOL, STATION_PROTOCOL_HEADER, type StationHello } from '@aidev/contracts';
import type { StationCert } from '../cert/index.ts';
import { HttpRefusal, sendError, sendJson } from './replies.ts';

export interface StationRequest {
  req: IncomingMessage;
  res: ServerResponse;
  url: URL;
}
export interface Route {
  method: 'GET' | 'POST';
  /** Khớp trọn đường dẫn. */
  path: string | RegExp;
  handle(request: StationRequest): void | Promise<void>;
}
export interface StationServerOptions {
  cert: Pick<StationCert, 'certPem' | 'keyPem'>;
  name: string;
  version: string;
  /** Ngoài `hello`. Chỉ nhận yêu cầu từ app đúng phiên bản kết nối. */
  routes: readonly Route[];
  /** Lỗi không lường trước: người gửi chỉ thấy `internal`, chi tiết ở đây. */
  onError(error: unknown): void;
}

const matches = (route: Route, method: string | undefined, path: string): boolean =>
  route.method === method && (typeof route.path === 'string' ? route.path === path : route.path.test(path));

async function answer(options: StationServerOptions, req: IncomingMessage, res: ServerResponse): Promise<void> {
  const url = URL.parse(req.url ?? '/', 'https://station');
  if (url === null) throw new HttpRefusal('not_found');
  if (req.method === 'GET' && url.pathname === STATION_PATHS.hello) {
    const hello: StationHello = { protocol: STATION_PROTOCOL, name: options.name, version: options.version };
    return sendJson(res, hello);
  }
  if (req.headers[STATION_PROTOCOL_HEADER] !== String(STATION_PROTOCOL)) throw new HttpRefusal('station_version');
  const route = options.routes.find((r) => matches(r, req.method, url.pathname));
  if (!route) throw new HttpRefusal('not_found');
  await route.handle({ req, res, url });
}

async function fail(options: StationServerOptions, req: IncomingMessage, res: ServerResponse, error: unknown): Promise<void> {
  const refused = error instanceof HttpRefusal;
  if (!refused && !req.destroyed) options.onError(error);
  if (res.headersSent) return void res.destroy();
  // Đọc bỏ phần thân còn lại rồi mới trả lời: đóng kết nối khi app còn đang gửi thì app mất luôn câu trả lời.
  if (!req.readableEnded) await finished(req.resume(), { writable: false }).catch(() => undefined);
  sendError(res, { code: refused ? error.code : 'internal' });
}

/** Tạo server, chưa nghe: địa chỉ và cổng do `start` chọn (R35). */
export function createStationServer(options: StationServerOptions): Server {
  return createServer(
    { cert: options.cert.certPem, key: options.cert.keyPem, minVersion: 'TLSv1.3' },
    (req, res) => void answer(options, req, res).catch((error: unknown) => fail(options, req, res, error)),
  );
}
