// Gọi trạm qua HTTPS đã ghim chứng chỉ (F17 R2, R33; plan F17 §4, §5.1). Trước yêu cầu đầu tiên, client đọc `hello` và so phiên bản
// kết nối: lệch thì không gửi gì khác (AC-17-30). Che secret trước khi gửi là việc của `outgoing.ts`.
import https from 'node:https';
import type { TLSSocket } from 'node:tls';
import {
  BoardSnapshotSchema, CardLogSchema, JoinInputSchema, JoinOutputSchema, STATION_COMMANDS, STATION_LIMITS, STATION_PATHS, STATION_PROTOCOL,
  STATION_PROTOCOL_HEADER, StationHelloSchema, StationProjectSchema, StationReplySchema, outdatedSide,
  type BoardSnapshot, type CardLog, type StationCommandInput, type StationCommandName, type StationError, type StationHello,
  type StationProject, type StationReply,
} from '@aidev/contracts';
import { IDLE_MS, pinnedAgent, type PinnedCert, stationHost } from './pin.ts';

export type StationProblem =
  /** Không nối được, đứt giữa chừng, hoặc quá hạn. */
  | { kind: 'unreachable' }
  /** Trạm trả chứng chỉ khác bản đã xác nhận: chưa gửi gì (AC-17-21). */
  | { kind: 'cert_changed' }
  /** Lệch phiên bản kết nối; `outdated` là bên cần cập nhật (R33). */
  | { kind: 'version'; outdated: 'app' | 'station'; stationVersion: string }
  | { kind: 'refused'; error: StationError }
  /** Trả lời sai dạng đã khai báo. */
  | { kind: 'bad_reply' };

export class StationFailure extends Error {
  readonly problem: StationProblem;
  constructor(problem: StationProblem) {
    super(`station: ${problem.kind === 'refused' ? problem.error.code : problem.kind}`);
    this.problem = problem;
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

  join(code: string, deviceName: string): Promise<JoinOutput> {
    return this.checkedJson({ path: STATION_PATHS.join, body: JoinInputSchema.parse({ code, deviceName }), auth: false }, JoinOutputSchema);
  }

  projects(): Promise<StationProject[]> {
    return this.checkedJson({ path: STATION_PATHS.projects }, ProjectsSchema);
  }

  board(projectId: string): Promise<BoardSnapshot> {
    return this.checkedJson({ path: STATION_PATHS.board(projectId) }, BoardSnapshotSchema);
  }

  cardLog(cardId: string): Promise<CardLog> {
    return this.checkedJson({ path: STATION_PATHS.cardLog(cardId) }, CardLogSchema);
  }

  /** Gửi lại cùng `commandId` thì trạm trả kết quả cũ (R25). Trạm từ chối → ném `refused`. */
  command<N extends StationCommandName>(commandId: string, name: N, input: StationCommandInput<N>): Promise<Accepted> {
    const body = { commandId, name, input: STATION_COMMANDS[name].parse(input) };
    return this.checkedJson({ path: STATION_PATHS.commands, body }, AcceptedSchema);
  }

  /** Mở luồng thay đổi; người gọi đọc từng đoạn chữ. Im lặng quá `idleMs` thì luồng lỗi. */
  async stream(path: string, idleMs: number, signal: AbortSignal): Promise<AsyncIterable<string>> {
    await this.hello();
    const res = await this.open({ path, signal });
    if (res.statusCode !== 200) return this.refuse(await readAll(res));
    res.socket.setTimeout(idleMs);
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

  private open({ path, body, auth = true, signal }: Send): Promise<Reply> {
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
      req.on('error', () => {
        this.checked = null;
        // Node ghi lý do ở đây khi bước kiểm chứng chỉ không đạt.
        const badCert = Boolean((req.socket as TLSSocket | null)?.authorizationError);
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
  if (size > MAX_REPLY) throw new StationFailure({ kind: 'bad_reply' });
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
