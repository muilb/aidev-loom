// `audit.export` (F13 R6, T-13-06; AC-13-03, AC-13-13 phần xuất, INV-03, INV-12): xuất JSONL theo bộ lọc của màn Audit
// (`auditEventQuery`, cùng bộ lọc → cùng tập event với `audit.list`). Đọc theo lô 500 dòng tới `maxId` chốt lúc bắt đầu,
// ghi luồng ra `<path>.part` có backpressure rồi đổi tên; huỷ / lỗi → xoá file tạm. Kèm transcript: đọc từng tệp lượt
// (cả `.jsonl.gz`), che secret lại như gói chẩn đoán. Xong → event `audit_exported` `actor=user`; khoá audit không ghi được
// → vẫn xuất, `auditRecorded: false` (plan F13 Q6).
import { once } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { ApiFailure, type ApiParsedInput, apiError, MAX_PAGE_LIMIT, REDACTED } from '@aidev/contracts';
import { auditApiError, type EventRow, type KernelServices, listTurnFiles, readTurnText } from '@aidev/kernel';
import { collectSecrets, makeScrubber } from '@aidev/service-diagnostics';
import { auditEventQuery } from '@aidev/service-views';
import type { AuditJobResult, JobContext } from './jobs.ts';
import { abortError, yieldLoop } from './verify.ts';

type ExportInput = ApiParsedInput<'audit.export'>;
type ExportOutput = AuditJobResult<'export'>;

/** Cổng xuất: `<AIDEV_HOME>` (transcript ở `sessions/<id>/transcript/`) và tên biến env chứa khoá cần che. */
export interface ExportPorts {
  home?: string | undefined;
  secretEnvKeys?: () => readonly string[];
  env?: Readonly<Record<string, string | undefined>>;
}

export interface ExportJob {
  input: ExportInput;
  query: { sql: string; params: (string | number)[] };
  maxId: number;
  total: number;
}

/** Như gói chẩn đoán: khoá có tên giống secret mang chuỗi → `[REDACTED]`. */
const SECRET_KEY_RE = /(?:api[_-]?key|token|secret|password|passwd|credential|authorization|cookie)/i;

function scrubDeep(v: unknown, scrub: (s: string) => string): unknown {
  if (typeof v === 'string') return scrub(v);
  if (Array.isArray(v)) return v.map((x) => scrubDeep(x, scrub));
  if (typeof v === 'object' && v !== null) {
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, SECRET_KEY_RE.test(k) && typeof x === 'string' ? REDACTED : scrubDeep(x, scrub)]));
  }
  return v;
}

/**
 * Dòng event của file xuất (plan F13 §4): giữ `hash` / `mac` để kiểm ngoài app. Payload hỏng (không parse được) không làm
 * hỏng bản xuất: `payload: null` kèm `payloadJson` nguyên văn (vẫn tính lại được hash); loại event lạ giữ nguyên chuỗi.
 */
export function eventLine(r: EventRow): string {
  const base = { kind: 'event', id: r.id, ts: r.ts, sessionId: r.sessionId, type: r.type, actor: r.actor };
  const chain = { keyId: r.keyId, hashPrev: r.hashPrev, hash: r.hash, mac: r.mac };
  try {
    return JSON.stringify({ ...base, payload: JSON.parse(r.payloadJson) as unknown, ...chain });
  } catch {
    return JSON.stringify({ ...base, payload: null, payloadJson: r.payloadJson, ...chain });
  }
}

const ROW_COLUMNS =
  'e.id, e.ts, e.session_id AS sessionId, e.type, e.actor, e.payload_json AS payloadJson, e.key_id AS keyId, ' +
  'e.hash_prev AS hashPrev, e.hash, e.mac';

/**
 * Kiểm đầu vào và chốt phạm vi (đồng bộ trong handler, trước khi tạo job): `path` (hoặc `<path>.part`) đã tồn tại →
 * `conflict` `path_exists`; thư mục cha không có → `invalid_input` `target_not_writable`; kèm transcript mà engine không
 * biết `<AIDEV_HOME>` → `unsupported` `not_configured`.
 */
export function prepareExport(services: Pick<KernelServices, 'db'>, input: ExportInput, ports: ExportPorts): ExportJob {
  if (fs.existsSync(input.path) || fs.existsSync(`${input.path}.part`)) {
    throw new ApiFailure(apiError('conflict', 'File xuất đã tồn tại', { reason: 'path_exists' }));
  }
  const dirOk = fs.statSync(path.dirname(input.path), { throwIfNoEntry: false })?.isDirectory() === true;
  if (!dirOk) throw new ApiFailure(apiError('invalid_input', 'Không ghi được vào thư mục đã chọn', { reason: 'target_not_writable' }));
  if (input.includeTranscripts && !ports.home) {
    throw new ApiFailure(apiError('unsupported', 'Engine chưa biết thư mục transcript', { reason: 'not_configured' }));
  }
  const query = auditEventQuery(input.filter);
  const maxId = services.db.prepare('SELECT COALESCE(MAX(id), 0) AS maxId FROM events').get<{ maxId: number }>()?.maxId ?? 0;
  const total = services.db.prepare(`SELECT COUNT(*) AS n ${query.sql} AND e.id <= ?`).get<{ n: number }>(...query.params, maxId)?.n ?? 0;
  return { input, query, maxId, total };
}

/** Ghi có backpressure: buffer đầy → chờ `drain` (lỗi stream trong lúc chờ → ném). */
async function write(out: fs.WriteStream, chunk: string): Promise<void> {
  if (out.errored) throw out.errored; // stream đã hỏng thì `drain` không bao giờ tới
  if (!out.write(chunk)) await once(out, 'drain');
}

async function writeEvents(db: KernelServices['db'], job: ExportJob, out: fs.WriteStream, ctx: JobContext, sessions: Set<string> | null) {
  const stmt = db.prepare(`SELECT ${ROW_COLUMNS} ${job.query.sql} AND e.id > ? AND e.id <= ? ORDER BY e.id LIMIT ?`);
  let after = 0;
  let done = 0;
  ctx.progress(0, job.total);
  for (;;) {
    if (ctx.signal.aborted) throw abortError();
    const rows = stmt.all<EventRow>(...job.query.params, after, job.maxId, MAX_PAGE_LIMIT);
    if (rows.length === 0) break;
    await write(out, rows.map((r) => `${eventLine(r)}\n`).join(''));
    for (const r of rows) if (sessions && r.sessionId !== null) sessions.add(r.sessionId);
    after = rows.at(-1)?.id ?? job.maxId;
    done += rows.length;
    ctx.progress(done, job.total);
    await yieldLoop();
  }
  return done;
}

/** Nội dung tệp lượt; tệp vừa được nén / xoá khi dọn dữ liệu (chạy song song) → đọc bản nén, không còn bản nào → rỗng. */
function turnText(file: string): string {
  for (const f of [file, `${file}.gz`]) {
    try {
      return readTurnText(f);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
    }
  }
  return '';
}

/** Transcript của các session có event trong bản xuất, từng tệp lượt, mỗi chuỗi đã che lại (INV-12). */
async function writeTranscripts(home: string, sessions: Set<string>, out: fs.WriteStream, ctx: JobContext, scrub: (s: string) => string) {
  for (const sessionId of [...sessions].sort()) {
    for (const t of listTurnFiles(home, sessionId)) {
      if (ctx.signal.aborted) throw abortError();
      const lines: string[] = [];
      for (const raw of turnText(t.file).split('\n')) {
        if (raw.trim() === '') continue;
        let l: { ts?: unknown; item?: unknown };
        try {
          l = JSON.parse(raw) as { ts?: unknown; item?: unknown };
        } catch {
          continue; // dòng cuối ghi dở khi crash
        }
        const row = { kind: 'transcript', sessionId, stepRunId: t.stepRunId, turn: t.turn, ts: l.ts, item: scrubDeep(l.item, scrub) };
        lines.push(`${JSON.stringify(row)}\n`);
      }
      if (lines.length > 0) await write(out, lines.join(''));
      await yieldLoop();
    }
  }
}

/** Ghi event `audit_exported`; khoá audit không ghi được → `false` (Q6). */
function recordExport(services: Pick<KernelServices, 'events'>, input: ExportInput, count: number): boolean {
  try {
    services.events.transact((emit) =>
      emit({ type: 'audit_exported', actor: 'user', payload: { filter: input.filter, count, includeTranscripts: input.includeTranscripts } }));
    return true;
  } catch (err) {
    if (auditApiError(err)) return false;
    throw err;
  }
}

/** Thân job xuất. File tạm luôn bị xoá khi không xong trọn (huỷ, lỗi, tắt engine). */
export async function runExport(
  services: Pick<KernelServices, 'db' | 'events'>,
  job: ExportJob,
  ctx: JobContext,
  ports: ExportPorts,
): Promise<ExportOutput> {
  const { input } = job;
  const part = `${input.path}.part`;
  const out = fs.createWriteStream(part, { flags: 'wx' });
  // Giữ lỗi stream (không để `error` không ai nghe làm sập engine); `opened` = file tạm do job này tạo, mới được xoá.
  let failed: unknown = null;
  let opened = false;
  out.on('error', (e) => void (failed ??= e));
  try {
    await once(out, 'open');
    opened = true;
    const sessions = input.includeTranscripts ? new Set<string>() : null;
    const count = await writeEvents(services.db, job, out, ctx, sessions);
    if (sessions && ports.home) {
      const projectRoots = services.db.prepare('SELECT path FROM projects').all<{ path: string }>().map((p) => p.path);
      const secrets = collectSecrets({ env: ports.env ?? process.env, secretEnvKeys: ports.secretEnvKeys?.() ?? [], projectRoots });
      await writeTranscripts(ports.home, sessions, out, ctx, makeScrubber(secrets));
    }
    out.end();
    await once(out, 'close');
    if (failed) throw failed;
    if (ctx.signal.aborted) throw abortError();
    if (fs.existsSync(input.path)) throw new ApiFailure(apiError('conflict', 'File xuất đã tồn tại', { reason: 'path_exists' }));
    fs.renameSync(part, input.path);
    const auditRecorded = recordExport(services, input, count);
    return { path: input.path, count, bytes: out.bytesWritten, auditRecorded };
  } catch (err) {
    if (!out.closed) {
      out.destroy();
      await once(out, 'close').catch(() => {});
    }
    if (opened) fs.rmSync(part, { force: true });
    throw err;
  }
}
