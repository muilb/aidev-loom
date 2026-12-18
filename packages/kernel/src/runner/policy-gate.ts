// Bước `policy` lõi chèn (02 §3.8 quy tắc 6, INV-08; T-08-08): chèn trước mỗi `git.pr` (không tắt được), kiểm quy tắc 6
// lúc tạo session, cổng `checkedSha` của `git.pr`. Logic quy tắc policy ở `@aidev/steps` (`steps/policy`).
import type { Db, Workflow, WorkflowStep } from '@aidev/contracts';

export type PolicyIssues = Record<string, 'policy_manual' | 'pr_without_check'>;

/** Quy tắc 6: không khai `policy` tay; mỗi `git.pr` có ít nhất một `check` / `review` đứng trước. Khoá `steps.<i>.uses`. */
export function policyIssues(w: Pick<Workflow, 'steps'>): PolicyIssues {
  const out: PolicyIssues = {};
  let checked = false;
  w.steps.forEach((s, i) => {
    checked ||= s.uses === 'check' || s.uses === 'review';
    if (s.uses === 'policy') out[`steps.${i}.uses`] = 'policy_manual';
    if (s.uses === 'git.pr' && !checked) out[`steps.${i}.uses`] = 'pr_without_check';
  });
  return out;
}

/** Bỏ `policy` khai tay rồi chèn `policy`, `policy-2`… (thêm hậu tố khi trùng id) trước mỗi `git.pr`, mang `when` của PR. */
export function withPolicySteps<W extends Pick<Workflow, 'steps'>>(w: W): W {
  const declared = w.steps.filter((s) => s.uses !== 'policy');
  const ids = new Set(declared.map((s) => s.id));
  const steps: WorkflowStep[] = [];
  let n = 0;
  for (const s of declared) {
    if (s.uses === 'git.pr') {
      n += 1;
      let id = n === 1 ? 'policy' : `policy-${n}`;
      for (let k = 2; ids.has(id); k++) id = `policy-${n}-${k}`;
      ids.add(id);
      steps.push({ id, uses: 'policy', with: {}, ...(s.when !== undefined ? { when: s.when } : {}) });
    }
    steps.push(s);
  }
  return { ...w, steps };
}

/**
 * `checkedSha` cho `pushAndPr` (INV-06, INV-08): step run ngay trước step run `git.pr` này (bỏ qua lần chạy trước của chính
 * bước PR, vd. resume sau `head_mismatch`) phải là bước `policy` đứng ngay trước PR trong snapshot, `passed` (cả override).
 */
export function policyCheckedSha(db: Db, steps: readonly WorkflowStep[], sessionId: string, stepRunId: string): string | null {
  // INV-11: từ step run PR lùi về trước, tối đa 500 dòng.
  const rows = db
    .prepare(`SELECT step_id AS stepId, state, checked_sha AS sha FROM step_runs
               WHERE session_id = ? AND rowid <= (SELECT rowid FROM step_runs WHERE id = ?) ORDER BY rowid DESC LIMIT 500`)
    .all<{ stepId: string; state: string; sha: string | null }>(sessionId, stepRunId);
  const pr = rows[0];
  const policy = pr ? steps[steps.findIndex((s) => s.id === pr.stepId) - 1] : undefined;
  const prev = rows.find((r) => r.stepId !== pr?.stepId);
  const ok = policy?.uses === 'policy' && prev?.stepId === policy.id && prev.state === 'passed';
  return ok ? (prev.sha ?? null) : null;
}
