// Mở, lưu và xoá workflow của người dùng (F05 R8, R9; T-05-22; AC-05-01, 04, 12). Chữ người dùng gõ giữ nguyên. Mọi luật ở đây; đọc và
// ghi đĩa qua `WorkflowTextPort` (engine-host).
import {
  ApiFailure, apiError, type ApiInput, type ApiOutput, stepTextFiles, type Workflow, WORKFLOW_CHANGED, type WorkflowDraft, workflowPromptGaps, WorkflowPromptPathSchema, type WorkflowPromptDraft,
} from '@aidev/contracts';
import type { KernelServices } from '@aidev/kernel';
import { type CatalogEntry, checkProject, checkWorkflow, type LayeredCatalog, promptUsers, userTrustFiles } from '@aidev/service-workflow-catalog';
import { acceptWorkflow, draftHash, forgetWorkflow } from './accepted.ts';
import { readYaml } from './parse.ts';
import { fileKey as key, validWorkflow } from './validate.ts';

/** Thư mục của người dùng trong tên file hiện ra và trong `CatalogEntry.file`. */
const USER_DIR = 'workflows/';

export interface WorkflowWrite {
  /** So với thư mục workflow của người dùng, dấu `/`. */
  path: string;
  text: string;
  /** Được thay bản đang có; không thì chỉ tạo mới. */
  replace: boolean;
  /** Chữ của bản đã mở; trên đĩa không còn đúng bản này thì không ghi. */
  opened?: string | undefined;
}

/** Không ghi gì: `exists` = file đã có mà không được thay, `changed` = file khác bản đã mở. */
export type WriteClash = { exists: string } | { changed: string };

export interface WorkflowTextPort {
  /** Chữ gốc của file workflow; không còn đọc được → null. */
  yaml(entry: CatalogEntry, projectId: string | undefined): Promise<string | null>;
  /** Chữ của `prompt_file`, `criteria_file`; không đọc được đủ → null. */
  prompt(entry: CatalogEntry, projectId: string | undefined, file: string): Promise<string | null>;
  /** Ghi cả nhóm theo thứ tự, hoặc không ghi gì và trả lý do. */
  write(files: readonly WorkflowWrite[]): WriteClash | null;
  remove(path: string): void;
  /** Tạo cả nhóm file trong thư mục người dùng chọn, hoặc không tạo gì. Thư mục đã có một file trong `avoid` thì cũng là `exists`. */
  export(targetDir: string, files: readonly Pick<WorkflowWrite, 'path' | 'text'>[], avoid: readonly string[]): WriteClash | null;
}

export interface WorkflowStoreDeps {
  services: Pick<KernelServices, 'db' | 'events'>;
  catalog: LayeredCatalog;
  texts: WorkflowTextPort;
  /** Các file trong `opened` được ghi đè khi lưu workflow `id` (T-05-38): `fileKey` → chữ đang có trên đĩa; không được thì ném. */
  replaceable(id: string, input: Pick<ApiInput<'workflow.save'>, 'prompts' | 'opened'>): Promise<ReadonlyMap<string, string>>;
  onError: (err: unknown) => void;
}

const slash = (p: string) => p.replaceAll('\\', '/');
/** Đúng chữ sẽ đọc lại từ đĩa, để mã băm trước và sau khi ghi là một. */
const asStored = (text: string) => Buffer.from(text, 'utf8').toString('utf8');

const changed = () => new ApiFailure(apiError('conflict', 'Workflow trên đĩa khác bản đã mở', { reason: WORKFLOW_CHANGED }));
const exists = (file: string) => new ApiFailure(apiError('conflict', `Đã có file ${file}`, { reason: 'workflow_exists', details: { file } }));
const codeOf = (err: unknown) => (err instanceof ApiFailure ? err.error.code : undefined);

/** Prompt theo cách viết trong YAML, mỗi file một mục: mở, lưu và xoá phải ra cùng một mã băm. */
export async function promptsOf(w: Workflow, read: (file: string) => Promise<string | null>): Promise<WorkflowPromptDraft[]> {
  const files = new Map(stepTextFiles(w).map((f) => [key(f.path), f.path] as const));
  const all = await Promise.all([...files.values()].map(async (file) => ({ path: slash(file), text: await read(file) })));
  return all.flatMap(({ path, text }) => (text !== null && WorkflowPromptPathSchema.safeParse(path).success ? [{ path, text }] : []));
}

export function parsedWorkflow(yaml: string): Workflow | null {
  const doc = readYaml(yaml);
  const r = 'data' in doc ? checkWorkflow(doc.data, 'user', Buffer.byteLength(yaml, 'utf8')) : null;
  return r && 'workflow' in r ? r.workflow : null;
}

/** Bản gửi lên đã qua mọi phép kiểm của `workflow.validate`; còn lỗi thì ném. */
export async function checkedDraft(input: Pick<ApiInput<'workflow.save'>, 'yaml' | 'prompts'>): Promise<{ workflow: Workflow; draft: WorkflowDraft }> {
  const yaml = asStored(input.yaml);
  const sent = new Map(input.prompts.map((p) => [key(p.path), asStored(p.text)]));
  const w = parsedWorkflow(yaml);
  if (w) {
    const gaps = Object.entries(workflowPromptGaps(w, input.prompts)).filter(([, files]) => files.length > 0);
    if (gaps.length > 0) {
      throw new ApiFailure(apiError('validation_failed', 'Danh sách prompt không khớp với workflow', { reason: 'prompts_mismatch', details: Object.fromEntries(gaps.map(([k, files]) => [k, files.join('\n')])) }));
    }
  }
  const prompts = w ? await promptsOf(w, (file) => Promise.resolve(sent.get(key(file)) ?? null)) : [];
  const workflow = await validWorkflow({ yaml, prompts }, { promptText: () => Promise.resolve(null) });
  if (!WorkflowPromptPathSchema.safeParse(`${workflow.id}.yaml`).success) {
    throw new ApiFailure(apiError('validation_failed', `Windows không cho đặt tên file "${workflow.id}"`, { reason: 'workflow_invalid', fieldErrors: { id: 'reserved_id' } }));
  }
  return { workflow, draft: { yaml, prompts } };
}

/** Đọc bản gốc của một nguồn: chữ, prompt và workflow của cùng một lần đọc. */
function draftReader({ services, catalog, texts }: Pick<WorkflowStoreDeps, 'services' | 'catalog' | 'texts'>) {
  const open = async (entry: CatalogEntry, projectId?: string): Promise<WorkflowDraft & { workflow: Workflow }> => {
    const yaml = await texts.yaml(entry, projectId);
    if (yaml === null) throw changed();
    // Chữ vừa đọc có thể mới hơn danh mục: prompt phải theo đúng chữ này.
    const w = entry.source === 'user' ? parsedWorkflow(yaml) : entry.workflow;
    if (w?.id !== entry.workflow.id) throw changed();
    return { workflow: w, yaml, prompts: await promptsOf(w, (file) => texts.prompt(entry, projectId, file)) };
  };

  const opened = async (id: string, source: CatalogEntry['source'], projectId: string | undefined) => {
    if (source === 'project') checkProject(services, projectId);
    return open(await catalog.find(id, { source, projectId }), projectId);
  };
  return { open, opened };
}

export function workflowStore(deps: WorkflowStoreDeps) {
  const { services, catalog, texts, onError } = deps;
  const { open, opened } = draftReader(deps);
  /** Bản đang có của người dùng; phải đúng là bản đã mở. */
  const current = async (id: string, expectedHash: string) => {
    const entry = await catalog.find(id, { source: 'user' });
    const draft = await open(entry);
    if (draftHash(draft) !== expectedHash) throw changed();
    return { file: entry.file.slice(USER_DIR.length), draft };
  };

  const taken = async (id: string): Promise<boolean> =>
    catalog.find(id, { source: 'user' }).then(() => true, (err: unknown) => {
      if (codeOf(err) === 'not_found') return false;
      // File sai luật mang cùng `id`: vẫn là file của người dùng.
      if (codeOf(err) === 'validation_failed') return true;
      throw err;
    });

  return {
    async source({ id, source, projectId }: ApiInput<'workflow.source'>): Promise<ApiOutput<'workflow.source'>> {
      const draft = await opened(id, source, projectId);
      return { yaml: draft.yaml, hash: draftHash(draft), prompts: [...draft.prompts] };
    },

    /** AC-05-07: chữ gốc và prompt, cùng chỗ so với nhau, để chép thẳng vào `.aidev/workflows/`. */
    async exportTo({ id, source, projectId, targetDir }: ApiInput<'workflow.export'>): Promise<ApiOutput<'workflow.export'>> {
      const { yaml, prompts, workflow } = await opened(id, source, projectId);
      const { missing } = workflowPromptGaps(workflow, prompts);
      if (missing.length > 0) throw new ApiFailure(apiError('validation_failed', 'Có file prompt không đọc được, chưa xuất', { reason: 'prompts_mismatch', details: { missing: missing.join('\n') } }));
      const files = [...prompts, { path: `${id}.yaml`, text: yaml }];
      // Có `<id>.yml` thì hai file cùng tên khác đuôi, và app chỉ dùng một (F05 R3).
      const clash = texts.export(targetDir, files, [`${id}.yml`]);
      if (clash) {
        const file = 'exists' in clash ? clash.exists : clash.changed;
        throw new ApiFailure(apiError('conflict', `Thư mục đã có file ${file}`, { reason: 'export_file_exists', details: { file } }));
      }
      return { files: files.map((f) => f.path) };
    },

    async save(input: ApiInput<'workflow.save'>): Promise<ApiOutput<'workflow.save'>> {
      const { workflow: w, draft } = await checkedDraft(input);
      const { yaml, prompts } = draft;
      const { id } = w;
      const { expectedHash } = input;
      if (expectedHash === null && (await taken(id))) throw exists(`${id}.yaml`);
      const old = expectedHash === null ? null : await current(id, expectedHash).catch((err: unknown) => {
        throw codeOf(err) === 'not_found' || codeOf(err) === 'validation_failed' ? changed() : err;
      });
      const file = old?.file ?? `${id}.yaml`;
      const files = await userTrustFiles(w, USER_DIR + file, (f) => prompts.find((p) => key(p.path) === key(f))?.text ?? '');

      // Prompt trước, workflow sau: dừng giữa chừng không để lại workflow thiếu prompt. Chỉ đè prompt của bản đã mở và file prompt đã mở riêng (T-05-38).
      const own = new Map(old?.draft.prompts.map((p) => [key(p.path), p.text]));
      const mine = new Map([...own, ...(await deps.replaceable(id, { prompts: [...prompts], opened: input.opened?.filter((o) => !own.has(key(o.path))) }))]);
      const clash = texts.write([...prompts.map((p) => ({ ...p, replace: mine.has(key(p.path)), opened: mine.get(key(p.path)) })), { path: file, text: yaml, replace: old !== null, opened: old?.draft.yaml }]);
      if (clash) throw 'exists' in clash ? exists(clash.exists) : changed();
      acceptWorkflow(services, { id, draft, cause: 'editor', files });
      return { id, hash: draftHash(draft) };
    },

    async remove({ id, expectedHash }: ApiInput<'workflow.delete'>): Promise<ApiOutput<'workflow.delete'>> {
      const { file, draft } = await current(id, expectedHash);
      texts.remove(file);
      forgetWorkflow(services, { id, hash: expectedHash });
      const rest = await catalog.view();
      // Có file không đọc được thì không biết nó dùng prompt nào: giữ lại hết.
      for (const { path } of draft.prompts.filter((p) => promptUsers(rest, p.path)?.length === 0 && !/\.ya?ml$/i.test(p.path))) {
        try {
          texts.remove(path);
        } catch (err) {
          onError(err);
        }
      }
      return { ok: true };
    },
  };
}
