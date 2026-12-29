// Các đường của trạm sau `hello` (plan F17 §5.1). Mọi đường trừ `join` xác thực khoá máy trước khi làm gì khác (AC-17-17).
import type { Db } from '@aidev/adapter-store';
import { STATION_PATHS } from '@aidev/contracts';
import { authenticate } from '../access/auth.ts';
import { joinRoute } from '../access/join-route.ts';
import { applyCommand } from '../board/apply.ts';
import type { CommandContext } from '../board/index.ts';
import { readProjects, readSnapshot } from '../board/view.ts';
import { readCard } from '../store/cards.ts';
import { readCardLog } from '../store/changes.ts';
import { readJson } from './body.ts';
import { HttpRefusal, sendError, sendJson } from './replies.ts';
import type { Route, StationRequest } from './server.ts';

const ID = '([0-9A-Z]{26})';
/** Khuôn đường dẫn, dựng từ chính `STATION_PATHS` để hai phía không lệch nhau. */
const pathPattern = (build: (id: string) => string): RegExp => new RegExp(`^${build(ID)}$`);

function found<T>(value: T | undefined): T {
  if (value === undefined) throw new HttpRefusal('not_found');
  return value;
}

export function stationRoutes(db: Db, clock: () => number = Date.now): Route[] {
  const authed = (method: Route['method'], path: Route['path'], handle: (request: StationRequest, ctx: CommandContext, id: string) => void | Promise<void>): Route => ({
    method, path,
    handle(request) {
      const now = clock();
      const author = authenticate(db, request.req, now);
      return handle(request, { db, now, author }, typeof path === 'string' ? '' : (path.exec(request.url.pathname)?.[1] ?? ''));
    },
  });
  return [
    joinRoute(db, clock),
    authed('GET', STATION_PATHS.projects, ({ res }) => sendJson(res, readProjects(db))),
    authed('GET', pathPattern(STATION_PATHS.board), ({ res }, { now }, id) => sendJson(res, found(readSnapshot(db, id, now)))),
    authed('GET', pathPattern(STATION_PATHS.cardLog), ({ res }, _ctx, id) => {
      found(readCard(db, id));
      sendJson(res, readCardLog(db, id));
    }),
    authed('POST', STATION_PATHS.commands, async ({ req, res }, ctx) => {
      const body = await readJson(req);
      // Đọc thân có thể lâu: lấy lại giờ, và kiểm lại khoá phòng khi vừa bị thu hồi.
      const now = clock();
      const reply = applyCommand({ ...ctx, now, author: authenticate(db, req, now) }, body);
      if (reply.ok) sendJson(res, reply);
      else sendError(res, reply.error);
    }),
  ];
}
