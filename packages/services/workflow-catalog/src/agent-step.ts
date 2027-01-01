// Validate phần F06 của workflow (02 §3.8 quy tắc 5, 9; F06 R2b, R7; T-06-33): `workspace` của bước ghi file, tập con strict của
// `output_schema`, slash command theo plugin snapshot, `max_turns` với provider không áp được. Hàm thuần; danh sách lệnh do
// engine-host đọc ở commit cấu hình rồi đưa vào.
import {
  type AgentRef, type AgentResolution, type AgentStep, agentSteps, ApiFailure, PREVIEW_NOTICE_LIMITS, type PreviewNotice, apiError, checkStrictJsonSchema, decideLabelWarnings, failWhenProblem, findingsShape, isAgentStep, notesShape, optionalAgents, parseWhen, slashCommandOf, stepAgentNeed, surelyPassed, type Workflow, type WorkflowStep, workflowSlashCalls,
} from '@aidev/contracts';
import { type ProviderRegistry, reviewSteps, sensitiveRepoPath } from '@aidev/kernel';

/** Lệnh gọi được của repo ở commit cấu hình, và các chỗ bị làm sạch lúc tạo snapshot. */
export interface WorkflowPlugin {
  /** Tên plugin: prompt được viết sẵn `/<name>:<lệnh>`. */
  name: string;
  commands: readonly string[];
  /** Tên skill gọi được. */
  skills: readonly string[];
  changes: readonly { file: string; line: number; kind: string; detail?: string }[];
}

/** `step.with.agent` → chuỗi `AgentRef` (chuỗi `provider/model`, một ref, hoặc mảng). */
export function stepChain(agent: AgentStep['with']['agent']): AgentRef[] | undefined {
  if (agent === undefined) return undefined;
  const one = (a: string | AgentRef): AgentRef => {
    if (typeof a !== 'string') return a;
    const [provider = '', model = ''] = a.split('/');
    return { provider, model };
  };
  return Array.isArray(agent) ? agent.map(one) : [one(agent)];
}

/**
 * Các bước cùng vai trò phải khai cùng `agent`, hoặc cùng không khai (Owner chốt 2026-12-23): session chọn agent theo vai trò, nên
 * `agent` khác ở bước sau sẽ bị bỏ qua. So với bước đầu tiên có vai trò đó, sau khi đưa về một dạng viết.
 */
export function roleAgentConflicts(w: Pick<Workflow, 'steps'>): { at: string; code: 'role_agent_conflict'; text: string }[] {
  const key = (s: AgentStep) => JSON.stringify(stepChain(s.with.agent)?.map((a) => [a.provider, a.model, a.effort ?? null]) ?? null);
  const first = new Map<string, AgentStep>();
  return w.steps.flatMap((s, i) => {
    if (!isAgentStep(s)) return [];
    const { role } = s.with;
    const f = first.get(role);
    if (!f) first.set(role, s);
    if (!f || key(f) === key(s)) return [];
    return [{ at: `steps.${i}.with.agent`, code: 'role_agent_conflict' as const, text: `vai trò ${role}: bước ${s.id} phải khai agent giống bước ${f.id}` }];
  });
}

/** `workspace` thực tế (02 §3.2): vắng → `worktree` nếu có bước ghi file, không thì `none`. */
export function workspaceOf(w: Pick<Workflow, 'steps' | 'workspace'>): 'worktree' | 'none' {
  return w.workspace ?? (agentSteps(w).some((s) => s.with.profile === 'workspace-write') ? 'worktree' : 'none');
}

const usesChanges = (s: WorkflowStep): boolean => isAgentStep(s) && (s.with.changes ?? 'off') !== 'off';

/** Mục tĩnh của `context.files` là file nhạy cảm (quy tắc 9). Mẫu `*` hay có `{{…}}` thì chỉ biết lúc chạy: bước tự bỏ file đó (F07 R1b). */
function sensitiveContext(context: unknown): string[] {
  const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
  return list(context).flatMap((c, j) => list((c as { files?: unknown } | null)?.files).flatMap((p, k) => {
    if (typeof p !== 'string') return [];
    return !/[*?[\]{}]/.test(p) && sensitiveRepoPath(p) !== null ? [`${j}.files.${k}`] : [];
  }));
}

/** Lỗi biết được ngay từ file (lúc nạp): `fieldErrors`, rỗng = hợp lệ. */
export function workflowAgentIssues(w: Pick<Workflow, 'steps' | 'workspace'>): Record<string, string> {
  const out: Record<string, string> = {};
  w.steps.forEach((s, i) => {
    for (const at of s.uses === 'review' ? sensitiveContext(s.with?.['context']) : []) out[`steps.${i}.with.context.${at}`] = 'sensitive_path';
    if (!isAgentStep(s)) return;
    // Quy tắc 5. `workspace` vắng → `workspaceOf` tự chọn `worktree`.
    if (s.with.profile === 'workspace-write' && w.workspace === 'none') out['workspace'] = 'write_needs_worktree';
    // Quy tắc 11: không có worktree thì không có commit nào để so.
    if (usesChanges(s) && workspaceOf(w) === 'none') out[`steps.${i}.with.changes`] = 'changes_needs_worktree';
    if (s.with.output_schema === undefined) return;
    const bad = checkStrictJsonSchema(s.with.output_schema);
    for (const x of bad) out[`steps.${i}.with.output_schema${x.path.replaceAll('/', '.')}`] ??= x.code;
    // Quy tắc 10: chỉ đối chiếu với khuôn đã đúng, để một chỗ sai không ra hai lỗi.
    // Khuôn đã có `notes` dạng khác thì app không thêm khoá cùng tên được (F15 R34).
    if (bad.length === 0 && s.with.notes === true && notesShape(s.with.output_schema) === 'other') out[`steps.${i}.with.notes`] = 'notes_shape';
    const expr = s.fail_when === undefined || bad.length > 0 ? null : parseWhen(s.fail_when);
    const problem = expr && failWhenProblem(expr, s.with.output_schema);
    if (problem) out[`steps.${i}.fail_when`] = problem;
  });
  return out;
}

/** Nội dung `prompt_file` theo tên khai trong bước; undefined = chưa đọc được, bỏ qua. */
export type PromptTextOf = (promptFile: string) => string | undefined;
const unread: PromptTextOf = () => undefined;

/** Phần của nhóm mà một bước dùng tới; luôn đọc ở branch base của project (F06 R2b, F07 R1d). */
export type TeamFile = 'CLAUDE.md' | '.claude/skills';
export function workflowTeamFiles(w: Pick<Workflow, 'steps'>): TeamFile[] {
  const rules = w.steps.some((s) => (isAgentStep(s) ? s.with.project_instructions === true : s.uses === 'review' && s.with?.['project_instructions'] === true));
  const skills = w.steps.some((s) => isAgentStep(s) && s.with.skills !== undefined && s.with.skills !== 'off');
  return [...(rules ? ['CLAUDE.md' as const] : []), ...(skills ? ['.claude/skills' as const] : [])];
}

/** Bước dùng nội dung `.claude/` hoặc CLAUDE.md của repo. */
export const workflowNeedsPlugin = (w: Pick<Workflow, 'steps'>, textOf = unread): boolean => workflowSlashCalls(w, textOf).length > 0 || workflowTeamFiles(w).length > 0;

/** Tên lệnh trong plugin của chữ viết sau `/` (có thể kèm tiền tố plugin). */
export const commandName = (token: string, plugin: string): string => (token.startsWith(`${plugin}:`) ? token.slice(plugin.length + 1) : token);

/**
 * Prompt (hoặc nội dung `prompt_file`) gọi lệnh không có trong plugin snapshot. Tên có `{{…}}` thì chưa biết: workflow của project bị
 * chặn ở phần tin cậy (F12 R2d), nguồn khác để bước kiểm lúc chạy.
 */
export function workflowCommandIssues(w: Pick<Workflow, 'steps'>, plugin: Pick<WorkflowPlugin, 'name' | 'commands'>, textOf = unread): Record<string, string> {
  const out: Record<string, string> = {};
  w.steps.forEach((s, i) => {
    if (!isAgentStep(s)) return;
    const { prompt, prompt_file: file } = s.with;
    const call = slashCommandOf(prompt ?? (file === undefined ? undefined : textOf(file)) ?? '');
    if (call && !call.dynamic && !plugin.commands.includes(commandName(call.token, plugin.name))) out[`steps.${i}.with.${prompt === undefined ? 'prompt_file' : 'prompt'}`] = 'unknown_command';
  });
  return out;
}

/** `skills` khai tên skill mà repo không có: bước vẫn chạy nhưng thiếu skill đó, nên chỉ báo cho người dùng biết. */
export function workflowSkillIssues(w: Pick<Workflow, 'steps'>, plugin: Pick<WorkflowPlugin, 'name' | 'skills'>): Record<string, string> {
  return Object.fromEntries(w.steps.flatMap((s, i) => {
    const names = isAgentStep(s) && Array.isArray(s.with.skills) ? s.with.skills : [];
    return names.flatMap((n, j) => (plugin.skills.includes(commandName(n, plugin.name)) ? [] : [[`steps.${i}.with.skills.${j}`, 'unknown_skill']]));
  }));
}

/** Bước hay reviewer khai `agent` mà app không có provider nào trong chuỗi đó. */
export function workflowProviderIssues(w: Workflow, registry: ProviderRegistry): Record<string, string> {
  const uses = w.steps.flatMap((s, i): [string, AgentStep['with']['agent']][] => {
    if (isAgentStep(s)) return [[`steps.${i}.with.agent`, s.with.agent]];
    return s.uses === 'review' ? reviewSteps({ ...w, steps: [s] }).flatMap((r) => r.reviewers.map((x, j) => [`steps.${i}.with.reviewers.${j}.agent`, x.agent] as [string, typeof x.agent])) : [];
  });
  return Object.fromEntries(uses.filter(([, agent]) => stepChain(agent)?.every((a) => !registry.get(a.provider))).map(([at]) => [at, 'unknown_provider']));
}

/** `workflowCommandIssues` có lỗi → `validation_failed` reason `workflow_invalid`; dùng chung cho Xem trước và `session.create`. */
export function assertWorkflowCommands(w: Pick<Workflow, 'steps'>, plugin: Pick<WorkflowPlugin, 'name' | 'commands'>, textOf = unread): void {
  const fieldErrors = workflowCommandIssues(w, plugin, textOf);
  if (Object.keys(fieldErrors).length === 0) return;
  const known = plugin.commands.slice(0, 20).join(', ');
  throw new ApiFailure(apiError('validation_failed', `Workflow gọi slash command không có trong .claude/commands ở commit cấu hình (${known ? `có: ${known}` : 'repo không có lệnh nào'})`, {
    reason: 'workflow_invalid', fieldErrors,
  }));
}

/** Bước khai `max_turns` mà agent được chọn là provider không áp được (AC-06-34): lưu ý, không chặn. */
export function maxTurnsNotices(w: Pick<Workflow, 'steps'>, agents: readonly { step: string; resolution: AgentResolution }[], registry: ProviderRegistry): PreviewNotice[] {
  return w.steps.flatMap((s): PreviewNotice[] => {
    const id = isAgentStep(s) && s.with.max_turns !== undefined ? agents.find((a) => a.step === s.id)?.resolution.selected?.provider : undefined;
    const m = id === undefined ? undefined : registry.get(id)?.manifest;
    return m?.capabilities.maxTurns === false ? [{ code: 'max_turns_unsupported', stepId: s.id, provider: m.id }] : [];
  });
}

type StepAgent = { step: string; resolution: AgentResolution };

/**
 * Vai trò chưa có agent mà session vẫn tạo được (02 §7.2): đánh dấu `optional`, và một lưu ý cho mỗi bước sẽ bị bỏ qua. Bước đã tắt bằng tham số
 * thì không cần lưu ý. Vai trò dùng ở nhiều bước xét theo bước đầu tiên, như `session.create`.
 */
export function markOptional(w: Pick<Workflow, 'steps'>, params: Readonly<Record<string, unknown>>, agents: readonly StepAgent[]): { agents: AgentResolution[]; notices: PreviewNotice[] } {
  const optional = optionalAgents(w, params);
  const notices = w.steps.flatMap((s): PreviewNotice[] => {
    const role = isAgentStep(s) && stepAgentNeed(s, params) === 'ignored' && optional.has(s.with.role) ? s.with.role : null;
    const first = agents.find((a) => a.resolution.reviewer === undefined && a.resolution.role === role);
    return role !== null && first?.resolution.selected === null ? [{ code: 'step_without_agent', stepId: s.id, role }] : [];
  });
  return {
    agents: agents.map(({ resolution: r }) => (r.selected === null && optional.has(r.reviewer ?? r.role) ? { ...r, optional: true } : r)),
    notices,
  };
}

/** File của `.claude/` bị sửa hoặc bỏ lúc làm sạch, gộp theo file; `files` cắt theo trần của contracts, `total` là số thật. */
export function sanitizedNotice(plugin: Pick<WorkflowPlugin, 'changes'>): PreviewNotice | null {
  const L = PREVIEW_NOTICE_LIMITS;
  const all = [...new Set(plugin.changes.map((c) => c.file).filter((f) => f !== ''))];
  return all.length ? { code: 'plugin_files_sanitized', files: all.slice(0, L.files).map((f) => f.slice(0, L.filePath)), total: all.length } : null;
}

/** `when` so với nhãn bước `decide` không khai (F14 R17); log đã ghi lúc nạp, đây là bản cho màn Xem trước. */
export function labelNotices(w: Pick<Workflow, 'steps'>): PreviewNotice[] {
  return decideLabelWarnings(w.steps).map((x) => ({ code: 'unknown_decide_label', stepId: x.stepId, decideStepId: x.decideStepId, label: x.label.slice(0, 200) }));
}

/** Bước có `fail_when` khai `findings` khác khuôn: vẫn chạy, nhưng lỗi vào prompt bước sửa thành một khối (F06 R18). */
function unusedFindings(s: WorkflowStep): boolean {
  return isAgentStep(s) && s.fail_when !== undefined && s.with.output_schema !== undefined && findingsShape(s.with.output_schema) === 'other';
}

/** Khuôn tự viết có `notes` khác dạng, không kèm `notes: true`: có thể là khoá riêng của người viết, nên chỉ nhắc (F15 R34). */
const unusedNotes = (s: WorkflowStep): boolean => isAgentStep(s) && s.with.notes !== true && s.with.output_schema !== undefined && notesShape(s.with.output_schema) === 'other';

/** Bước có `changes` mà bước ghi file gần nhất trước nó chưa qua `git.commit` nào (F06 R19). */
function uncommittedChanges(steps: readonly WorkflowStep[]): PreviewNotice[] {
  let after: string | null = null;
  return steps.flatMap((s): PreviewNotice[] => {
    const notice: PreviewNotice[] = usesChanges(s) && after !== null ? [{ code: 'changes_not_committed', stepId: s.id, after }] : [];
    if (s.uses === 'git.commit') after = null;
    else if (isAgentStep(s) && s.with.profile === 'workspace-write') after = s.id;
    return notice;
  });
}

/** Lưu ý biết được ngay từ file, chỉ báo, không chặn: nhãn `decide` lạ, `git.pr` không chắc có `approval` đứng trước (F12 R2d), `findings` hay `notes` khác khuôn, `changes` thiếu `git.commit`. */
export function staticNotices(w: Pick<Workflow, 'steps'>): PreviewNotice[] {
  const unapproved = w.steps.filter((s, i) => s.uses === 'git.pr' && !w.steps.slice(0, i).some((a) => a.uses === 'approval' && surelyPassed(a, s)));
  return [
    ...labelNotices(w),
    ...unapproved.map((s): PreviewNotice => ({ code: 'pr_without_approval', stepId: s.id })),
    ...w.steps.filter(unusedFindings).map((s): PreviewNotice => ({ code: 'findings_not_used', stepId: s.id })),
    ...w.steps.filter(unusedNotes).map((s): PreviewNotice => ({ code: 'notes_not_used', stepId: s.id })),
    ...uncommittedChanges(w.steps),
  ];
}

/** Một dòng log cho người viết workflow (engine không có i18n). */
export function noticeText(n: PreviewNotice): string {
  if (n.code === 'max_turns_unsupported') return `bước ${n.stepId}: ${n.provider === 'codex' ? 'Codex' : n.provider} không áp được max_turns`;
  if (n.code === 'plugin_files_sanitized') return `${n.total} file trong .claude/ bị làm sạch hoặc bỏ khi tạo snapshot: ${n.files.slice(0, 10).join(', ')}${n.total > 10 ? ', …' : ''}`;
  if (n.code === 'pr_without_approval') return `bước ${n.stepId}: mở PR mà có thể không có bước approval nào chạy trước`;
  if (n.code === 'findings_not_used') return `bước ${n.stepId}: findings trong output_schema khác khuôn của app nên không tách được từng lỗi`;
  if (n.code === 'notes_not_used') return `bước ${n.stepId}: notes trong output_schema khác khuôn ghi nhớ của app nên không được lưu`;
  if (n.code === 'step_without_agent') return `bước ${n.stepId}: chưa có agent cho vai trò ${n.role} nên sẽ bị bỏ qua`;
  if (n.code === 'changes_not_committed') return `bước ${n.stepId}: changes chỉ gồm phần đã commit, mà sau bước ${n.after} không có git.commit`;
  return `bước ${n.stepId}: when so với nhãn "${n.label}" không có trong bước decide ${n.decideStepId}`;
}

/** Phần plugin của Xem trước: lệnh lạ → lỗi, file bị làm sạch → lưu ý; null = không đọc được commit cấu hình, chưa kết luận. */
export function checkPreviewPlugin(w: Pick<Workflow, 'steps'>, plugin: WorkflowPlugin | null, textOf = unread): PreviewNotice | null {
  if (!plugin) return null;
  assertWorkflowCommands(w, plugin, textOf);
  return sanitizedNotice(plugin);
}

/** Xem trước chạy lại mỗi lần đổi ô nhập: mỗi cảnh báo của một project chỉ ghi một lần. */
export function onceWarner(out: ((file: string, message: string) => void) | undefined): (projectId: string, file: string, message: string) => void {
  const seen = new Set<string>();
  return (projectId, file, message) => {
    const key = [projectId, file, message].join('\n');
    if (seen.has(key)) return;
    seen.add(key);
    out?.(file, message);
  };
}
