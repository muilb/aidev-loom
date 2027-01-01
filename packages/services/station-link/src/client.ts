// Gọi trạm qua HTTPS đã ghim chứng chỉ (F17 R2, R33; plan F17 §4, §5.1). Trước yêu cầu đầu tiên, client đọc `hello` và so phiên bản
// kết nối: lệch thì không gửi gì khác (AC-17-30). Che secret trước khi gửi là việc của `outgoing.ts`.
import https from 'node:https';
import type { TLSSocket } from 'node:tls';
import {
  BoardSnapshotSchema, CardLogSchema, JoinOutputSchema, STATION_LIMITS, STATION_PATHS, STATION_PROTOCOL,
  STATION_PROTOCOL_HEADER, STATION_NOTE_PATHS, STATION_NOTES_FEATURE, SprintNotesSchema, StationHelloSchema, StationNoteLogSchema, StationNoteReplySchema, StationProjectSchema, StationReplySchema, outdatedSide,
  type BoardSnapshot, type CardLog, type SprintNotes, type StationError, type StationHello,
  type StationNoteLog, type StationNoteReply, type StationProject, type StationReply,
} from '@aidev/contracts';
import type { OutgoingCommand, OutgoingJoin, OutgoingNote } from './outgoing.ts';
import { IDLE_MS, pinnedAgent, type PinnedCert, stationHost } from './pin.ts';

export type StationProblem =
  /** Không nối được, đứt giữa chừng, hoặc quá hạn. */
  | { kind: 'unreachable' }
  /** Trạm trả chứng chỉ khác bản đã xác nhận: chưa gửi gì (AC-17-21). */
  | { kind: 'cert_changed' }
  /** Lệch phiên bản kết nối; `outdated` là bên cần cập nhật (R33). */
  | { kind: 'version'; outdated: 'app' | 'station'; stationVersion: string }
  | { kind: 'refused'; error: StationError }
  /** Trả lời dài hơn `MAX_REPLY`; chỉ bảng đầy thẻ mới dài tới mức đó. */
  | { kind: 'too_large' }
  /** Trả lời sai dạng đã khai báo. */
  | { kind: 'bad_reply' };

export class StationFailure extends Error {
  readonly problem: StationProblem;
  constructor(problem: StationProblem) {
    super(`station: ${problem.kind === 'refused' ? problem.error.code : problem.kind}`);
    this.problem = problem;
  }
}

/** Kết nối giữ sẵn đã đứt từ trước, thường vì trạm vừa khởi động lại. */
class StaleConnection extends StationFailure {
  constructor() {
    super({ kind: 'unreachable' });
  }
}

export interface StationClientOptions {
  address: string;
  cert: PinnedCert;
  /** Khoá máy, đọc lại ở mỗi yêu cầu; `null` → yêu cầu cần khoá bị từ chối ngay, không gửi. */
  deviceKey: () => string | null;
}

type Reply = Parameters<NonNullable<Parameters<typeof https.request>[2]>>[0];
interface Send {
  path: string;
  body?: unknown;
  /** `false` = không gửi kèm khoá máy (`hello`, `join`). */
  auth?: boolean;
  /** `false` = gửi hai lần thì sai, nên không tự gửi lại: mã mời chỉ dùng được một lần. */
  resend?: boolean;
  signal?: AbortSignal | undefined;
}

/** Chặn trả lời quá lớn làm đầy bộ nhớ engine: đủ cho bảng đầy thẻ, trung bình 4 KiB một thẻ (khoảng 20 MB). */
export const MAX_REPLY = STATION_LIMITS.cards * 4096;
const [AcceptedSchema, RefusalSchema] = StationReplySchema.options;
const ProjectsSchema = StationProjectSchema.array().max(STATION_LIMITS.projects);
type Accepted = Extract<StationReply, { ok: true }>;
type JoinOutput = ReturnType<typeof JoinOutputSchema.parse>;
/** Phần của schema zod mà file này cần. */
interface Schema<T> {
  safeParse(raw: unknown): { success: true; data: T } | { success: false };
}

export class StationClient {
  private readonly agent: https.Agent;
  private readonly opts: StationClientOptions;
  /** Kết quả so phiên bản; `null` = phải hỏi lại trước yêu cầu kế tiếp. */
  private checked: Promise<StationHello> | null = null;

  constructor(opts: StationClientOptions) {
    this.opts = opts;
    this.agent = pinnedAgent(opts.cert);
  }

  /** Ném `version` khi lệch phiên bản. Mất nối thì lần sau hỏi lại, vì trạm có thể vừa được cập nhật. */
  hello(): Promise<StationHello> {
    return (this.checked ??= this.json({ path: STATION_PATHS.hello, auth: false }, StationHelloSchema).then((h) => {
      const outdated = outdatedSide(h.protocol);
      if (outdated) throw new StationFailure({ kind: 'version', outdated, stationVersion: h.version });
      return h;
    }).catch((err: unknown) => {
      this.checked = null;
      throw err;
    }));
  }

  join(input: OutgoingJoin): Promise<JoinOutput> {
    return this.checkedJson({ path: STATION_PATHS.join, body: input, auth: false, resend: false }, JoinOutputSchema);
  }

  projects(): Promise<StationProject[]> {
    return this.checkedJson({ path: STATION_PATHS.projects }, ProjectsSchema);
  }

  board(projectId: string): Promise<BoardSnapshot> {
    return this.checkedJson({ path: STATION_PATHS.board(projectId) }, BoardSnapshotSchema);
  }

  cardLog(cardId: string, historyAfter?: number): Promise<CardLog> {
    return this.checkedJson({ path: STATION_PATHS.cardLog(cardId, historyAfter) }, CardLogSchema);
  }

  /** Gửi lại cùng `commandId` thì trạm trả kết quả cũ (R25). Trạm từ chối → ném `refused`. */
  command(commandId: string, { name, input }: OutgoingCommand): Promise<Accepted> {
    return this.checkedJson({ path: STATION_PATHS.commands, body: { commandId, name, input } }, AcceptedSchema);
  }

  /** Gửi một lệnh về ghi nhớ; trạm từ chối thì trả lời vẫn là `ok: false`, không ném. `null` = trạm cũ chưa nhận ghi nhớ, không gửi gì (R50). */
  async note(commandId: string, { name, input }: OutgoingNote): Promise<StationNoteReply | null> {
    return (await this.takesNotes()) ? this.json({ path: STATION_NOTE_PATHS.commands, body: { commandId, name, input } }, StationNoteReplySchema) : null;
  }

  /** Ghi nhớ của một sprint; `null` = trạm cũ. */
  async sprintNotes(sprintId: string): Promise<SprintNotes | null> {
    return (await this.takesNotes()) ? this.json({ path: STATION_NOTE_PATHS.sprint(sprintId) }, SprintNotesSchema) : null;
  }

  noteLog(noteId: string): Promise<StationNoteLog> {
    return this.checkedJson({ path: STATION_NOTE_PATHS.log(noteId) }, StationNoteLogSchema);
  }

  private async takesNotes(): Promise<boolean> {
    const takes = async () => (await this.hello()).features?.includes(STATION_NOTES_FEATURE) === true;
    // Lời chào đang giữ có thể từ trước khi trạm được cập nhật: hỏi lại rồi mới kết luận là trạm cũ.
    return (await takes()) || ((this.checked = null), takes());
  }

  /** Mở luồng thay đổi; người gọi đọc từng đoạn chữ. Im lặng quá `idleMs` thì luồng lỗi. */
  async stream(path: string, idleMs: number, signal: AbortSignal): Promise<AsyncIterable<string>> {
    await this.hello();
    const res = await this.open({ path, signal });
    if (res.statusCode !== 200) return this.refuse(await readAll(res));
    res.socket.setTimeout(idleMs);
    // Luồng đứt có thể vì trạm vừa được cập nhật: so lại phiên bản trước yêu cầu kế tiếp (R33).
    res.once('close', () => (this.checked = null));
    return res.setEncoding('utf8') as AsyncIterable<string>;
  }

  close(): void {
    this.agent.destroy();
  }

  private async checkedJson<T>(send: Send, schema: Schema<T>): Promise<T> {
    await this.hello();
    return this.json(send, schema);
  }

  private async json<T>(send: Send, schema: Schema<T>): Promise<T> {
    const res = await this.open(send);
    const text = await readAll(res);
    if (res.statusCode !== 200) return this.refuse(text);
    return parse(text, schema) ?? this.refuse(text);
  }

  private refuse(text: string): never {
    const refusal = parse(text, RefusalSchema);
    if (!refusal) throw new StationFailure({ kind: 'bad_reply' });
    if (refusal.error.code === 'station_version') this.checked = null;
    throw new StationFailure({ kind: 'refused', error: refusal.error });
  }

  /** Gửi lại một lần, trên kết nối mới, khi kết nối giữ sẵn đã đứt. Trạm có thể vừa được cập nhật nên so lại phiên bản trước (R33). */
  private async open(send: Send): Promise<Reply> {
    try {
      return await this.attempt(send);
    } catch (err) {
      if (!(err instanceof StaleConnection) || send.resend === false) throw err;
      // Các kết nối rảnh khác mở cùng thời nên cũng không còn tin được.
      for (const socket of Object.values(this.agent.freeSockets).flat()) socket?.destroy();
      if (send.path !== STATION_PATHS.hello) await this.hello();
      return this.attempt(send);
    }
  }

  private attempt({ path, body, auth = true, signal }: Send): Promise<Reply> {
    const key = auth ? this.opts.deviceKey() : null;
    if (auth && key === null) return Promise.reject(new StationFailure({ kind: 'refused', error: { code: 'unauthorized' } }));
    const headers = {
      [STATION_PROTOCOL_HEADER]: String(STATION_PROTOCOL),
      ...(key === null ? {} : { authorization: `Bearer ${key}` }),
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    };
    return new Promise((resolve, reject) => {
      const req = https.request({
        ...stationHost(this.opts.address), path, headers, agent: this.agent, timeout: IDLE_MS, method: body === undefined ? 'GET' : 'POST', signal,
      }, resolve);
      req.on('timeout', () => req.destroy(new Error('timeout')));
      req.on('error', (err: { code?: string }) => {
        this.checked = null;
        // Node ghi lý do ở đây khi bước kiểm chứng chỉ không đạt.
        const badCert = Boolean((req.socket as TLSSocket | null)?.authorizationError);
        if (req.reusedSocket && err.code === 'ECONNRESET') return reject(new StaleConnection());
        reject(new StationFailure({ kind: badCert ? 'cert_changed' : 'unreachable' }));
      });
      req.end(body === undefined ? undefined : JSON.stringify(body));
    });
  }
}

async function readAll(res: Reply): Promise<string> {
  const parts: Buffer[] = [];
  let size = 0;
  try {
    for await (const part of res as AsyncIterable<Buffer>) {
      size += part.length;
      if (size > MAX_REPLY) break;
      parts.push(part);
    }
  } catch {
    throw new StationFailure({ kind: 'unreachable' });
  }
  if (size > MAX_REPLY) throw new StationFailure({ kind: 'too_large' });
  return Buffer.concat(parts).toString('utf8');
}

function parse<T>(text: string, schema: Schema<T>): T | null {
  try {
    const r = schema.safeParse(JSON.parse(text));
    return r.success ? r.data : null;
  } catch {
    return null;
  }
}
