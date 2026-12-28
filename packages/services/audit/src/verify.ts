// `audit.verify` (F13 R4, T-13-03; AC-13-01, AC-13-02, AC-13-12): xác minh chuỗi event chạy nền. Đọc neo một lần và chốt
// `maxId` lúc bắt đầu (event / neo ghi sau đó không vào lần kiểm này, nên không báo `truncated` sai), đọc theo lô 500 dòng
// (INV-11), nhường event loop giữa các lô, báo tiến độ `{done, total}`, dừng ở lô kế tiếp khi bị huỷ. Bộ kiểm dựng trong
// lõi (`EventLog.verifier`): khoá audit không ra khỏi lõi.
import { MAX_PAGE_LIMIT } from '@aidev/contracts';
import { type AuditAnchor, type KernelServices, readEventRows, type Verifier } from '@aidev/kernel';
import type { AuditJobResult, JobContext } from './jobs.ts';

/** Cổng đọc neo `logs/audit-anchors.log` (engine-host): bỏ dòng hỏng, file thiếu → `[]`. */
export interface AnchorSource {
  read(): readonly Pick<AuditAnchor, 'id' | 'hash'>[];
}

type VerifyOutput = AuditJobResult<'verify'>;

/** Nhường event loop giữa hai lô: engine vẫn trả lời query trong lúc job chạy (plan F13 §9). */
export const yieldLoop = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

/** Lỗi khi job dừng vì bị huỷ (kết quả bị bộ chạy job bỏ). */
export function abortError(): Error {
  return new Error('job đã bị huỷ');
}

/**
 * Chuẩn bị lần xác minh (gọi đồng bộ trong handler, trước khi job chạy): đọc neo rồi mới chốt `maxId`, nên mọi neo đã đọc
 * đều ≤ `maxId` khi chuỗi còn đủ. Không có khoá audit → `verifier` ném `audit_unavailable` ngay cho bên gọi.
 */
export function prepareVerify(services: Pick<KernelServices, 'db' | 'events'>, anchors: AnchorSource | undefined) {
  const verifier = services.events.verifier(anchors?.read() ?? []);
  const head = services.db.prepare('SELECT COALESCE(MAX(id), 0) AS maxId, COUNT(*) AS total FROM events').get<{ maxId: number; total: number }>();
  return { verifier, maxId: head?.maxId ?? 0, total: head?.total ?? 0 };
}

/** Thân job: kiểm từng lô tới `maxId`; kết quả theo `VerifyResultSchema` (bỏ `keysSeen` nội bộ của lõi). */
export async function runVerify(
  db: KernelServices['db'],
  job: { verifier: Verifier; maxId: number; total: number },
  ctx: JobContext,
): Promise<VerifyOutput> {
  const { verifier, maxId, total } = job;
  let after = 0;
  let done = 0;
  ctx.progress(0, total);
  while (after < maxId) {
    if (ctx.signal.aborted) throw abortError();
    const rows = readEventRows(db, after, MAX_PAGE_LIMIT).filter((r) => r.id <= maxId);
    if (rows.length === 0) break;
    const intact = verifier.push(rows);
    after = rows.at(-1)?.id ?? maxId;
    done += rows.length;
    ctx.progress(done, total);
    if (!intact) break;
    await yieldLoop();
  }
  if (ctx.signal.aborted) throw abortError();
  const r = verifier.finish();
  if (r.status !== 'ok') return r;
  return { status: 'ok', count: r.count, lastId: r.lastId, macUnverified: r.macUnverified };
}
