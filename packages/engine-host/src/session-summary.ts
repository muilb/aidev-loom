// `ctx.summary` (F06 R21, T-15-32): nối phần tóm tắt của `service-session-views` với git của worktree session và finding đã lưu.
import { type GitClient, readDiff } from '@aidev/adapter-git';
import { type Db, type SummaryGateway, WorkspaceInfoSchema } from '@aidev/contracts';
import { sessionFindings } from '@aidev/service-findings';
import { sessionSummary, type SummaryDeps } from '@aidev/service-session-views';
import { pinnedSession } from './policy.ts';

const committedFiles = (db: Db, git: GitClient) => async (sessionId: string): ReturnType<SummaryDeps['files']> => {
  const ws = db.prepare('SELECT workspace_json AS ws FROM sessions WHERE id = ?').get<{ ws: string | null }>(sessionId)?.ws;
  if (!ws) return [];
  const p = pinnedSession(db, git, sessionId)();
  const head = (await p.git.out(p.dir, ['rev-parse', '--verify', 'HEAD^{commit}'])).trim();
  const entries = await readDiff(p.git, p.dir, WorkspaceInfoSchema.parse(JSON.parse(ws)).baseSha, head);
  return entries.map(({ status, path, added, deleted }) => ({ status, path, added, deleted }));
};

/** Không có git hoặc git lỗi → bước vẫn có tóm tắt, và tóm tắt nói là không đọc được danh sách file. */
export function summaryGateway(o: { db: Db; git: GitClient | undefined; onError: (err: unknown) => void }, at: { sessionId: string; stepRunId: string }): SummaryGateway {
  const { db, git, onError } = o;
  const files: SummaryDeps['files'] = async (sessionId) => {
    try {
      return git ? await committedFiles(db, git)(sessionId) : null;
    } catch (err) {
      onError(err);
      return null;
    }
  };
  const deps: SummaryDeps = { db, files, findings: (input) => sessionFindings(db, input) };
  return { session: () => sessionSummary(deps, at) };
}
