// Cổng nhập kit workflow (F05 R14, T-05-52): đọc thư mục người dùng chọn và gom những thứ workflow cần mà project chưa có. Luật kiểm và
// chép: `service-workflow-kit`.
import fs from 'node:fs';
import path from 'node:path';
import {
  ApiFailure, apiError, isAgentStep, WORKFLOW_KIT_LIMITS, WORKFLOW_LIMITS, WORKFLOW_TRUST_LIMITS, workflowFileKey, WorkflowPromptPathSchema, type Workflow, type WorkflowDraftIssue, workflowSlashCalls,
} from '@aidev/contracts';
import { type AgentServices, requireProviders } from '@aidev/service-agents';
import { type LayeredCatalog, workflowCommandIssues, type WorkflowPlugin, workflowProviderIssues, workflowSkillIssues } from '@aidev/service-workflow-catalog';
import type { KitDeps, KitFolder, KitPorts } from '@aidev/service-workflow-kit';
import { type ProjectCheckPorts, projectReferences, type ReferenceProblem } from '@aidev/service-workflow-library';
import { readInside } from './prompt-files.ts';
import { localDir, UnsafePathError } from './safe-files.ts';
import { type UserWorkflows, workflowFileNames } from './user-workflows.ts';
import { utf8Text } from './workflow-edit.ts';
import { renameWorkflow } from './workflow-rename.ts';

/** `entries`: số mục đi qua khi tìm file YAML. `bytes`: tổng chữ đọc vào bộ nhớ. Người dùng chọn nhầm cả ổ đĩa thì dừng sớm. */
export const KIT_FOLDER_LIMITS = { entries: 20_000, depth: 8, bytes: 64 * 1024 * 1024 } as const;
/** Không phải chỗ để workflow, mà có thể có hàng vạn file. */
const SKIPPED_DIRS = new Set(['.git', 'node_modules']);

const unreadable = (why: string) => new ApiFailure(apiError('unsupported', `Không đọc được thư mục kit: ${why}`, { reason: 'kit_unreadable' }));

/** Mọi file YAML dưới `root`, không đi theo symlink hay junction. */
function yamlFiles(root: string): string[] {
  const found: string[] = [];
  const open: { rel: string; depth: number }[] = [{ rel: '', depth: 0 }];
  let entries = 0;
  for (let at = open.pop(); at; at = open.pop()) {
    const { rel, depth } = at;
    for (const e of fs.readdirSync(path.join(root, rel), { withFileTypes: true })) {
      if (++entries > KIT_FOLDER_LIMITS.entries) throw unreadable(`có hơn ${KIT_FOLDER_LIMITS.entries} file và thư mục con`);
      const name = rel === '' ? e.name : `${rel}/${e.name}`;
      if (e.isDirectory() && depth < KIT_FOLDER_LIMITS.depth && !SKIPPED_DIRS.has(e.name.toLowerCase())) open.push({ rel: name, depth: depth + 1 });
      else if (/\.ya?ml$/i.test(e.name) && !e.isDirectory()) found.push(name);
    }
  }
  return found.sort();
}

export function openKit(dir: string): KitFolder {
  let bytes = 0;
  /** Quá trần của file thì vẫn trả phần đầu, để phép kiểm báo đúng là file quá lớn. */
  const read = (root: string, file: string, max: number): string | null => {
    const data = readInside(root, file, max);
    bytes += data?.length ?? 0;
    if (bytes > KIT_FOLDER_LIMITS.bytes) throw unreadable('tổng dung lượng quá lớn');
    return data && (data.length > max ? data.toString('latin1') : utf8Text(data));
  };
  try {
    const root = localDir(dir);
    const all = yamlFiles(root);
    const usable = [...new Map(all.filter((f) => WorkflowPromptPathSchema.safeParse(f).success).map((f) => [workflowFileKey(f), f])).values()].slice(0, WORKFLOW_KIT_LIMITS.workflows);
    const prompts = new Map<string, string | null>();
    return {
      files: usable.map((f) => ({ path: f, text: read(root, f, WORKFLOW_LIMITS.maxFileBytes) })),
      left: all.length - usable.length,
      prompt(file) {
        if (!prompts.has(file)) prompts.set(file, read(root, file, WORKFLOW_TRUST_LIMITS.promptBytes));
        return prompts.get(file) ?? null;
      },
    };
  } catch (err) {
    if (err instanceof ApiFailure) throw err;
    throw unreadable(err instanceof UnsafePathError ? err.message : 'không mở được thư mục, hoặc một thư mục con');
  }
}

export function kitPorts(userFiles: UserWorkflows, catalog: LayeredCatalog, disk: Pick<KitPorts, 'write' | 'existing'>): KitPorts {
  return {
    ...disk,
    open: openKit,
    rename: renameWorkflow,
    async taken() {
      const [{ files }, { entries }] = await Promise.all([userFiles.read(), catalog.view()]);
      const names = workflowFileNames(userFiles.dir);
      // Kể cả file sai luật: vẫn là file của người dùng.
      const ids = new Set(files.flatMap(({ data }) => (typeof (data as { id?: unknown } | null)?.id === 'string' ? [(data as { id: string }).id] : [])));
      const keys = new Set(names.map(workflowFileKey));
      const builtIn = new Set(entries.filter((e) => e.source === 'built-in').map((e) => e.workflow.id));
      return { count: names.length, user: (id) => ids.has(id) || keys.has(`${id}.yaml`) || keys.has(`${id}.yml`), builtIn: (id) => builtIn.has(id) };
    },
  };
}

const TEXT: Readonly<Record<string, string>> = {
  unknown_provider: 'app chưa có provider của agent này',
  unknown_command: 'project chưa có /lệnh mà prompt gọi',
  unknown_skill: 'project chưa có skill này',
};

/** Vai trò, check, ràng buộc nhóm như `workflow.validate`; thêm provider, `/lệnh` và skill. Chưa chọn project → cảnh báo. */
export function kitNeeds(services: AgentServices, project: ProjectCheckPorts, plugin: ((projectId: string) => Promise<WorkflowPlugin | null>) | undefined): KitDeps['needs'] {
  return async (w, projectId, textOf) => {
    const severity: WorkflowDraftIssue['severity'] = projectId === undefined ? 'warning' : 'error';
    const problems = (found: Record<string, string>): ReferenceProblem[] =>
      Object.entries(found).map(([at, code]) => ({ path: at.split('.').map((k) => (/^\d+$/.test(k) ? Number(k) : k)), code, text: TEXT[code], severity }));
    const out = [...(await projectReferences(services, project, w, projectId)), ...problems(workflowProviderIssues(w, requireProviders(services)))];
    if (!usesRepo(w, textOf)) return out;
    if (projectId === undefined || !plugin) return [...out, { path: [], code: 'plugin_needs_project', text: 'chọn project để kiểm /lệnh và skill mà workflow dùng', severity: 'warning' }];
    try {
      const has = (await plugin(projectId)) ?? { name: '', commands: [], skills: [] };
      return [...out, ...problems({ ...workflowCommandIssues(w, has, textOf), ...workflowSkillIssues(w, has) })];
    } catch (err) {
      if (!(err instanceof ApiFailure)) throw err;
      return [...out, { path: [], code: err.error.reason ?? 'plugin_failed', text: err.error.message, severity }];
    }
  };
}

const usesRepo = (w: Workflow, textOf: (file: string) => string | undefined): boolean =>
  workflowSlashCalls(w, textOf).some((c) => !c.dynamic) || w.steps.some((s) => isAgentStep(s) && Array.isArray(s.with.skills));
