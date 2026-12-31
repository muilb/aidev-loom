// Cổng của phần giao sửa (ADR-030 mục 6): góp ý đã lưu và lịch đọc ở `service-pr-feedback`, `engine-host` nối. Hai gói không import nhau.
import type { PrFeedbackItem, PrFeedbackTarget, PrReadError, PrReading } from '@aidev/contracts';
import type { SessionRow } from '@aidev/kernel';

/** PR do máy này tạo; `sessionId`: session đẩy gần nhất. */
export interface FixPr {
  prUrl: string;
  projectId: string;
  sessionId: string;
}
/** Lần đọc PR gần nhất. */
export interface FixReading {
  /** null = chưa đọc được lần nào. */
  reading: PrReading | null;
  /** Lý do lần đọc gần nhất không được. */
  error: PrReadError | null;
  /** Điều kiện của R8b mà lịch sử commit không đạt. */
  newPrReason: PrFeedbackTarget['newPrReason'];
}
export interface FeedbackPort {
  /** PR của session; null = không có PR do máy này tạo. */
  prOf(sessionId: string): FixPr | null;
  /** Session sửa chưa kết thúc của PR. */
  running(prUrl: string): string | null;
  /** Session gốc của các lần sửa: mang yêu cầu chưa ghép góp ý. */
  origin(sessionId: string): SessionRow;
  latest(prUrl: string): FixReading | null;
  /** Đọc lại PR từ GitHub. */
  refresh(pr: FixPr): Promise<void>;
  /** Ghi góp ý đã giao; chạy trong transaction của bên gọi. */
  give(sessionId: string, prUrl: string, items: readonly Pick<PrFeedbackItem, 'id' | 'contentHash'>[]): void;
  /** Session này có phải session sửa theo góp ý không. */
  isFix(sessionId: string): boolean;
}
/** Nơi phần sửa sẽ được đẩy lên nếu giao bây giờ (R8b). */
export type FixTargetPort = (pr: FixPr & { watch: FixReading | null; runningSessionId: string | null }) => PrFeedbackTarget | Promise<PrFeedbackTarget>;

/** Số lần "Dừng hết" đã được bấm từ khi mở app (F17 R17). */
export type StopsPort = () => number;

/** Chuỗi JSON đã lưu; hỏng thì coi như không có. Nơi gọi kiểm dạng bằng schema trước khi dùng. */
export function savedJson(json: string | null | undefined): unknown {
  try {
    return JSON.parse(json ?? 'null');
  } catch {
    return null;
  }
}
