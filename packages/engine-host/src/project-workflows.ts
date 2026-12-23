// Nguồn workflow của project (F05 R3, 02 §3.9; T-05-02): `.aidev/workflows/*.yaml` ở commit cấu hình (adapter-git
// `readConfigTree`, không đọc working tree, không fetch) + parse YAML, đưa object cho `service-workflow-catalog`. Danh mục nhiều
// nguồn của engine dựng ở đây, một bản cho cả `workflow.*` lẫn session (T-05-12): bản xem trước là bản sẽ chạy.
import { AIDEV_DIR, commitOf, MAX_CONFIG_BYTES, readConfigTree } from '@aidev/adapter-git';
import type { Db, WorkflowSkipped } from '@aidev/contracts';
import { configRef } from '@aidev/service-config';
import { createProjectStore } from '@aidev/service-project';
import {
  createLayeredCatalog, createWorkflowCatalog, type LayeredCatalog, type ProjectWorkflowSource, type WorkflowFile, type WorkflowSourcePort,
} from '@aidev/service-workflow-catalog';
import { parse, YAMLParseError } from 'yaml';
import type { EngineGit } from './runtime.ts';

/** Lý do chỉ có số dòng: message của `yaml` trích nội dung file. `logLevel: 'error'`: cảnh báo YAML không in ra tiến trình. */
function parseWorkflow(file: string, text: string): WorkflowFile | WorkflowSkipped {
  try {
    return { file, data: parse(text, { logLevel: 'error' }) as unknown };
  } catch (err) {
    const line = err instanceof YAMLParseError ? err.linePos?.[0].line : undefined;
    return { file, reason: 'invalid', message: line === undefined ? 'YAML không đọc được' : `YAML không đọc được (dòng ${line})` };
  }
}

export function projectWorkflowSource({ git, db }: { git: EngineGit; db: Db }): ProjectWorkflowSource {
  const store = createProjectStore(db);
  return {
    async configSha(projectId) {
      const row = store.getActive(projectId);
      if (!row) return null;
      const { remote, baseBranch, lastFetchAt } = row.meta;
      return commitOf(git.git, row.path, configRef({ remote, baseBranch, lastFetchAt }));
    },
    async read(projectId, sha) {
      const row = store.getActive(projectId);
      const tree = row ? await readConfigTree(git.git, row.path, sha) : null;
      if (!tree) return null;
      // Không biết `id` của file đó nên không biết nó có thay built-in không: báo lỗi, không bỏ qua (02 §3.9).
      const [lost] = tree.unreadableWorkflows ?? [];
      if (lost !== undefined) throw new Error(`engine-host: không đọc được ${lost} ở commit ${sha.slice(0, 12)} (thiếu object git)`);
      const parsed = tree.workflows.map((w) => parseWorkflow(w.path, w.text));
      const tooLarge = tree.tooLarge.filter((f) => f.startsWith(`${AIDEV_DIR}/workflows/`));
      return {
        files: parsed.filter((p) => 'data' in p),
        skipped: [...tooLarge.map((file) => ({ file, reason: 'too_large' as const, message: `File lớn hơn ${MAX_CONFIG_BYTES / 1024} KB` })), ...parsed.filter((p) => 'reason' in p)],
      };
    },
  };
}

export interface EngineCatalogDeps {
  db: Db;
  git: EngineGit | null;
  workflows?: WorkflowSourcePort | undefined;
  /** Xem `LayeredCatalogDeps.projectInSessions`; vắng = tắt. */
  projectInSessions?: boolean | undefined;
  onError?: ((err: unknown) => void) | undefined;
}

export function engineCatalog({ db, git, workflows, projectInSessions, onError }: EngineCatalogDeps): LayeredCatalog {
  const report = (what: string) => (file: string, message: string) => onError?.(new Error(`engine-host: workflow ${file}${what}: ${message}`));
  const log = { onInvalid: report(' bị bỏ qua'), onWarning: report(', cảnh báo') };
  return createLayeredCatalog(createWorkflowCatalog({ ...log, ...(workflows ? { source: workflows } : {}) }), {
    ...log, projectInSessions: projectInSessions === true, ...(git ? { project: projectWorkflowSource({ git, db }) } : {}),
  });
}
