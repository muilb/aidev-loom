// Nối ghi nhớ tạm (F15 R34–R36, T-15-36): commit và danh sách file của worktree session cho `service-memory-notes`.
import { type GitClient, listPathsAt } from '@aidev/adapter-git';
import type { KernelRuntime, KernelServices } from '@aidev/kernel';
import { createNotesPort, createNoteStore, type SessionFiles } from '@aidev/service-memory-notes';
import { pinnedSession } from './policy.ts';

const sessionFiles = ({ db }: KernelServices, git: GitClient): SessionFiles => async (sessionId) => {
  const p = pinnedSession(db, git, sessionId)();
  const commit = (await p.git.out(p.dir, ['rev-parse', '--verify', 'HEAD^{commit}'])).trim();
  return { commit, files: await listPathsAt(p.git, p.dir, commit) };
};

/** Vắng git → vẫn lưu ghi nhớ, không có commit và đường dẫn. */
export function attachMemoryNotes(runtime: Pick<KernelRuntime, 'notes'>, d: { services: KernelServices; git: GitClient | undefined; onError(err: unknown): void }): void {
  const files: SessionFiles = d.git ? sessionFiles(d.services, d.git) : () => Promise.resolve(null);
  runtime.notes = createNotesPort({ services: d.services, store: createNoteStore(d.services), files, onError: d.onError });
}
