// Patch của một diff đọc qua `withRangeDiff`, như `engine-host` dùng cho review và gợi ý phạm vi.
import { type GitClient, withRangeDiff } from '../src/index.ts';

export const rangePatch = (git: GitClient, dir: string, range: { from: string; to: string }, paths: { show: readonly string[]; hide: readonly string[] }): Promise<string | null> =>
  withRangeDiff(git, dir, range, {}, (d) => d.patch(paths));
