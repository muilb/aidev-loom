// Đổi trạng thái session thành tin báo lên thẻ (F17 R18, R19, R20; T-17-30). Hàm thuần: `track.ts` (phần 2) đọc session rồi đưa vào.
// Tính lại từ đầu mỗi lần, không cộng dồn, nên gọi lại sau khi mở app vẫn ra đúng tin đó.
import {
  type GitPrOutput, PrUrlSchema, type SessionFailReason, type SessionState, type StationCommandInput, type StepRunState, type WaitingFor,
} from '@aidev/contracts';

/** Một lần chạy của bước `check`. */
export interface CheckRun {
  stepId: string;
  state: StepRunState;
  /** Commit đã kiểm; `null` = chưa tới lúc biết. */
  checkedSha: string | null;
}

export interface SessionFacts {
  state: SessionState;
  waitingFor: WaitingFor | null;
  /** Chỉ có nghĩa khi `state` là `failed`. */
  stateReason: SessionFailReason | null;
  /** Id bước đang làm, hoặc bước dừng lại sau cùng. */
  stepId: string | null;
  branch: string | null;
  /** Commit mới nhất của session. */
  commit: string | null;
  /** Theo thứ tự chạy; bước chạy lại thì có nhiều dòng. */
  checkRuns: readonly CheckRun[];
  /** Kết quả bước `git.pr` mới nhất. */
  pr: GitPrOutput | null;
}

type OwnedByClaim = 'cardId' | 'claimToken';
type Progress = Omit<StationCommandInput<'card.progress'>, OwnedByClaim>;
type Submit = Omit<StationCommandInput<'card.submit'>, OwnedByClaim>;

export type SessionReport =
  /** Đã có PR: thẻ sang "Chờ review". */
  | { name: 'card.submit'; input: Submit }
  /** `needsPrLink`: máy không tự tạo được PR, nhắc người phụ trách dán link. Thẻ ở lại "Đang làm". */
  | { name: 'card.progress'; input: Progress; needsPrLink: boolean };

/** Kết quả check của đúng `commit`. Kết quả của commit khác, hoặc còn bước check chưa xong → chưa biết. */
function checksOf(runs: readonly CheckRun[], commit: string | null): Progress['checks'] {
  const latest = [...new Map(runs.map((r) => [r.stepId, r])).values()].filter((r) => r.state !== 'skipped');
  const current = latest.filter((r) => commit !== null && r.checkedSha === commit);
  if (current.some((r) => r.state === 'failed')) return 'failed';
  return latest.length > 0 && current.length === latest.length && current.every((r) => r.state === 'passed') ? 'passed' : null;
}

/**
 * Lý do bị chặn là mã, không phải câu chữ: mỗi máy trong nhóm hiện theo ngôn ngữ của mình, và chi tiết lỗi hay ghi chú lúc duyệt
 * không rời máy này (R30). Người dùng tự huỷ session cũng là bị chặn, vì thẻ "Đang làm" mà không còn gì chạy.
 */
function blockedBy({ state, stateReason }: SessionFacts): string | null {
  if (state === 'cancelled') return 'cancelled';
  return state === 'failed' ? (stateReason ?? 'internal_error') : null;
}

export function sessionReport(facts: SessionFacts): SessionReport {
  const { state, waitingFor, stepId, branch, pr } = facts;
  const commit = pr?.pushedSha ?? facts.commit;
  const work = { branch, commit, checks: checksOf(facts.checkRuns, commit) };
  // `compare` và `local` không phải PR. Link trạm không nhận (ví dụ có tên đăng nhập) thì để người dùng dán link khác.
  const prUrl = pr?.kind === 'pr' ? PrUrlSchema.safeParse(pr.url).data : undefined;
  if (prUrl !== undefined) return { name: 'card.submit', input: { ...work, prUrl } };
  return {
    name: 'card.progress',
    input: { ...work, step: stepId, waitingApproval: state === 'waiting' && waitingFor === 'approval', blocked: blockedBy(facts) },
    needsPrLink: pr !== null || state === 'succeeded',
  };
}
