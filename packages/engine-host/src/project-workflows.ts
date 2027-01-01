// Nguồn workflow của project (F05 R3, 02 §3.9; T-05-02): `.aidev/workflows/*.yaml`, `*.yml` ở commit cấu hình (adapter-git
// `readConfigTree`, không đọc working tree, không fetch) + parse YAML, đưa object cho `service-workflow-catalog`. Danh mục nhiều
// nguồn của engine dựng ở đây, một bản cho cả `workflow.*` lẫn session (T-05-12): bản xem trước là bản sẽ chạy.
import { AIDEV_DIR, commitOf, MAX_CONFIG_BYTES, readConfigTree } from '@aidev/adapter-git';
import type { Db } from '@aidev/contracts';
import { configRef } from '@aidev/service-config';
import { createProjectStore } from '@aidev/service-project';
import {
  createLayeredCatalog, createWorkflowCatalog, overLimitSkips, type LayeredCatalog, type ProjectWorkflowSource, type UserWorkflowSource, type WorkflowSourcePort,
} from '@aidev/service-workflow-catalog';
import { parseWorkflowText } from '@aidev/service-workflow-library';
import type { EngineGit } from './runtime.ts';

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
      const parsed = tree.workflows.map((w) => parseWorkflowText(w.path, w.text));
      const tooLarge = tree.tooLarge.filter((f) => f.startsWith(`${AIDEV_DIR}/workflows/`));
      const yml = tree.notLoaded.filter((f) => f.why === 'yml_extension');
      const over = tree.notLoaded.filter((f) => f.why === 'over_limit').map((f) => f.path);
      return {
        files: parsed.filter((p) => 'data' in p),
        skipped: [
          ...tooLarge.map((file) => ({ file, reason: 'too_large' as const, message: `File lớn hơn ${MAX_CONFIG_BYTES / 1024} KB` })),
          ...yml.map(({ path: file }) => ({ file, reason: 'yml_extension' as const, message: 'Có file .yaml cùng tên, app dùng file .yaml' })),
          ...parsed.filter((p) => 'reason' in p),
          ...overLimitSkips(over),
        ],
      };
    },
  };
}

export interface EngineCatalogDeps {
  db: Db;
  git: EngineGit | null;
  workflows?: WorkflowSourcePort | undefined;
  /** Xem `LayeredCatalogDeps.projectInSessions`; vắng = tắt (`startEngine` luôn truyền, mặc định bật). */
  projectInSessions?: boolean | undefined;
  /** Thư mục workflow của người dùng (`userWorkflows`). */
  user?: UserWorkflowSource | undefined;
  onError?: ((err: unknown) => void) | undefined;
}

export function engineCatalog({ db, git, workflows, projectInSessions, user, onError }: EngineCatalogDeps): LayeredCatalog {
  const report = (what: string) => (file: string, message: string) => onError?.(new Error(`engine-host: workflow ${file}${what}: ${message}`));
  const log = { onInvalid: report(' bị bỏ qua'), onWarning: report(', cảnh báo') };
  return createLayeredCatalog(createWorkflowCatalog({ ...log, ...(workflows ? { source: workflows } : {}) }), {
    ...log, projectInSessions: projectInSessions === true, userInSessions: user !== undefined, ...(user ? { user } : {}), ...(git ? { project: projectWorkflowSource({ git, db }) } : {}),
  });
}
