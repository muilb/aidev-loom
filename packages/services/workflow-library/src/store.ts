// Mở, lưu và xoá workflow của người dùng (F05 R8, R9; T-05-22; AC-05-01, 04, 12). Chữ người dùng gõ giữ nguyên. Mọi luật ở đây; đọc và
// ghi đĩa qua `WorkflowTextPort` (engine-host).
import {
  ApiFailure, apiError, type ApiInput, type ApiOutput, stepTextFiles, type Workflow, WORKFLOW_CHANGED, type WorkflowDraft, workflowPromptGaps, WorkflowPromptPathSchema, type WorkflowPromptDraft, type WorkflowTrustFile,
} from '@aidev/contracts';
import type { KernelServices } from '@aidev/kernel';
import { type CatalogEntry, checkProject, checkWorkflow, type LayeredCatalog, workflowContent } from '@aidev/service-workflow-catalog';
import { acceptWorkflow, draftHash, forgetWorkflow } from './accepted.ts';
import { readYaml } from './parse.ts';
import { validateDraft } from './validate.ts';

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
  /** Tạo cả nhóm file trong thư mục người dùng chọn, hoặc không tạo gì. */
  export(targetDir: string, files: readonly Pick<WorkflowWrite, 'path' | 'text'>[]): WriteClash | null;
}

export interface WorkflowStoreDeps {
  services: Pick<KernelServices, 'db' | 'events'>;
  catalog: LayeredCatalog;
  texts: WorkflowTextPort;
  onError: (err: unknown) => void;
}

const slash = (p: string) => p.replaceAll('\\', '/');
/** Windows không phân biệt hoa thường. */
const key = (p: string) => slash(p).toLowerCase();
/** Đúng chữ sẽ đọc lại từ đĩa, để mã băm trước và sau khi ghi là một. */
const asStored = (text: string) => Buffer.from(text, 'utf8').toString('utf8');

const changed = () => new ApiFailure(apiError('conflict', 'Workflow trên đĩa khác bản đã mở', { reason: WORKFLOW_CHANGED }));
const exists = (file: string) => new ApiFailure(apiError('conflict', `Đã có file ${file}`, { reason: 'workflow_exists', details: { file } }));
const codeOf = (err: unknown) => (err instanceof ApiFailure ? err.error.code : undefined);

/** Prompt theo cách viết trong YAML, mỗi file một mục: mở, lưu và xoá phải ra cùng một mã băm. */
async function promptsOf(w: Workflow, read: (file: string) => Promise<string | null>): Promise<WorkflowPromptDraft[]> {
  const files = new Map(stepTextFiles(w).map((f) => [key(f.path), f.path] as const));
  const all = await Promise.all([...files.values()].map(async (file) => ({ path: slash(file), text: await read(file) })));
  return all.flatMap(({ path, text }) => (text !== null && WorkflowPromptPathSchema.safeParse(path).success ? [{ path, text }] : []));
}

function parsed(yaml: string): Workflow | null {
  const doc = readYaml(yaml);
  const r = 'data' in doc ? checkWorkflow(doc.data, 'user', Buffer.byteLength(yaml, 'utf8')) : null;
  return r && 'workflow' in r ? r.workflow : null;
}

/** Bản gửi lên đã qua mọi phép kiểm của `workflow.validate`; còn lỗi thì ném. */
async function checkedDraft(input: Pick<ApiInput<'workflow.save'>, 'yaml' | 'prompts'>): Promise<{ workflow: Workflow; draft: WorkflowDraft }> {
  const yaml = asStored(input.yaml);
  const sent = new Map(input.prompts.map((p) => [key(p.path), asStored(p.text)]));
  const w = parsed(yaml);
  if (w) {
    const gaps = Object.entries(workflowPromptGaps(w, input.prompts)).filter(([, files]) => files.length > 0);
    if (gaps.length > 0) {
      throw new ApiFailure(apiError('validation_failed', 'Danh sách prompt không khớp với workflow', { reason: 'prompts_mismatch', details: Object.fromEntries(gaps.map(([k, files]) => [k, files.join('\n')])) }));
    }
  }
  const prompts = w ? await promptsOf(w, (file) => Promise.resolve(sent.get(key(file)) ?? null)) : [];
  const { issues } = await validateDraft({ yaml, prompts }, { promptText: () => Promise.resolve(null) });
  const first = issues.find((i) => i.severity === 'error');
  if (!w || first) throw new ApiFailure(apiError('validation_failed', `Workflow còn lỗi: dòng ${first?.line ?? 1}, ${first?.message ?? 'không đọc được'}`, { reason: 'workflow_invalid' }));
  if (!WorkflowPromptPathSchema.safeParse(`${w.id}.yaml`).success) {
    throw new ApiFailure(apiError('validation_failed', `Windows không cho đặt tên file "${w.id}"`, { reason: 'workflow_invalid', fieldErrors: { id: 'reserved_id' } }));
  }
  return { workflow: w, draft: { yaml, prompts } };
}

/** Mã của file workflow và prompt, tính từ chữ sắp ghi: file bị sửa ngay sau đó vẫn phải xác nhận. */
async function filesOf(w: Workflow, file: string, prompts: readonly WorkflowPromptDraft[]): Promise<WorkflowTrustFile[]> {
  const { files } = await workflowContent({
    read: (_project, _sha, names) => Promise.resolve(new Map(names.map((n) => {
      const data = Buffer.from(prompts.find((p) => key(p.path) === key(n))?.text ?? '', 'utf8');
      return [n, { path: USER_DIR + slash(n), bytes: data.length, data }];
    }))),
  }, { projectId: '', sha: '', file, user: true }, w);
  return files.flatMap(({ kind, path, sha256 }) => (kind === 'command' || sha256 === null ? [] : [{ kind, path, sha256 }]));
}

/** Đọc bản gốc của một nguồn: chữ, prompt và workflow của cùng một lần đọc. */
function draftReader({ services, catalog, texts }: Pick<WorkflowStoreDeps, 'services' | 'catalog' | 'texts'>) {
  const open = async (entry: CatalogEntry, projectId?: string): Promise<WorkflowDraft & { workflow: Workflow }> => {
    const yaml = await texts.yaml(entry, projectId);
    if (yaml === null) throw changed();
    // Chữ vừa đọc có thể mới hơn danh mục: prompt phải theo đúng chữ này.
    const w = entry.source === 'user' ? parsed(yaml) : entry.workflow;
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
      const clash = texts.export(targetDir, files);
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
      const files = await filesOf(w, USER_DIR + file, prompts);

      // Prompt trước, workflow sau: dừng giữa chừng không để lại workflow thiếu prompt. Prompt chưa thuộc bản đã mở thì không được đè.
      const mine = new Map(old?.draft.prompts.map((p) => [key(p.path), p.text]));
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
      if (rest.skipped.some((s) => s.source === 'user')) return { ok: true };
      const used = new Set(rest.entries.filter((e) => e.source === 'user').flatMap((e) => stepTextFiles(e.workflow).map((f) => key(f.path))));
      for (const { path } of draft.prompts.filter((p) => !used.has(key(p.path)) && !/\.ya?ml$/i.test(p.path))) {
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
