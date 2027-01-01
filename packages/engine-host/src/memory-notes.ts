// Nối ghi nhớ tạm (F15 R34–R36, T-15-36): commit và danh sách file của worktree session cho `service-memory-notes`.
import { type GitClient, listPathsAt } from '@aidev/adapter-git';
import type { KernelRuntime, KernelServices } from '@aidev/kernel';
import { createNotesPort, createNoteStore, type SessionFiles } from '@aidev/service-memory-notes';
import { attachMemory } from './memory-tree.ts';
import { pinnedSession } from './policy.ts';

const sessionFiles = ({ db }: KernelServices, git: GitClient): SessionFiles => async (sessionId) => {
  const p = pinnedSession(db, git, sessionId)();
  const commit = (await p.git.out(p.dir, ['rev-parse', '--verify', 'HEAD^{commit}'])).trim();
  return { commit, files: await listPathsAt(p.git, p.dir, commit) };
};

/** Memory của project cho runtime: memory vào prompt (cần git) và ghi nhớ tạm. Vắng git → vẫn lưu ghi nhớ, không có commit và đường dẫn. */
export function attachProjectMemory(runtime: KernelRuntime, d: { services: KernelServices; git: GitClient | undefined; aidevHome: string; onError(err: unknown): void }): void {
  const { services, git, aidevHome, onError } = d;
  if (git) attachMemory(runtime, { git, db: services.db, aidevHome, onError });
  runtime.notes = createNotesPort({ services, store: createNoteStore(services), files: git ? sessionFiles(services, git) : () => Promise.resolve(null), onError });
}
