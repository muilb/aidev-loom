// Cổng mà `engine-host` nối vào service-board.
import type { BoardSettings, StationKeyOutcome } from '@aidev/contracts';
import type { KernelRouter } from '@aidev/kernel';

export interface BoardDeps {
  /** Nhóm `settings.board`. `write` gộp vào phần đã lưu, gọi được trong transaction của bên gọi. */
  settings: { get(): BoardSettings; write(patch: Partial<BoardSettings>): void };
  /** Khoá máy do main cất (R31). `check` thử cất mà không đổi khoá; `save` báo xong thì khoá mới dùng được; `clear` ngừng dùng ngay. */
  key: { current(): string | null; check(): Promise<StationKeyOutcome>; save(key: string): Promise<StationKeyOutcome>; clear(): Promise<StationKeyOutcome> };
}
export type BoardServices = Pick<KernelRouter['services'], 'db' | 'events' | 'now'>;
