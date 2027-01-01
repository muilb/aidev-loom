// Port ghi nhớ tạm của runner (F15 R34–R36, ADR-043): `service-memory-notes` quyết bước nào bỏ qua và lưu gì, lõi gọi đúng chỗ và ghi trong
// transaction của mình (INV-03). Engine-host nối; chưa nối → không lưu gì, bước có `notes` chạy như bước thường.
import type { WorkflowStep } from '@aidev/contracts';
import type { Emit } from '@aidev/event-log';

export interface NotesAt { sessionId: string; step: WorkflowStep }

export interface NotesPort {
  /** Vì sao bước có `notes: true` không chạy (R34, R36); null = chạy. Gọi trước mỗi lần chạy bước. */
  skip(at: NotesAt): string | null;
  /** Đọc `notes` trong output của bước, trước transaction vì phải hỏi git. null = không có gì để lưu. Không ném. */
  read(at: NotesAt & { stepRunId: string; output: unknown }): Promise<((emit: Emit) => void) | null>;
  /** Session vừa `failed` hay `succeeded`, trong transaction đổi trạng thái (R35). Không ném. */
  ended(emit: Emit, sessionId: string): void;
}
