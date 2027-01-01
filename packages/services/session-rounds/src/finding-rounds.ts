// Số finding lúc mỗi vòng kết thúc (F03 R12). Bảng `findings` chỉ giữ trạng thái hiện tại, nên phần này dựng lại từng vòng từ những gì đã ghi:
// lần chạy nào báo finding nào (`finding_occurrences`), lần chạy nào đã kiểm xong, và lúc người dùng bỏ qua hay mở lại (`events`). Luật đóng,
// mở theo đúng `service-findings` (02 §10.3): bước từng báo finding đó kiểm xong mà không báo lại → đóng; báo lại → mở lại; đã bỏ qua thì giữ nguyên.
// Bước `agent` có `fail_when` không lưu những finding nó chưa được xem do danh sách quá dài (F06 R20). Vì vậy một lần đóng chỉ tính khi có dấu
// vết: `resolved_in_run` là chính lần chạy đó, hoặc finding còn được báo lại về sau. Vòng mới nhất nhờ vậy luôn khớp `findings`; vòng cũ có thể
// ghi đóng rồi mở lại một finding thật ra vẫn mở.
import { checkCompleted, type CheckRunResult, type Db, type SessionIteration, type WorkflowStep } from '@aidev/contracts';
import { failedInFull, isJudge } from '@aidev/kernel';

export type RoundCounts = SessionIteration['findings'];
export interface RoundFindings { counts: RoundCounts; checked: boolean }

interface Run { id: string; stepId: string; iteration: number; state: string; reason: string | null; startedAt: number | null; endedAt: number | null; hasOutput: number; results: string | null }
interface Said { id: string; source: string; state: string; resolvedIn: string | null; lastSaid: string }
interface Entry extends Said { now: 'open' | 'closed' | 'dismissed'; changed: number; born: number }

const RUNS_SQL = `SELECT id, step_id AS stepId, iteration, state, reason, started_at AS startedAt, ended_at AS endedAt, output_json IS NOT NULL AS hasOutput,
    CASE WHEN json_valid(output_json) THEN json_extract(output_json, '$.results') END AS results FROM step_runs WHERE session_id = ? ORDER BY id`;
const SAID_SQL = `SELECT DISTINCT o.step_run_id AS runId, f.id, f.source, f.state, f.resolved_in_run AS resolvedIn,
    MAX(o.step_run_id) OVER (PARTITION BY f.id) AS lastSaid FROM findings f JOIN finding_occurrences o ON o.finding_id = f.id
  WHERE f.session_id = ? AND f.state <> 'merged_into'`;
const BY_USER_SQL = `SELECT type, ts, json_extract(payload_json, '$.findingId') AS findingId FROM events e
  WHERE session_id = ? AND type IN ('finding_dismissed', 'finding_reopened') AND json_valid(payload_json) ORDER BY e.id`;

const checksDone = (results: string | null): string[] => (JSON.parse(results ?? '[]') as CheckRunResult[]).filter(checkCompleted).map((r) => `check:${r.name}`);

/** Lần chạy này đã kiểm xong những nguồn nào: `'all'`, danh sách nguồn, hoặc null = chưa kiểm xong gì. */
function covered(run: Run, step: WorkflowStep | undefined): 'all' | readonly string[] | null {
  if (!step || (run.state !== 'passed' && !(run.state === 'failed' && failedInFull(step, run.reason, run.hasOutput === 1)))) return null;
  if (step.uses !== 'check') return 'all';
  const done = checksDone(run.results);
  return done.length > 0 || run.state === 'passed' ? done : null;
}

/** Lần chạy này của một bước kiểm đã chạy trọn, tức là "không có vấn đề" nói được. `check` còn một lệnh quá giờ hay lỗi môi trường thì chưa. */
const finished = (run: Run, step: WorkflowStep): boolean =>
  covered(run, step) !== null && (step.uses !== 'check' || run.state === 'passed' || (JSON.parse(run.results ?? '[]') as CheckRunResult[]).every(checkCompleted));

class Ledger {
  readonly rounds: RoundFindings[] = [];
  private readonly all = new Map<string, Entry>();
  private readonly byStep = new Map<string, Set<Entry>>();
  private round = 1;
  /** Các bước kiểm đã bắt đầu trong vòng, và đã có lần chạy trọn nào chưa. */
  private readonly judges = new Map<string, boolean>();
  private counts: RoundCounts = { found: 0, resolved: 0, reopened: 0, open: 0, dismissed: 0 };

  /** Chốt số của các vòng trước `iteration`. */
  enter(iteration: number): void {
    for (; this.round < iteration; this.round++) {
      for (const f of this.all.values()) {
        if (f.now === 'open') {
          this.counts.open++;
          if (f.changed === this.round && f.born < this.round) this.counts.reopened++;
        }
        else if (f.changed === this.round) this.counts[f.now === 'closed' ? 'resolved' : 'dismissed']++;
      }
      this.rounds.push({ counts: this.counts, checked: this.judges.size > 0 && [...this.judges.values()].every(Boolean) });
      this.counts = { found: 0, resolved: 0, reopened: 0, open: 0, dismissed: 0 };
      this.judges.clear();
    }
  }

  private set(f: Entry, now: Entry['now']): void {
    if (f.now === now) return;
    f.now = now;
    f.changed = this.round;
  }

  finish(run: Run, step: WorkflowStep | undefined, said: readonly Said[]): void {
    const mine = this.byStep.get(run.stepId) ?? new Set();
    this.byStep.set(run.stepId, mine);
    for (const s of said) {
      const f = this.all.get(s.id);
      if (!f) this.counts.found++;
      else if (f.now === 'closed') this.set(f, 'open');
      const entry = f ?? { ...s, now: 'open' as const, changed: this.round, born: this.round };
      this.all.set(s.id, entry);
      mine.add(entry);
    }
    if (step && run.state !== 'skipped' && (step.uses === 'check' || isJudge(step))) this.judges.set(step.id, this.judges.get(step.id) === true || finished(run, step));
    const scope = covered(run, step);
    if (scope === null) return;
    const reported = new Set(said.map((s) => s.id));
    for (const f of mine) {
      // Còn nguyên `open` nghĩa là chưa từng đóng.
      const closed = f.state !== 'open' && (f.resolvedIn === run.id || f.lastSaid > run.id);
      if (f.now === 'open' && closed && !reported.has(f.id) && (scope === 'all' || scope.includes(f.source))) this.set(f, 'closed');
    }
  }

  byUser(id: string, dismissed: boolean): void {
    const f = this.all.get(id);
    if (f) this.set(f, dismissed ? 'dismissed' : 'open');
  }
}

/** Số của từng vòng, phần tử đầu là vòng 1. */
export function findingRounds(db: Db, sessionId: string, steps: readonly WorkflowStep[], last: number): RoundFindings[] {
  const said = new Map<string, Said[]>();
  for (const s of db.prepare(SAID_SQL).all<Said & { runId: string }>(sessionId) ) {
    const list = said.get(s.runId);
    if (list) list.push(s);
    else said.set(s.runId, [s]);
  }
  const runs = db.prepare(RUNS_SQL).all<Run>(sessionId);
  const byUser = db.prepare(BY_USER_SQL).all<{ type: string; ts: number; findingId: string }>(sessionId);
  const ledger = new Ledger();
  let next = 0;
  const userUntil = (ts: number) => {
    for (let e = byUser[next]; e && e.ts < ts; e = byUser[++next]) ledger.byUser(e.findingId, e.type === 'finding_dismissed');
  };
  for (const run of runs) {
    // Người dùng làm gì trước khi vòng này mở thì thuộc vòng trước.
    if (run.startedAt !== null) userUntil(run.startedAt);
    ledger.enter(run.iteration);
    if (run.endedAt !== null) userUntil(run.endedAt);
    ledger.finish(run, steps.find((s) => s.id === run.stepId), said.get(run.id) ?? []);
  }
  userUntil(Infinity);
  ledger.enter(last + 1);
  return ledger.rounds;
}
