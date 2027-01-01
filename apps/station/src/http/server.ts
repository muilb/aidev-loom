// Cổng HTTPS của trạm (F17 R2, R33): chỉ TLS 1.3, trả lời `hello`, từ chối app khác phiên bản kết nối trước mọi việc khác.
import type { IncomingMessage, ServerResponse } from 'node:http';
import { createServer, type Server } from 'node:https';
import type { Socket } from 'node:net';
import { STATION_NOTES_FEATURE, STATION_PATHS, STATION_PROTOCOL, STATION_PROTOCOL_HEADER, type StationHello } from '@aidev/contracts';
import type { StationCert } from '../cert/index.ts';
import { HttpRefusal, refuseUnread, sendError, sendJson } from './replies.ts';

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
/** Thời gian chờ tính bằng mili giây. Luồng nghe thay đổi không bị tính: phần yêu cầu của nó đã nhận xong. */
export interface ServerLimits {
  /** Bắt tay TLS, và nhận phần đầu của yêu cầu. */
  headersMs: number;
  /** Nhận trọn yêu cầu. */
  requestMs: number;
  /** Số kết nối cùng lúc. */
  connections: number;
}
const LIMITS: ServerLimits = { headersMs: 10_000, requestMs: 30_000, connections: 256 };

export interface StationServerOptions {
  cert: Pick<StationCert, 'certPem' | 'keyPem'>;
  name: string;
  version: string;
  /** Ngoài `hello`. Chỉ nhận yêu cầu từ app đúng phiên bản kết nối. */
  routes: readonly Route[];
  /** Lỗi không lường trước: người gửi chỉ thấy `internal`, chi tiết ở đây. */
  onError(error: unknown): void;
  limits?: Partial<ServerLimits>;
}

const matches = (route: Route, method: string | undefined, path: string): boolean =>
  route.method === method && (typeof route.path === 'string' ? route.path === path : route.path.test(path));

async function answer(options: StationServerOptions, req: IncomingMessage, res: ServerResponse): Promise<void> {
  const url = URL.parse(req.url ?? '/', 'https://station');
  if (url === null) throw new HttpRefusal('not_found');
  if (req.method === 'GET' && url.pathname === STATION_PATHS.hello) {
    const hello: StationHello = { protocol: STATION_PROTOCOL, name: options.name, version: options.version, features: [STATION_NOTES_FEATURE] };
    return sendJson(res, hello);
  }
  if (req.headers[STATION_PROTOCOL_HEADER] !== String(STATION_PROTOCOL)) throw new HttpRefusal('station_version');
  const route = options.routes.find((r) => matches(r, req.method, url.pathname));
  if (!route) throw new HttpRefusal('not_found');
  await route.handle({ req, res, url });
}

function fail(options: StationServerOptions, req: IncomingMessage, res: ServerResponse, error: unknown): void {
  const refused = error instanceof HttpRefusal;
  // Xét kết nối, không xét `req`: Node huỷ `req` ngay khi đã đọc hết thân.
  if (req.socket.destroyed) return;
  if (!refused) options.onError(error);
  if (res.headersSent) return void res.destroy();
  const answered = { code: refused ? error.code : 'internal' } as const;
  if (req.complete) sendError(res, answered);
  else refuseUnread(req, res, answered);
}

export interface StationServer extends Server {
  /** Đóng cổng và mọi kết nối, xong ngay dù app đang nối dở. */
  shutdown(): Promise<void>;
}

/** Tạo server, chưa nghe: địa chỉ và cổng do `start` chọn (R35). */
export function createStationServer(options: StationServerOptions): StationServer {
  const { headersMs, requestMs, connections } = { ...LIMITS, ...options.limits };
  const server = createServer(
    {
      cert: options.cert.certPem, key: options.cert.keyPem, minVersion: 'TLSv1.3', handshakeTimeout: headersMs, headersTimeout: headersMs, requestTimeout: requestMs,
      // Node chỉ dò kết nối quá hạn theo nhịp này, mặc định tới 30 giây.
      connectionsCheckingInterval: Math.ceil(headersMs / 10),
    },
    (req, res) => void answer(options, req, res).catch((error: unknown) => fail(options, req, res, error)),
  );
  server.maxConnections = connections;
  const sockets = new Set<Socket>();
  server.on('connection', (socket: Socket) => (sockets.add(socket), socket.once('close', () => sockets.delete(socket))));
  return Object.assign(server, {
    shutdown: () => new Promise<void>((done) => {
      server.close(() => done());
      // Không dùng `closeAllConnections`: nó bỏ sót app đang bắt tay TLS, và app đó nghe tiếp thì cổng không đóng được.
      sockets.forEach((socket) => socket.destroy());
    }),
  });
}
