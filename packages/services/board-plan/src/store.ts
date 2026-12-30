// Bản nháp kế hoạch sprint, mỗi project một dòng ở `board_plan` (F17 R37). Không gửi gì tới trạm, không ghi event.
import type { BoardPlan } from '@aidev/contracts';
import type { KernelRouter } from '@aidev/kernel';
import { boardFail } from '@aidev/service-station-link';
import { halted, planOf, rejoined, sendOf, type StoredSend, storedSend } from './stored.ts';

interface Row {
  rev: number;
  plan: string | null;
  send: string | null;
}

/** Như `BoardPlan`, kèm mã và nội dung các lệnh; chỉ dùng trong gói này. */
export interface PlanFull {
  rev: number;
  plan: BoardPlan['plan'];
  sent: StoredSend | null;
}

/** `member`: mã của người đang nối trạm, `null` = chưa nối. Trạm tự đặt mã này nên khác trạm thì khác mã. */
export function createPlanStore({ db, now, member }: Pick<KernelRouter['services'], 'db' | 'now'> & { member(): string | null }) {
  const rowOf = (projectId: string): Row | undefined =>
    db.prepare('SELECT rev, plan_json AS plan, send_json AS send FROM board_plan WHERE project_id = ?').get<Row>(projectId);

  function shown(row: Row | undefined): BoardPlan | null {
    const plan = row && planOf(row.plan);
    return row && plan ? { rev: row.rev, plan, send: sendOf(row.send) } : null;
  }

  /** Số bản đang có trong DB, sau khi biết chắc màn hình đã thấy đúng bản đó và không có lần đưa đi nào đang chạy (R40). */
  function editable(projectId: string, planRev: number): number {
    const row = rowOf(projectId);
    if (sendOf(row?.send ?? null)?.state === 'sending') throw boardFail('conflict', 'plan_sending');
    if ((shown(row)?.rev ?? 0) !== planRev) throw boardFail('conflict', 'plan_changed');
    return row?.rev ?? 0;
  }

  function forget(projectId: string): void {
    db.prepare('DELETE FROM board_plan WHERE project_id = ?').run(projectId);
  }

  function rewrite(change: (json: string | null) => string | null): void {
    for (const { id, send } of db.prepare('SELECT project_id AS id, send_json AS send FROM board_plan').all<{ id: string; send: string | null }>()) {
      const json = change(send);
      if (json !== null) db.prepare('UPDATE board_plan SET send_json = ? WHERE project_id = ?').run(json, id);
    }
  }

  return {
    forget, editable,
    /** `null` = chưa soạn. */
    get: (projectId: string): BoardPlan | null => shown(rowOf(projectId)),
    full(projectId: string): PlanFull | null {
      const row = rowOf(projectId);
      const plan = row && planOf(row.plan);
      return row && plan ? { rev: row.rev, plan, sent: storedSend(row.send) } : null;
    },
    /** Chỉ cho lần đưa đi. Dòng đã bị xoá thì không tạo lại. */
    write(projectId: string, next: PlanFull): PlanFull {
      db.prepare('UPDATE board_plan SET rev = ?, plan_json = ?, send_json = ?, updated_at = ? WHERE project_id = ?')
        .run(next.rev, JSON.stringify(next.plan), JSON.stringify(next.sent), now(), projectId);
      return next;
    },
    /** App vừa mở: không lần đưa đi nào còn chạy (R41). */
    haltAll: (): void => rewrite(halted),
    /** Lần đưa đi đang dừng thì giữ nguyên, để "Đưa tiếp" còn mã cũ (R41). */
    save: (projectId: string, planRev: number, plan: BoardPlan['plan']): BoardPlan =>
      db.tx(() => {
        const rev = editable(projectId, planRev) + 1;
        db.prepare(`INSERT INTO board_plan (project_id, rev, plan_json, updated_at, member_id) VALUES (?, ?, ?, ?, ?)
          ON CONFLICT (project_id) DO UPDATE SET rev = excluded.rev, plan_json = excluded.plan_json, updated_at = excluded.updated_at,
            member_id = coalesce(excluded.member_id, member_id)`).run(projectId, rev, JSON.stringify(plan), now(), member());
        return { rev, plan, send: sendOf(rowOf(projectId)?.send ?? null) };
      }),
    /** Xoá nội dung nhưng giữ số bản: bản soạn lại không trùng số với bản cũ, nên cửa sổ còn mở bản cũ không ghi đè được. */
    discard: (projectId: string, planRev: number): void =>
      db.tx(() => {
        editable(projectId, planRev);
        db.prepare('UPDATE board_plan SET rev = rev + 1, plan_json = NULL, send_json = NULL, updated_at = ? WHERE project_id = ?').run(now(), projectId);
      }),
    /** Vừa nối trạm: bỏ bản nháp của lần nối trước nếu đó là người khác hoặc trạm khác (R37). */
    keepOf(memberId: string): void {
      db.prepare('DELETE FROM board_plan WHERE member_id IS NOT ?').run(memberId);
      rewrite(rejoined);
    },
    /** Bỏ bản nháp của các project không còn trong app. */
    prune(inApp: (projectId: string) => boolean): void {
      for (const { id } of db.prepare('SELECT project_id AS id FROM board_plan').all<{ id: string }>()) if (!inApp(id)) forget(id);
    },
  };
}
export type PlanStore = ReturnType<typeof createPlanStore>;
