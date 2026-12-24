// `memory.config` giả (F12 R3b, F15 §6; T-12-33) cho dev server và test: gộp như engine (`resolveMemoryConfig`) từ
// `.aidev/memory.yaml` giả và ghi đè `settings.memory` hiện tại của project (do `project.update` giả của fake.ts ghi).
import { ApiFailure, apiError, resolveMemoryConfig, type ApiOutput, type ApiParsedInput, type MemoryConfigFile, type Project } from '@aidev/contracts';

type MemoryConfigOutput = ApiOutput<'memory.config'>;

export interface FakeMemoryConfigSeed {
  /** File hợp lệ ở commit cấu hình; null = không có file (hoặc bị bỏ qua khi có `issue`). */
  file?: MemoryConfigFile | null;
  issue?: string | null;
  coreFiles?: MemoryConfigOutput['coreFiles'];
}

export const FAKE_MEMORY_CONFIG_SHA = '9'.repeat(40);

export function createFakeMemoryConfig(projects: () => Project[], seeds: Record<string, FakeMemoryConfigSeed> = {}) {
  return {
    handlers: {
      'memory.config': ({ projectId }: ApiParsedInput<'memory.config'>): MemoryConfigOutput => {
        const p = projects().find((x) => x.id === projectId);
        if (!p) throw new ApiFailure(apiError('not_found', `fake: project ${projectId}`, { reason: 'project_not_found' }));
        const { file = null, issue = null, coreFiles = [{ path: 'CLAUDE.md', bytes: 1200 }] } = seeds[projectId] ?? {};
        const project = p.settings.memory;
        return {
          configSha: FAKE_MEMORY_CONFIG_SHA,
          effective: resolveMemoryConfig(file, project),
          file: { present: file !== null || issue !== null, values: file, issue },
          project,
          coreFiles,
        };
      },
    },
  };
}
