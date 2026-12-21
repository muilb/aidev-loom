// Validate phần F06 của workflow (02 §3.8 quy tắc 5, 9; F06 R2b, R7; T-06-33): `workspace` của bước ghi file, tập con strict của
// `output_schema`, slash command theo plugin snapshot, `max_turns` với provider không áp được. Hàm thuần; danh sách lệnh do
// engine-host đọc ở commit cấu hình rồi đưa vào.
import { type AgentResolution, ApiFailure, apiError, checkStrictJsonSchema, isAgentStep, type Workflow } from '@aidev/contracts';
import type { ProviderRegistry } from '@aidev/kernel';

/** Lệnh gọi được của repo ở commit cấu hình, và các chỗ bị làm sạch lúc tạo snapshot. */
export interface WorkflowPlugin {
  /** Tên plugin: prompt được viết sẵn `/<name>:<lệnh>`. */
  name: string;
  commands: readonly string[];
  changes: readonly { file: string; line: number; kind: string; detail?: string }[];
}

/** Lỗi biết được ngay từ file (lúc nạp): `fieldErrors`, rỗng = hợp lệ. */
export function workflowAgentIssues(w: Pick<Workflow, 'steps' | 'workspace'>): Record<string, string> {
  const out: Record<string, string> = {};
  w.steps.forEach((s, i) => {
    if (!isAgentStep(s)) return;
    // Quy tắc 5. `workspace` vắng → `workspaceOf` tự chọn `worktree`.
    if (s.with.profile === 'workspace-write' && w.workspace === 'none') out['workspace'] = 'write_needs_worktree';
    if (s.with.output_schema === undefined) return;
    for (const x of checkStrictJsonSchema(s.with.output_schema)) out[`steps.${i}.with.output_schema${x.path.replaceAll('/', '.')}`] ??= x.code;
  });
  return out;
}

/** Bước dùng nội dung `.claude/` hoặc CLAUDE.md của repo. */
export function workflowNeedsPlugin(w: Pick<Workflow, 'steps'>): boolean {
  return w.steps.some((s) => isAgentStep(s)
    && ((s.with.skills !== undefined && s.with.skills !== 'off') || s.with.project_instructions === true || s.with.prompt?.trimStart().startsWith('/') === true));
}

/**
 * Prompt `/<lệnh>` không có trong plugin snapshot (cùng quy tắc nhận lệnh với bước `agent`: `/etc/hosts …` không phải lệnh).
 * Tên lệnh có `{{…}}` thì chưa biết, để bước kiểm lúc chạy; `prompt_file` cũng vậy.
 */
export function workflowCommandIssues(w: Pick<Workflow, 'steps'>, plugin: Pick<WorkflowPlugin, 'name' | 'commands'>): Record<string, string> {
  const out: Record<string, string> = {};
  w.steps.forEach((s, i) => {
    const typed = isAgentStep(s) ? /^\s*\/([^\s/]+)(?=\s|$)/.exec(s.with.prompt ?? '')?.[1] : undefined;
    if (typed === undefined || typed.includes('{{')) return;
    const command = typed.startsWith(`${plugin.name}:`) ? typed.slice(plugin.name.length + 1) : typed;
    if (!plugin.commands.includes(command)) out[`steps.${i}.with.prompt`] = 'unknown_command';
  });
  return out;
}

/** `workflowCommandIssues` có lỗi → `validation_failed` reason `workflow_invalid`; dùng chung cho Xem trước và `session.create`. */
export function assertWorkflowCommands(w: Pick<Workflow, 'steps'>, plugin: Pick<WorkflowPlugin, 'name' | 'commands'>): void {
  const fieldErrors = workflowCommandIssues(w, plugin);
  if (Object.keys(fieldErrors).length === 0) return;
  const known = plugin.commands.slice(0, 20).join(', ');
  throw new ApiFailure(apiError('validation_failed', `Workflow gọi slash command không có trong .claude/commands ở commit cấu hình (${known ? `có: ${known}` : 'repo không có lệnh nào'})`, {
    reason: 'workflow_invalid', fieldErrors,
  }));
}

/** Bước khai `max_turns` mà agent được chọn là provider không áp được (AC-06-34): cảnh báo, không chặn. */
export function maxTurnsWarnings(w: Pick<Workflow, 'steps'>, agents: readonly { step: string; resolution: AgentResolution }[], registry: ProviderRegistry): string[] {
  return w.steps.flatMap((s) => {
    const id = isAgentStep(s) && s.with.max_turns !== undefined ? agents.find((a) => a.step === s.id)?.resolution.selected?.provider : undefined;
    const m = id === undefined ? undefined : registry.get(id)?.manifest;
    return m?.capabilities.maxTurns === false ? [`bước ${s.id}: ${m.id === 'codex' ? 'Codex' : m.id} không áp được max_turns`] : [];
  });
}

/** File của `.claude/` bị sửa hoặc bỏ lúc làm sạch, gộp theo file. */
export function sanitizedWarning(plugin: Pick<WorkflowPlugin, 'changes'>): string | null {
  const files = [...new Set(plugin.changes.map((c) => c.file))];
  return files.length ? `${files.length} file trong .claude/ bị làm sạch hoặc bỏ khi tạo snapshot: ${files.slice(0, 10).join(', ')}${files.length > 10 ? ', …' : ''}` : null;
}

/** Phần plugin của Xem trước: lệnh lạ → lỗi, file bị làm sạch → cảnh báo; null = không đọc được commit cấu hình, chưa kết luận. */
export function checkPreviewPlugin(w: Pick<Workflow, 'steps'>, plugin: WorkflowPlugin | null, warn: (message: string) => void): void {
  if (!plugin) return;
  assertWorkflowCommands(w, plugin);
  const cleaned = sanitizedWarning(plugin);
  if (cleaned) warn(cleaned);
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
