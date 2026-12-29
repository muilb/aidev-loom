// Cổng mà `engine-host` nối vào service-board.
import type { ApiOutput, BoardSettings, ExpectedWorkflow, StationKeyOutcome } from '@aidev/contracts';
import type { KernelRouter } from '@aidev/kernel';

/** `version: null` = không đọc được workflow, luôn kèm `blocked`. */
export interface WorkflowVersion {
  version: ExpectedWorkflow | null;
  blocked: ApiOutput<'board.acceptPreview'>['items'][number]['blocked'];
  /** Mọi vai trò workflow dùng đều có agent chạy được: đã cài, đã đăng nhập. */
  agentReady: boolean;
}

export interface BoardDeps {
  /** Lỗi ở việc chạy nền, không thuộc lệnh nào. */
  onError?: ((err: unknown) => void) | undefined;
  /** Nhóm `settings.board`. `write` gộp vào phần đã lưu, gọi được trong transaction của bên gọi; `onEdited`: người dùng vừa sửa ở `settings.update`. */
  settings: { get(): BoardSettings; write(patch: Partial<BoardSettings>): void; onEdited(listener: () => void): void };
  /** Khoá máy do main cất (R31). `check` thử cất mà không đổi khoá; `save` báo xong thì khoá mới dùng được; `clear` ngừng dùng ngay. */
  key: { current(): string | null; check(): Promise<StationKeyOutcome>; save(key: string): Promise<StationKeyOutcome>; clear(): Promise<StationKeyOutcome> };
  /** Bản workflow mà `session.create` sẽ chạy cho project lúc này, và vì sao chưa chạy được. Không ném lỗi. */
  workflow(projectId: string, workflowId: string): Promise<WorkflowVersion>;
  projects: {
    /** Mọi project còn trong app đã ghép với trạm. */
    linked(): string[];
    /** Project còn trong app; `remote` đã bỏ thông tin đăng nhập. */
    get(projectId: string): LocalProject | undefined;
    /** Ghi project đã ghép (R3), gọi trong transaction của bên gọi. Vắng → `board.linkProject` trả `unsupported`. */
    link?: ((projectId: string, stationProjectId: string | null) => void) | undefined;
  };
}
export interface LocalProject {
  remote: string | null;
  /** Project trên trạm đã ghép. */
  linkedId: string | null;
}
export type BoardServices = Pick<KernelRouter['services'], 'db' | 'events' | 'now' | 'bus'>;
