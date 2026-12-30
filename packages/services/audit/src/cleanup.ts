// `data.cleanup` (F13 R9, F12 R14b, T-13-11; AC-12-34 phần engine): dọn đúng các mục của bản xem trước. Trước khi đụng
// từng mục thì kiểm lại; mục đã đổi (session được ghim, chạy lại; tệp khác cỡ / thời điểm sửa, thành liên kết, không còn)
// → bỏ qua, đếm vào `skipped`. Nén: một event `data_cleanup` mỗi lượt; các loại xoá: một event mỗi lô `CLEANUP_BATCH` mục
// (T-13-22), mất điện giữa chừng thì các lô đã xong vẫn có dấu vết. Không bao giờ xoá event. Tắt engine hay huỷ giữa chừng:
// tệp gốc chỉ mất sau khi bản nén đã ghi xong, đọc lại đúng và đổi tên xong.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { pipeline } from 'node:stream/promises';
import zlib from 'node:zlib';
import { CLEANUP_KINDS, type CleanupKind, type CleanupKindResult } from '@aidev/contracts';
import { type AuditJobResult, ENGINE_CLOSED, type JobContext } from './jobs.ts';
import {
  type AttachmentsItem, attachmentsDue, type CleanupItems, type CleanupPorts, type CleanupServices, DONE_SQL, ownTranscriptDir, regularFile, scanTranscripts, type SdkSessionItem,
  type TranscriptItem, transcriptRule, turnStat,
} from './cleanup-plan.ts';
import { abortError, yieldLoop } from './verify.ts';

/** Provider xoá hỏng liên tiếp chừng này phiên (CLI treo, không chạy được) → bỏ các phiên còn lại của provider đó. */
export const PROVIDER_FAILS_MAX = 3;
/** Các loại xoá (thân transcript, phiên SDK, đính kèm) ghi `data_cleanup` sau mỗi lô chừng này mục; nén không mất dữ liệu nên ghi một lần. */
export const CLEANUP_BATCH = 20;

const SESSION_SQL = `SELECT s.ended_at AS endedAt FROM sessions s WHERE s.id = ? AND ${DONE_SQL}`;
const SDK_IN_USE_SQL = `SELECT 1 AS n FROM agent_turns t JOIN step_runs r ON r.id = t.step_run_id JOIN sessions s ON s.id = r.session_id
  WHERE t.provider = ? AND t.sdk_session_id = ? AND NOT ${DONE_SQL} LIMIT 1`;
const SDK_OF_SQL = `SELECT DISTINCT t.provider, t.sdk_session_id AS sdkSessionId FROM agent_turns t JOIN step_runs r ON r.id = t.step_run_id
  WHERE r.session_id = ? AND t.sdk_session_id IS NOT NULL`;

/** Mục transcript còn đúng như lúc xem trước: session vẫn thuộc diện dọn loại này, thư mục và tệp là thật, không đổi. */
function unchanged(services: CleanupServices, home: string, i: TranscriptItem): boolean {
  const s = services.db.prepare(SESSION_SQL).get<{ endedAt: number }>(i.sessionId);
  if (!s || transcriptRule(services)(s.endedAt) !== i.kind || !ownTranscriptDir(home, i.sessionId)) return false;
  const st = turnStat(i.kind, i.file);
  return st !== null && st.bytes === i.bytes && st.mtimeMs === i.mtimeMs;
}

/**
 * Nén một tệp lượt: ghi `<tệp>.gz.part` (đẩy xuống đĩa), giải nén đọc lại so SHA-256 với bản gốc, kiểm lại mục rồi đổi tên và
 * xoá tệp gốc trong cùng một nhịp. Dừng ở bất kỳ đâu trước lúc đổi tên → tệp gốc nguyên vẹn; dừng giữa đổi tên và xoá → còn cả
 * hai tệp, chỗ đọc lấy tệp gốc (`listTurnFiles`) và lần dọn sau nén lại.
 */
async function gzipTurn(file: string, same: () => boolean, signal: AbortSignal): Promise<boolean> {
  const part = `${file}.gz.part`;
  fs.rmSync(part, { force: true }); // sót từ lần bị dừng; là liên kết thì chỉ gỡ liên kết
  try {
    const want = createHash('sha256');
    const got = createHash('sha256');
    const tee = async function* (src: AsyncIterable<Buffer>) {
      for await (const c of src) {
        want.update(c);
        yield c;
      }
    };
    await pipeline(fs.createReadStream(file), tee, zlib.createGzip(), fs.createWriteStream(part, { flags: 'wx', flush: true }), { signal });
    await pipeline(fs.createReadStream(part), zlib.createGunzip(), async (src: AsyncIterable<Buffer>) => {
      for await (const c of src) got.update(c);
    }, { signal });
    if (signal.aborted) throw abortError();
    if (want.digest('hex') !== got.digest('hex')) throw new Error('bản nén đọc lại không khớp tệp gốc');
    if (!same()) return false;
    fs.renameSync(part, `${file}.gz`);
    try {
      fs.unlinkSync(file);
    } catch (err) {
      fs.rmSync(`${file}.gz`, { force: true }); // tệp gốc đang bị giữ (Windows): trả lại như cũ
      throw err;
    }
    return true;
  } finally {
    fs.rmSync(part, { force: true });
  }
}

/** Xoá thân một lượt: tệp gốc, tệp nén và phần nén dở của đúng lượt đó; liên kết thì để nguyên. */
function purgeTurn(file: string): void {
  const raw = file.replace(/\.gz$/, '');
  for (const f of [raw, `${raw}.gz`, `${raw}.gz.part`]) if (regularFile(f)) fs.unlinkSync(f);
}

type SdkRef = Pick<SdkSessionItem, 'provider' | 'sdkSessionId'>;

/** Xoá một phiên SDK qua cổng của provider; trả số byte đã xoá, null = bỏ qua (còn session cần tới, không còn file). */
async function deleteSdk(services: CleanupServices, ports: CleanupPorts, i: SdkRef, signal: AbortSignal): Promise<number | null> {
  const p = ports.providers?.get(i.provider);
  if (!p?.sessionFilesSize || !p.deleteSessionFiles) return null;
  const { bytes } = await p.sessionFilesSize([i.sdkSessionId]);
  if (signal.aborted) throw abortError();
  // Kiểm sau khi đo, sát lúc xoá: session có thể được ghim, chạy tiếp trong lúc đo.
  if (bytes === 0 || services.db.prepare(SDK_IN_USE_SQL).get(i.provider, i.sdkSessionId)) return null;
  const { deleted } = await p.deleteSessionFiles([i.sdkSessionId]);
  if (deleted === 0) throw new Error(`provider ${i.provider} không xoá được file phiên`);
  return bytes;
}

interface KindRun {
  kind: CleanupKind;
  /** Mỗi mục một hàm: trả số byte đã dọn, null = bỏ qua. */
  jobs: (() => Promise<number | null>)[];
  actor: 'user' | 'system';
  step: () => void;
  onError: (err: unknown) => void;
}

/**
 * Dọn hết các mục của một loại, ghi event cho phần đã dọn: loại xoá sau mỗi lô `CLEANUP_BATCH` mục, còn lại lúc kết thúc, cả
 * khi bị huỷ giữa chừng. Tổng `items` / `bytes` các event của một lượt bằng kết quả trả về.
 */
async function runKind(services: CleanupServices, k: KindRun, signal: AbortSignal): Promise<CleanupKindResult> {
  const { kind, jobs, actor, step, onError } = k;
  const r: CleanupKindResult = { kind, items: 0, bytes: 0, skipped: 0 };
  const batch = kind === 'transcript_gzip' ? Infinity : CLEANUP_BATCH;
  let pending = { items: 0, bytes: 0 };
  let closed = false; // DB đã đóng: không ghi thêm
  const record = () => {
    if (closed || pending.items === 0) return;
    const payload = { kind, ...pending };
    services.events.transact((emit) => emit({ type: 'data_cleanup', actor, payload }));
    pending = { items: 0, bytes: 0 };
  };
  // Tắt engine: DB đóng ngay sau tín hiệu, nên ghi phần đã làm luôn tại đây.
  const onAbort = () => {
    if (signal.reason !== ENGINE_CLOSED) return;
    try {
      record();
    } catch (err) {
      onError(err);
    }
    closed = true;
  };
  signal.addEventListener('abort', onAbort);
  try {
    for (const job of jobs) {
      if (signal.aborted) break;
      services.events.assertWritable(); // khoá audit mất giữa chừng → dừng, không xoá tiếp mà không ghi được
      try {
        const bytes = await job();
        if (bytes === null) r.skipped += 1;
        else {
          r.items += 1;
          r.bytes += bytes;
          pending = { items: pending.items + 1, bytes: pending.bytes + bytes };
        }
      } catch (err) {
        if (signal.aborted) break;
        r.skipped += 1;
        if (kind === 'attachments') r.failed = (r.failed ?? 0) + 1;
        onError(err);
      }
      if (pending.items >= batch) record();
      step();
      await yieldLoop();
    }
  } finally {
    signal.removeEventListener('abort', onAbort);
    record();
  }
  if (signal.aborted) throw abortError();
  return r;
}

export interface Cleaner {
  /** Thân job `cleanup`; `actor` của event: `user` khi bấm "Dọn ngay", `system` khi chạy nền. */
  run(items: CleanupItems, actor: 'user' | 'system', ctx: JobContext): Promise<AuditJobResult<'cleanup'>>;
}

export function createCleaner(services: CleanupServices, ports: CleanupPorts): Cleaner {
  const onError = ports.onError ?? (() => {});
  const home = ports.home ?? '';
  /** Dọn một mục; trả số byte (theo cỡ lúc xem trước), null = bỏ qua. */
  const transcript = async (i: TranscriptItem, signal: AbortSignal): Promise<number | null> => {
    const same = () => unchanged(services, home, i);
    if (!same()) return null;
    if (i.kind === 'transcript_gzip') return (await gzipTurn(i.file, same, signal)) ? i.bytes : null;
    purgeTurn(i.file);
    ports.forget?.(i.sessionId);
    return i.bytes;
  };
  /** Mỗi lượt dọn một sổ lỗi chung cho mọi loại. */
  const sdkDeleter = (signal: AbortSignal) => {
    const fails = new Map<string, number>();
    return async (i: SdkRef) => {
      const n = fails.get(i.provider) ?? 0;
      if (n >= PROVIDER_FAILS_MAX) return null;
      fails.set(i.provider, n + 1);
      const bytes = await deleteSdk(services, ports, i, signal);
      fails.set(i.provider, 0);
      return bytes;
    };
  };
  /** File phiên SDK trước, vì có thể chứa bản sao ảnh: còn file nào thì đính kèm giữ nguyên và mục này là chưa xong (F18 R19). */
  const attachments = async (i: AttachmentsItem, deleteOne: (s: SdkRef) => Promise<unknown>): Promise<number | null> => {
    if (!attachmentsDue(services)(i.sessionId)) return null;
    for (const s of services.db.prepare(SDK_OF_SQL).all<SdkRef>(i.sessionId)) {
      await deleteOne(s);
      const left = await ports.providers?.get(s.provider)?.sessionFilesSize?.([s.sdkSessionId]);
      if (left?.bytes !== 0) throw new Error(`chưa xoá được file phiên ${s.provider} của session có đính kèm`);
    }
    if (!attachmentsDue(services)(i.sessionId)) return null; // được ghim trong lúc chờ
    ports.attachments?.clean(i.sessionId);
    return i.bytes;
  };
  /** Job bị huỷ nhả chỗ ngay nhưng còn đang dừng: lượt sau chờ nó dừng hẳn, không có hai lượt cùng đụng một tệp. */
  let tail: Promise<unknown> = Promise.resolve();
  return {
    run(items, actor, ctx) {
      const { signal } = ctx;
      const go = async () => {
        const total = items.transcripts.length + items.sdkSessions.length + items.attachments.length;
        const deleteOne = sdkDeleter(signal);
        let done = 0;
        ctx.progress(0, total);
        const kinds: CleanupKindResult[] = [];
        for (const kind of CLEANUP_KINDS) {
          const jobs = kind === 'sdk_session' ? items.sdkSessions.map((i) => () => deleteOne(i))
            : kind === 'attachments' ? items.attachments.map((i) => () => attachments(i, deleteOne))
            : items.transcripts.filter((t) => t.kind === kind).map((t) => () => transcript(t, signal));
          kinds.push(await runKind(services, { kind, jobs, actor, onError, step: () => ctx.progress(++done, total) }, signal));
        }
        return { kinds };
      };
      const out = tail.then(go);
      tail = out.catch(() => {});
      return out;
    },
  };
}

/** Chạy nền (plan F13 Q5): nhịp kiểm, thời gian rảnh cần có, khoảng cách hai lần chạy. */
export const IDLE_CHECK_MS = 60_000;
export const IDLE_AFTER_MS = 5 * 60_000;
export const IDLE_EVERY_MS = 24 * 60 * 60_000;

const LAST_EVENT_SQL = 'SELECT ts FROM events WHERE type = ? AND actor = COALESCE(?, actor) ORDER BY id DESC LIMIT 1';
const RUNNING_SQL = "SELECT 1 AS n FROM sessions WHERE state = 'running' LIMIT 1";

/**
 * Nén transcript khi app rảnh: không session nào `running` trong 5 phút, tối đa một lần mỗi 24 giờ. Chỉ nén; xoá thân transcript
 * và file phiên SDK luôn cần người dùng xem trước và xác nhận. Khoá audit không ghi được → không nén. Trả hàm kiểm một nhịp.
 */
export function idleGzip(services: CleanupServices, ports: CleanupPorts, start: (items: CleanupItems) => void): () => Promise<void> {
  const lastEvent = (type: string, actor: string | null) => services.db.prepare(LAST_EVENT_SQL).get<{ ts: number }>(type, actor)?.ts ?? -Infinity;
  const startedAt = services.now();
  let last = lastEvent('data_cleanup', 'system');
  return async () => {
    const now = services.now();
    if (!ports.home || now - last < IDLE_EVERY_MS || now - Math.max(startedAt, lastEvent('session_state', null)) < IDLE_AFTER_MS) return;
    if (services.db.prepare(RUNNING_SQL).get() || services.events.status().state !== 'ok') return;
    last = now;
    const transcripts = (await scanTranscripts(services, ports.home, ports.onError ?? (() => {}))).filter((t) => t.kind === 'transcript_gzip');
    if (transcripts.length > 0) start({ transcripts, sdkSessions: [], attachments: [] });
  };
}
