// Nội dung cần tin cậy của một workflow của project ở một commit (F12 R2d, INV-21; T-05-11): file workflow và mọi `prompt_file`
// nó dùng, kèm mã nội dung. Byte của prompt do engine-host đọc từ object git; trần, UTF-8 và mã nội dung tính ở đây.
import { createHash } from 'node:crypto';
import { agentSteps, WORKFLOW_TRUST_LIMITS, WorkflowTrustPathSchema, type Workflow, type WorkflowTrustFile, type WorkflowTrustPrompt } from '@aidev/contracts';
import { invalidWorkflow, workflowHash } from './catalog.ts';

type PromptProblem = Extract<WorkflowTrustPrompt, { status: 'unreadable' }>['problem'];

/** Một `prompt_file` đọc được từ tree. `path` null = đường dẫn khai sai. `data` ngắn hơn `bytes` = chỉ có phần đầu (file quá lớn). */
export type PromptBlob =
  | { path: string; bytes: number; data: Uint8Array }
  | { path: string | null; problem: Extract<PromptProblem, 'invalid_path' | 'missing' | 'not_regular_file' | 'read_failed'> };

export interface WorkflowPromptPort {
  /** Kết quả của từng `prompt_file` (nguyên văn trong workflow) ở commit `sha`: chỉ object git, không working tree, không fetch. */
  read(projectId: string, sha: string, files: readonly string[]): Promise<ReadonlyMap<string, PromptBlob>>;
}

type WithoutReview<P> = P extends unknown ? Omit<P, 'trust' | 'lastCommit'> : never;

export interface WorkflowContent {
  file: { path: string; sha256: string };
  /** Một mục cho mỗi `prompt_file` khác nhau, theo thứ tự bước; `complete` có toàn văn. */
  prompts: WithoutReview<WorkflowTrustPrompt>[];
  /** Mọi file phải tin cậy, mỗi file một lần; `sha256` null = không đọc được đủ. File workflow đứng đầu. */
  files: (Omit<WorkflowTrustFile, 'sha256'> & { sha256: string | null })[];
}

/** Giữ BOM và ký tự ẩn: chữ hiện ra và chữ sẽ chạy phải đúng là nội dung đã băm. */
const utf8 = (data: Uint8Array, fatal: boolean): string => new TextDecoder('utf-8', { fatal, ignoreBOM: true }).decode(data);

/** `used`: số byte các prompt trước đã dùng. */
function promptOf(promptFile: string, blob: PromptBlob | undefined, used: number): WorkflowContent['prompts'][number] {
  const L = WORKFLOW_TRUST_LIMITS;
  const bad = (problem: PromptProblem) => ({ promptFile, status: 'unreadable' as const, problem });
  if (!blob) return bad('read_failed');
  if ('problem' in blob) return bad(blob.problem);
  const { path, bytes, data } = blob;
  if (bytes > L.promptBytes) return { promptFile, status: 'truncated', text: utf8(data.subarray(0, 4 * L.promptHead), false).slice(0, L.promptHead), bytes };
  if (data.length !== bytes) return bad('read_failed');
  if (used + bytes > L.promptTotalBytes) return bad('total_too_large');
  try {
    return { promptFile, status: 'complete', path, sha256: createHash('sha256').update(data).digest('hex'), text: utf8(data, true), bytes };
  } catch {
    return bad('not_utf8');
  }
}

/**
 * Nội dung của đúng `workflow` này (mã tính lại từ nó, không nhận mã của bên gọi); `at.file` = đường dẫn file YAML ở commit `at.sha`.
 * Tên file không hiện được đúng (ký tự điều khiển, ký tự ẩn) → `workflow_invalid`: không có cách tin cậy file đó.
 */
export async function workflowContent(port: WorkflowPromptPort, at: { projectId: string; sha: string; file: string }, workflow: Workflow): Promise<WorkflowContent> {
  if (!WorkflowTrustPathSchema.safeParse(at.file).success) throw invalidWorkflow({ id: workflow.id, fieldErrors: { file: 'invalid_path' } });
  const file = { path: at.file, sha256: workflowHash(workflow) };
  const names = [...new Set(agentSteps(workflow).flatMap((s) => s.with.prompt_file ?? []))];
  const blobs = names.length > 0 ? await port.read(at.projectId, at.sha, names) : new Map<string, PromptBlob>();
  let used = 0;
  const prompts: WorkflowContent['prompts'] = [];
  const shas = new Map<string, string | null>();
  for (const name of names) {
    const p = promptOf(name, blobs.get(name), used);
    prompts.push(p);
    // Hai cách viết cùng một file tính một mục; một cách không đọc được đủ thì cả mục không tin cậy được.
    const path = blobs.get(name)?.path ?? name;
    shas.set(path, p.status === 'complete' && shas.get(path) !== null ? p.sha256 : null);
    if (p.status === 'complete') used += p.bytes;
  }
  return { file, prompts, files: [{ kind: 'workflow', ...file }, ...[...shas].map(([path, sha256]) => ({ kind: 'prompt' as const, path, sha256 }))] };
}
