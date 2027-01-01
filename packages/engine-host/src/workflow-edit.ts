// Chữ gốc của workflow theo từng nguồn, và chỗ ghi của bản người dùng (F05 R2, R8; T-05-22) cho `service-workflow-library`.
import fs from 'node:fs';
import path from 'node:path';
import { readPathsAt } from '@aidev/adapter-git';
import { ApiFailure, apiError, type Db, WORKFLOW_TRUST_LIMITS } from '@aidev/contracts';
import { createProjectStore } from '@aidev/service-project';
import type { PromptBlob, WorkflowSourcePort } from '@aidev/service-workflow-catalog';
import type { WorkflowTextPort } from '@aidev/service-workflow-library';
import { type PromptFileSource, promptSource } from './prompt-files.ts';
import type { EngineGit } from './runtime.ts';
import { localDir, pathInside, removeFile, UnsafePathError, writeFiles } from './safe-files.ts';
import type { UserWorkflows } from './user-workflows.ts';
import { previewPromptText } from './workflow-trust.ts';

export interface WorkflowTextDeps {
  db: Db;
  git: EngineGit | null;
  workflows?: (WorkflowSourcePort & Partial<PromptFileSource & { yamlText(file: string): string | null }>) | undefined;
  userFiles: UserWorkflows;
  onError?: ((err: unknown) => void) | undefined;
}

/** Không phải UTF-8 → null: đưa bản méo cho người dùng sửa rồi lưu là mất chữ gốc. */
export function utf8Text(data: Uint8Array): string | null {
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(data);
  } catch {
    return null;
  }
}

const wholeText = (blob: PromptBlob): string | null =>
  !('data' in blob) || blob.data.length !== blob.bytes || blob.bytes > WORKFLOW_TRUST_LIMITS.promptBytes ? null : utf8Text(blob.data);

/** Lỗi đường dẫn thành lỗi của lệnh; câu lỗi không có đường dẫn. */
function guarded<T>(where: string, fn: () => T, verb = 'ghi được vào'): T {
  try {
    return fn();
  } catch (err) {
    if (err instanceof UnsafePathError) throw new ApiFailure(apiError('unsupported', `Không ${verb} ${where}: ${err.message}`));
    throw err;
  }
}

const dataOf = ({ path: p, text }: { path: string; text: string }) => ({ path: p, data: Buffer.from(text, 'utf8') });
const OWN = 'thư mục workflows';

/** File prompt đang có trong thư mục của người dùng, đúng tên thật trên đĩa; không có → null, có mà không đọc được đủ → `text` null. */
export const userPromptReader = (userFiles: UserWorkflows) => (file: string): { text: string | null } | null => guarded(OWN, () => {
  const at = fs.existsSync(userFiles.dir) ? fs.lstatSync(pathInside(localDir(userFiles.dir), file), { throwIfNoEntry: false }) : undefined;
  return at ? { text: at.isFile() ? wholeText(userFiles.promptBlob(file)) : null } : null;
}, 'đọc được từ');

export function workflowTextPort({ db, git, workflows, userFiles, onError }: WorkflowTextDeps): WorkflowTextPort {
  const store = createProjectStore(db);
  const builtIn = promptSource(workflows, undefined);
  const inRepo = git ? previewPromptText({ git, db, onError }, builtIn) : undefined;
  const root = () => localDir(userFiles.dir);
  return {
    async yaml({ source, file, configSha }, projectId) {
      if (source === 'user') return userFiles.yamlText(file);
      if (source === 'built-in') return workflows?.yamlText?.(file) ?? null;
      const row = projectId === undefined ? undefined : store.getActive(projectId);
      if (!git || !row || configSha === undefined) return null;
      const read = (await readPathsAt(git.git, row.path, configSha, [file], WORKFLOW_TRUST_LIMITS.promptTotalBytes)).get(file);
      return read && 'data' in read && read.data ? Buffer.from(read.data).toString('utf8') : null;
    },
    async prompt(entry, projectId, file) {
      if (entry.source === 'user') return wholeText(userFiles.promptBlob(file));
      const scope = { projectId: projectId ?? null, entry };
      const text = entry.source === 'project' && projectId !== undefined ? await inRepo?.({ projectId, sha: entry.configSha, entry, file }) : await builtIn(scope, file);
      return text != null && Buffer.byteLength(text, 'utf8') <= WORKFLOW_TRUST_LIMITS.promptBytes ? text : null;
    },
    write: (files) => guarded(OWN, () => {
      if (!fs.existsSync(userFiles.dir)) fs.mkdirSync(path.normalize(userFiles.dir));
      return writeFiles(root(), files.map((f) => ({ ...dataOf(f), replace: f.replace, opened: f.opened })));
    }),
    remove: (file) => guarded(OWN, () => removeFile(root(), file)),
    export: (targetDir, files, avoid) => guarded('thư mục đã chọn', () => writeFiles(localDir(targetDir), files.map((f) => ({ ...dataOf(f), replace: false })), { fresh: true, avoid })),
  };
}
