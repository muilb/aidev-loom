// `project.diskUsage` (F12 R3d, T-12-32): dung lượng worktree của project và thư mục cache dùng chung (F08 R1b).
// Không làm chậm lúc mở tab: query trả ngay số của lần đo gần nhất (giữ trong bộ nhớ theo project) hoặc `measuring`;
// chưa có / đã cũ / `refresh` thì bắt đầu một lượt đo nền (mỗi project tối đa một lượt), dùng `dirUsage` của
// `adapters/git` (cùng hàm đo worktree lúc tạo và lúc dọn) với trần số mục + thời gian chung cho cả lượt.
// Lượt đo lỗi: trả `failed` (kèm số của lần thành công trước, nếu có, như contracts ghi) và không tự đo lại tới khi lỗi
// cũ hơn `freshMs`; `refresh` thì đo lại ngay. Nhờ vậy UI hỏi lại không biến thành vòng đo mỗi giây.
import path from 'node:path';
import { dirUsage, type DirUsage } from '@aidev/adapter-git';
import { ApiFailure, apiError, type ApiOutput } from '@aidev/contracts';
import type { KernelRouter, KernelServices } from '@aidev/kernel';
import { createProjectStore, sessionWorkspaces } from '@aidev/service-project';

type Usage = ApiOutput<'project.diskUsage'>;
type Part = NonNullable<Usage['cache']>;

export interface DiskUsageLimits {
  /** Tổng số mục (file + thư mục) một lượt duyệt, cho cả worktree lẫn cache. */
  maxEntries: number;
  /** Thời gian tối đa một lượt (ms). */
  maxMs: number;
  /** Số đo (hoặc lần lỗi) cũ hơn chừng này thì lần gọi sau bắt đầu đo lại (ms). */
  freshMs: number;
}

export const DISK_USAGE_LIMITS: DiskUsageLimits = { maxEntries: 1_000_000, maxMs: 20_000, freshMs: 5 * 60_000 };

export interface DiskUsageDeps {
  services: Pick<KernelServices, 'db' | 'now'>;
  /** `<AIDEV_HOME>`: cache ở `cache/<projectId>/`. */
  home: string;
  limits?: Partial<DiskUsageLimits>;
  /** Đồng hồ đơn điệu cho trần thời gian; vắng = `performance.now`. */
  clock?: () => number;
  onError?: ((err: unknown) => void) | undefined;
  /** Hàm đo một cây thư mục; vắng = `dirUsage` của `adapters/git` (test thay để giả lỗi, đếm số lần đo). */
  measureDir?: typeof dirUsage;
}

interface Slot {
  last: Pick<Usage, 'measuredAt' | 'worktrees' | 'cache'>;
  /** Lúc lượt đo gần nhất lỗi (`services.now`); null = lượt gần nhất thành công / chưa đo. */
  failedAt: number | null;
  running: Promise<void> | null;
}

const part = (u: DirUsage): Part => ({ bytes: u.bytes, files: u.files, complete: u.complete });

/** Bộ đo theo project; `close()` huỷ lượt đang chạy và không nhận lượt mới. */
export function createDiskUsage(deps: DiskUsageDeps) {
  const limits = { ...DISK_USAGE_LIMITS, ...deps.limits };
  const clock = deps.clock ?? (() => performance.now());
  const measureDir = deps.measureDir ?? dirUsage;
  const slots = new Map<string, Slot>();
  const abort = new AbortController();

  async function measure(projectId: string): Promise<Pick<Usage, 'worktrees' | 'cache'>> {
    const deadline = clock() + limits.maxMs;
    let left = limits.maxEntries;
    const one = async (dir: string): Promise<DirUsage> => {
      const u = await measureDir(dir, { maxEntries: left, deadline, clock, signal: abort.signal });
      left = Math.max(0, left - u.entries);
      return u;
    };
    const wt = { bytes: 0, files: 0, complete: true, count: 0 };
    const seen = new Set<string>();
    for (const s of sessionWorkspaces(deps.services, projectId)) {
      if (seen.has(s.path)) continue;
      seen.add(s.path);
      const u = await one(s.path);
      if (u.exists) wt.count += 1;
      wt.bytes += u.bytes;
      wt.files += u.files;
      wt.complete &&= u.complete;
    }
    return { worktrees: wt, cache: part(await one(path.join(deps.home, 'cache', projectId))) };
  }

  function start(projectId: string, slot: Slot): void {
    slot.running = measure(projectId).then(
      (r) => {
        slot.last = { measuredAt: deps.services.now(), ...r };
        slot.failedAt = null;
      },
      (err: unknown) => {
        slot.failedAt = deps.services.now();
        deps.onError?.(err);
      },
    ).finally(() => {
      slot.running = null;
    });
  }

  /** Đến lúc đo lại: chưa có số, hoặc lần gần nhất (lỗi nếu lỗi, không thì lần có số) đã cũ hơn `freshMs`. */
  function due(slot: Slot): boolean {
    const at = slot.failedAt ?? slot.last.measuredAt;
    return at === null || deps.services.now() - at >= limits.freshMs;
  }

  return {
    /** Trả ngay; bắt đầu đo nền khi đến hạn (`due`) hoặc `refresh`. Project không có / đã gỡ → `not_found`. */
    query(projectId: string, refresh = false): Usage {
      if (!createProjectStore(deps.services.db).getActive(projectId)) {
        throw new ApiFailure(apiError('not_found', 'Không có project', { reason: 'project_not_found' }));
      }
      let slot = slots.get(projectId);
      if (!slot) {
        slot = { last: { measuredAt: null, worktrees: null, cache: null }, failedAt: null, running: null };
        slots.set(projectId, slot);
      }
      if (!slot.running && !abort.signal.aborted && (refresh || due(slot))) start(projectId, slot);
      return { state: slot.running ? 'measuring' : slot.failedAt !== null ? 'failed' : 'ready', ...slot.last };
    },
    /** Chờ lượt đang chạy của project (test). */
    settled: (projectId: string): Promise<void> => slots.get(projectId)?.running ?? Promise.resolve(),
    close(): void {
      abort.abort();
    },
  };
}

/** Đăng ký `project.diskUsage`; tắt engine (`onClose`) thì huỷ lượt đo dở. */
export function registerDiskUsageHandler(router: KernelRouter, deps: Omit<DiskUsageDeps, 'services'> & { onClose?: ((stop: () => void) => void) | undefined }): void {
  const usage = createDiskUsage({ ...deps, services: router.services });
  deps.onClose?.(() => usage.close());
  router.handle('project.diskUsage', ({ projectId, refresh }) => usage.query(projectId, refresh));
}
