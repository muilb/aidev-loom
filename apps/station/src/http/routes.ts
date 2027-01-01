// Các đường của trạm sau `hello` (plan F17 §5.1). Mọi đường trừ `join` xác thực khoá máy trước khi làm gì khác (AC-17-17).
import type { Db } from '@aidev/adapter-store';
import { CardLogQuerySchema, STATION_NOTE_PATHS, STATION_PATHS } from '@aidev/contracts';
import { applyCommand, applyNoteCommand, type CommandContext, lastSeq, projectExists, readCard, readCardLog, readEpoch, readNoteLog, readProjects, readSnapshot, readSprintNotes } from '@aidev/station-board';
import { authenticate } from '../access/auth.ts';
import { joinRoute } from '../access/join-route.ts';
import { readJson } from './body.ts';
import type { ChangeStreams } from './change-streams.ts';
import { HttpRefusal, sendError, sendJson } from './replies.ts';
import type { Route, StationRequest } from './server.ts';

const ID = '([0-9A-Z]{26})';
/** Khuôn đường dẫn, dựng từ chính `STATION_PATHS` để hai phía không lệch nhau. */
const pathPattern = (build: (id: string) => string): RegExp => new RegExp(`^${build(ID)}$`);

function found<T>(value: T | undefined): T {
  if (value === undefined) throw new HttpRefusal('not_found');
  return value;
}

export function stationRoutes(db: Db, streams: ChangeStreams, clock: () => number = Date.now): Route[] {
  const authed = (method: Route['method'], path: Route['path'], handle: (request: StationRequest, ctx: CommandContext, id: string) => void | Promise<void>): Route => ({
    method, path,
    handle(request) {
      const now = clock();
      const author = authenticate(db, request.req, now);
      return handle(request, { db, now, author }, typeof path === 'string' ? '' : (path.exec(request.url.pathname)?.[1] ?? ''));
    },
  });
  /** Ghi xong thì đẩy ngay cho app đang nghe, kể cả khi lệnh bị từ chối: kết quả từ mã giữ cũ vẫn thêm bình luận (R27). */
  const thenPush = (route: Route): Route => ({ ...route, handle: async (request) => {
    try {
      await route.handle(request);
    } finally {
      streams.push();
    }
  } });
  /** Đọc thân có thể lâu: lấy lại giờ, và kiểm lại khoá phòng khi vừa bị thu hồi. */
  const posted = async (req: StationRequest['req'], ctx: CommandContext): Promise<[CommandContext, unknown]> => {
    const body = await readJson(req);
    const now = clock();
    return [{ ...ctx, now, author: authenticate(db, req, now) }, body];
  };
  return [
    thenPush(joinRoute(db, clock)),
    authed('GET', STATION_PATHS.projects, ({ res }) => sendJson(res, readProjects(db))),
    authed('GET', pathPattern(STATION_PATHS.board), ({ res }, { now }, id) => sendJson(res, found(readSnapshot(db, id, now)))),
    authed('GET', pathPattern(STATION_PATHS.cardLog), ({ res, url }, _ctx, id) => {
      found(readCard(db, id));
      const query = CardLogQuerySchema.safeParse(Object.fromEntries(url.searchParams));
      if (!query.success) throw new HttpRefusal('invalid_input');
      sendJson(res, readCardLog(db, id, query.data.historyAfter));
    }),
    authed('GET', pathPattern((id) => STATION_PATHS.changes(id, '', 0).split('?', 1)[0] ?? ''), ({ req, res, url }, { author }, projectId) => {
      const after = Number(url.searchParams.get('after') ?? '');
      if (!projectExists(db, projectId)) throw new HttpRefusal('not_found');
      if (!Number.isSafeInteger(after) || after < 0) throw new HttpRefusal('invalid_input');
      // Số lớn hơn số cuối của trạm cũng là dữ liệu của đợt khác.
      if (url.searchParams.get('epoch') !== readEpoch(db) || after > lastSeq(db, projectId)) throw new HttpRefusal('epoch_changed');
      streams.open({ req, res, projectId, deviceId: author.deviceId, after });
    }),
    thenPush(authed('POST', STATION_PATHS.commands, async ({ req, res }, ctx) => {
      const reply = applyCommand(...(await posted(req, ctx)));
      if (reply.ok) sendJson(res, reply);
      else sendError(res, reply.error);
    })),
    authed('GET', pathPattern(STATION_NOTE_PATHS.sprint), ({ res }, _ctx, id) => sendJson(res, found(readSprintNotes(db, id)))),
    authed('GET', pathPattern(STATION_NOTE_PATHS.log), ({ res }, _ctx, id) => sendJson(res, found(readNoteLog(db, id)))),
    authed('POST', STATION_NOTE_PATHS.commands, async ({ req, res }, ctx) => {
      const { reply, projectId } = applyNoteCommand(...(await posted(req, ctx)));
      // Bị từ chối vẫn là 200: câu trả lời mang bản hiện tại của ghi nhớ, không phải dạng lỗi chung của trạm.
      sendJson(res, reply);
      if (projectId !== undefined) streams.notesChanged(projectId);
    }),
  ];
}
