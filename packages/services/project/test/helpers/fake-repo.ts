// RepoInspector giả cho test kernel/project (adapter thật được test ở adapters/git).
import path from 'node:path';
import type { GitIdentity, RepoInspection, RepoInspector } from '../../src/index.ts';

type OkInspection = Extract<RepoInspection, { kind: 'ok' }>;

export interface FakeRepo extends RepoInspector {
  repos: Map<string, OkInspection>;
  fetchOk: boolean;
  fetches: { root: string; branch: string }[];
  /** Số lần hỏi lại branch mặc định của `origin`. */
  asked: number;
  add(root: string, over?: Partial<OkInspection>): OkInspection;
}

export function fakeRepo(): FakeRepo {
  const repos = new Map<string, OkInspection>();
  const fake: FakeRepo = {
    repos,
    fetchOk: true,
    fetches: [],
    asked: 0,
    add(root, over = {}) {
      const r: OkInspection = {
        kind: 'ok', root: path.resolve(root), hasCommit: true, identity: { name: 'Dev', email: 'dev@example.invalid' },
        remote: 'https://example.com/r.git', remoteDefaultBranch: 'main', remoteReachable: true, headBranch: 'main', usesLfs: false, lfsAvailable: false,
        hasSubmodules: false, ...over,
      };
      repos.set(path.resolve(root).toLowerCase(), r);
      return r;
    },
    async inspect(dir): Promise<RepoInspection> {
      const abs = path.resolve(dir).toLowerCase();
      const hit = repos.get(abs);
      if (hit) return hit;
      for (const r of repos.values()) if (abs.startsWith(r.root.toLowerCase() + path.sep)) return { kind: 'not_root', root: r.root };
      return { kind: 'not_repo' };
    },
    async fetchBranch(root, branch) {
      fake.fetches.push({ root, branch });
      return fake.fetchOk ? { ok: true } : { ok: false, why: 'login', text: 'fatal: could not read Username' };
    },
    async remote(root) {
      return repos.get(path.resolve(root).toLowerCase())?.remote ?? null;
    },
    async origin(root) {
      return repos.get(path.resolve(root).toLowerCase())?.origin ?? null;
    },
    async remoteDefault(root) {
      fake.asked++;
      const r = repos.get(path.resolve(root).toLowerCase());
      return { reachable: r?.remoteReachable ?? false, branch: r?.remoteReachable ? r.remoteDefaultBranch : null };
    },
    async identity(root): Promise<GitIdentity | null> {
      return repos.get(path.resolve(root).toLowerCase())?.identity ?? null;
    },
  };
  return fake;
}
