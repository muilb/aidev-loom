// Dữ liệu giả cho `project.config` (F12 R2c, R17) trên engine giả. Engine thật: `service-config` (T-12-17).
import type { ProjectConfigOutput, TeamConstraints } from '@aidev/contracts';

export interface FakeConfigSeed extends Partial<Omit<ProjectConfigOutput, 'teamConstraints'>> {
  team?: Partial<TeamConstraints>;
}

export function fakeProjectConfig({ team, ...over }: FakeConfigSeed = {}): ProjectConfigOutput {
  return {
    teamConstraints: { requires: null, restrict: {}, source: {}, teamConfigSha: null, ...team },
    guards: { items: [], errors: [] },
    roles: { items: [], errors: [] },
    files: [],
    ...over,
  };
}

export function createFakeProjectConfig(seed: FakeConfigSeed = {}) {
  return { handlers: { 'project.config': (): ProjectConfigOutput => fakeProjectConfig(seed) } };
}
