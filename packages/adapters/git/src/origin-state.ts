// Mốc địa chỉ `origin` của một repo (F10 R2b, lệnh check): địa chỉ git thật sự dùng ở checkout chính, và các khoá cấu hình quyết định nó. Chỉ giữ
// trong bộ nhớ, nguyên văn, nên trả lại được cả giá trị mà ảnh chụp của lượt agent chỉ lưu băm. Công cụ của project ghi khoá khác, hay thêm
// remote khác, thì địa chỉ không đổi và không bị tính. Ai dùng mốc và khi nào so: `git-origin-base.ts` của engine-host.
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { GitConfigChange, GitConfigEnforceResult } from '@aidev/contracts';
import { globalConfigFiles, includeTargets, readConfigFiles } from './config-guard.ts';
import { type ConfigDiff, diffId, type GitConfigScope, LIMITS, toChange } from './config-result.ts';
import type { GitClient } from './git.ts';
import { type OriginAddress, readOrigin, sameOrigin, shownAddress } from './origin-address.ts';
import { readRisky, type RiskyEntries, toStored } from './risky-read.ts';

const REMOTE_KEYS: readonly RegExp[] = [/^remote\.origin\.(url|pushurl)$/, /^url\..+\.(insteadof|pushinsteadof)$/];
const INCLUDE_KEY = /^include(if\..+)?\.path$/;
const isRemoteKey = (key: string): boolean => REMOTE_KEYS.some((re) => re.test(key.toLowerCase()));
/** Khoá quyết định địa chỉ của `origin`, trực tiếp hay qua file được kéo vào. `''` = file không đọc được. */
export const isOriginKey = (key: string): boolean => key === '' || isRemoteKey(key) || INCLUDE_KEY.test(key.toLowerCase());
const originKeys = (entries: RiskyEntries | null | undefined): RiskyEntries => Object.fromEntries(Object.entries(entries ?? {}).filter(([k]) => isOriginKey(k)));

interface StateFile {
  scope: GitConfigScope;
  /** Git luôn đọc file này; không thì nó chỉ được đọc khi có file khác kéo vào. */
  root: boolean;
  entries: RiskyEntries;
}
export interface OriginState {
  /** Muối băm phần URL của tên khoá khi nêu thay đổi; giữ nguyên qua các lần so để cùng một khoá có cùng tên. */
  salt: string;
  files: ReadonlyMap<string, StateFile>;
  /** Địa chỉ ở checkout chính, nơi session mới chốt địa chỉ. */
  address: OriginAddress | null;
  /** `remote.origin.fetch` trong config của repo. Không tính là đổi địa chỉ, nhưng mất theo khi `origin` bị xoá hay đổi tên. */
  fetch: readonly string[];
}
interface Change extends ConfigDiff {
  /** Khoá và giá trị nguyên văn; không ra khỏi file này. */
  raw: string;
  was: readonly string[];
}

const configOf = (common: string): string => path.join(common, 'config');
const worktreesDir = (common: string): string => path.join(common, 'worktrees');

/** `config.worktree` của từng worktree, chỉ file đang có. */
function worktreeConfigs(common: string): string[] {
  const names = fs.existsSync(worktreesDir(common)) ? fs.readdirSync(worktreesDir(common)) : [];
  return names.map((n) => path.join(worktreesDir(common), n, 'config.worktree')).filter((f) => fs.existsSync(f));
}

async function readFetch(git: GitClient, common: string): Promise<string[]> {
  // exit khác 0 = không có khoá, hay không đọc được file (đã nêu ở khoá `''`).
  const res = await git.run(os.tmpdir(), ['config', '--file', configOf(common), '-z', '--get-all', 'remote.origin.fetch'], { okCodes: [0, 1, 3, 128] });
  return res.exitCode === 0 ? res.stdout.split('\0').slice(0, -1) : [];
}

/** `common`: thư mục git chung của repo. */
export async function readOriginState(git: GitClient, common: string, salt = randomBytes(16).toString('hex')): Promise<OriginState> {
  const own = [configOf(common), path.join(common, 'config.worktree'), ...worktreeConfigs(common)];
  const queue = [...own.map((file) => ({ file, scope: 'repo' as const })), ...(await globalConfigFiles(git)).map((file) => ({ file, scope: 'global' as const }))];
  const roots = new Set(queue.map((q) => q.file));
  const { files, read } = await readConfigFiles(git, queue, { salt: '', worktree: '', infoOwners: new Set(), max: LIMITS.files });
  const main: GitClient = { run: (cwd, args, opts) => git.run(cwd, [`--git-dir=${common}`, ...args], opts), out: (cwd, args, opts) => git.out(cwd, [`--git-dir=${common}`, ...args], opts) };
  return {
    salt,
    files: new Map(files.map((f) => [f.path, { scope: f.scope, root: roots.has(f.path), entries: originKeys(read.get(f.path)) }])),
    address: await readOrigin(main, common),
    fetch: await readFetch(git, common),
  };
}

/**
 * Phần có điều kiện (`includeIf`): khoá đó ở mọi file, và khoá địa chỉ của các file nó kéo vào. Điều kiện có thể chưa khớp ở nơi đang đọc mà khớp
 * ở nơi khác, nên phần này đổi thì luôn tính. `remote`: trong đó có khoá đặt địa chỉ.
 */
function conditional({ files }: OriginState): { text: string; remote: boolean } {
  const edges = (entries: RiskyEntries, only?: RegExp): RiskyEntries => Object.fromEntries(Object.entries(entries).filter(([k]) => (only ?? INCLUDE_KEY).test(k.toLowerCase())));
  const out: unknown[] = [];
  const queue: string[] = [];
  for (const [file, f] of files) {
    const some = edges(f.entries, /^includeif\./);
    if (Object.keys(some).length > 0) out.push([file, some]);
    queue.push(...includeTargets(file, some));
  }
  const reached = new Map<string, RiskyEntries>();
  for (let file = queue.shift(); file !== undefined; file = queue.shift()) {
    if (reached.has(file)) continue;
    const entries = files.get(file)?.entries ?? {};
    reached.set(file, entries);
    queue.push(...includeTargets(file, edges(entries)));
  }
  return { text: JSON.stringify([out, [...reached]]), remote: [...reached.values()].some((e) => Object.keys(e).some(isRemoteKey)) };
}

/** Khoá địa chỉ khác mốc, trong file của mốc và file git luôn đọc. File mới được kéo vào thì khoá kéo nó vào đã có ở đây. */
async function changesSince(git: GitClient, base: OriginState, now: OriginState): Promise<Change[]> {
  const out: Change[] = [];
  const files = new Map([...[...now.files].filter(([, f]) => f.root), ...base.files]);
  for (const [file, { scope }] of files) {
    const before = base.files.get(file)?.entries ?? {};
    const after = now.files.get(file)?.entries ?? originKeys(await readRisky(git, file));
    for (const raw of new Set([...Object.keys(before), ...Object.keys(after)])) {
      const [was, is] = [before[raw], after[raw]];
      if (JSON.stringify(was) === JSON.stringify(is)) continue;
      const key = raw === '' ? '' : (Object.keys(toStored(base.salt, { [raw]: [] }).stored)[0] ?? raw);
      out.push({ file, scope, kind: raw === '' ? 'file' : was === undefined ? 'added' : is === undefined ? 'removed' : 'changed', key, raw, was: was ?? [], ...(is ? { now: is } : {}) });
    }
  }
  return out;
}

async function setValues(git: GitClient, file: string, key: string, values: readonly string[]): Promise<void> {
  // exit 5 = khoá không có.
  await git.run(os.tmpdir(), ['config', '--file', file, '--unset-all', key], { okCodes: [0, 5] });
  for (const value of values) await git.run(os.tmpdir(), ['config', '--file', file, '--add', key, value]);
}

/** Trả khoá trong config của repo về như mốc. Cấu hình chung của máy thì để nguyên, như với lượt agent. */
async function putBack(git: GitClient, common: string, changes: readonly Change[], base: OriginState, now: OriginState): Promise<void> {
  for (const { file, scope, kind, raw, was } of changes) if (scope === 'repo' && kind !== 'file') await setValues(git, file, raw, was);
  const moved = changes.some((c) => c.file === configOf(common) && c.raw === 'remote.origin.url');
  if (moved && JSON.stringify(base.fetch) !== JSON.stringify(now.fetch)) await setValues(git, configOf(common), 'remote.origin.fetch', base.fetch);
}

/** Như `toChange`, thêm phần trả lại được nhờ mốc giữ nguyên văn. */
function resultOf(c: Change, left: ReadonlySet<string>): GitConfigChange {
  const plain = toChange(c, left);
  const back = c.scope === 'repo' && c.kind !== 'file' && !left.has(diffId(c));
  return back && !plain.restored ? { ...plain, restored: true, fromMemory: true } : plain;
}

const urls = (a: OriginAddress | null): string[] => [...new Set([...(a?.fetch ?? []), ...(a?.push ?? [])])];

/**
 * So repo với mốc. Địa chỉ của `origin` đổi, hay phần có điều kiện đổi → trả lại và nêu từng thay đổi; không thì `result` null. `state`: mốc cho lần
 * so sau, là trạng thái lúc này, vì mọi thay đổi còn lại đã được nêu hoặc không đáng kể.
 */
export async function settleOrigin(git: GitClient, common: string, base: OriginState): Promise<{ result: GitConfigEnforceResult | null; state: OriginState }> {
  const now = await readOriginState(git, common, base.salt);
  const found = await changesSince(git, base, now);
  const [was, is] = [conditional(base), conditional(now)];
  const own = (c: Change): boolean => c.kind === 'file' || c.file.startsWith(worktreesDir(common) + path.sep);
  if (sameOrigin(base.address, now.address) && was.text === is.text && !found.some((c) => was.remote || own(c))) return { result: null, state: now };
  await putBack(git, common, found, base, now);
  const state = await readOriginState(git, common, base.salt);
  const left = new Set((await changesSince(git, base, state)).map(diffId));
  const kept = new Set(urls(state.address));
  const dropped = urls(now.address).filter((u) => !kept.has(u)).flatMap((u) => shownAddress(u) ?? []).slice(0, 8);
  return {
    state,
    result: {
      changes: found.slice(0, LIMITS.changes).map((c) => resultOf(c, left)),
      ...(found.length > LIMITS.changes ? { truncated: true } : {}), ...(dropped.length > 0 ? { droppedOrigin: dropped } : {}),
    },
  };
}
