// Các file prompt của bản đang soạn (F05 R6, AC-05-10; T-05-30): file mà YAML trỏ tới, và file còn giữ chữ nhưng không còn dòng nào trỏ
// tới. Giới hạn giống `workflow.save`; engine vẫn kiểm lại. Hàm thuần.
import { utf8Bytes, WORKFLOW_TRUST_LIMITS, WorkflowPromptPathSchema, type WorkflowDraftIssue } from '@aidev/contracts';
import type { MyDraft, OpenedPrompt } from './my-drafts.ts';
import { fileKey, promptRefs } from './yaml-text.ts';

/** `total`: file này làm tổng các prompt vượt mức. */
export type PromptProblem = 'name' | 'workflowFile' | 'tooLarge' | 'total';

export interface PromptFile {
  key: string;
  /** So với thư mục workflow, dấu `/`. */
  path: string;
  /** null = YAML trỏ tới nhưng app chưa có nội dung. */
  text: string | null;
  /** YAML còn trỏ tới. */
  used: boolean;
  /** Người dùng đã gõ vào, và khác bản trên đĩa (hay bản đã mở). */
  typed: boolean;
  /** Khác bản trên đĩa của một workflow đã lưu. */
  changed: boolean;
  /** Đang có trên đĩa mà bản đã lưu chưa dùng: đã mở vào đây (T-05-38). */
  opened: OpenedPrompt | null;
  /** Chép từ project khi nhân bản mà người dùng chưa mở xem. */
  unread: boolean;
  problem: PromptProblem | null;
}

export function pathProblem(path: string): PromptProblem | null {
  if (!WorkflowPromptPathSchema.safeParse(path).success) return 'name';
  if (/\.ya?ml$/i.test(path)) return 'workflowFile';
  return null;
}

const problemOf = (path: string, text: string | null): PromptProblem | null => pathProblem(path) ?? (text !== null && utf8Bytes(text) > WORKFLOW_TRUST_LIMITS.promptBytes ? 'tooLarge' : null);

/** File đang dùng theo thứ tự trong YAML, rồi tới file không còn dùng. */
export function promptFiles(draft: MyDraft, disk: MyDraft | null): PromptFile[] {
  const refs = new Map(promptRefs(draft.yaml).map((p) => [fileKey(p), p.replaceAll('\\', '/')]));
  const held = new Map(draft.prompts.map((p) => [fileKey(p.path), p]));
  const saved = new Map(disk?.prompts.map((p) => [fileKey(p.path), p.text]));
  const opened = new Map(draft.opened?.map((o) => [fileKey(o.path), o]));
  let total = 0;
  return [...new Set([...refs.keys(), ...held.keys()])].map((key) => {
    const path = refs.get(key) ?? held.get(key)?.path ?? key;
    const text = held.get(key)?.text ?? null;
    const from = saved.has(key) ? null : (opened.get(key) ?? null);
    const differs = text !== null && (from ? from.text : saved.get(key)) !== text;
    const used = refs.has(key);
    const typed = differs && (draft.touched?.includes(key) ?? false);
    if (used || typed) total += utf8Bytes(text ?? '');
    const problem = problemOf(path, text) ?? (text !== null && total > WORKFLOW_TRUST_LIMITS.promptTotalBytes ? 'total' : null);
    return { key, path, text, used, typed, changed: disk !== null && differs, opened: from, unread: used && text !== null && (draft.unread?.includes(key) ?? false), problem };
  });
}

/**
 * Các prompt sẽ gửi khi Lưu; kiểm lỗi và chạy thử gửi đúng bộ này để không báo khác lúc Lưu. `drop`: `fileKey` của các file người dùng đồng ý
 * bỏ chữ đã gõ.
 */
export function sentPrompts(draft: MyDraft, disk: MyDraft | null, drop: ReadonlySet<string> = new Set()): MyDraft['prompts'] {
  const sent = new Set(promptFiles(draft, disk).filter((f) => f.used || (f.typed && !drop.has(f.key))).map((f) => f.key));
  return draft.prompts.filter((p) => sent.has(fileKey(p.path)));
}

/** File sẽ gửi khi Lưu mà engine chắc chắn từ chối. */
export const blockedFiles = (files: readonly PromptFile[]): PromptFile[] => files.filter((f) => f.problem !== null && f.text !== null && (f.used || f.typed));

export type Patch = Pick<MyDraft, 'prompts' | 'touched' | 'opened'>;

export function withPrompt(draft: MyDraft, { key, path }: Pick<PromptFile, 'key' | 'path'>, text: string): Patch {
  const at = draft.prompts.findIndex((p) => fileKey(p.path) === key);
  const prompts = at < 0 ? [...draft.prompts, { path, text }] : draft.prompts.map((p, i) => (i === at ? { ...p, text } : p));
  return { prompts, touched: [...new Set([...(draft.touched ?? []), key])] };
}

/** Bỏ chữ đã gõ của một file: về bản trên đĩa hay bản đã mở, không có thì bỏ hẳn. */
export function withoutTyped(draft: MyDraft, disk: MyDraft | null, key: string): Patch {
  const saved = disk?.prompts.find((p) => fileKey(p.path) === key) ?? draft.opened?.find((o) => fileKey(o.path) === key);
  return {
    prompts: draft.prompts.flatMap((p) => (fileKey(p.path) !== key ? [p] : saved ? [{ path: saved.path, text: saved.text }] : [])),
    touched: draft.touched?.filter((k) => k !== key),
  };
}

/** File prompt mà một lỗi của `workflow.validate` nói tới: file ở dòng `prompt_file` hay `criteria_file` của lỗi đó. Không chắc là file nào → undefined. */
export function promptOfIssue(yaml: string, { path, line }: Pick<WorkflowDraftIssue, 'path' | 'line'>): string | undefined {
  if (path.at(-1) !== 'prompt_file' && path.at(-1) !== 'criteria_file') return undefined;
  const refs = promptRefs(yaml.split(/\r?\n/)[line - 1] ?? '');
  return refs.length === 1 ? refs[0] : undefined;
}
