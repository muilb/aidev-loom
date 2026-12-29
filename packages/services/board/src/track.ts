// Theo dõi session của thẻ máy này đang giữ (F17 R18, R19, R20, R27; T-17-30): sau mỗi lần session đổi, đọc lại từ DB rồi báo lên thẻ.
import { GitPrOutputSchema, type SessionFailReason, type SessionState, type WaitingFor } from '@aidev/contracts';
import { branchOf, type KernelServices, PR_OUTPUT_SQL } from '@aidev/kernel';
import type { ClaimLink, Links } from './links.ts';
import type { Outbox } from './outbox.ts';
import { type CheckRun, type SessionReport, sessionReport } from './session-report.ts';

const WATCHED = new Set(['session_state', 'step_started', 'step_finished']);
/** Tiến độ của việc tự làm; cũng là tin hỏi trạm mã giữ còn hiệu lực không, vì trạm không ghi bình luận cho tin rỗng. */
const NO_PROGRESS = { step: null, waitingApproval: false, branch: null, commit: null, checks: null, blocked: null };
const FACTS = `SELECT state, waiting_for AS waitingFor, state_reason AS stateReason, workspace_json AS workspace, ${PR_OUTPUT_SQL} AS pr,
  coalesce(current_step_id, (SELECT step_id FROM step_runs WHERE session_id = sessions.id ORDER BY rowid DESC LIMIT 1)) AS stepId,
  (SELECT head_after FROM step_runs WHERE session_id = sessions.id AND head_after IS NOT NULL ORDER BY rowid DESC LIMIT 1) AS headAfter
  FROM sessions WHERE id = ?`;
const CHECKS = `SELECT step_id AS stepId, state, checked_sha AS checkedSha FROM step_runs WHERE session_id = ? AND step_id IN (
  SELECT json_extract(st.value, '$.id') FROM sessions s JOIN workflow_snapshots w ON w.hash = s.workflow_snapshot,
    json_each(w.workflow_json, '$.workflow.steps') st WHERE s.id = step_runs.session_id AND json_extract(st.value, '$.uses') = 'check')
  ORDER BY rowid`;

interface Row {
  state: SessionState;
  waitingFor: WaitingFor | null;
  stateReason: SessionFailReason | null;
  workspace: string | null;
  pr: string | null;
  stepId: string | null;
  headAfter: string | null;
}

function parse(json: string | null): unknown {
  try {
    return json === null ? null : JSON.parse(json);
  } catch {
    return null;
  }
}

export function createTrack({ db, bus }: Pick<KernelServices, 'db' | 'bus'>, links: Links, outbox: Outbox, needsLink: (projectId: string) => void) {
  /** Mã giữ → tin đã xếp hàng gần nhất: nhiều event liền nhau thường không đổi gì trên thẻ. */
  const told = new Map<string, string>();

  function read(sessionId: string): SessionReport | null {
    const row = db.prepare(FACTS).get<Row>(sessionId);
    if (!row) return null;
    const { workspace, pr, headAfter, ...facts } = row;
    return sessionReport({
      ...facts, commit: headAfter, branch: branchOf((parse(workspace) as { branch?: unknown } | null)?.branch),
      checkRuns: db.prepare(CHECKS).all<CheckRun>(sessionId), pr: GitPrOutputSchema.safeParse(parse(pr)).data ?? null,
    });
  }

  function report(link: ClaimLink, again = false): void {
    // Kết quả đang chờ gửi: tin nào sau đó cũng tới trạm bằng mã giữ đã hết hiệu lực.
    if (outbox.ending(link.cardId)) return;
    const r = (link.sessionId !== null && read(link.sessionId)) || { name: 'card.progress' as const, input: NO_PROGRESS, needsPrLink: false };
    const body = JSON.stringify(r);
    if (!again && told.get(link.token) === body) return;
    const claim = { cardId: link.cardId, claimToken: link.token };
    if (r.name === 'card.submit') outbox.enqueue(r.name, { ...claim, ...r.input });
    else outbox.enqueue(r.name, { ...claim, ...r.input });
    told.set(link.token, body);
    if (r.name === 'card.progress' && r.needsPrLink) needsLink(link.projectId);
  }

  function follow(sessionId: string): void {
    const link = links.ofSession(sessionId);
    if (link) report(link);
  }

  const stop = bus.subscribe((events) => {
    const ids = new Set(events.filter((e) => WATCHED.has(e.type)).map((e) => e.sessionId));
    for (const id of ids) if (id !== null) follow(id);
  });

  return {
    stop, follow,
    /** Mở lại app: báo phần đã đổi mà lần trước chưa kịp xếp hàng. */
    resume: (): void => links.opened().filter((l) => l.sessionId !== null).forEach((l) => report(l)),
    /** Bảng cho thấy thẻ không còn do máy này giữ. Bản sao có thể cũ hơn lần giữ, nên hỏi trạm bằng mã giữ thay vì tự kết luận. */
    recheck: (link: ClaimLink): void => report(link, true),
    needsPrLink(sessionId: string): boolean {
      const r = read(sessionId);
      return r?.name === 'card.progress' && r.needsPrLink;
    },
    /** Nhánh, commit và kết quả check để gửi kèm link PR người dùng dán. */
    work(sessionId: string | null) {
      const { branch, commit, checks } = (sessionId !== null && read(sessionId)?.input) || NO_PROGRESS;
      return { branch, commit, checks };
    },
  };
}
export type Track = ReturnType<typeof createTrack>;
