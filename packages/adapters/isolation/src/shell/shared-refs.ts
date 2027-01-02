/**
 * Worktree của session dùng chung nhánh, tag, stash, reflog và kho object với repo chính của người dùng (T-06-54). Lệnh git xoá, đổi
 * tên hay ghi đè chúng không phân tích được ở mọi `readScope`: mất dữ liệu ngoài session, và bỏ qua khoá repo của engine (INV-19).
 * Đổi nhánh đang đứng (`commit`, `reset`, `merge`, `rebase`, `pull`), tạo nhánh / tag mới và cất stash vẫn chạy được.
 * Lệnh dọn reflog và kho object cũng bị chặn, để bản cũ của một nhánh luôn lấy lại được.
 *
 * Lệnh con phải là lệnh có thật của git (`knownSub`): tên khác có thể là alias trong cấu hình git có sẵn hay do agent ghi vào file.
 */
import { type ExpandArg, hasGlob } from './words.ts';

/**
 * Lệnh con có sẵn trong mọi bản git app hỗ trợ (alias không đè được lệnh có thật), cộng `lfs`. Lệnh chỉ có ở bản git mới thì không
 * thêm: ở bản cũ hơn, tên đó là alias.
 */
const KNOWN = new Set(
  `add am annotate apply archive bisect blame branch bundle cat-file check-attr check-ignore check-mailmap check-ref-format checkout
  checkout-index cherry cherry-pick clean clone column commit commit-graph commit-tree config count-objects credential describe diff
  diff-files diff-index diff-tree difftool fast-export fetch fetch-pack fmt-merge-msg for-each-ref format-patch fsck gc get-tar-commit-id
  grep hash-object help index-pack init interpret-trailers lfs log ls-files ls-remote ls-tree mailinfo mailsplit merge merge-base
  merge-file merge-index merge-tree mergetool mktag mktree multi-pack-index mv name-rev notes pack-objects pack-refs patch-id prune
  prune-packed pull range-diff read-tree rebase reflog remote repack replace request-pull rerere reset restore rev-list rev-parse
  revert rm shortlog show show-branch show-index show-ref sparse-checkout stage stash status stripspace submodule subtree switch
  symbolic-ref tag unpack-file unpack-objects update-index update-ref var verify-commit verify-pack verify-tag version whatchanged
  worktree write-tree`.split(/\s+/),
);

/** So đúng chữ thường: `git Status` không phải lệnh có sẵn nên git tìm alias `status`. */
export const knownSub = (sub: string): boolean => KNOWN.has(sub);

/** Khoá config làm mất ref / object chung khi chạy lệnh thường: `gc.*` (dọn ngay), `rebase.updateRefs`, tắt reflog, cắt tag khi fetch. */
export const SHARED_KEY = /^((gc|maintenance)\.|rebase\.updaterefs$|core\.logallrefupdates$|fetch\.prunetags$)/i;

const SHARED = 'dùng chung với repo chính';

interface FlagRule {
  /** Cờ ngắn nhận giá trị: phần còn lại của cụm là giá trị, không phải cờ. */
  valued: string;
  short: string;
  /** Cờ dài, so theo tiền tố như git (`--del` là `--delete`). */
  long: readonly string[];
  why: string;
}

const FLAGS: Record<string, FlagRule> = {
  branch: { valued: 'u', short: 'dDmMCf', long: ['delete', 'move', 'force'], why: `git branch xoá / đổi tên / ghi đè nhánh (nhánh ${SHARED})` },
  tag: { valued: 'mFun', short: 'df', long: ['delete', 'force'], why: `git tag xoá / ghi đè tag (tag ${SHARED})` },
  checkout: { valued: 'b', short: 'B', long: [], why: `git checkout -B ghi đè nhánh có sẵn (nhánh ${SHARED}); dùng -b với tên mới` },
  switch: { valued: 'c', short: 'C', long: ['force-create'], why: `git switch -C ghi đè nhánh có sẵn (nhánh ${SHARED}); dùng -c với tên mới` },
  rebase: { valued: 'sXCSx', short: '', long: ['update-refs'], why: `git rebase --update-refs đổi cả nhánh khác (nhánh ${SHARED})` },
};

/** Cờ dài `v` là một trong `names`, viết đủ hay viết tắt. */
const isLong = (v: string, ...names: readonly string[]): boolean => {
  const n = /^--([a-z][a-z-]*)/.exec(v)?.[1];
  return n !== undefined && names.some((x) => x.startsWith(n));
};

function flagRisk(v: string, r: Omit<FlagRule, 'why'>): boolean {
  // `--force` của `git switch` là cờ riêng (bỏ thay đổi), không phải `--force-create`.
  if (v.startsWith('--')) return isLong(v, ...r.long) && !(v === '--force' && r.long.includes('force-create'));
  if (!/^-[A-Za-z]/.test(v)) return false;
  for (const c of v.slice(1)) {
    if (r.short.includes(c)) return true;
    if (r.valued.includes(c)) return false;
  }
  return false;
}

/** Lệnh con cấp hai được phép (đối số đầu không phải cờ); không ghi lệnh con → `bare`. */
const ACTIONS: Record<string, { ok: RegExp; why: string }> = {
  stash: {
    ok: /^(list|show|push|save|apply|create|store)$/,
    why: `git stash xoá mục trong stash (stash ${SHARED}): lấy lại bằng git stash apply, không dùng pop / drop / clear`,
  },
  reflog: { ok: /^(?!(expire|delete|drop|write)$)/, why: `git reflog xoá lịch sử của ref (${SHARED})` },
  worktree: { ok: /^(list|add)$/, why: 'git worktree xoá / sửa worktree của repo chính hay của session khác' },
};

/** Lệnh dọn kho object chung: object mất tham chiếu (nhánh đã xoá, stash) không lấy lại được. */
const CLEANUP = new Set(['gc', 'prune', 'prune-packed', 'repack']);

/** Giá trị của các cờ bỏ qua khi tìm đối số vị trí. */
const VALUED: Record<string, readonly string[]> = {
  rebase: ['--onto', '-s', '--strategy', '-X', '--strategy-option', '-C', '--empty', '--whitespace'],
  'update-ref': ['-m'],
  'symbolic-ref': ['-m'],
};

/** Ref lệnh ghi ref được đổi: `HEAD` của chính worktree, hay `refs/<tên riêng>/…`; nhánh, tag, stash, ref của worktree khác thì không. */
const OWN_REF = /^(HEAD|ORIG_HEAD|refs\/(?!(heads|tags|stash|remotes|replace|bisect|worktree)(\/|$))[\w-]+\/[^*?[]+)$/i;

function refWrite(sub: string, all: readonly string[], pos: readonly string[]): string | null {
  const del = all.some((v) => v === '-d' || /^--d/.test(v));
  const writes = sub === 'update-ref' ? pos.length > 0 : pos.length >= 2 || del;
  if (!writes || (!del && OWN_REF.test(pos[0] ?? ''))) return null;
  // Xoá: chỉ ref riêng (`git update-ref -d HEAD` xoá nhánh đang đứng).
  if (del && pos[0]?.startsWith('refs/') && OWN_REF.test(pos[0])) return null;
  return `git ${sub} xoá / ghi đè ref ${SHARED}`;
}

/** Cờ của `fetch` / `pull` nhận giá trị ở từ kế. So đúng chữ: cờ viết tắt hay gộp thì coi giá trị là đối số vị trí (chặn thừa, không bỏ sót). */
const TRANSFER_VALUED = ['--depth', '--deepen', '--shallow-since', '--shallow-exclude', '-o', '--server-option', '--filter', '--negotiation-tip'];
export const FETCH_VALUED: Readonly<Record<'fetch' | 'pull', ReadonlySet<string>>> = {
  fetch: new Set([...TRANSFER_VALUED, '-j', '--jobs']),
  // `-j` của `pull` chỉ nhận giá trị viết liền (`-j4`): từ kế vẫn là đối số vị trí.
  pull: new Set([...TRANSFER_VALUED, '-s', '--strategy', '-X', '--strategy-option', '--cleanup']),
};

/** Cờ và đối số vị trí (repo, refspec) của `fetch` / `pull`, đọc lần lượt như git: bỏ giá trị của cờ, sau `--` không còn cờ. */
function fetchArgs(all: readonly string[], valued: ReadonlySet<string>): { flags: string[]; pos: string[] } {
  const flags: string[] = [];
  const pos: string[] = [];
  for (let i = 0; i < all.length; i++) {
    const v = all[i] ?? '';
    if (v === '--') return { flags, pos: [...pos, ...all.slice(i + 1)] };
    if (valued.has(v)) i++;
    else (/^-./.test(v) ? flags : pos).push(v);
  }
  return { flags, pos };
}

/**
 * `fetch` / `pull`: refspec có đích là nhánh hay stash; đích là tag kèm `+` / `--force` / `--prune`; `--prune-tags`, `--update-head-ok`.
 * Không có đích, hay đích là ref riêng thì được.
 */
function fetchWrite(sub: 'fetch' | 'pull', all: readonly string[]): string | null {
  const { flags, pos } = fetchArgs(all, FETCH_VALUED[sub]);
  const has = (short: string, ...long: string[]): boolean => flags.some((v) => flagRisk(v, { valued: '', short, long }));
  if (has(sub === 'fetch' ? 'Pu' : 'P', 'update-head-ok') || flags.some((v) => /^--prune-/.test(v))) return `git ${sub} xoá tag / đổi nhánh đang mở (${SHARED})`;
  const force = has('f', 'force');
  if (force && has('t', 'tags')) return `git ${sub} --force --tags ghi đè tag (tag ${SHARED})`;
  const dst = (v: string): string => (v.includes(':') ? v.slice(v.lastIndexOf(':') + 1) : '');
  // Địa chỉ `https://…` không phải refspec hợp lệ nên không có đích.
  const specs = pos.slice(1).filter((v) => !v.includes('://'));
  if (specs.some((v) => isBranch(dst(v)))) return `git ${sub} ghi vào nhánh trên máy (nhánh ${SHARED}): fetch không ghi đích (git fetch origin pull/12/head), rồi tạo nhánh mới (git switch -c pr-12 FETCH_HEAD)`;
  // `tag v1` là cách viết khác của `refs/tags/v1:refs/tags/v1`.
  const tag = (v: string, i: number): boolean => TAG_REF.test(dst(v)) || (v === 'tag' && i < specs.length - 1);
  return specs.some((v, i) => tag(v, i) && (force || has('p', 'prune') || v.startsWith('+'))) ? `git ${sub} ghi đè tag (tag ${SHARED})` : null;
}

const TAG_REF = /^(refs\/+)?tags\//i;
/** Đích refspec là nhánh / stash (`x`, `heads/x`, `refs/heads/x`…), không phải tag, ref của remote hay ref riêng. */
const isBranch = (d: string): boolean => d !== '' && !TAG_REF.test(d) && (/^refs\//i.test(d) ? /^refs\/+(heads|stash)(\/|$)/i.test(d) : !/^remotes\//i.test(d));

/** Lý do lệnh git (lệnh con `sub`, đối số `rest`) làm mất ref / object chung, hoặc `null`. */
export function sharedRefRisk(sub: string, rest: readonly string[], expand: ExpandArg): string | null {
  if (CLEANUP.has(sub)) return `git ${sub} dọn kho object ${SHARED}`;
  const all = rest.flatMap((a) => expand(a) ?? []);
  const flags = all.slice(0, all.includes('--') ? all.indexOf('--') : undefined);
  const valued = VALUED[sub] ?? [];
  const pos = flags.filter((v, i) => !v.startsWith('-') && !valued.includes(flags[i - 1] ?? ''));
  const rule = FLAGS[sub];
  if (rule && flags.some((v) => flagRisk(v, rule) || (v.startsWith('-') && hasGlob(v)))) return rule.why;
  const act = ACTIONS[sub];
  if (act && pos[0] !== undefined && (hasGlob(pos[0]) || !act.ok.test(pos[0])) && !(sub === 'stash' && flags[0]?.startsWith('-'))) return act.why;
  if (sub === 'worktree' && pos[0] === 'add' && flags.some((v) => flagRisk(v, { valued: 'b', short: 'Bf', long: ['force'] }))) return ACTIONS['worktree']?.why ?? null;
  if (sub === 'rebase' && pos.length >= 2 && pos[1] !== 'HEAD') return `git rebase viết lại nhánh khác (nhánh ${SHARED}): đứng ở nhánh cần rebase`;
  if (sub === 'update-ref' || sub === 'symbolic-ref') return refWrite(sub, all, pos);
  if (sub === 'fetch' || sub === 'pull') return fetchWrite(sub, all);
  // Ghi lại file `.git` của worktree sang thư mục git khác.
  if (sub === 'init' && flags.some((v) => isLong(v, 'separate-git-dir'))) return 'git init --separate-git-dir đổi thư mục git của worktree';
  return null;
}
