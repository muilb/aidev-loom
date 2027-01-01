// Port finding của runner (02 §3.7, §10.3; ADR-014 §2): `service-review` tính chuyển trạng thái finding và trả phần ghi;
// lõi chạy phần ghi trong transaction kết quả bước (INV-03, INV-18). Engine-host nối (T-06-12); chưa nối → bỏ qua
// (không tính vòng đời, không có feedback).
import type { Db, Finding, FindingSource } from '@aidev/contracts';
import type { Emit } from '@aidev/event-log';
import type { StepRunRow } from './step-runs.ts';

/** Phần ghi do dịch vụ đưa vào, lõi chạy trong transaction của mình; `conflict` → rollback (kiểu chung với F09). */
export type ReviewWrite = (db: Db, emit: Emit) => 'ok' | 'conflict';

/**
 * `partial`: bước không chạy đủ phạm vi (huỷ, lỗi môi trường) → không xét `resolved` (02 §10.3).
 * `{ covered }`: bước chỉ chạy hết các nguồn này (`StepResult.coveredSources`, ví dụ check dừng sớm F08 R2) → chỉ xét
 * `resolved` cho finding thuộc các nguồn đó.
 * `{ except }`: chạy đủ, trừ các finding này: bước chưa được xem chúng nên không xét `resolved` (`StepResult.unseenFindings`, F06 R20).
 */
export type FindingScope = 'full' | 'partial' | { readonly covered: readonly FindingSource[] } | { readonly except: readonly string[] };

export interface FindingsPort {
  /** Chuyển trạng thái finding sau step run (02 §10.3). */
  applyFindings(stepRun: StepRunRow, reported: readonly Finding[], scope: FindingScope): ReviewWrite;
  /**
   * Bước có `fail_when` vừa báo chưa đạt, nhưng người đã bỏ qua hết những gì nó báo → tính là đạt (F06 R18). Gọi trước `applyFindings`,
   * cùng transaction.
   */
  accepted(stepRun: StepRunRow, reported: readonly Finding[]): boolean;
  /** Bước `review`, hoặc bước có `fail_when`, trượt lần này với đúng các finding còn mở của lần trước (F07 R6). Gọi sau `applyFindings`, cùng transaction. */
  stuck(stepRun: StepRunRow): boolean;
  /**
   * `on_fail.feedback: findings`: ghi `step_run_feedback` cho step run đích từ finding còn mở của step run fail (02 §3.7). `wholeStep`: của mọi
   * lần chạy bước đó, khi lần này không xem gì nên không báo gì (F07 R1e).
   */
  selectFeedback(from: StepRunRow, stepRunId: string, wholeStep?: boolean): ReviewWrite;
  /** `ctx.feedback` của step run: mục đã ghi còn `open` / `reopened` (không bao giờ `dismissed`, INV-18). */
  feedback(stepRunId: string): readonly Finding[];
}

/** Lỗi khi phần ghi báo `conflict`: ném trong transaction để rollback cả kết quả bước. */
export class ReviewConflict extends Error {
  constructor() {
    super('kernel: phần ghi của service-review báo conflict');
    this.name = 'ReviewConflict';
  }
}

export function runReviewWrite(db: Db, emit: Emit, write: ReviewWrite): void {
  if (write(db, emit) === 'conflict') throw new ReviewConflict();
}
