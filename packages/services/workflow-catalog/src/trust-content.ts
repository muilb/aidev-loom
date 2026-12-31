// Nội dung cần tin cậy của một workflow của project ở một commit (F12 R2d, INV-21; T-05-11, T-05-14): file workflow, mọi `prompt_file`
// nó dùng và mọi file lệnh của repo mà prompt gọi trực tiếp, file hướng dẫn của mọi vai trò nó dùng (F12 R6d), kèm mã nội dung. Byte của prompt do engine-host đọc từ object git; trần, UTF-8 và mã nội dung tính ở đây.
import { createHash } from 'node:crypto';
import {
  AGENT_ROLES, isRepoTrustKind, stepRoleUses, stepTextFiles, UserWorkflowPathSchema, WORKFLOW_TRUST_LIMITS, WorkflowTrustPathSchema, workflowSlashCalls, type Workflow, type WorkflowTrustCommand, type WorkflowTrustFile, type WorkflowTrustPrompt, type WorkflowTrustRole,
} from '@aidev/contracts';
import { invalidWorkflow, workflowHash } from './catalog.ts';

type PromptProblem = Extract<WorkflowTrustPrompt, { status: 'unreadable' }>['problem'];

/** Một `prompt_file` đọc được từ tree. `path` null = đường dẫn khai sai. `data` ngắn hơn `bytes` = chỉ có phần đầu (file quá lớn). */
export type PromptBlob =
  | { path: string; bytes: number; data: Uint8Array }
  | { path: string | null; problem: Extract<PromptProblem, 'invalid_path' | 'missing' | 'not_regular_file' | 'read_failed'> };

type CommandProblem = Extract<WorkflowTrustCommand, { status: 'unreadable' }>['problem'];

/** File lệnh ứng với một tên: `data` là bản đã làm sạch (F06 R2b), `sanitized` = khác file ở commit. */
export type CommandBlob =
  | { path: string; bytes: number; data: Uint8Array; sanitized: boolean }
  | { path: string | null; problem: Exclude<CommandProblem, 'total_too_large'> };

/** File hướng dẫn của một vai trò; `instructions` nguyên văn trong `.aidev/roles.yaml`. */
export interface RoleBlob {
  instructions: string;
  blob: PromptBlob;
}

export interface WorkflowPromptPort {
  /** Kết quả của từng `prompt_file` (nguyên văn trong workflow) ở commit `sha`: chỉ object git, không working tree, không fetch. */
  read(projectId: string, sha: string, files: readonly string[]): Promise<ReadonlyMap<string, PromptBlob>>;
  /** File lệnh của từng tên (nguyên văn sau `/` trong prompt) ở cùng commit; vắng → mọi lệnh là không đọc được. */
  commands?(projectId: string, sha: string, tokens: readonly string[]): Promise<ReadonlyMap<string, CommandBlob>>;
  /** Vai trò trong `ids` có khai file hướng dẫn, ở cùng commit; vai trò không khai thì không có mặt. Không đọc được → ném. Vắng → không vai trò nào có. */
  roles?(projectId: string, sha: string, ids: readonly string[]): Promise<ReadonlyMap<string, RoleBlob>>;
}

type WithoutReview<P> = P extends unknown ? Omit<P, 'trust' | 'lastCommit'> : never;

export interface WorkflowContent {
  file: { path: string; sha256: string };
  /** Một mục cho mỗi `prompt_file` khác nhau, theo thứ tự bước; `complete` có toàn văn. */
  prompts: WithoutReview<WorkflowTrustPrompt>[];
  /** Một mục cho mỗi lệnh mà prompt gọi (`workflowSlashCalls`). */
  commands: WithoutReview<WorkflowTrustCommand>[];
  /** Một mục cho mỗi vai trò có file hướng dẫn, theo thứ tự bước. */
  roles: WithoutReview<WorkflowTrustRole>[];
  /** Mọi file phải tin cậy, mỗi file một lần; `sha256` null = không đọc được đủ. File workflow đứng đầu. */
  files: (Omit<WorkflowTrustFile, 'sha256'> & { sha256: string | null })[];
}

/** Giữ BOM và ký tự ẩn: chữ hiện ra và chữ sẽ chạy phải đúng là nội dung đã băm. */
const utf8 = (data: Uint8Array, fatal: boolean): string => new TextDecoder('utf-8', { fatal, ignoreBOM: true }).decode(data);

type Read<P extends string> = { status: 'complete'; path: string; sha256: string; text: string; bytes: number } | { status: 'truncated'; text: string; bytes: number } | { status: 'unreadable'; problem: P };

/** `used`: số byte các file trước đã dùng (trần chung của prompt, file lệnh và file hướng dẫn). */
function readBlob<P extends string>(blob: { path: string; bytes: number; data: Uint8Array } | { problem: P } | undefined, used: number): Read<P | 'read_failed' | 'total_too_large' | 'not_utf8'> {
  const L = WORKFLOW_TRUST_LIMITS;
  const bad = (problem: P | 'read_failed' | 'total_too_large' | 'not_utf8') => ({ status: 'unreadable' as const, problem });
  if (!blob) return bad('read_failed');
  if ('problem' in blob) return bad(blob.problem);
  const { path, bytes, data } = blob;
  if (bytes > L.promptBytes) return { status: 'truncated', text: utf8(data.subarray(0, 4 * L.promptHead), false).slice(0, L.promptHead), bytes };
  if (data.length !== bytes) return bad('read_failed');
  if (used + bytes > L.promptTotalBytes) return bad('total_too_large');
  try {
    return { status: 'complete', path, sha256: createHash('sha256').update(data).digest('hex'), text: utf8(data, true), bytes };
  } catch {
    return bad('not_utf8');
  }
}

/**
 * Nội dung của đúng `workflow` này (mã tính lại từ nó, không nhận mã của bên gọi); `at.file` = đường dẫn file YAML ở commit `at.sha`.
 * `user`: file của người dùng (F05 R2b), `port` đọc prompt trên đĩa. Tên file không hiện được đúng (ký tự điều khiển, ký tự ẩn) → `workflow_invalid`: không có cách tin cậy file đó.
 */
export async function workflowContent(port: WorkflowPromptPort, at: { projectId: string; sha: string; file: string; user?: boolean }, workflow: Workflow): Promise<WorkflowContent> {
  if (!(at.user ? UserWorkflowPathSchema : WorkflowTrustPathSchema).safeParse(at.file).success) throw invalidWorkflow({ id: workflow.id, fieldErrors: { file: 'invalid_path' } });
  const file = { path: at.file, sha256: workflowHash(workflow) };
  let used = 0;
  const files = new Map<string, WorkflowContent['files'][number]>();
  // Hai cách viết cùng một file tính một mục; một cách không đọc được đủ thì cả mục không tin cậy được.
  const add = (kind: 'prompt' | 'command' | 'role', path: string, r: Read<string>) => {
    const key = `${kind}\n${path}`;
    files.set(key, { kind, path, sha256: r.status === 'complete' && files.get(key)?.sha256 !== null ? r.sha256 : null });
    if (r.status === 'complete') used += r.bytes;
  };
  const names = [...new Set(stepTextFiles(workflow).map((f) => f.path))];
  const blobs = names.length > 0 ? await port.read(at.projectId, at.sha, names) : new Map<string, PromptBlob>();
  const prompts = names.map((promptFile) => {
    const r = readBlob(blobs.get(promptFile), used);
    add('prompt', blobs.get(promptFile)?.path ?? promptFile, r);
    return { promptFile, ...r };
  });
  const texts = new Map(prompts.flatMap((p) => (p.status === 'complete' ? [[p.promptFile, p.text]] : [])));
  const calls = workflowSlashCalls(workflow, (f) => texts.get(f));
  const known = calls.filter((c) => !c.dynamic).map((c) => c.token);
  const found = known.length > 0 ? await port.commands?.(at.projectId, at.sha, known) : undefined;
  const commands = calls.map(({ token: command, dynamic }): WorkflowContent['commands'][number] => {
    const blob: CommandBlob | undefined = dynamic ? { path: null, problem: 'dynamic_name' } : found?.get(command);
    const r = readBlob(blob, used);
    add('command', (blob?.path ?? command).slice(0, WORKFLOW_TRUST_LIMITS.path), r);
    if (r.status === 'complete') return { command, ...r, sanitized: blob !== undefined && 'sanitized' in blob && blob.sanitized };
    // Bản đã làm sạch luôn là UTF-8: khác đi là đọc hỏng.
    return r.status === 'truncated' ? { command, ...r } : { command, status: r.status, problem: r.problem === 'not_utf8' ? 'read_failed' : r.problem };
  });
  const custom = [...new Set(stepRoleUses(workflow).map((u) => u.role))].filter((r) => !(AGENT_ROLES as readonly string[]).includes(r));
  const declared = custom.length > 0 ? await port.roles?.(at.projectId, at.sha, custom) : undefined;
  const roles = [...(declared ?? [])].map(([role, { instructions, blob }]) => {
    const r = readBlob(blob, used);
    add('role', blob.path ?? instructions, r);
    return { role, instructions, ...r };
  });
  return { file, prompts, commands, roles, files: [{ kind: 'workflow', ...file }, ...files.values()] };
}

/** Mã của bản người dùng sắp lưu, tính từ chữ sắp ghi chứ không đọc lại đĩa (F05 R2b): cùng dạng với `workflowContent` lúc tạo session, nên vừa lưu xong là dùng được. */
export async function userTrustFiles(workflow: Workflow, file: string, textOf: (promptFile: string) => string): Promise<WorkflowTrustFile[]> {
  const blob = (name: string): PromptBlob => {
    const data = Buffer.from(textOf(name), 'utf8');
    return { path: `${file.slice(0, file.indexOf('/') + 1)}${name.replaceAll('\\', '/')}`, bytes: data.length, data };
  };
  const { files } = await workflowContent({ read: (_project, _sha, names) => Promise.resolve(new Map(names.map((n) => [n, blob(n)]))) }, { projectId: '', sha: '', file, user: true }, workflow);
  return files.flatMap(({ kind, path, sha256 }) => (isRepoTrustKind(kind) || sha256 === null ? [] : [{ kind, path, sha256 }]));
}
