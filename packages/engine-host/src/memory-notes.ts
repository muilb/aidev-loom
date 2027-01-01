// Nối ghi nhớ tạm (F15 R34–R36, T-15-36): commit và danh sách file của worktree session cho `service-memory-notes`.
import { type GitClient, listPathsAt } from '@aidev/adapter-git';
import type { KernelRuntime, KernelServices } from '@aidev/kernel';
import { createNotesPort, createNoteStore, type SessionFiles } from '@aidev/service-memory-notes';
import { fileIndex, Work } from '@aidev/service-memory-retrieval';
import { pinnedSession } from './policy.ts';

/** Số bước so mẫu cho các đường dẫn của một lần lưu: đường dẫn do AI viết nên có trần. Hết trần → không giữ đường dẫn nào. */
const WORK = 5_000_000;

/** Đường dẫn khớp file theo đúng luật của trường `paths` trong kho memory (R15), nên mẫu như `src/**` cũng được. */
const sessionFiles = ({ db }: KernelServices, git: GitClient, onError: (err: unknown) => void): SessionFiles => async (sessionId, paths) => {
  const p = pinnedSession(db, git, sessionId)();
  const commit = (await p.git.out(p.dir, ['rev-parse', '--verify', 'HEAD^{commit}'])).trim();
  const kept: string[] = [];
  try {
    const index = fileIndex(paths.length > 0 ? await listPathsAt(p.git, p.dir, commit) : []);
    const work = new Work(WORK);
    for (const path of new Set(paths)) if (await index.matches(path, work)) kept.push(path);
  } catch (err) {
    onError(err); // ghi nhớ vẫn đáng lưu khi thiếu đường dẫn
    return { commit, paths: [] };
  }
  return { commit, paths: kept };
};

/** Vắng git → vẫn lưu ghi nhớ, không có commit và đường dẫn. */
export function attachMemoryNotes(runtime: Pick<KernelRuntime, 'notes'>, d: { services: KernelServices; git: GitClient | undefined; onError(err: unknown): void }): void {
  const files: SessionFiles = d.git ? sessionFiles(d.services, d.git, d.onError) : () => Promise.resolve(null);
  runtime.notes = createNotesPort({ services: d.services, store: createNoteStore(d.services), files, onError: d.onError });
}
