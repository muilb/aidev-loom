// Địa chỉ `origin` của project (F10 R5): nơi lấy về và nơi đẩy lên ghi nhận lúc thêm project là mốc kiểm trước khi đẩy commit PR bài học và xoá branch
// trên remote. Lúc này khác mốc → không tự ghi, người dùng xác nhận một lần (`project.confirmOrigin`), kể cả khi repo thật sự chuyển địa chỉ.
import { type ApiInput, originIsRepo, originMatches } from '@aidev/contracts';
import type { KernelServices } from '@aidev/kernel';
import { projectFail } from './register.ts';
import { redactOrigin } from './remote.ts';
import type { OriginRecord, RepoInspector } from './repo-port.ts';
import type { ProjectMeta, ProjectRow, ProjectStore } from './store.ts';

const same = (a: OriginRecord | null, b: OriginRecord | null): boolean => JSON.stringify(a) === JSON.stringify(b);

/**
 * Đọc lại `origin`. Khớp mốc → bỏ câu hỏi cũ. Project thêm trước khi app ghi nhận (chưa có mốc): mọi địa chỉ là repo `remote` thì ghi luôn, khác thì hỏi.
 * Khác mốc → giữ địa chỉ lúc này để hỏi, không ghi đè mốc. Không đọc được → để nguyên.
 */
export async function withOriginCheck(db: KernelServices['db'], store: ProjectStore, repo: Pick<RepoInspector, 'origin'> | undefined, row: ProjectRow): Promise<ProjectRow> {
  const { remote, origin: kept, originToConfirm: asked } = row.meta;
  if (!repo?.origin || remote === null) return row;
  const now = redactOrigin(await repo.origin(row.path).catch(() => null));
  if (now === null) return row;
  const ok = kept !== null ? originMatches(now, kept) : originIsRepo(now, remote);
  const patch: Partial<ProjectMeta> = ok ? { ...(kept === null && { origin: now }), originToConfirm: null } : { originToConfirm: now };
  if (ok ? kept !== null && asked === null : same(asked, now)) return row;
  return db.tx(() => store.patch(row.id, () => patch)) ?? row;
}

/** Người dùng xác nhận đúng địa chỉ đã hiện; đọc lại ngay lúc bấm, khác thì không ghi làm mốc, chỉ cập nhật địa chỉ cần hỏi. */
export async function confirmOrigin(services: Pick<KernelServices, 'db' | 'events'>, store: ProjectStore, repo: RepoInspector, row: ProjectRow, input: ApiInput<'project.confirmOrigin'>): Promise<ProjectRow> {
  const now = redactOrigin(await repo.origin?.(row.path).catch(() => null));
  if (now === null || !same(now, { fetch: input.fetch, push: input.push })) {
    // Ghi địa chỉ vừa đọc để màn hình hiện ngay và bấm lại được (hay tắt ô nếu origin đã về địa chỉ cũ).
    await withOriginCheck(services.db, store, repo, row);
    throw projectFail('conflict', 'Địa chỉ origin đã đổi từ lúc hiện. Mở lại trang project rồi xác nhận lại.', { reason: 'origin_changed' });
  }
  return services.events.transact((emit) => {
    const next = store.patch(row.id, () => ({ origin: now, originToConfirm: null })) ?? row;
    const text = (o: OriginRecord | null) => (o === null ? null : `fetch: ${o.fetch.join(', ')}; push: ${o.push.join(', ')}`);
    emit({ type: 'project_updated', actor: 'user', payload: { projectId: row.id, changes: { origin: { before: text(row.meta.origin), after: text(now) ?? '' } } } });
    return next;
  });
}
