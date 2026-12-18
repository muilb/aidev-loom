// Dữ liệu git của session đọc từ DB cho `ctx.git` (F10 R4, R6; T-10-09): agent đã ghi file kể từ commit trước (trailer
// `AI-Agent`), `checkedSha` của bước kiểm gần nhất, và mục nguồn gốc trong body PR. Chỉ đọc, không ghi.
import { GitCommitOutputSchema, type BaseStatus, type Db, type GitTrailer } from '@aidev/contracts';
import type { Snapshot } from './snapshot.ts';

interface RunRow {
  id: string;
  stepId: string;
  state: string;
  o: string | null;
  checkedSha: string | null;
}

const SHA = /^[0-9a-f]{40}([0-9a-f]{24})?$/;
/** Mỗi danh sách trong body PR giữ tối đa chừng này mục (body `gh` ≤ 65 536 ký tự). */
const LIST_MAX = 50;
const TEXT_MAX = 300;

function parse(o: string | null): Record<string, unknown> | null {
  if (o === null) return null;
  try {
    const v: unknown = JSON.parse(o);
    return v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** Step run của session trước `beforeId` (thứ tự tạo); vắng `beforeId` = mọi step run. */
function runsBefore(db: Db, sessionId: string, beforeId?: string): RunRow[] {
  const rows = db
    .prepare('SELECT id, step_id AS stepId, state, output_json AS o, checked_sha AS checkedSha FROM step_runs WHERE session_id = ? ORDER BY rowid')
    .all<RunRow>(sessionId);
  const i = beforeId === undefined ? -1 : rows.findIndex((r) => r.id === beforeId);
  return i < 0 ? rows : rows.slice(0, i);
}

const agentLabel = (t: { provider: string; model: string | null }): string => (t.model ? `${t.provider}/${t.model}` : t.provider);
const oneLine = (s: string): string => s.replace(/[\r\n\0]+/g, ' ').trim();

/**
 * Trailer `AI-Agent` (R4): provider / model của các step run có ghi file (`output.filesChanged` khác rỗng) kể từ commit
 * trước của session (step run `git.commit` có `sha`), mỗi agent một dòng theo thứ tự lượt đầu tiên.
 */
export function agentTrailers(db: Db, sessionId: string, stepRunId: string): GitTrailer[] {
  const runs = runsBefore(db, sessionId, stepRunId);
  let start = 0;
  runs.forEach((r, i) => {
    const out = GitCommitOutputSchema.safeParse(parse(r.o));
    if (out.success && out.data.sha !== null) start = i + 1;
  });
  const wrote = runs.slice(start).filter((r) => {
    const files = parse(r.o)?.['filesChanged'];
    return Array.isArray(files) && files.length > 0;
  });
  if (wrote.length === 0) return [];
  const ids = new Set(wrote.map((r) => r.id));
  const turns = db
    .prepare('SELECT t.step_run_id AS stepRunId, t.provider, t.model FROM agent_turns t JOIN step_runs s ON s.id = t.step_run_id WHERE s.session_id = ? ORDER BY t.rowid')
    .all<{ stepRunId: string; provider: string; model: string | null }>(sessionId);
  const labels = new Set(turns.filter((t) => ids.has(t.stepRunId)).map((t) => oneLine(agentLabel(t))).filter((l) => l !== ''));
  return [...labels].map((value) => ({ key: 'AI-Agent', value }));
}

/**
 * `checkedSha` cho `pushAndPr`: của step run passed gần nhất trước bước này có `checked_sha` / `output.checkedSha`.
 * Phần tạm của T-10-09; cổng INV-08 (chỉ nhận từ `policy` passed / override ngay trước) là việc của T-08-08.
 */
export function latestCheckedSha(db: Db, sessionId: string, stepRunId: string): string | null {
  for (const r of runsBefore(db, sessionId, stepRunId).reverse()) {
    if (r.state !== 'passed') continue;
    const sha = r.checkedSha ?? parse(r.o)?.['checkedSha'];
    if (typeof sha === 'string' && SHA.test(sha)) return sha;
  }
  return null;
}

/** Mục nguồn gốc của PR (R6): người review và CI đọc được mà không cần app. */
export interface PrProvenance {
  aidevVersion: string | null;
  workflow: { id: string; hash: string };
  /** provider / model đã chạy theo vai trò (lượt agent thật, không phải cấu hình). */
  agents: { role: string; agents: string[] }[];
  checkedSha: string;
  checks: { stepId: string; checkedSha: string | null; results: { name: string; status: string }[] }[];
  reviews: { stepId: string; verdict: string }[];
  overrides: string[];
  dismissed: { where: string; message: string; source: string; reason: string | null }[];
  decisions: { point: string; label: string | null; source: string }[];
  memoryCommits: string[];
}

export function readProvenance(db: Db, o: { sessionId: string; snap: Snapshot; checkedSha: string; aidevVersion?: string | undefined }): PrProvenance {
  const steps = new Map(o.snap.workflow.steps.map((s) => [s.id, s]));
  const runs = runsBefore(db, o.sessionId);
  const roles = new Map<string, Set<string>>();
  const turns = db
    .prepare('SELECT s.step_id AS stepId, t.provider, t.model FROM agent_turns t JOIN step_runs s ON s.id = t.step_run_id WHERE s.session_id = ? ORDER BY t.rowid')
    .all<{ stepId: string; provider: string; model: string | null }>(o.sessionId);
  for (const t of turns) {
    const role = steps.get(t.stepId)?.with?.['role'];
    const key = typeof role === 'string' ? role : t.stepId;
    roles.set(key, (roles.get(key) ?? new Set()).add(agentLabel(t)));
  }
  // Lần chạy cuối của mỗi bước `check` / `review`.
  const last = new Map<string, RunRow>();
  for (const r of runs) if (r.state !== 'skipped') last.set(r.stepId, r);
  const checks: PrProvenance['checks'] = [];
  const reviews: PrProvenance['reviews'] = [];
  for (const [stepId, r] of last) {
    const uses = steps.get(stepId)?.uses;
    const out = parse(r.o);
    if (uses === 'check') {
      const results = Array.isArray(out?.['results']) ? (out['results'] as { name?: unknown; status?: unknown }[]) : [];
      const sha = r.checkedSha ?? out?.['checkedSha'];
      checks.push({
        stepId,
        checkedSha: typeof sha === 'string' ? sha : null,
        results: results.map((x) => ({ name: String(x.name), status: String(x.status) })),
      });
    } else if (uses === 'review' && typeof out?.['verdict'] === 'string') {
      reviews.push({ stepId, verdict: out['verdict'] });
    }
  }
  const overrides = db
    .prepare("SELECT payload_json AS p FROM events WHERE session_id = ? AND type = 'policy_override' ORDER BY id")
    .all<{ p: string }>(o.sessionId)
    .map((e) => parse(e.p)?.['reason'])
    .map((r) => (typeof r === 'string' ? r : '(không có lý do)'));
  const dismissed = db
    .prepare("SELECT file, line, message, source, resolution_note AS note FROM findings WHERE session_id = ? AND state = 'dismissed' ORDER BY created_at")
    .all<{ file: string | null; line: number | null; message: string; source: string; note: string | null }>(o.sessionId)
    .map((f) => ({ where: f.file ? `${f.file}${f.line ? `:${f.line}` : ''}` : '-', message: f.message, source: f.source, reason: f.note }));
  const decisions = db
    .prepare('SELECT point, label, source FROM decisions WHERE session_id = ? ORDER BY created_at')
    .all<{ point: string; label: string | null; source: string }>(o.sessionId);
  const memoryCommits = db.prepare('SELECT sha FROM memory_commits WHERE session_id = ? ORDER BY created_at').all<{ sha: string }>(o.sessionId).map((m) => m.sha);
  return {
    aidevVersion: o.aidevVersion ?? null,
    workflow: { id: o.snap.workflow.id, hash: o.snap.hash },
    agents: [...roles].map(([role, set]) => ({ role, agents: [...set] })),
    checkedSha: o.checkedSha,
    checks, reviews, overrides, dismissed, decisions, memoryCommits,
  };
}

const clip = (s: string): string => {
  const t = oneLine(s);
  return t.length > TEXT_MAX ? `${t.slice(0, TEXT_MAX)}…` : t;
};
/** Văn bản trong backtick: bỏ backtick để không phá khối mã. */
const code = (s: string): string => `\`${clip(s).replace(/`/g, "'")}\``;

function bullets<T>(items: readonly T[], line: (x: T) => string): string[] {
  const more = items.length > LIST_MAX ? [`- … và ${items.length - LIST_MAX} mục khác`] : [];
  return [...items.slice(0, LIST_MAX).map((x) => `- ${line(x)}`), ...more];
}

function list<T>(title: string, items: readonly T[], line: (x: T) => string): string[] {
  return items.length === 0 ? [] : ['', `**${title}**`, ...bullets(items, line)];
}

/** Body PR: mục "Xung đột với base" (R5b, khi có) + mục nguồn gốc (R6). Nội dung do agent / người nhập đã cắt và một dòng. */
export function prBody(p: PrProvenance, base: BaseStatus | null): string {
  const out: string[] = [];
  if (base && base.conflicts.length > 0) {
    out.push('## Xung đột với base', '', `Base đã tiến ${base.aheadBy} commit; các file xung đột:`, ...bullets(base.conflicts, code), '');
  }
  out.push('## Nguồn gốc (aidev)', '');
  out.push(`- Phiên bản aidev: ${p.aidevVersion ? code(p.aidevVersion) : 'không rõ'}`);
  out.push(`- Workflow: ${code(p.workflow.id)} @ ${code(p.workflow.hash)}`);
  out.push(`- Commit đã kiểm (checkedSha): ${code(p.checkedSha)}`);
  out.push(...list('Agent theo vai trò', p.agents, (a) => `${code(a.role)}: ${a.agents.map(code).join(', ')}`));
  out.push(
    ...list('Check', p.checks, (c) => {
      const res = c.results.map((r) => `${r.name} ${r.status}`).join(', ');
      return `${code(c.stepId)} tại ${c.checkedSha ? code(c.checkedSha.slice(0, 12)) : '-'}: ${res ? clip(res) : 'không có kết quả'}`;
    }),
  );
  out.push(...list('Review', p.reviews, (r) => `${code(r.stepId)}: ${code(r.verdict)}`));
  out.push(...list('Policy override', p.overrides, (r) => `lý do: ${clip(r)}`));
  out.push(
    ...list('Finding bị bỏ qua', p.dismissed, (f) => `${code(f.where)} [${f.source}] ${clip(f.message)} — lý do: ${f.reason ? clip(f.reason) : '(không có)'}`),
  );
  out.push(...list('Quyết định Jev', p.decisions, (d) => `${code(d.point)}: ${d.label ? code(d.label) : '-'} (${d.source})`));
  out.push(...list('Commit memory', p.memoryCommits, (s) => code(s)));
  return `${out.join('\n')}\n`;
}
