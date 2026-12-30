// Cổng mà `engine-host` nối vào service-board.
import type { ApiInput, ApiOutput, BoardSettings, ExpectedWorkflow, StationKeyOutcome } from '@aidev/contracts';
import type { KernelRouter } from '@aidev/kernel';

/** `version: null` = không đọc được workflow, luôn kèm `blocked`. */
export interface WorkflowVersion {
  version: ExpectedWorkflow | null;
  blocked: ApiOutput<'board.acceptPreview'>['items'][number]['blocked'];
  /** Mọi vai trò workflow dùng đều có agent chạy được: đã cài, đã đăng nhập. */
  agentReady: boolean;
}

export type NewSession = ApiInput<'session.create'>;
/** Tạo session từ thẻ, qua cùng cổng `session.create` với hộp Session mới (R16). */
export interface SessionPort {
  /** Trần token của một session trong cài đặt app (F12 R9). */
  tokenCap(): number;
  /** Workflow có tham số `approvePlan` kiểu đúng/sai (R7). Không đọc được workflow → ném lỗi. */
  hasPlanApproval(projectId: string, workflowId: string, forkFrom: string | null): Promise<boolean>;
  /** Trả mã session; lỗi giữ nguyên mã của `session.create`. `forkFrom`: tách ra từ commit cuối của session đó (F10 R8). */
  create(input: NewSession, forkFrom: string | null): Promise<string>;
  cancel(sessionId: string): Promise<void>;
  /** Session sửa theo góp ý trên PR (F10 R14), để "Dừng hết" dừng và đếm cả chúng (R17). */
  fixes: { ids(): string[]; stopStarting(): void };
}

export interface BoardDeps {
  /** Nhóm `settings.board`. `write` gộp vào phần đã lưu, gọi được trong transaction của bên gọi; `onEdited`: người dùng vừa sửa ở `settings.update`. */
  settings: { get(): BoardSettings; write(patch: Partial<BoardSettings>): void; onEdited(listener: () => void): void };
  /** Khoá máy do main cất (R31). `check` thử cất mà không đổi khoá; `save` báo xong thì khoá mới dùng được; `clear` ngừng dùng ngay. */
  key: { current(): string | null; check(): Promise<StationKeyOutcome>; save(key: string): Promise<StationKeyOutcome>; clear(): Promise<StationKeyOutcome> };
  /** Bản workflow mà `session.create` (có `forkFrom`: `session.fork`) sẽ chạy lúc này, và vì sao chưa chạy được. Không ném lỗi.
   * `fork_lost`: không tách được từ `forkFrom` nữa, chỉ còn cách làm lại từ branch base (R23b). */
  workflow(projectId: string, workflowId: string, forkFrom: string | null): Promise<WorkflowVersion | 'fork_lost'>;
  sessions: SessionPort;
  /** Lỗi không của lệnh nào đang chờ trả lời. */
  onError?: ((err: unknown) => void) | undefined;
  projects: {
    /** Mọi project còn trong app đã ghép với trạm. */
    linked(): string[];
    /** Project còn trong app; `remote` đã bỏ thông tin đăng nhập. */
    get(projectId: string): LocalProject | undefined;
    /** Ghi project đã ghép (R3), gọi trong transaction của bên gọi. `false` = project vừa bị gỡ khỏi app, chưa ghi gì. */
    link(projectId: string, stationProjectId: string | null): boolean;
  };
}
export interface LocalProject {
  remote: string | null;
  /** Project trên trạm đã ghép. */
  linkedId: string | null;
}
export type BoardServices = Pick<KernelRouter['services'], 'db' | 'events' | 'now' | 'bus'>;
