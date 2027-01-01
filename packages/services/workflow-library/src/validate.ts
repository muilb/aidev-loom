// Kiểm bản đang soạn, lỗi có số dòng và cột (F05 R4, R6; AC-05-02, 03, 06, 10). Luật nằm ở `checkWorkflow` của danh mục, cùng hàm với lúc nạp;
// ở đây chỉ đổi đường dẫn thành chỗ trong file, thêm gợi ý và kiểm file prompt. Tham chiếu theo project (R11): `project-check.ts`.
import {
  type AiDraftProblem, aiDraftProblems, apiError, ApiFailure, type ApiOutput, type BudgetCap, decideLabels, DecideWithSchema, ignoredOutputIssues, type LostGuard, lostGuards, stepTextFiles, WORKFLOW_EDIT_LIMITS, WORKFLOW_LIMITS,
  workflowGrants, WorkflowSchema, type Workflow, type WorkflowDraftIssue, type WorkflowPromptDraft, type WorkflowSource, type WorkflowStep,
} from '@aidev/contracts';
import { PROMPT_FILE_MAX_BYTES, PROMPT_FILES_TOTAL_MAX_BYTES } from '@aidev/kernel';
import { checkWorkflow, clean, noticeText, staticNotices, type WorkflowProblem } from '@aidev/service-workflow-catalog';
import { readYaml, type TextPos } from './parse.ts';
import type { ReferenceProblem } from './project-check.ts';
import { previewParams, previewSteps } from './preview.ts';
import { suggestionFor, unknownKeys } from './suggest.ts';

export interface DraftPorts {
  /** Prompt trên đĩa của người dùng (engine-host); không có, hay trỏ ra ngoài thư mục → null. */
  promptText(file: string): Promise<string | null>;
  /** Tham chiếu theo project (R11); vắng → không kiểm. */
  references?(w: Workflow): Promise<readonly ReferenceProblem[]>;
  /** Có = bản do AI viết: thêm luật riêng của R12, ngân sách so với trần này (Settings `budget.session`). */
  aiCap?: BudgetCap | undefined;
  /** Workflow của người dùng đang lưu với `id` này; không có, hay không đọc được → null. Chỉ hỏi khi có `aiCap`. */
  saved?(id: string): Promise<Workflow | null>;
}

export interface Draft {
  yaml: string;
  prompts?: readonly WorkflowPromptDraft[] | undefined;
  /** Kiểm theo luật của nguồn nào, vắng = `user`; không đọc file của nguồn đó. */
  source?: WorkflowSource | undefined;
}

/** Lỗi của cả file. */
const START: TextPos = { line: 1, column: 1 };

type Severity = WorkflowDraftIssue['severity'];

/** Khoá lạ: zod báo ở object chứa nó; tách mỗi khoá một lỗi ở đúng dòng của khoá. */
function splitKeys(p: WorkflowProblem, data: unknown): (WorkflowProblem & { suggestion?: string | undefined })[] {
  const keys = /Unrecognized key/.test(p.text ?? '') ? unknownKeys(data, p.path) : [];
  if (keys.length === 0) return [{ ...p, suggestion: suggestionFor(p, data) }];
  return keys.map(({ key, suggestion }) => ({ path: [...p.path, key], code: 'unknown_key', text: `không có trường "${key}"`, suggestion }));
}

/** Windows không phân biệt hoa thường: `prompts/A.md` đang soạn và `prompts/a.md` khai trong YAML là một file. */
export const fileKey = (p: string) => p.replaceAll('\\', '/').toLowerCase();

/** `prompt_file`, `criteria_file` không có, quá lớn (R6): cùng trần với lúc tạo session. Chữ đã đọc nằm lại ở `seen`; null = không có. */
async function promptProblems(w: Workflow, d: Draft, ports: DraftPorts, seen: Map<string, string | null>): Promise<WorkflowProblem[]> {
  const out: WorkflowProblem[] = [];
  let total = 0;
  for (const { stepId, field, path: file } of stepTextFiles(w)) {
    const path = ['steps', w.steps.findIndex((s) => s.id === stepId), 'with', field];
    if (!seen.has(file)) {
      const text = d.prompts?.find((p) => fileKey(p.path) === fileKey(file))?.text ?? (await ports.promptText(file));
      seen.set(file, text);
      total += Buffer.byteLength(text ?? '', 'utf8');
    }
    const text = seen.get(file) ?? null;
    if (text === null) out.push({ path, code: 'prompt_not_found', text: `không có file prompt "${file}" trong thư mục workflows` });
    else if (Buffer.byteLength(text, 'utf8') > PROMPT_FILE_MAX_BYTES) out.push({ path, code: 'prompt_too_large', text: `file prompt lớn hơn ${PROMPT_FILE_MAX_BYTES / 1024} KB` });
    else if (total > PROMPT_FILES_TOTAL_MAX_BYTES) out.push({ path, code: 'prompts_too_large', text: `các file prompt cộng lại lớn hơn ${PROMPT_FILES_TOTAL_MAX_BYTES / 1024} KB` });
  }
  return out;
}

const AI_TEXT: Record<AiDraftProblem['code'], string> = {
  ai_model: 'bản do AI viết không được chọn model; app chọn theo vai trò',
  ai_policy: 'bản do AI viết không được đặt policy riêng',
  ai_budget: 'ngân sách vượt trần của app trong Cài đặt',
  ai_pr_without_check: 'mở PR mà không chắc có bước check hoặc review nào đã đạt trước đó',
  ai_pr_without_approval: 'mở PR mà không chắc có bước approval nào đã được duyệt trước đó',
};

/** Tên bước đứng sau dấu `:` để giao diện lấy ra. */
const LOST_TEXT: Record<LostGuard['code'], string> = {
  guard_removed: 'bản sửa bỏ một bước vốn luôn chạy', guard_sometimes: 'bản sửa làm bước vốn luôn chạy có lúc không chạy',
  guard_after_pr: 'bản sửa tạo PR trước khi chạy bước', guard_continues: 'bản sửa cho workflow chạy tiếp khi bước này không đạt',
};

/** Luật riêng của R12. Bản đang lưu đã có sẵn thì chỉ nhắc, bước chắn bị bỏ hay bớt chạy cũng nhắc; thiếu bước duyệt thì `pr_without_approval` đã nhắc rồi. */
async function aiProblems(w: Workflow, { aiCap, saved }: DraftPorts): Promise<{ errors: WorkflowProblem[]; kept: WorkflowProblem[] }> {
  if (!aiCap) return { errors: [], kept: [] };
  const old = await saved?.(w.id);
  const found = aiDraftProblems(w, aiCap, old);
  return {
    errors: found.flatMap(({ code, path, existing }) => (existing ? [] : [{ code, path, text: AI_TEXT[code] }])),
    kept: [
      ...found.flatMap(({ code, path, existing }) => (existing && code !== 'ai_pr_without_approval' ? [{ code, path, text: `bản đang lưu đã có sẵn: ${AI_TEXT[code]}` }] : [])),
      ...(old ? lostGuards(w, old) : []).map(({ code, path, stepId }) => ({ code, path, text: `${LOST_TEXT[code]}: ${stepId}` })),
    ],
  };
}

/** Lưu ý không chặn, cùng nội dung với Xem trước: nhãn `decide` lạ, mở PR mà không chắc có người duyệt, `findings` khác khuôn, `changes` thiếu `git.commit`. */
function warnings(w: Workflow): WorkflowProblem[] {
  return staticNotices(w).flatMap((n) => {
    if (!('stepId' in n)) return [];
    const at = ['steps', w.steps.findIndex((s) => s.id === n.stepId)];
    const field = n.code === 'unknown_decide_label' ? ['when'] : n.code === 'findings_not_used' || n.code === 'notes_not_used' ? ['with', 'output_schema'] : n.code === 'changes_not_committed' ? ['with', 'changes'] : ['uses'];
    return [{ path: [...at, ...field], code: n.code, text: noticeText(n) }];
  });
}

/** Bước `decide` → nhãn, phương án đầu trước (đúng thứ tự tác giả viết); `with` chưa hợp lệ thì không có. */
export function labelsByStep(steps: readonly WorkflowStep[]): Map<string, string[]> {
  return new Map(steps.flatMap((s) => {
    const w = s.uses === 'decide' ? DecideWithSchema.safeParse(s.with) : null;
    return w?.success ? [[s.id, decideLabels(w.data.question)] as const] : [];
  }));
}

/** Lỗi đứng trước cảnh báo để trần số dòng không cắt mất lỗi. */
export const inOrder = (list: readonly WorkflowDraftIssue[]): WorkflowDraftIssue[] =>
  [...list].sort((a, b) => Number(a.severity === 'warning') - Number(b.severity === 'warning') || a.line - b.line || a.column - b.column);

/** `texts`: chữ của các file prompt. `own`: lỗi của chính bản này; `refs`: tham chiếu theo project. `data`: YAML đã đọc, kể cả khi sai luật. */
export async function checkParts(d: Draft, ports: DraftPorts): Promise<{ own: WorkflowDraftIssue[]; refs: WorkflowDraftIssue[]; workflow: Workflow | null; texts: ReadonlyMap<string, string | null>; data?: unknown }> {
  const doc = readYaml(d.yaml);
  if ('errors' in doc) {
    const own = doc.errors.map((e) => ({ severity: 'error' as const, code: 'yaml_syntax', path: [], ...(e.at ?? START), message: clean(e.message, 1000) }));
    return { own, refs: [], workflow: null, texts: new Map() };
  }
  const bytes = Buffer.byteLength(d.yaml, 'utf8');
  const r = checkWorkflow(doc.data, d.source ?? 'user', bytes);
  // Sai luật mà đã đúng schema thì vẫn vẽ được bảng bước. `too_big`, `too_deep`…: không đọc tiếp dữ liệu.
  const parsed = 'workflow' in r ? { success: true as const, data: r.workflow } : r.problems.some((p) => p.path.length > 0) ? WorkflowSchema.safeParse(doc.data) : undefined;
  const w = parsed?.success && bytes <= WORKFLOW_LIMITS.maxFileBytes ? parsed.data : null;
  const issue = (severity: Severity) => (p: WorkflowProblem & { suggestion?: string | undefined }): WorkflowDraftIssue => ({
    severity, code: p.code, path: p.path.slice(0, 50).map((k) => (typeof k === 'string' ? clean(k, 1000) : k)), ...(p.path.length === 0 ? START : doc.posAt(p.path)),
    message: clean(p.text ?? p.code, 1000), ...(p.fault === undefined ? {} : { fault: p.fault }), ...(p.suggestion === undefined ? {} : { suggestion: p.suggestion }),
  });
  const known = 'problems' in r ? r.problems : [];
  // Vai trò gốc sai profile đã bị bắt ở `checkWorkflow`: không báo hai lần.
  const refs = w && ports.references ? (await ports.references(w)).filter((p) => !known.some((k) => k.code === p.code && k.path.join('.') === p.path.join('.'))) : [];
  const ai = w ? await aiProblems(w, ports) : { errors: [], kept: [] };
  const texts = new Map<string, string | null>();
  const prompts = w ? await promptProblems(w, d, ports, texts) : [];
  // `checkWorkflow` chỉ xét chữ trong YAML; ở đây có thêm chữ của file prompt.
  const ignored = w ? ignoredOutputIssues(w, (f) => texts.get(f) ?? undefined).filter((i) => !known.some((k) => k.code === i.code && k.path[1] === i.path[1])) : [];
  const errors = [...known.flatMap((p) => splitKeys(p, doc.data)), ...ai.errors, ...prompts, ...ignored.map(({ path, code, message }) => ({ path, code, text: message }))];
  return { own: [...errors.map(issue('error')), ...[...ai.kept, ...(w ? warnings(w) : [])].map(issue('warning'))], refs: refs.map((p) => issue(p.severity)(p)), workflow: w, texts, data: doc.data };
}

async function check(d: Draft, ports: DraftPorts): Promise<ApiOutput<'workflow.validate'> & { workflow: Workflow | null; texts: ReadonlyMap<string, string | null> }> {
  const { own, refs, workflow: w, texts } = await checkParts(d, ports);
  return { issues: inOrder([...own, ...refs]).slice(0, WORKFLOW_EDIT_LIMITS.issues), steps: w ? previewSteps(w, previewParams(w, {})) : null, workflow: w, texts };
}

export async function validateDraft(d: Draft, ports: DraftPorts): Promise<ApiOutput<'workflow.validate'>> {
  const { issues, steps, workflow: w, texts } = await check(d, ports);
  return { issues, steps, ...(w ? { params: w.params ?? {}, labels: Object.fromEntries(labelsByStep(w.steps)), grants: workflowGrants(w, (f) => texts.get(f) ?? undefined) } : {}) };
}

/** Workflow của bản không còn lỗi; còn thì `validation_failed` / `workflow_invalid`. Lưu và chạy thử qua cùng cửa này. */
export async function validWorkflow(d: Draft, ports: DraftPorts): Promise<Workflow> {
  const { issues, workflow } = await check(d, ports);
  const error = issues.find((i) => i.severity === 'error');
  if (!workflow || error) throw new ApiFailure(apiError('validation_failed', `Workflow còn lỗi (dòng ${error?.line ?? 1}): ${error?.message ?? 'không đọc được'}`, { reason: 'workflow_invalid' }));
  return workflow;
}
