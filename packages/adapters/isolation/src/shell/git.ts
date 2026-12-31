/**
 * Lệnh git có thể ghi ra ngoài worktree theo đường không thấy trên dòng lệnh (review #239):
 *  - `git apply --unsafe-paths` (cả dạng viết tắt git nhận: `--uns`, `--unsafe`…): đích ghi nằm trong file patch.
 *  - Alias đặt qua `-c alias.*` / `--config-env alias.*=…`, hoặc ghi vào config bằng `git config alias.* …` (còn lại
 *    cho các lệnh sau, kể cả session sau): `git ap p.diff` chạy `apply --unsafe-paths` mà bộ dò chỉ thấy `ap`.
 *    `include.*` / `includeIf.*` cũng vậy (kéo config — có alias — từ file khác).
 * Đối số được so sau khi mở biến và brace expansion; đối số không mở tĩnh được (`$(…)`, `${X:-…}`, biến lạ, PowerShell
 * `@splat`) ở chỗ có thể là cờ / khoá → không phân tích được. Biến môi trường `GIT_CONFIG_*` do `targets.ts` chặn.
 * Alias có sẵn trong config: lệnh con không phải lệnh có thật của git thì không phân tích được. Nhánh, tag, stash, kho object dùng chung
 * với repo chính: `shared-refs.ts` (T-06-54).
 *
 * Ghi ref nhóm (review #261 follow-up, review agent local #264): ràng buộc nhóm đọc ở `refs/remotes/origin/<base>`
 * (02 §3.9). Lệnh đổi được ref đó, hay đổi nơi / cách fetch vào đó, không phân tích được: `update-ref` / `symbolic-ref`
 * chạm `refs/remotes/` hay `refs/replace/` (`update-ref` với cờ khác `-d` / `-m` / `--no-deref` / `--create-reflog`, nên cả
 * `--stdi`), `remote` ngoài `-v` / `show` / `get-url`; refspec `fetch` / `pull` có đích (đã chuẩn hoá như git: `remotes/x` → `refs/remotes/x`) là
 * ref nhóm, `--refmap`; `branch -r` kèm xoá / đổi tên / chép; `receive-pack`, `fetch-pack`, `fetch --stdin`, `replace` (trừ liệt kê),
 * `fast-import`, `filter-branch`, `filter-repo`; cờ chạy lệnh tuỳ ý
 * (`--upload-pack`, `--receive-pack`, `--exec`, URL `ext::`, `grep -O`, `rebase -x`, `bisect run`, `submodule foreach`, `difftool -x`); khoá
 * config `remote.*`, `url.*`, `branch.*.remote|merge|pushRemote`, `help.autocorrect`. Cờ dài so theo tiền tố như git
 * (`--refm=` là `--refmap`). `git fetch` / `git pull` thường vẫn chạy được.
 *
 * Đẩy lên remote và đăng nhập git lưu trên máy (T-06-52): mọi `push` (kể cả `send-pack`, `subtree push`, `lfs push`…), `credential`,
 * `credential-*`, `remote-*` không phân tích được ở mọi `readScope` (`outbound.ts`).
 * Giới hạn đã biết: ghi thẳng file trong `.git/` (`refs/remotes/…`, `packed-refs`, `HEAD`) do bảng đích ghi xét, không
 * phải lớp này; engine còn đọc ref đúng tên (`show-ref --verify`) và bỏ `refs/replace` (`core.useReplaceRefs=false`).
 * Lớp này chỉ thấy lệnh git gõ trực tiếp: git gọi từ chương trình khác (`bash run.sh`, `node -e`, `python -c`), lệnh lồng
 * qua biến môi trường hay khoá config chạy lệnh (`GIT_EDITOR`, `GIT_SEQUENCE_EDITOR`, `core.editor`, `core.sshCommand`…)
 * không nằm trong phạm vi; khoá / biến chạy lệnh để task riêng.
 */
import { outboundGit } from './outbound.ts';
import { knownSub, SHARED_KEY, sharedRefRisk } from './shared-refs.ts';
import { type ExpandArg, hasGlob, LITERAL_DOLLAR } from './words.ts';

/**
 * `GIT_CONFIG_COUNT` / `_KEY_n` / `_VALUE_n`, `GIT_CONFIG_PARAMETERS`, `GIT_CONFIG_GLOBAL`…: đặt alias / include cho git.
 * `GIT_WORK_TREE` / `GIT_DIR`: đổi thư mục git ghi file ra (worktree đặt trong `.git/refs/remotes/origin` thì `checkout`
 * ghi thẳng ref nhóm); `GIT_ALLOW_PROTOCOL` (bật transport `ext::` chạy lệnh tuỳ ý), review #264.
 */
export const GIT_CONFIG_ENV = /^(GIT_CONFIG(_|$)|GIT_WORK_TREE$|GIT_(COMMON_)?DIR$|GIT_ALLOW_PROTOCOL$)/i;
/** Biến chọn thư mục có cấu hình git của người dùng (`~/.gitconfig`): đặt lại rồi gọi git là dùng cấu hình (alias, `url.*`) khác. */
export const GIT_HOME_ENV = ['HOME', 'XDG_CONFIG_HOME', 'USERPROFILE', 'HOMEDRIVE', 'HOMEPATH'];
const PS_GIT_NAMES = 'GIT_CONFIG|GIT_WORK_TREE\\b|GIT_(COMMON_)?DIR\\b|GIT_ALLOW_PROTOCOL\\b';
const PS_HOME_NAMES = `(${GIT_HOME_ENV.join('|')})\\b`;
/**
 * PowerShell `Set-Item env:GIT_CONFIG_COUNT 1`, `New-Item -Path Env:\\GIT_CONFIG_KEY_0`…, `[Environment]::SetEnvironmentVariable('GIT_DIR', …)` (tên
 * không viết thẳng cũng vậy); biến home thì chỉ khi câu lệnh có gọi git. `$env:X = …` đi qua phép gán.
 */
export function psGitEnv(src: string): boolean {
  const set = (names: string): RegExp => new RegExp(`(?<![$\\w{])env:[\\\\/]?(${names})|setenvironmentvariable["']?\\s*\\(\\s*["'](${names})`, 'i');
  if (new RegExp(`env:[\\\\/]?(${PS_GIT_NAMES})`, 'i').test(src) || set(PS_GIT_NAMES).test(src)) return true;
  if (/setenvironmentvariable["']?\s*\(\s*(?!'[^']*'\s*,|"[^"$`]*"\s*,)/i.test(src)) return true;
  return /\bgit\b/i.test(src) && set(PS_HOME_NAMES).test(src);
}

const UNSAFE = '--unsafe-paths';
/** Tiền tố git nhận như `--unsafe-paths` (`--un` còn trùng `--unidiff-zero`, git báo lỗi). */
const UNSAFE_PREFIXES = Array.from({ length: UNSAFE.length - 4 }, (_, k) => UNSAFE.slice(0, k + 5));
/**
 * Khoá config đổi nghĩa lệnh git: alias, include (kéo config khác vào); và `remote.*` / `url.*` (đổi URL / refspec
 * fetch → `refs/remotes/origin/*` lấy từ repo khác, review #261 follow-up); `branch.*.remote|merge|pushRemote` (`git push`
 * không đối số đẩy vào `refs/remotes/…` của chính repo) và `help.autocorrect` (lệnh gõ sai chạy thành `update-ref`); `receive.*` (repo này nhận push: push option, hook…); `protocol.*` (bật transport `ext::` chạy lệnh); `core.worktree` (như `--work-tree`), review #264.
 */
const RISKY_KEY = /^((alias|include|includeif)(\.|$)|(remote|url)\.|receive\.|protocol\.|core\.worktree$|help\.autocorrect$|branch\..+\.(remote|pushremote|merge)$)/i;
/** Cờ chung của git nhận giá trị ở từ kế (trước lệnh con). */
const GLOBAL_VALUE = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--super-prefix', '--config-env', '--list-cmds', '--attr-source']);
/** Cờ chung không nhận giá trị ở từ kế. Cờ ngoài hai danh sách → không biết đâu là lệnh con. */
const GLOBAL_FLAG = /^(-[vhpP]|--(version|help|paginate|no-pager|no-replace-objects|bare|(literal|glob|noglob|icase)-pathspecs|no-optional-locks|no-lazy-fetch|no-advice|html-path|man-path|info-path|exec-path)|--[a-z-]+=.*)$/s;
/** Cờ của `git config` nhận giá trị ở từ kế (cờ dài kể cả viết tắt, cờ ngắn kể cả gộp). */
const configValued = (v: string): boolean => /^-[a-eg-z]*f$/.test(v) || (!v.includes('=') && isLong(v, 'file', 'blob', 'type', 'default', 'comment', 'value', 'url'));
const CONFIG_READ = /^(-l|--list|--get|--get-all|--get-regexp|--get-urlmatch|--get-color|--get-colorbool)$/;
const CONFIG_SUB = /^(set|unset|get|get-all|get-regexp|get-urlmatch|get-color|get-colorbool|list|edit|rename-section|remove-section|replace-all|add)$/;

/** Glob khớp được một trong các chuỗi (shell mở glob theo tên file có sẵn, agent tạo được file tên `--unsafe-paths`). */
function globMatches(pattern: string, candidates: readonly string[]): boolean {
  const re = new RegExp(
    `^${pattern.replace(/\[[^\]]+\]|[*?]|[.+^${}()|\\]/g, (m) => (m === '*' ? '.*' : m === '?' ? '.' : m.startsWith('[') ? m.replace(/^\[!/, '[^') : `\\${m}`))}$`,
    's',
  );
  return candidates.some((c) => re.test(c));
}

const isUnsafe = (v: string): boolean => (hasGlob(v) ? globMatches(v, UNSAFE_PREFIXES) : UNSAFE_PREFIXES.includes(v));
const riskyKey = (v: string): boolean => RISKY_KEY.test(v) || SHARED_KEY.test(v) || (hasGlob(v) && /^[a-z*?[]/i.test(v));

/** Khoá trong `-c KEY=VAL` / `--config-env=KEY=ENV`. */
function configKeyRisk(word: string, expand: ExpandArg): string | null {
  const vs = expand(word);
  if (vs === null) return 'git -c với khoá không tĩnh';
  return vs.some((v) => riskyKey(v.split('=')[0] ?? '')) ? `git -c đặt ${word.split('=')[0]} (alias / include đổi nghĩa lệnh git)` : null;
}

/** Cờ chung trước lệnh con; trả chỉ số lệnh con (-1 nếu không có) hoặc lý do không phân tích được. */
function globals(args: readonly string[], expand: ExpandArg): { sub: number } | { risk: string } {
  for (let i = 0; i < args.length; i++) {
    const a = args[i] ?? '';
    const vs = expand(a);
    if (vs === null || vs.length !== 1) return { risk: `git: đối số không tĩnh trước lệnh con (${a})` };
    const v = vs[0] ?? '';
    if (v === '-c' || v === '--config-env') {
      const r = configKeyRisk(args[++i] ?? '', expand);
      if (r) return { risk: r };
    } else if (/^-c./.test(v) || v.startsWith('--config-env=')) {
      const r = configKeyRisk(v.replace(/^(-c|--config-env=)/, ''), expand);
      if (r) return { risk: r };
    } else if (/^--(work-tree|git-dir)(=|$)/.test(v)) {
      // `git --work-tree=.git/refs/remotes/origin checkout free -- main` ghi file `main` thành ref nhóm; bảng đích ghi chỉ
      // thấy giá trị như đường dẫn đọc (review #264). `--git-dir` chọn repo khác (có `core.worktree` riêng).
      return { risk: `git ${v.split('=')[0] ?? v}: đổi thư mục git ghi file ra (kể cả trong .git/)` };
    } else if (GLOBAL_VALUE.has(v)) i++;
    else if (v.startsWith('-') && !GLOBAL_FLAG.test(v)) return { risk: `git: cờ chung lạ trước lệnh con (${a})` };
    else if (!v.startsWith('-')) return hasGlob(v) ? { risk: `git: lệnh con là glob (${a})` } : { sub: i };
  }
  return { sub: -1 };
}

/**
 * `git config`: khoá là alias / include → không phân tích được, khoá không tĩnh cũng vậy. Với `rename-section` tên mới
 * cũng là khoá (`--rename-section x alias`). Giá trị không xét (trừ từ kế khoá đúng bằng `alias…`: chặn thừa, hiếm).
 * Git chỉ nhận cờ đứng trước đối số đầu tiên, và lệnh con ở ngay đầu: cờ đọc (`--get`, `--list`) hay `get` ở chỗ khác chỉ là chữ.
 */
function configRisk(rest: readonly string[], expand: ExpandArg): string | null {
  const pos: (readonly string[] | null)[] = [];
  let read = false;
  let edit = false;
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i] ?? '';
    if (pos.length === 0) {
      read ||= CONFIG_READ.test(a);
      edit ||= /^-[a-dg-z]*e/.test(a) || isLong(a, 'edit');
    }
    if (configValued(a)) i++;
    else if (!a.startsWith('-')) pos.push(expand(a));
  }
  const first = pos[0];
  const subWord = !rest[0]?.startsWith('-') && first?.length === 1 && CONFIG_SUB.test(first[0] ?? '') ? (first[0] ?? '') : null;
  const [key, next] = subWord ? pos.slice(1, 3) : pos.slice(0, 2);
  // Chỉ đọc (`--get alias.co`, `git config get …`, `--list`): không ghi khoá nào.
  if ((read && !edit) || /^(get|list)/.test(subWord ?? '')) return null;
  const rename = subWord === 'rename-section' || rest.some((a) => isLong(a, 'rename-section'));
  if (edit || subWord === 'edit') return 'git config mở trình soạn thảo, không thấy khoá nào được ghi; dùng git config <khoá> <giá trị>';
  if (key === null || (rename && next === null)) return 'git config với khoá không tĩnh';
  if (key?.some(riskyKey) || next?.some((v) => RISKY_KEY.test(v) || SHARED_KEY.test(v))) return 'git config ghi alias / include / remote / url (đổi nghĩa lệnh git hay nguồn fetch, còn lại cho lệnh sau)';
  return null;
}

/** Ref nhóm / thay object: `refs/remotes/…`, `refs/replace/…` (không phân biệt hoa thường: ref loose trên NTFS). */
const PROTECTED_REF = /^refs\/(remotes|replace)(\/|$)/i;
/** Glob (shell mở theo tên file, hay pattern của refspec) coi như khớp được ref nhóm, trừ khi cố định ở `refs/heads|tags/`. */
const isProtectedRef = (v: string): boolean => {
  const n = v.replace(/^\+/, '').replace(/\/{2,}/g, '/');
  return PROTECTED_REF.test(n) || (hasGlob(n) && !/^refs\/(heads|tags)\/[^*?[]/i.test(n));
};
/** Đích của refspec `src:dst` (sau dấu `:` cuối); không có `:` → null. */
const refspecDst = (v: string): string | null => (v.startsWith('-') || !v.includes(':') ? null : v.slice(v.lastIndexOf(':') + 1));
/**
 * Đích refspec của `fetch` / `pull` như git hiểu: `refs/…` giữ nguyên, `heads/` / `tags/` / `remotes/…` thêm `refs/`, còn lại
 * thêm `refs/heads/` (`git fetch . x:remotes/origin/main` ghi `refs/remotes/origin/main`, review agent local #264).
 */
const fetchDst = (d: string): string => {
  const n = d.replace(/\/{2,}/g, '/');
  if (/^refs\//i.test(n)) return n;
  return /^(heads|tags|remotes|replace)\//i.test(n) ? `refs/${n}` : `refs/heads/${n}`;
};
/** Cờ dài git nhận theo tiền tố duy nhất (`--refm=` là `--refmap`, `--stdi` là `--stdin`); so cả dạng `--x=v`. */
const isLong = (v: string, ...names: string[]): boolean => {
  if (!v.startsWith('--')) return false;
  const n = v.slice(2).split('=')[0] ?? '';
  return n.length > 0 && names.some((name) => name.startsWith(n));
};
/** Cờ ngắn, kể cả gộp (`-rd`), có một trong các chữ. */
const isShort = (v: string, letters: string): boolean => /^-[^-]/.test(v) && [...v.slice(1)].some((c) => letters.includes(c));
/** Cờ là glob: shell mở theo tên file agent tạo được (`--refm*` → file tên `--refmap=…`). */
const flagGlob = (v: string): boolean => v.startsWith('-') && hasGlob(v);
/** `git remote` chỉ đọc: danh sách remote do người dùng quản lý, dùng chung với repo chính. */
const REMOTE_READ = new Set(['show', 'get-url']);
const REMOTE_WRITE = 'git remote chỉ được đọc (-v / show / get-url): remote dùng chung với repo chính, do người dùng quản lý';
const SYMREF_VALUE = new Set(['-m']);
const UPDATE_REF_VALUE = new Set(['-m']);
/** Cờ của `update-ref` không đổi được ref nào ngoài đối số vị trí (cờ khác, kể cả viết tắt của `--stdin`, bị chặn). */
const UPDATE_REF_SAFE = new Set(['--', '-d', '-m', '--no-deref', '--create-reflog']);
/** Lệnh con nhận URL / repo (đối số hay giá trị cờ). */
const URL_SUBS = new Set(['fetch', 'pull', 'clone', 'ls-remote', 'archive', 'remote', 'submodule', 'request-pull']);
/** Lệnh con luôn ghi ref nhóm được, hay chạy lệnh mà lớp này không thấy. */
const ALWAYS: Record<string, string> = {
  'fast-import': 'git fast-import ghi lại ref (kể cả refs/remotes)',
  'filter-branch': 'git filter-branch ghi lại ref (kể cả refs/remotes)',
  'filter-repo': 'git filter-repo ghi lại ref (kể cả refs/remotes)',
  'receive-pack': 'git receive-pack nhận ref ghi vào repo này',
  'fetch-pack': 'git fetch-pack (--upload-pack / --exec chạy lệnh tuỳ ý)',
  shell: 'git shell -c chạy receive-pack / upload-pack',
};

/** Đối số vị trí (bỏ cờ, bỏ giá trị của cờ nhận giá trị) đã mở; `null` = có đối số không tĩnh. */
function positionals(rest: readonly string[], expand: ExpandArg, valued: ReadonlySet<string>): string[][] | null {
  const out: string[][] = [];
  for (let i = 0; i < rest.length; i++) {
    const vs = expand(rest[i] ?? '');
    if (vs === null) return null;
    if (vs.length === 1 && valued.has(vs[0] ?? '')) i++;
    else if (!vs.every((v) => v.startsWith('-'))) out.push([...vs]);
  }
  return out;
}

/**
 * `fetch` / `pull`. Đối số vị trí đầu là repo (có thể là giá trị của cờ đứng trước, refspec vẫn ở sau); xét refspec ở mọi
 * đối số vị trí trừ đối số đầu.
 */
function transferRisk(sub: string, all: readonly string[], pos: readonly (readonly string[])[]): string | null {
  if (all.some(flagGlob)) return `git ${sub} với cờ là glob`;
  if (all.some((v) => isLong(v, 'upload-pack', 'receive-pack', 'exec'))) return `git ${sub} --upload-pack / --receive-pack / --exec (chạy lệnh tuỳ ý)`;
  if (all.some((v) => isLong(v, 'refmap'))) return `git ${sub} --refmap (đổi đích fetch)`;
  // Refspec đọc từ stdin: lớp này không thấy đích (review #264).
  if (all.some((v) => isLong(v, 'stdin'))) return `git ${sub} --stdin (refspec từ stdin, không thấy đích)`;
  const dst = pos.slice(1).flat().map(refspecDst).find((d) => d !== null && d !== '' && isProtectedRef(fetchDst(d)));
  return dst === undefined ? null : `git ${sub} với refspec ghi ${fetchDst(dst ?? '')}`;
}

/** Lệnh con ghi được ref nhóm hay thay object (review #261 follow-up, review agent local #264). */
function refsRisk(sub: string, rest: readonly string[], expand: ExpandArg): string | null {
  const always = ALWAYS[sub];
  if (always !== undefined) return always;
  const all: string[] = [];
  for (const a of rest) {
    const vs = expand(a);
    if (vs === null) return `git ${sub} với đối số không tĩnh`;
    all.push(...vs);
  }
  // Transport `ext::<lệnh>` chạy lệnh tuỳ ý: git mặc định không cho, chỉ bật được qua `protocol.*` / `GIT_ALLOW_PROTOCOL`
  // (đều bị chặn). Thêm lớp: lệnh có URL / repo chặn `ext::` ở đầu đối số hay sau `=` (`--repo=ext::…`, `--remote=…`);
  // lệnh khác (`commit -m "ext::x"`, `log --grep`) không xét, review #264.
  if (URL_SUBS.has(sub) && all.some((v) => /(^|=)ext::/i.test(v))) return `git ${sub} với URL ext:: (chạy lệnh tuỳ ý)`;
  const shared = sharedRefRisk(sub, rest, expand);
  if (shared) return shared;
  if (sub === 'replace') {
    return all.every((v) => v === '-l' || v === '--list' || v.startsWith('--format')) ? null : 'git replace đổi nội dung object khi đọc';
  }
  if (sub === 'update-ref') {
    if (all.some((v) => v.startsWith('-') && !UPDATE_REF_SAFE.has(v))) return 'git update-ref với cờ khác -d / -m / --no-deref (kể cả --stdin viết tắt)';
    const pos = positionals(rest, expand, UPDATE_REF_VALUE);
    return pos === null || pos.slice(0, 1).flat().some(isProtectedRef) ? 'git update-ref ghi refs/remotes / refs/replace' : null;
  }
  if (sub === 'symbolic-ref') {
    const pos = positionals(rest, expand, SYMREF_VALUE);
    if (pos === null || all.some(flagGlob)) return 'git symbolic-ref với đối số không tĩnh';
    const write = pos.length >= 2 || all.some((v) => isLong(v, 'delete') || isShort(v, 'd'));
    return write && pos.slice(0, 2).flat().some(isProtectedRef) ? 'git symbolic-ref ghi / xoá ref trỏ vào refs/remotes' : null;
  }
  if (sub === 'branch') {
    const remotes = all.some((v) => isLong(v, 'remotes', 'all') || isShort(v, 'ra'));
    const change = all.some((v) => isLong(v, 'delete', 'move', 'copy', 'force') || isShort(v, 'dDmMcCf'));
    return remotes && (change || all.some(flagGlob)) ? 'git branch -r xoá / đổi tên / chép ref trong refs/remotes' : null;
  }
  if (sub === 'remote') {
    const action = all.find((v) => !v.startsWith('-'));
    return action === undefined || REMOTE_READ.has(action) ? null : REMOTE_WRITE;
  }
  if (sub === 'fetch' || sub === 'pull') {
    // Không khai cờ nhận giá trị (giá trị bị lấy làm repo thì refspec vẫn nằm sau, chỉ xét thừa).
    const pos = positionals(rest, expand, new Set());
    return pos === null ? `git ${sub} với đối số không tĩnh` : transferRisk(sub, all, pos);
  }
  if (sub === 'clone' || sub === 'ls-remote' || sub === 'archive') {
    return all.some((v) => isLong(v, 'upload-pack', 'exec') || (sub !== 'archive' && isShort(v, 'u')) || flagGlob(v)) ? `git ${sub} --upload-pack / --exec (chạy lệnh tuỳ ý)` : null;
  }
  // Lệnh lồng git tự chạy mà lớp này không thấy (`git rebase -x "git update-ref …"`).
  if (sub === 'rebase' && all.some((v) => isLong(v, 'exec') || isShort(v, 'x') || flagGlob(v))) return 'git rebase --exec chạy lệnh lồng không kiểm được';
  if (sub === 'bisect' && all.includes('run')) return 'git bisect run chạy lệnh lồng không kiểm được';
  if (sub === 'submodule' && all.includes('foreach')) return 'git submodule foreach chạy lệnh lồng không kiểm được';
  if (sub === 'grep' && all.some((v) => isLong(v, 'open-files-in-pager') || isShort(v, 'O') || flagGlob(v))) return 'git grep -O chạy lệnh lồng không kiểm được';
  if (sub === 'difftool' && all.some((v) => isLong(v, 'extcmd') || isShort(v, 'x'))) return 'git difftool --extcmd chạy lệnh lồng không kiểm được';
  return null;
}

/** Giá trị một đối số khi khác chữ đã viết (có biến), không thì `null`. */
const fromVar = (a: string, expand: ExpandArg): string | null => {
  const v = expand(a)?.join(' ');
  return v === undefined || v === a.replaceAll(LITERAL_DOLLAR, '$') ? null : v;
};

/**
 * Lý do không phân tích được của một lệnh git (đối số sau tên `git`), hoặc `null`. `program`: gọi thẳng file `git-<tên>` (không qua
 * alias), hay chữ `git` có thể chỉ là tên thư mục, nên lệnh con lạ không bị chặn. `arrays` (PowerShell): mảng nằm trong biến, hay viết có
 * khoảng trắng cạnh dấu phẩy, đi thành nhiều đối số; `a,b` viết liền là một đối số. Lexer không giữ dấu nháy nên xét cả dạng nguyên lẫn dạng tách.
 */
export function gitRisk(args: readonly string[], expand: ExpandArg, { program = false, arrays = false } = {}): string | null {
  const spaced = arrays && args.some((a) => /^,|,$/.test(a));
  // Biến không nháy có khoảng trắng: bash tách thành nhiều đối số (`git -C $x status`).
  const split = args.flatMap((a) => {
    const v = fromVar(a, expand);
    if (v === null) return spaced ? a.split(',').filter(Boolean) : [a];
    const parts = v.split(arrays ? /[\s,]+/ : /\s+/).filter(Boolean);
    return parts.length > 1 ? parts : [a];
  });
  return commandRisk(args, expand, program) ?? (split.some((v, i) => v !== args[i]) ? commandRisk(split, expand, program) : null);
}

function commandRisk(args: readonly string[], expand: ExpandArg, program: boolean): string | null {
  const g = globals(args, expand);
  if ('risk' in g) return g.risk;
  if (g.sub < 0) return null;
  // Windows không phân biệt hoa thường khi git tìm `git-<lệnh con>.exe`.
  const typed = expand(args[g.sub] ?? '')?.[0] ?? '';
  const sub = typed.toLowerCase();
  if (fromVar(args[g.sub] ?? '', expand) !== null) return 'git: lệnh con nằm trong biến, viết thẳng lệnh con';
  const rest = args.slice(g.sub + 1);
  const out = outboundGit(sub, rest, expand);
  if (out) return out;
  if (!program && !knownSub(typed) && ALWAYS[sub] === undefined) return `git ${typed}: không phải lệnh có sẵn của git (có thể là alias), viết thẳng lệnh git`;
  if (sub === 'config') return configRisk(rest, expand);
  const refs = refsRisk(sub, rest, expand);
  if (refs) return refs;
  if (sub !== 'apply') return null;
  for (const a of rest) {
    const vs = expand(a);
    if (vs === null) return `git apply với đối số không tĩnh (${a})`;
    if (vs.some(isUnsafe)) return 'git apply --unsafe-paths ghi theo đường dẫn trong file patch';
  }
  return null;
}

/** Lệnh con git có `-m <message>` (message không phải đường dẫn). */
const GIT_MESSAGE = new Set(['commit', 'tag', 'merge', 'stash', 'notes']);
/** Chỉ số đối số của git không phải đường dẫn: message sau `-m` / `--message` (commit, tag, merge…). */
export function gitSkip(args: readonly string[]): Set<number> {
  const skip = new Set<number>();
  if (!args.some((a) => GIT_MESSAGE.has(a))) return skip;
  for (const [i, a] of args.entries()) {
    if (/^-[a-zA-Z]*m$/.test(a) || a === '--message') skip.add(i + 1);
    else if (/^-m./.test(a) || a.startsWith('--message=')) skip.add(i);
  }
  return skip;
}
