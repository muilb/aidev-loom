// Chụp / so cấu hình git theo repo (T-10-18, review #286, F10 R2b). Lõi chụp trước và so sau mỗi lượt agent của từng
// session (`git-config-guard.ts`); file cấu hình dùng chung của repo (`<common>/config`, config toàn cục, file include)
// thì mọi session cùng repo cùng thấy. Chụp / so riêng từng session làm hai lỗi khi lượt agent của nhiều session chồng nhau:
// - session B chụp khi agent của A đã đặt khoá lạ: ảnh chụp của B chứa khoá đó; A so xong gỡ khoá, B so sau thấy "bị xoá"
//   và **đặt lại** khoá của agent A vào config dùng chung;
// - A so trước, gỡ khoá agent B đặt; B so sau thấy không đổi → lượt của B (agent đã đổi config) chạy tiếp.
// Ở đây (port của engine, một tiến trình): mọi lượt chồng nhau trên cùng repo dùng chung một ảnh chụp gốc cho các file
// dùng chung (chụp khi lượt đầu tiên bắt đầu, giữ tới khi lượt cuối kết thúc), khoá theo repo cho chụp / so / khôi phục,
// và thay đổi một lượt tìm thấy ở file dùng chung được báo cho mọi lượt đang chồng (không biết agent nào đổi: đều dừng,
// fail-closed). File riêng của worktree (gitdir, submodule) vẫn so với ảnh chụp của chính lượt đó.
import path from 'node:path';
import type { GitConfigChange, GitConfigEnforceResult, GitConfigSnapshot } from '@aidev/contracts';
import { GIT_CONFIG_SNAPSHOT_LIMITS } from '@aidev/contracts';

type Pinned = { path: string; gitDir: string };

export interface RepoConfigDeps {
  capture(r: Pinned): Promise<GitConfigSnapshot>;
  enforce(r: Pinned & { snapshot: GitConfigSnapshot }): Promise<GitConfigEnforceResult>;
}

interface Turn {
  /** `salt` của ảnh chụp riêng trả cho lõi: so khớp lời gọi `enforce` với lượt đang chạy. */
  salt: string;
  /** Số thay đổi dùng chung đã ghi nhận của repo lúc lượt bắt đầu. */
  seen: number;
}

interface RepoState {
  baseline: GitConfigSnapshot | null;
  turns: Map<string, Turn>;
  /** Thay đổi ở file dùng chung đã tìm thấy kể từ khi có `baseline` (gỡ khi lượt cuối kết thúc). */
  incidents: GitConfigChange[];
  lock: Promise<unknown>;
}

const norm = (p: string): string => {
  const n = path.normalize(path.resolve(p));
  return process.platform === 'win32' ? n.toLowerCase() : n;
};

/** Repo của worktree engine tạo: gitdir `<common>/worktrees/<tên>` → `<common>`; gitdir khác → chính nó. */
export const repoKeyOf = (gitDir: string): string => {
  const g = path.resolve(gitDir);
  return norm(path.basename(path.dirname(g)) === 'worktrees' ? path.dirname(path.dirname(g)) : g);
};

const changeId = (c: Pick<GitConfigChange, 'file' | 'kind' | 'key'>): string => `${norm(c.file)}\0${c.kind}\0${c.key}`;

function merge(parts: readonly GitConfigEnforceResult[], extra: readonly GitConfigChange[]): GitConfigEnforceResult {
  const out = new Map<string, GitConfigChange>();
  for (const c of [...parts.flatMap((p) => p.changes), ...extra]) if (!out.has(changeId(c))) out.set(changeId(c), c);
  const all = [...out.values()];
  const truncated = all.length > GIT_CONFIG_SNAPSHOT_LIMITS.changes || parts.some((p) => p.truncated === true);
  return { changes: all.slice(0, GIT_CONFIG_SNAPSHOT_LIMITS.changes), ...(truncated ? { truncated: true } : {}) };
}

/** Bọc `captureConfig` / `enforceConfig` của port worktree: ảnh chụp gốc và khoá theo repo (xem đầu file). */
export function repoConfigCoordinator(d: RepoConfigDeps): RepoConfigDeps {
  const repos = new Map<string, RepoState>();
  const stateOf = (gitDir: string): RepoState => {
    const k = repoKeyOf(gitDir);
    let s = repos.get(k);
    if (!s) {
      s = { baseline: null, turns: new Map(), incidents: [], lock: Promise.resolve() };
      repos.set(k, s);
    }
    return s;
  };
  const locked = <T>(s: RepoState, fn: () => Promise<T>): Promise<T> => {
    const run = s.lock.then(fn, fn);
    s.lock = run.catch(() => undefined);
    return run;
  };
  const release = (gitDir: string, s: RepoState): void => {
    s.turns.delete(norm(gitDir));
    if (s.turns.size > 0) return;
    s.baseline = null;
    // Giữ `RepoState` (và khoá) của repo: lời gọi đang xếp hàng trên khoá đã cầm đúng đối tượng này.
    s.incidents = [];
  };

  return {
    capture(r) {
      const s = stateOf(r.gitDir);
      return locked(s, async () => {
        const own = await d.capture(r);
        if (s.turns.size === 0) {
          s.baseline = own;
          s.incidents = [];
        }
        s.turns.set(norm(r.gitDir), { salt: own.salt, seen: s.incidents.length });
        return own;
      });
    },
    enforce(r) {
      const s = stateOf(r.gitDir);
      return locked(s, async () => {
        const turn = s.turns.get(norm(r.gitDir));
        // Không phải lượt đang chạy (ảnh chụp còn chờ sau khi engine dừng, gọi lại): so với ảnh chụp được đưa.
        if (!turn || turn.salt !== r.snapshot.salt || !s.baseline) {
          try {
            return await d.enforce(r);
          } finally {
            if (turn && turn.salt === r.snapshot.salt) release(r.gitDir, s);
          }
        }
        try {
          const own = r.snapshot;
          const baseline = s.baseline;
          const basePaths = new Set(baseline.files.map((f) => norm(f.path)));
          // Config submodule nằm dưới `modules/` của gitdir worktree nên luôn là của riêng lượt này, kể cả khi ảnh gốc chính là
          // ảnh của lượt này: tách nó khỏi `mine` thì config sẵn có dưới `modulesDirs` bị coi là mới và bị gỡ khoá.
          const inModules = (p: string): boolean => own.modulesDirs.some((m) => p.startsWith(norm(m) + path.sep));
          const shared = new Set(own.files.map((f) => norm(f.path)).filter((p) => basePaths.has(p) && !inModules(p)));
          // File dùng chung: so với ảnh chụp gốc của repo (không có khoá agent lượt khác đặt trước khi lượt này chụp).
          // `worktree` là của lượt này: ảnh gốc có thể do lượt của worktree khác chụp, còn `r.gitDir` luôn là của lượt này.
          const common = await d.enforce({
            ...r, snapshot: { ...baseline, worktree: own.worktree, files: baseline.files.filter((f) => shared.has(norm(f.path))), modulesDirs: [] },
          });
          // File riêng của worktree này (gitdir, submodule, include riêng): so với ảnh chụp của chính lượt.
          const mine = await d.enforce({ ...r, snapshot: { ...own, files: own.files.filter((f) => !shared.has(norm(f.path))) } });
          const found = common.changes.filter((c) => shared.has(norm(c.file)));
          const known = new Set(s.incidents.map(changeId));
          for (const c of found) if (!known.has(changeId(c))) s.incidents.push(c);
          // Thay đổi dùng chung lượt khác đã tìm (và khôi phục) trong lúc lượt này chạy: báo cả cho lượt này.
          return merge([common, mine], s.incidents.slice(turn.seen));
        } finally {
          release(r.gitDir, s);
        }
      });
    },
  };
}
