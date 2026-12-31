// Branch / PR của session (F03 R1c, F01 R8, F10 §6; T-03-08): MỘT cách đọc cho `session.get` (khối `git`), node của topic
// `sessions` và node của `session.tree` (`service-views` import từ đây). Nguồn: `sessions.workspace_json` và output bước
// `git.pr` mới nhất. Dữ liệu hỏng → `null`, không làm lỗi cả câu trả lời.
import { AidevBranchSchema, GitPrOutputSchema, SESSION_GIT_CONFLICTS_SHOWN, WorkspaceInfoSchema, type GitPrOutput, type PrContentView, type SessionGitView } from '@aidev/contracts';
import { shownStderr } from './stderr-tail.ts';

/** Lần chạy `git.pr` có địa chỉ PR dùng được: chỉ lần đạt; lần lỗi cũng có output (`pushBlocked`) nhưng không phải PR. */
export const PR_RUN_DONE = "state = 'passed' AND output_json IS NOT NULL";
/** Biểu thức SQL trên bảng `sessions` (không alias): output của lần chạy `git.pr` đạt mới nhất, nhận ra qua `uses` của step trong snapshot. Lần chạy lỗi không tính, để không che mất PR đã đẩy trước đó. */
export const PR_OUTPUT_SQL = `(SELECT sr.output_json FROM step_runs sr WHERE sr.session_id = sessions.id AND ${PR_RUN_DONE}
  AND sr.step_id IN (SELECT json_extract(st.value, '$.id') FROM workflow_snapshots w, json_each(w.workflow_json, '$.workflow.steps') st
                      WHERE w.hash = sessions.workflow_snapshot AND json_extract(st.value, '$.uses') = 'git.pr')
  ORDER BY sr.rowid DESC LIMIT 1)`;

function parse(json: string | null): unknown {
  try {
    return json === null ? null : JSON.parse(json);
  } catch {
    return null;
  }
}

/** Branch của session; ngoài namespace `aidev/<user>/…` → `null`. */
export function branchOf(raw: unknown): string | null {
  return AidevBranchSchema.max(255).safeParse(raw).data ?? null;
}

/** URL PR: chỉ `kind: 'pr'` và `https://`; compare / local / scheme khác → `null`. */
function httpsPr(out: GitPrOutput | undefined): string | null {
  // `GitPrOutputSchema` đã kiểm `url` là URL hợp lệ: `new URL` không ném.
  return out?.kind === 'pr' && out.url !== undefined && new URL(out.url).protocol === 'https:' ? out.url : null;
}

const prOutput = (json: string | null): GitPrOutput | undefined => GitPrOutputSchema.safeParse(parse(json)).data;

/** Nội dung PR để sao chép (F10 R6d), kèm phần cuối stderr của lệnh tạo PR nếu lệnh lỗi (§5); không phải `compare`, hoặc dữ liệu cũ không lưu nội dung → `null`. */
export function prContent(json: string | null): PrContentView | null {
  const { title, body, commandStderrTail } = prOutput(json) ?? {};
  return title === undefined || body === undefined ? null : { title, body, ...(commandStderrTail === undefined ? {} : { commandStderrTail: shownStderr(commandStderrTail) }) };
}

/** `branch` / `prUrl` của node cây. */
export function nodeLinks(r: { workspaceJson: string | null; prOutputJson: string | null }): { branch: string | null; prUrl: string | null } {
  const ws = parse(r.workspaceJson) as { branch?: unknown } | null;
  return { branch: branchOf(ws?.branch), prUrl: httpsPr(prOutput(r.prOutputJson)) };
}

/** Khối `git` của `session.get`; session không có worktree → `null`. */
export function sessionGit(r: { workspaceJson: string | null; prOutputJson: string | null }): SessionGitView | null {
  const ws = WorkspaceInfoSchema.safeParse(parse(r.workspaceJson)).data;
  if (!ws) return null;
  const out = prOutput(r.prOutputJson);
  const base = out?.baseStatus;
  return {
    branch: ws.branch, baseBranch: ws.baseBranch, baseRef: ws.baseRef, baseSha: ws.baseSha,
    fetchedAt: ws.fetchedAt ?? null, stale: ws.fetchStale ?? false,
    baseStatus: base
      ? {
          aheadBy: base.aheadBy, conflicts: base.conflicts.slice(0, SESSION_GIT_CONFLICTS_SHOWN).map((f) => f.slice(0, 1000)),
          moreConflicts: Math.max(0, base.conflicts.length - SESSION_GIT_CONFLICTS_SHOWN) + (base.omitted ?? 0),
        }
      : null,
    prUrl: httpsPr(out),
    // `local` = không có remote, chưa đẩy gì (F10 R6).
    pushedSha: out && out.kind !== 'local' ? out.pushedSha : null,
  };
}
