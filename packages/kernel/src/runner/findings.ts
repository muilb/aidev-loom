// Port finding của runner (02 §3.7, §10.3; ADR-014 §2): `service-review` tính chuyển trạng thái finding và trả phần ghi;
// lõi chạy phần ghi trong transaction kết quả bước (INV-03, INV-18). Engine-host nối (T-06-12); chưa nối → bỏ qua.
import type { Db, Finding } from '@aidev/contracts';
import type { Emit } from '../events/index.ts';
import type { StepRunRow } from './step-runs.ts';

/** Phần ghi do dịch vụ đưa vào, lõi chạy trong transaction của mình; `conflict` → rollback (kiểu chung với F09). */
export type ReviewWrite = (db: Db, emit: Emit) => 'ok' | 'conflict';

/** `partial`: bước không chạy đủ phạm vi (huỷ, lỗi môi trường) → không xét `resolved` (02 §10.3). */
export type FindingScope = 'full' | 'partial';

export interface FindingsPort {
  applyFindings(stepRun: StepRunRow, reported: readonly Finding[], scope: FindingScope): ReviewWrite;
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
