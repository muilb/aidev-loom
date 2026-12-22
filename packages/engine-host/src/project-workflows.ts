// Nguồn workflow của project (F05 R3, 02 §3.9; T-05-02): `.aidev/workflows/*.yaml` ở commit cấu hình (adapter-git
// `readConfigTree`, không đọc working tree, không fetch) + parse YAML, đưa object cho `service-workflow-catalog`.
import { AIDEV_DIR, commitOf, MAX_CONFIG_BYTES, readConfigTree } from '@aidev/adapter-git';
import type { Db } from '@aidev/contracts';
import { configRef } from '@aidev/service-config';
import { createProjectStore } from '@aidev/service-project';
import type { ProjectWorkflowSource, SkippedWorkflow, WorkflowFile } from '@aidev/service-workflow-catalog';
import { parse, YAMLParseError } from 'yaml';
import type { EngineGit } from './runtime.ts';

/** Lý do chỉ có số dòng: message của `yaml` trích nội dung file. `logLevel: 'error'`: cảnh báo YAML không in ra tiến trình. */
function parseWorkflow(file: string, text: string): WorkflowFile | SkippedWorkflow {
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
      const parsed = tree.workflows.map((w) => parseWorkflow(w.path, w.text));
      const tooLarge = tree.tooLarge.filter((f) => f.startsWith(`${AIDEV_DIR}/workflows/`));
      return {
        files: parsed.filter((p) => 'data' in p),
        skipped: [...tooLarge.map((file) => ({ file, reason: 'too_large' as const, message: `File lớn hơn ${MAX_CONFIG_BYTES / 1024} KB` })), ...parsed.filter((p) => 'reason' in p)],
      };
    },
  };
}
