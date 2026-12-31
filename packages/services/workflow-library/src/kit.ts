// Nhập kit nhiều workflow dạng YAML (F05 R14; AC-05-25 đến AC-05-28; T-05-52). Luật kiểm là luật của Lưu; đọc, ghi đĩa qua `KitPorts`
// (engine-host). Không đổi mã "đã lưu hoặc xác nhận": workflow vừa chép vẫn phải được xem và xác nhận (INV-21).
import { createHash } from 'node:crypto';
import {
  ApiFailure, apiError, type ApiInput, type ApiOutput, type Workflow, WORKFLOW_KIT_CLASHES, WORKFLOW_KIT_LIMITS, type WorkflowDraft, type WorkflowDraftIssue, WorkflowIdSchema,
  type WorkflowKitItem, type WorkflowPromptDraft, WorkflowSaveInputSchema,
} from '@aidev/contracts';
import type { ReferenceProblem } from './project-check.ts';
import { checkedDraft, parsedWorkflow, promptsOf, type WorkflowTextPort } from './store.ts';
import { checkParts, fileKey as key, inOrder } from './validate.ts';

export interface KitFolder {
  /** File YAML sẽ xét, đã xếp thứ tự; `text` null = không đọc được, hay không phải UTF-8. */
  files: readonly { path: string; text: string | null }[];
  /** Số file YAML không xét được: quá trần, hoặc tên không dùng được. */
  left: number;
  /** File prompt, đường dẫn so với thư mục kit; không đọc được → null. */
  prompt(path: string): string | null;
}

export interface KitPorts extends Pick<WorkflowTextPort, 'write'> {
  /** Không đọc được thư mục → ném `unsupported` / `kit_unreadable`. */
  open(dir: string): KitFolder;
  /** Tên đã có: của người dùng (`id` trong file hay tên file) và của app; `count` = số file workflow của người dùng. */
  taken(): Promise<{ count: number; user(id: string): boolean; builtIn(id: string): boolean }>;
  /** File đang có ở đích; không có → null, có mà không đọc được đủ → `text` null. */
  existing(path: string): { text: string | null } | null;
  /** Đổi `id` và dời mọi prompt sang `dir`, chữ khác giữ nguyên; không làm chắc chắn được → null. */
  rename(draft: WorkflowDraft, workflow: Workflow, to: { id: string; dir: string }): WorkflowDraft | null;
}

export interface KitDeps {
  ports: KitPorts;
  /** Những thứ workflow cần mà project chưa có. */
  needs(w: Workflow, projectId: string | undefined, textOf: (file: string) => string | undefined): Promise<readonly ReferenceProblem[]>;
  onError: (err: unknown) => void;
}

/** `prompts`: chỉ có khi workflow không sai luật nào; `text` đọc được cả khi còn sai. */
interface Row extends WorkflowDraft { path: string; readable: boolean; workflow: Workflow | null; text(file: string): string | null }

async function readKit(ports: KitPorts, dir: string): Promise<{ rows: Row[]; left: number; hash: string }> {
  const { files, left, prompt } = ports.open(dir);
  const rows = await Promise.all(files.map(async ({ path, text }): Promise<Row> => {
    const workflow = text === null ? null : parsedWorkflow(text);
    const at = path.slice(0, path.lastIndexOf('/') + 1);
    // Như workflow của người dùng: đường dẫn prompt tính từ thư mục chứa file workflow.
    const read = (f: string) => prompt(at + f.replaceAll('\\', '/'));
    return { path, readable: text !== null, yaml: text ?? '', workflow, prompts: workflow ? await promptsOf(workflow, (f) => Promise.resolve(read(f))) : [], text: read };
  }));
  const seen = rows.map((r) => [r.path, r.readable, r.yaml, r.prompts.map((p) => [p.path, p.text])]);
  return { rows, left, hash: createHash('sha256').update(JSON.stringify([left, seen])).digest('hex') };
}

/** Lỗi chỉ phép kiểm của Lưu thấy, ví dụ prompt trỏ tới một file YAML. */
async function saveProblem({ yaml, prompts }: WorkflowDraft): Promise<{ code: string; message: string } | null> {
  const bad = WorkflowSaveInputSchema.safeParse({ yaml, prompts, expectedHash: null }).error?.issues[0]?.message;
  if (bad !== undefined) return { code: /^[a-z][a-z_]*$/.test(bad) ? bad : 'invalid_input', message: bad };
  return checkedDraft({ yaml, prompts: [...prompts] }).then(() => null, (err: unknown) => {
    if (!(err instanceof ApiFailure)) throw err;
    return { code: err.error.fieldErrors?.['id'] ?? err.error.reason ?? err.error.code, message: err.error.message };
  });
}

async function inspect(r: Row, needs: (w: Workflow) => Promise<readonly ReferenceProblem[]>) {
  const fileError = ({ code, message }: { code: string; message: string }): WorkflowDraftIssue => ({ severity: 'error', code, path: [], line: 1, column: 1, message: message.slice(0, 1000) });
  if (!r.readable) return { id: null, issues: [fileError({ code: 'file_unreadable', message: 'Không đọc được file, hoặc file không phải UTF-8' })], needs: [] };
  const { own, refs, data } = await checkParts(r, { promptText: (f) => Promise.resolve(r.text(f)), references: needs });
  const late = own.some((i) => i.severity === 'error') ? null : await saveProblem(r);
  const id = WorkflowIdSchema.safeParse((data as { id?: unknown } | null | undefined)?.id).data ?? null;
  return { id, issues: inOrder(late ? [...own, fileError(late)] : own), needs: inOrder(refs) };
}

export function workflowKit({ ports, needs, onError }: KitDeps) {
  /** Đích có file khác nội dung, hoặc chỗ đó không ghi được (thư mục cha là một file). */
  const blocked = ({ path, text }: WorkflowPromptDraft) => {
    try {
      return (ports.existing(path) ?? { text }).text !== text;
    } catch {
      return true;
    }
  };
  const freeDir = (id: string, n = 1): string => {
    const dir = `prompts/${id}${n === 1 ? '' : `-${n}`}`;
    return ports.existing(dir) === null ? dir : freeDir(id, n + 1);
  };
  return {
    async check({ dir, projectId }: ApiInput<'workflow.kitCheck'>): Promise<ApiOutput<'workflow.kitCheck'>> {
      const { rows, left, hash } = await readKit(ports, dir);
      const has = await ports.taken();
      const seen: (Row & Awaited<ReturnType<typeof inspect>>)[] = [];
      for (const r of rows) seen.push({ ...r, ...(await inspect(r, (w) => needs(w, projectId, (f) => r.text(f) ?? undefined))) });
      const items = seen.map(({ path, id, issues, needs: refs, prompts }): WorkflowKitItem => {
        const clash = {
          kit: id !== null && seen.some((s) => s.id === id && s.path !== path),
          user: id !== null && has.user(id),
          prompt: prompts.some((p) => blocked(p) || seen.some((s) => s.prompts.some((q) => key(q.path) === key(p.path) && q.text !== p.text))),
          built_in: id !== null && has.builtIn(id),
        };
        const max = WORKFLOW_KIT_LIMITS.issues;
        const more = Math.max(0, issues.length - max) + Math.max(0, refs.length - max);
        return { path, id, issues: issues.slice(0, max), needs: refs.slice(0, max), more, clashes: WORKFLOW_KIT_CLASHES.filter((c) => clash[c]) };
      });
      return { hash, items, left, existing: has.count };
    },

    /** Lúc chép kiểm lại từng dòng trên đúng chữ sẽ ghi; dòng hỏng không cản dòng khác. */
    async import({ dir, hash, items }: ApiInput<'workflow.kitImport'>): Promise<ApiOutput<'workflow.kitImport'>> {
      const kit = await readKit(ports, dir);
      if (kit.hash !== hash) throw new ApiFailure(apiError('conflict', 'Thư mục kit đã khác lúc kiểm', { reason: 'kit_changed' }));
      const has = await ports.taken();
      const out: ApiOutput<'workflow.kitImport'> = { imported: [], skipped: [] };
      const copy = async ({ path, id }: (typeof items)[number]): Promise<(typeof out.skipped)[number]['reason'] | null> => {
        const row = kit.rows.find((r) => r.path === path);
        if (!row?.workflow) return 'invalid';
        if (has.user(id)) return 'user';
        if (has.builtIn(id)) return 'built_in';
        const draft = row.workflow.id === id ? row : ports.rename(row, row.workflow, { id, dir: freeDir(id) });
        if (!draft || (await saveProblem(draft))) return 'invalid';
        const clash = ports.write([...draft.prompts, { path: `${id}.yaml`, text: draft.yaml }].map((f) => ({ ...f, replace: false })));
        return clash === null ? null : 'exists' in clash && clash.exists === `${id}.yaml` ? 'user' : 'prompt';
      };
      for (const { path, id } of items) {
        const reason = await copy({ path, id }).catch((err: unknown) => (onError(err), 'write_failed' as const));
        if (reason === null) out.imported.push({ path, id });
        else out.skipped.push({ path, id, reason });
      }
      return out;
    },
  };
}
