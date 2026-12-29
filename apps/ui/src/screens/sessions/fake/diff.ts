// Dữ liệu giả của tab Thay đổi (F03 R5) cho test / dev trên engine giả; engine thật: `service-views` (T-03-11).
import { ApiFailure, apiError, type ApiOutput, type ApiParsedInput, type DiffFileView, type Id, type SessionGitView } from '@aidev/contracts';

/** Phần của engine giả cần ở đây (không import `dev/fake-engine.ts`, như `fake/steps.ts`). */
export interface DiffHandlerHost {
  handle(name: 'session.diff', fn: (input: ApiParsedInput<'session.diff'>) => ApiOutput<'session.diff'>): void;
}

/** Diff giả của một session: danh sách file + hunk theo đường dẫn (vắng = hunk rỗng). */
export interface FakeDiff {
  files: DiffFileView[];
  moreFiles?: number;
  hunks?: Record<string, { hunks: string; truncated?: boolean }>;
}

/** `SessionDetail.git` giả của session có workspace (tab Thay đổi chỉ hiện khi `git` có giá trị). */
export function fakeGit(patch: Partial<SessionGitView> = {}): SessionGitView {
  return {
    branch: 'aidev/dev/1-validate-email',
    baseBranch: 'main',
    baseRef: 'origin/main',
    baseSha: 'c0ffee1'.padEnd(40, '0'),
    fetchedAt: null,
    stale: false,
    baseStatus: null,
    prUrl: null,
    pushedSha: null,
    ...patch,
  };
}

export function fakeDiffFile(path: string, patch: Partial<DiffFileView> = {}): DiffFileView {
  return { path, status: 'modified', added: 1, deleted: 0, protected: false, runnerConfig: false, binary: false, ...patch };
}

/** Diff của workflow `implement` giả: đủ trạng thái file, đường dẫn bảo vệ, runner config, nhị phân, đổi tên. */
export function fakeImplementDiff(): FakeDiff {
  return {
    files: [
      fakeDiffFile('src/validate/email.ts', { added: 42, deleted: 3 }),
      fakeDiffFile('src/validate/email.test.ts', { status: 'added', added: 58, deleted: 0 }),
      fakeDiffFile('src/legacy/old-email.ts', { status: 'deleted', added: 0, deleted: 17 }),
      fakeDiffFile('src/forms/signup.ts', { status: 'renamed', oldPath: 'src/forms/register.ts', added: 2, deleted: 2 }),
      fakeDiffFile('.github/workflows/ci.yml', { added: 1, deleted: 1, protected: true }),
      fakeDiffFile('package.json', { added: 1, deleted: 0, runnerConfig: true }),
      fakeDiffFile('docs/logo.png', { status: 'added', added: null, deleted: null, binary: true }),
    ],
    hunks: {
      'src/validate/email.ts': {
        hunks: '@@ -1,3 +1,4 @@\n import { z } from "zod";\n-const EMAIL = /@/;\n+const EMAIL = /^[^@\\s]+@[^@\\s]+$/;\n+export const emailSchema = z.string().regex(EMAIL);\n',
      },
    },
  };
}

/** Session không có trong `store` → `not_found` (như engine thật với session không có workspace). */
export function registerFakeDiff(engine: DiffHandlerHost, store: Map<Id, FakeDiff>): void {
  engine.handle('session.diff', ({ sessionId, file }) => {
    const d = store.get(sessionId);
    if (!d) throw new ApiFailure(apiError('not_found', 'fake: session không có workspace'));
    if (file === undefined) return { files: d.files, moreFiles: d.moreFiles ?? 0 };
    const f = d.files.find((x) => x.path === file);
    if (!f) throw new ApiFailure(apiError('not_found', `fake: ${file} không có trong diff`));
    const h = d.hunks?.[file];
    return { file: { path: file, hunks: f.binary ? '' : (h?.hunks ?? ''), truncated: h?.truncated ?? false, binary: f.binary } };
  });
}
