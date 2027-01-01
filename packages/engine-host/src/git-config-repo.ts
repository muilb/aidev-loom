// Chụp / so cấu hình git theo repo (T-10-18, review #286, F10 R2b). Lõi chụp trước và so sau mỗi lượt agent của từng
// session (`git-config-guard.ts`), nhưng thư mục `.git` là chung: `<common>/config`, config toàn cục, gitdir worktree của
// session khác và submodule của checkout chính đều có thể bị agent của bất kỳ session nào sửa. Ở đây (port của engine, một
// tiến trình), theo từng repo:
// - Phần dùng chung (`<common>/config`, toàn cục, file include): mọi lượt chồng nhau so với một ảnh gốc, chụp khi lượt đầu
//   bắt đầu, giữ tới khi lượt cuối kết thúc. Mỗi ảnh chụp trả cho lõi mang luôn phần gốc đó: lượt chụp sau không ghi khoá
//   agent khác vừa đặt làm của mình, kể cả khi engine dừng giữa chừng và phải so lại từ DB.
// - Gitdir không thuộc lượt nào đang chạy (`gitDirGroups`): giữ bản gốc trong bộ nhớ, so ở cuối mỗi lượt. Lượt mới của một
//   session so nhóm của nó trước rồi mới chụp; lượt xong thì nhóm của nó quay lại danh sách này. Ảnh chụp của các lượt đang
//   chạy mang theo bản gốc này trong DB và được cập nhật mỗi khi nó đổi, để engine dừng lúc nào cũng so lại được đủ.
// - Gitdir đang canh mà biến mất hay hỏng thì vẫn giữ bản gốc của nó qua các lượt sau (`lost`), để so khi nó trở lại.
// - Thay đổi ở hai phần trên không rõ của agent nào: báo cho mọi lượt đang chồng (đều dừng, fail-closed).
// - Khoá theo repo cho chụp / so / khôi phục.
//
// Giới hạn: guard này giảm rủi ro, không thay cho việc cách ly process agent (F10 R2b).
import fs from 'node:fs';
import path from 'node:path';
import { GitConfigChangedError, isApplied, isOriginKey, isPacked, packFiles, unpackFiles } from '@aidev/adapter-git';
import type { GitConfigChange, GitConfigEnforceResult, GitConfigFileSnapshot, GitConfigSnapshot } from '@aidev/contracts';
import { GIT_CONFIG_SNAPSHOT_LIMITS } from '@aidev/contracts';
import { OriginBase, type OriginBaseDeps } from './git-origin-base.ts';

type Pinned = { path: string; gitDir: string };
type PinnedSnapshot = Pinned & { snapshot: GitConfigSnapshot };
type Files = readonly GitConfigFileSnapshot[];

export interface RepoConfigDeps {
  capture(r: Pinned & { salt?: string }): Promise<GitConfigSnapshot>;
  /** `readOnly`: chỉ so và báo, không ghi gì. */
  enforce(r: PinnedSnapshot & { readOnly?: boolean }): Promise<GitConfigEnforceResult>;
  /** Gitdir khác của repo (`repo-gitdirs.ts` của `adapters/git`). */
  groups(common: string): string[];
  /** Bản gốc của từng nhóm; nhóm không đọc được thì vắng (đã báo lỗi). */
  captureGroups(groups: readonly string[], salt: string): Promise<{ group: string; files: Files }[]>;
  captureFile(file: string, salt: string): Promise<GitConfigFileSnapshot | undefined>;
  enforceFiles(r: { common: string; salt: string; files: Files; readOnly?: boolean }): Promise<GitConfigChange[]>;
  /** Các file trong `files` mà thư mục hiện không phải gitdir (bị gỡ hay hỏng). */
  withoutGitDir(common: string, files: Files): Files;
  /** Thay phần gitdir khác trong ảnh chụp ở DB của một lượt đang chạy. */
  refresh?(gitDir: string, salt: string, others: Files): void;
  /** Ảnh chụp chờ so trong DB (engine dừng giữa lượt): nhóm gitdir của session nào do ảnh chụp của chính session đó lo. */
  pending?(): readonly PinnedSnapshot[];
  /** Ghi vào DB rằng config đã được đặt lại xong theo ảnh chụp chờ này (`markApplied`). */
  applied?(gitDir: string, salt: string): void;
  onError?(err: unknown): void;
  /** Mốc địa chỉ `origin` của repo, cho lệnh check. */
  origin(common: string): OriginBaseDeps;
}

interface Turn {
  /** `salt` của ảnh chụp trả cho lõi (các lượt chồng nhau dùng chung): cùng với gitdir, nhận ra lời gọi `enforce` của lượt đang chạy. */
  salt: string;
  /** Số thay đổi dùng chung đã ghi nhận của repo lúc lượt bắt đầu. */
  seen: number;
  gitDir: string;
  /** Số mục còn trống trong ảnh chụp cho phần gitdir khác. */
  slots: number;
}

/** Gitdir đã biến mất hay hỏng, còn giữ bản gốc; `told`: thay đổi không đặt lại được đã báo rồi. */
interface Lost {
  group: string;
  salt: string;
  files: Files;
  told: Set<string>;
}

const norm = (p: string): string => {
  const n = path.normalize(path.resolve(p));
  return process.platform === 'win32' ? n.toLowerCase() : n;
};
const inside = (dir: string, p: string): boolean => norm(p).startsWith(norm(dir) + path.sep);

/** Repo của worktree engine tạo: gitdir `<common>/worktrees/<tên>` → `<common>`; gitdir khác → chính nó. */
const commonOf = (gitDir: string): string => {
  const g = path.resolve(gitDir);
  return path.basename(path.dirname(g)) === 'worktrees' ? path.dirname(path.dirname(g)) : g;
};

const changeId = (c: Pick<GitConfigChange, 'file' | 'kind' | 'key'>): string => `${norm(c.file)}\0${c.kind}\0${c.key}`;

function unique(all: readonly GitConfigChange[]): GitConfigChange[] {
  const out = new Map<string, GitConfigChange>();
  for (const c of all) if (!out.has(changeId(c))) out.set(changeId(c), c);
  return [...out.values()];
}

function merge(res: GitConfigEnforceResult, extra: readonly GitConfigChange[]): GitConfigEnforceResult {
  const all = unique([...res.changes, ...extra]);
  const truncated = all.length > GIT_CONFIG_SNAPSHOT_LIMITS.changes || res.truncated === true;
  return { changes: all.slice(0, GIT_CONFIG_SNAPSHOT_LIMITS.changes), ...(truncated ? { truncated: true } : {}) };
}

/** Khoá mà `git submodule update --init` của engine ghi vào `<common>/config` khi tạo worktree có submodule. */
const initKey = (key: string, values: readonly unknown[]): boolean =>
  /^submodule\..+\.url$/.test(key) || (/^submodule\..+\.update$/.test(key) && !String(values.at(-1)).startsWith('!'));

export interface RepoConfigCoordinator {
  capture(r: Pinned): Promise<GitConfigSnapshot>;
  enforce(r: PinnedSnapshot): Promise<GitConfigEnforceResult>;
  /**
   * So một ảnh chụp còn chờ (engine dừng giữa lượt) ngoài lượt agent; null = session đó đang có lượt chạy, không đụng. Phần
   * đã khôi phục được giữ lại để lần chụp / so kế tiếp của session đó báo cho dev.
   */
  settle(r: PinnedSnapshot): Promise<{ own: GitConfigChange[]; others: GitConfigChange[] } | null>;
  /** Lệnh check bắt đầu; hàm trả về gọi khi lệnh xong: null = địa chỉ `origin` không đổi từ lúc đó. */
  watchOrigin(r: Pinned): Promise<() => Promise<GitConfigEnforceResult | null>>;
  /** Engine tạo worktree (`fn`): config và gitdir engine vừa ghi không bị coi là của agent đang chạy trong repo. */
  create<T extends { gitDir: string }>(common: string, fn: () => Promise<T>): Promise<T>;
}

/** Trạng thái và khoá của một repo. */
class RepoConfig {
  private baseline: GitConfigSnapshot | null = null;
  /** Nhóm gitdir không thuộc lượt đang chạy → bản gốc (chỉ khi có lượt đang chạy). */
  private readonly others = new Map<string, { group: string; files: Files }>();
  private lost: Lost[] = [];
  private readonly turns = new Map<string, Turn>();
  /** Thay đổi ở phần dùng chung / nhóm khác đã tìm thấy kể từ khi có `baseline` (gỡ khi lượt cuối kết thúc). */
  private incidents: GitConfigChange[] = [];
  /** Số worktree engine đang tạo (`create`). */
  private creating = 0;
  /**
   * Ảnh chụp đã so ngoài lượt, theo gitdir: `salt` của nó, phần đã khôi phục mà chưa báo cho dev, và `told` = lần chụp trước
   * đã từ chối để báo rồi.
   */
  private readonly settled = new Map<string, { salt: string; restored: GitConfigChange[]; told?: boolean }>();
  private lock: Promise<unknown> = Promise.resolve();
  private readonly d: RepoConfigDeps;
  private readonly common: string;
  private readonly origin: OriginBase;

  constructor(d: RepoConfigDeps, common: string) {
    this.d = d;
    this.common = path.resolve(common);
    this.origin = new OriginBase(d.origin(this.common));
  }

  private locked<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.lock.then(fn, fn);
    this.lock = run.catch(() => undefined);
    return run;
  }

  private release(key: string): void {
    this.turns.delete(key);
    if (this.turns.size > 0) return;
    this.baseline = null;
    this.others.clear();
    this.incidents = [];
  }

  /** File của phần dùng chung: không nằm trong gitdir của worktree nào. */
  private isShared(file: string): boolean {
    return !inside(path.join(this.common, 'worktrees'), file);
  }

  /** Ghi bản gốc (mới) của các nhóm, cả vào ảnh chụp ở DB của các lượt đang chạy. */
  private async watch(groups: readonly string[], salt: string): Promise<void> {
    for (const g of groups) this.others.delete(norm(g));
    for (const { group, files } of await this.d.captureGroups(groups, salt)) {
      const bad = new Set(this.d.withoutGitDir(this.common, files));
      this.others.set(norm(group), { group, files: files.filter((f) => !bad.has(f)) });
    }
    for (const t of this.turns.values()) this.d.refresh?.(t.gitDir, t.salt, this.packed(t.slots));
  }

  private packed(slots: number): Files {
    return packFiles([...this.others.values()].flatMap((o) => o.files), path.join(this.common, 'worktrees'), slots) ?? [];
  }

  private note(found: readonly GitConfigChange[]): void {
    const origin = found.filter((c) => isOriginKey(c.key));
    if (origin.length > 0) this.origin.tell({ changes: origin });
    this.incident(found);
  }

  /** Ghi cho các lượt agent đang chạy. */
  private incident(found: readonly GitConfigChange[]): void {
    if (this.turns.size === 0) return;
    const known = new Set(this.incidents.map(changeId));
    this.incidents.push(...found.filter((c) => !known.has(changeId(c))));
  }

  /**
   * So các nhóm khác (mặc định tất cả) với bản gốc; ghi thay đổi vào `incidents`. Nhóm có chỗ không khôi phục được thì lấy
   * trạng thái hiện tại làm gốc: đã báo cho các lượt đang chạy, lượt bắt đầu sau không phải dừng vì chuyện cũ.
   */
  private async checkOthers(salt: string, only?: string): Promise<GitConfigChange[]> {
    const { common, d } = this;
    const stale: string[] = [];
    const all = await this.checkLost(stale, only);
    for (const [key, { group, files }] of this.others) {
      if (only !== undefined && key !== only) continue;
      const found = await d.enforceFiles({ common, salt, files });
      const left = found.filter((c) => !c.restored);
      const gone = d.withoutGitDir(common, files);
      if (gone.length > 0) this.lost.push({ group, salt, files: gone, told: new Set(left.map(changeId)) });
      if (left.length > 0 || gone.length > 0) stale.push(group);
      all.push(...found);
    }
    if (stale.length > 0) await this.watch(stale, salt);
    this.note(all);
    return all;
  }

  /** So các gitdir trong `lost`; cái nào đã trở lại thì so lần cuối theo bản gốc cũ rồi trả về nhóm của nó (`stale`). */
  private async checkLost(stale: string[], only?: string): Promise<GitConfigChange[]> {
    const { common, d } = this;
    const all: GitConfigChange[] = [];
    for (const l of this.lost) {
      if (only !== undefined && norm(l.group) !== only) continue;
      const found = await d.enforceFiles({ common, salt: l.salt, files: l.files });
      all.push(...found.filter((c) => c.restored || !l.told.has(changeId(c))));
      for (const c of found) if (!c.restored) l.told.add(changeId(c));
      const still = d.withoutGitDir(common, l.files);
      if (still.length < l.files.length) stale.push(l.group);
      l.files = still;
    }
    this.lost = this.lost.filter((l) => l.files.length > 0);
    return all;
  }

  /** Nhận vào ảnh gốc các khoá engine vừa ghi khi tạo worktree (`initKey`), chỉ khoá trước đó chưa có. */
  private async absorb(): Promise<void> {
    const base = this.baseline;
    const old = base?.files.find((f) => norm(f.path) === norm(path.join(this.common, 'config')));
    if (!base || !old) return;
    const now = await this.d.captureFile(old.path, base.salt);
    const added = Object.entries(now?.entries ?? {}).filter(([k, v]) => !(k in old.entries) && initKey(k, v));
    const next = { ...old, entries: { ...old.entries, ...Object.fromEntries(added) } };
    this.baseline = { ...base, files: base.files.map((f) => (f === old ? next : f)) };
  }

  /** Ảnh chụp với mục dùng chung lấy theo ảnh gốc của repo. */
  private withBaseline(snap: GitConfigSnapshot): GitConfigSnapshot {
    const base = new Map((this.baseline?.files ?? []).map((f) => [norm(f.path), f]));
    return { ...snap, files: snap.files.filter((f) => !isPacked(f)).map((f) => (this.isShared(f.path) ? (base.get(norm(f.path)) ?? f) : f)) };
  }

  /**
   * So ảnh chụp không thuộc lượt đang chạy. Mỗi ảnh chụp chờ được dùng để đặt lại config tới khi xong một lần: sau đó dev có
   * thể đã tự sửa (đặt lại url bị gỡ…), nên các lần sau, kể cả khi mở lại engine, chỉ đọc và báo. Dấu lưu sau khi đặt lại
   * xong: engine dừng giữa chừng hay không lưu được dấu thì lần mở sau làm lại, kết quả như nhau.
   */
  private async checkLoose(r: PinnedSnapshot): Promise<{ own: GitConfigEnforceResult; others: GitConfigChange[] }> {
    const { salt } = r.snapshot;
    const { common, d } = this;
    // Repo đang có lượt chạy: phần dùng chung và các nhóm khác do ảnh gốc của các lượt đó lo.
    const busy = this.turns.size > 0;
    const again = this.settled.get(norm(r.gitDir))?.salt === salt;
    const readOnly = again || isApplied(r.snapshot);
    const files = r.snapshot.files.filter((f) => !isPacked(f) && !(busy && this.isShared(f.path)));
    // Worktree đã bị xoá tay: vẫn so phần dùng chung.
    const own = fs.existsSync(r.path) && fs.existsSync(r.gitDir)
      ? await d.enforce({ ...r, snapshot: { ...r.snapshot, files }, readOnly })
      : { changes: await d.enforceFiles({ common, salt, files: files.filter((f) => this.isShared(f.path)), readOnly }) };
    const skip = (d.pending?.() ?? []).map((p) => p.gitDir).filter((g) => norm(g) !== norm(r.gitDir));
    const rest = unpackFiles(r.snapshot.files).filter((f) => !skip.some((g) => inside(g, f.path)));
    const others = busy || again ? [] : await d.enforceFiles({ common, salt, files: rest, readOnly });
    try {
      if (!readOnly) d.applied?.(r.gitDir, salt);
    } catch (err) {
      d.onError?.(err);
    }
    return { own, others };
  }

  /**
   * Trước khi chụp cho lượt mới của gitdir `key`: thay đổi dev chưa được báo, gồm phần đã khôi phục lúc `settle` và phần còn
   * khác so với ảnh chụp chờ trong DB. Mỗi ảnh chụp chờ chỉ báo ở đây một lần: dev biết rồi chạy tiếp thì chụp bình thường.
   */
  private async untold(key: string): Promise<GitConfigChange[]> {
    const last = this.settled.get(key);
    const p = this.d.pending?.().find((x) => norm(x.gitDir) === key);
    const found = p && last?.told !== true ? await this.checkLoose(p) : null;
    const all = unique([...(last?.restored ?? []), ...(found?.own.changes ?? []), ...(found?.others ?? [])]);
    if (p && all.length > 0) this.settled.set(key, { salt: p.snapshot.salt, restored: [], told: true });
    else this.settled.delete(key);
    return all;
  }

  capture(r: Pinned): Promise<GitConfigSnapshot> {
    const key = norm(r.gitDir);
    return this.locked(async () => {
      const late = await this.untold(key);
      if (late.length > 0) throw new GitConfigChangedError(merge({ changes: [] }, late));
      let own: GitConfigSnapshot;
      await this.joinOrigin();
      if (!this.baseline) {
        // Lượt đầu: chụp mới; `lost` chỉ giữ gitdir còn hỏng.
        this.lost = this.lost.flatMap((l) => (fs.existsSync(l.group) ? [{ ...l, files: this.d.withoutGitDir(this.common, l.files) }] : [])).filter((l) => l.files.length > 0);
        own = await this.d.capture(r);
        this.baseline = own;
        if (norm(this.common) !== key) await this.watch(this.d.groups(this.common).filter((g) => norm(g) !== key), own.salt);
      } else {
        const { salt } = this.baseline;
        if (this.creating > 0) await this.absorb();
        await this.checkOthers(salt, key);
        own = this.withBaseline(await this.d.capture({ ...r, salt }));
        this.others.delete(key);
      }
      this.lost = this.lost.filter((l) => norm(l.group) !== key);
      const slots = GIT_CONFIG_SNAPSHOT_LIMITS.files - own.files.length;
      this.turns.set(key, { salt: own.salt, seen: this.incidents.length, gitDir: r.gitDir, slots });
      return { ...own, files: [...own.files, ...this.packed(slots)] };
    });
  }

  enforce(r: PinnedSnapshot): Promise<GitConfigEnforceResult> {
    const key = norm(r.gitDir);
    return this.locked(async () => {
      const turn = this.turns.get(key);
      if (!turn || turn.salt !== r.snapshot.salt || !this.baseline) {
        // Không phải lượt đang chạy (ảnh chụp còn chờ sau khi engine dừng, gọi lại): so với ảnh chụp được đưa.
        const { own, others } = await this.checkLoose(r);
        const late = this.settled.get(key)?.restored ?? [];
        this.settled.delete(key);
        return merge(own, [...late, ...others]);
      }
      try {
        if (this.creating > 0) await this.absorb();
        const res = await this.d.enforce({ ...r, snapshot: this.withBaseline(r.snapshot) });
        this.note(res.changes.filter((c) => this.isShared(c.file) && !inside(r.path, c.file)));
        const others = await this.checkOthers(turn.salt);
        // Lượt khác còn chạy: từ đây gitdir của session này không thuộc lượt nào.
        if (this.turns.size > 1) await this.watch([r.gitDir], turn.salt);
        // Thay đổi dùng chung lượt khác đã tìm (và khôi phục) trong lúc lượt này chạy: báo cả cho lượt này.
        return merge(res, [...others, ...this.incidents.slice(turn.seen)]);
      } finally {
        this.release(key);
      }
    });
  }

  settle(r: PinnedSnapshot): ReturnType<RepoConfigCoordinator['settle']> {
    const key = norm(r.gitDir);
    return this.locked(async () => {
      if (this.turns.has(key)) return null;
      const { own, others } = await this.checkLoose(r);
      const last = this.settled.get(key);
      const restored = [...(last?.restored ?? []), ...own.changes, ...others].filter((c) => c.restored);
      this.settled.set(key, { salt: r.snapshot.salt, restored: unique(restored), told: last?.told === true });
      return { own: own.changes, others };
    });
  }

  /** Thay đổi tìm được lúc này là của các lượt và lệnh đang chạy, không phải của bên vừa vào. */
  private async joinOrigin(): Promise<void> {
    this.incident((await this.origin.join(this.turns.size > 0))?.changes ?? []);
  }

  watchOrigin(): ReturnType<RepoConfigCoordinator['watchOrigin']> {
    const finish = (told: GitConfigEnforceResult[]) => async () => {
      const { found, all } = await this.origin.finish(told);
      this.incident(found?.changes ?? []);
      return all && { ...all, ...merge({ changes: [] }, all.changes) };
    };
    return this.locked(() => this.joinOrigin().then(() => this.origin.start())).then((told) => () => this.locked(finish(told)));
  }

  async create<T extends { gitDir: string }>(fn: () => Promise<T>): Promise<T> {
    const done = (gitDir?: string): Promise<void> =>
      this.locked(async () => {
        this.creating--;
        if (!this.baseline) return;
        await this.absorb();
        if (gitDir !== undefined) await this.watch([gitDir], this.baseline.salt);
      }).catch((err: unknown) => this.d.onError?.(err));
    this.creating++;
    try {
      const made = await fn();
      await done(made.gitDir);
      return made;
    } catch (err) {
      await done();
      throw err;
    }
  }
}

/** Bọc `captureConfig` / `enforceConfig` của port worktree (xem đầu file). */
export function repoConfigCoordinator(d: RepoConfigDeps): RepoConfigCoordinator {
  const repos = new Map<string, RepoConfig>();
  const repoOf = (common: string): RepoConfig => {
    const key = norm(common);
    const repo = repos.get(key) ?? new RepoConfig(d, common);
    repos.set(key, repo);
    return repo;
  };
  return {
    capture: (r) => repoOf(commonOf(r.gitDir)).capture(r),
    enforce: (r) => repoOf(commonOf(r.gitDir)).enforce(r),
    settle: (r) => repoOf(commonOf(r.gitDir)).settle(r),
    watchOrigin: (r) => repoOf(commonOf(r.gitDir)).watchOrigin(),
    create: (common, fn) => repoOf(common).create(fn),
  };
}
