// Cổng mà `service-board` nối vào (ADR-024).
import type { BoardSettings, BoardSnapshot, Card, ReworkPr } from '@aidev/contracts';
import type { KernelRouter } from '@aidev/kernel';

/**
 * Cổng 1: bảng của một project, theo cách đọc của máy (R24). `take`: để lấy việc; `null` hoặc lỗi = không có bản đủ mới, không lấy việc ở
 * project này. `explain`: máy đang không nối nên chỉ cần nói vì sao chờ; trả bản cuối, cũ mấy cũng được, và không hỏi trạm.
 */
export type ReadBoard = (projectId: string, why: 'take' | 'explain') => Promise<BoardSnapshot | null>;

/** Lần nhận của một thẻ và workflow nó sẽ chạy, lúc này. */
export interface FoundCard {
  accepted: boolean;
  /** Vì sao workflow chưa chạy được trên máy này. */
  blocked: string | null;
  agentReady: boolean;
  /** Lần sửa chưa bắt đầu được vì PR của nó (R23, R23c). */
  pr: ReworkPr['block'];
}
/** Cổng 2: thẻ người dùng đã nhận (R10, R11). */
export interface AcceptedCards {
  /** Thẻ của người này đang chờ bắt đầu, theo thứ tự trên bảng. */
  candidates(board: BoardSnapshot): Card[];
  lookup(projectId: string, cards: readonly Card[]): Promise<(card: Card) => FoundCard>;
}

/** Phần của cổng `engine-host` đã nối cho `service-board` mà gói này dùng tới. */
export interface TakeDeps {
  settings: { get(): BoardSettings; write(patch: Partial<BoardSettings>): void };
  sessions: {
    cancel(sessionId: string): Promise<void>;
    /** Session sửa theo góp ý trên PR (F10 R14): không gắn với thẻ nào, nhưng "Dừng hết" cũng dừng (R17). */
    fixes: {
      ids(): string[];
      /** Việc giao sửa đang chạy dở không được tạo session nữa. */
      stopStarting(): void;
    };
  };
  projects: { linked(): string[]; get(projectId: string): { linkedId: string | null } | undefined };
  onError?: ((err: unknown) => void) | undefined;
}
export type TakeServices = Pick<KernelRouter['services'], 'db' | 'now' | 'bus'>;
