// Query `memory.config` (tab Memory của project, F12 R3b; T-12-33): cấu hình memory đã gộp ở commit cấu hình hiện tại
// (mặc định ← `.aidev/memory.yaml` ← ghi đè trên máy, F15 R14) và kích thước file lõi M0 (F15 R1). Không đọc working tree.
import { type ApiInput, type ApiOutput, resolveMemoryConfig } from '@aidev/contracts';
import { atConfig, type ConfigCommit, notConfigured } from './lint-query.ts';
import { type MemorySnapshotDeps, parseMemoryConfigFile } from './snapshot.ts';

type MemoryConfigOutput = ApiOutput<'memory.config'>;

/** Kích thước `CLAUDE.md` / `AGENTS.md` ở gốc repo tại một commit; chỉ file có ở commit; không đọc nội dung ra. */
export type CoreFileSizes = (root: string, sha: string) => Promise<MemoryConfigOutput['coreFiles']>;

interface ConfigQueryDeps {
  commit: ConfigCommit | undefined;
  configFile: MemorySnapshotDeps['configFile'] | undefined;
  coreFiles: CoreFileSizes | undefined;
  onError: ((err: unknown) => void) | undefined;
}

export function configHandler({ commit, configFile, coreFiles, onError }: ConfigQueryDeps): (input: ApiInput<'memory.config'>) => Promise<MemoryConfigOutput> {
  return async ({ projectId }) => {
    if (!commit || !configFile || !coreFiles) throw notConfigured();
    return atConfig(commit, projectId, onError, async (at) => {
      const [read, core] = await Promise.all([configFile(at.root, at.configSha), coreFiles(at.root, at.configSha)]);
      const { file, issue } = parseMemoryConfigFile(read);
      return {
        configSha: at.configSha,
        effective: resolveMemoryConfig(file, at.settings),
        file: { present: read !== null, values: file, issue: issue ?? null },
        project: at.settings,
        coreFiles: core,
      };
    });
  };
}
