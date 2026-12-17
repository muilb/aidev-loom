/**
 * Lệnh git có thể ghi ra ngoài worktree theo đường không thấy trên dòng lệnh (review #239):
 *  - `git apply --unsafe-paths` (cả dạng viết tắt git nhận: `--uns`, `--unsafe`…): đích ghi nằm trong file patch.
 *  - Alias đặt qua `-c alias.*` / `--config-env alias.*=…`, hoặc ghi vào config bằng `git config alias.* …` (còn lại
 *    cho các lệnh sau, kể cả session sau): `git ap p.diff` chạy `apply --unsafe-paths` mà bộ dò chỉ thấy `ap`.
 *    `include.*` / `includeIf.*` cũng vậy (kéo config — có alias — từ file khác).
 * Đối số được so sau khi mở biến và brace expansion; đối số không mở tĩnh được (`$(…)`, `${X:-…}`, biến lạ, PowerShell
 * `@splat`) ở chỗ có thể là cờ / khoá → không phân tích được. Biến môi trường `GIT_CONFIG_*` do `targets.ts` chặn.
 * Alias đã có sẵn trong config trước khi session chạy (do người dùng đặt) không nằm trong phạm vi lớp này.
 *
 * Ghi ref nhóm (review #261 follow-up, review agent local #264): ràng buộc nhóm đọc ở `refs/remotes/origin/<base>`
 * (02 §3.9). Lệnh đổi được ref đó, hay đổi nơi / cách fetch vào đó, không phân tích được: `update-ref` / `symbolic-ref`
 * chạm `refs/remotes/` hay `refs/replace/` (`update-ref` với cờ khác `-d` / `-m` / `--no-deref` / `--create-reflog`, nên cả
 * `--stdi`), `remote` ngoài `-v` / `show` / `get-url` / `add`, `remote add` với `--mirror` hay tên có `/` / khác `origin`
 * chỉ ở hoa thường hay `.` cuối; refspec `fetch` / `pull` có đích (đã chuẩn hoá như git: `remotes/x` → `refs/remotes/x`) là
 * ref nhóm, `--refmap`; `push` có đích ngoài `refs/heads|tags/` (bên nhận tự khớp tên ngắn `origin/main`, `origin`) trừ
 * khi repo nhận là remote `origin`, `--mirror`, `--repo`; `branch -r` kèm xoá / đổi tên / chép; `send-pack`,
 * `receive-pack`, `fetch-pack`, `remote-ext`, `fetch --stdin`, `push -o` không lấy giá trị làm repo, `replace` (trừ liệt kê),
 * `fast-import`, `filter-branch`, `filter-repo`; cờ chạy lệnh tuỳ ý
 * (`--upload-pack`, `--receive-pack`, `--exec`, URL `ext::`, `grep -O`, `rebase -x`, `bisect run`, `submodule foreach`, `difftool -x`); khoá
 * config `remote.*`, `url.*`, `branch.*.remote|merge|pushRemote`, `help.autocorrect`. Cờ dài so theo tiền tố như git
 * (`--refm=` là `--refmap`). `git fetch` / `git pull` / `git push origin` thường vẫn chạy được.
 * Giới hạn đã biết: ghi thẳng file trong `.git/` (`refs/remotes/…`, `packed-refs`, `HEAD`) do bảng đích ghi xét, không
 * phải lớp này; engine còn đọc ref đúng tên (`show-ref --verify`) và bỏ `refs/replace` (`core.useReplaceRefs=false`).
 * Lớp này chỉ thấy lệnh git gõ trực tiếp: git gọi từ chương trình khác (`bash run.sh`, `node -e`, `python -c`), lệnh lồng
 * qua biến môi trường hay khoá config chạy lệnh (`GIT_EDITOR`, `GIT_SEQUENCE_EDITOR`, `core.editor`, `core.sshCommand`…)
 * không nằm trong phạm vi; khoá / biến chạy lệnh để task riêng.
 */
import { hasGlob } from './words.ts';

/**
 * `GIT_CONFIG_COUNT` / `_KEY_n` / `_VALUE_n`, `GIT_CONFIG_PARAMETERS`, `GIT_CONFIG_GLOBAL`…: đặt alias / include cho git.
 * `GIT_WORK_TREE` / `GIT_DIR`: đổi thư mục git ghi file ra (worktree đặt trong `.git/refs/remotes/origin` thì `checkout`
 * ghi thẳng ref nhóm); `GIT_ALLOW_PROTOCOL` (bật transport `ext::` chạy lệnh tuỳ ý), review #264.
 */
export const GIT_CONFIG_ENV = /^(GIT_CONFIG(_|$)|GIT_WORK_TREE$|GIT_DIR$|GIT_ALLOW_PROTOCOL$)/i;
/** PowerShell `Set-Item env:GIT_CONFIG_COUNT 1`, `New-Item -Path Env:\\GIT_CONFIG_KEY_0`… (`$env:X = …` đi qua phép gán). */
export const PS_GIT_CONFIG_ENV = /env:[\\/]?(GIT_CONFIG|GIT_WORK_TREE\b|GIT_DIR\b|GIT_ALLOW_PROTOCOL\b)/i;

/** Giá trị đã mở của một đối số; `null` = không tĩnh. */
export type ExpandArg = (a: string) => readonly string[] | null;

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
const GLOBAL_VALUE = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--super-prefix', '--config-env', '--list-cmds']);
const CONFIG_VALUE = new Set(['--file', '-f', '--blob', '--type', '--default', '--comment', '--value', '--url']);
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
const riskyKey = (v: string): boolean => RISKY_KEY.test(v) || (hasGlob(v) && /^[a-z*?[]/i.test(v));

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
    else if (!v.startsWith('-')) return hasGlob(v) ? { risk: `git: lệnh con là glob (${a})` } : { sub: i };
  }
  return { sub: -1 };
}

/**
 * `git config`: khoá là alias / include → không phân tích được, khoá không tĩnh cũng vậy. Với `rename-section` tên mới
 * cũng là khoá (`--rename-section x alias`). Giá trị không xét (trừ từ kế khoá đúng bằng `alias…`: chặn thừa, hiếm).
 */
function configRisk(rest: readonly string[], expand: ExpandArg): string | null {
  const pos: (readonly string[] | null)[] = [];
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i] ?? '';
    if (CONFIG_VALUE.has(a)) i++;
    else if (!a.startsWith('-')) pos.push(expand(a));
  }
  const first = pos[0];
  const subWord = first?.length === 1 && CONFIG_SUB.test(first[0] ?? '') ? (first[0] ?? '') : null;
  const [key, next] = subWord ? pos.slice(1, 3) : pos.slice(0, 2);
  // Chỉ đọc (`--get alias.co`, `git config get …`, `--list`): không ghi khoá nào.
  if (rest.some((a) => CONFIG_READ.test(a)) || /^(get|list)/.test(subWord ?? '')) return null;
  const rename = subWord === 'rename-section' || rest.includes('--rename-section');
  if (key === null || (rename && next === null)) return 'git config với khoá không tĩnh';
  if (key?.some(riskyKey) || next?.some((v) => RISKY_KEY.test(v))) return 'git config ghi alias / include / remote / url (đổi nghĩa lệnh git hay nguồn fetch, còn lại cho lệnh sau)';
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
/**
 * Đích refspec của `push` an toàn khi bên nhận có thể là chính repo: chỉ tên đầy đủ trong `refs/heads|tags/`. Tên ngắn bên
 * nhận tự khớp với ref đang có (`origin/main`, `origin` khớp `refs/remotes/origin/main`, `…/HEAD`).
 */
const safePushDst = (d: string): boolean => /^refs\/(heads|tags)\//i.test(d.replace(/\/{2,}/g, '/')) && !isProtectedRef(d);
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
/** `git remote` chỉ đọc hay thêm remote mới (không đụng `refs/remotes/origin/*`). */
const REMOTE_SAFE = new Set(['show', 'get-url', 'add']);
const REMOTE_WRITE = 'git remote đổi / xoá ref hay URL của remote (đổi được bản nhóm refs/remotes/origin/*)';
const SYMREF_VALUE = new Set(['-m']);
const UPDATE_REF_VALUE = new Set(['-m']);
const REMOTE_ADD_VALUE = new Set(['-t', '-m', '--track', '--master']);
/** Cờ của `update-ref` không đổi được ref nào ngoài đối số vị trí (cờ khác, kể cả viết tắt của `--stdin`, bị chặn). */
const UPDATE_REF_SAFE = new Set(['--', '-d', '-m', '--no-deref', '--create-reflog']);
/**
 * Cờ của `push` nhận giá trị ở từ kế: `-o` / `--push-option` (cả cụm `-fo x`), `--repo`, `--receive-pack`, `--exec` (hai cờ
 * sau bị chặn riêng). Không khai thì `git push -o origin . HEAD:origin/main` lấy `origin` làm repo nhận (review #264).
 * Cờ viết tắt mơ hồ (`--p`) git báo lỗi nên coi là nhận giá trị cũng không sao.
 */
const pushValued = (v: string): boolean => {
  if (/^-[^-]/.test(v)) return v.indexOf('o') === v.length - 1;
  return !v.includes('=') && isLong(v, 'push-option', 'repo', 'receive-pack', 'exec');
};
/** Lệnh con nhận URL / repo (đối số hay giá trị cờ). */
const URL_SUBS = new Set(['fetch', 'pull', 'push', 'clone', 'ls-remote', 'archive', 'remote', 'submodule', 'request-pull']);
/** Lệnh con luôn ghi ref nhóm được, hay chạy lệnh mà lớp này không thấy. */
const ALWAYS: Record<string, string> = {
  'fast-import': 'git fast-import ghi lại ref (kể cả refs/remotes)',
  'filter-branch': 'git filter-branch ghi lại ref (kể cả refs/remotes)',
  'filter-repo': 'git filter-repo ghi lại ref (kể cả refs/remotes)',
  'send-pack': 'git send-pack ghi ref của repo nhận (kể cả chính repo này)',
  'receive-pack': 'git receive-pack nhận ref ghi vào repo này',
  'fetch-pack': 'git fetch-pack (--upload-pack / --exec chạy lệnh tuỳ ý)',
  'remote-ext': 'git remote-ext chạy lệnh tuỳ ý',
  shell: 'git shell -c chạy receive-pack / upload-pack',
};

/** Đối số vị trí (bỏ cờ, bỏ giá trị của cờ nhận giá trị) đã mở; `null` = có đối số không tĩnh. */
function positionals(rest: readonly string[], expand: ExpandArg, valued: ReadonlySet<string> | ((v: string) => boolean)): string[][] | null {
  const takes = typeof valued === 'function' ? valued : (v: string): boolean => valued.has(v);
  const out: string[][] = [];
  for (let i = 0; i < rest.length; i++) {
    const vs = expand(rest[i] ?? '');
    if (vs === null) return null;
    if (vs.length === 1 && takes(vs[0] ?? '')) i++;
    else if (!vs.every((v) => v.startsWith('-'))) out.push([...vs]);
  }
  return out;
}

/**
 * `fetch` / `pull` / `push`. Đối số vị trí đầu là repo (với fetch / pull có thể là giá trị của cờ đứng trước, refspec
 * vẫn ở sau); xét refspec ở mọi đối số vị trí trừ đối số đầu (khi có `--repo`, xét cả đối số đầu). Push bỏ giá trị cờ
 * theo `pushValued` vì repo nhận quyết định luật đích.
 */
function transferRisk(sub: string, all: readonly string[], pos: readonly (readonly string[])[]): string | null {
  if (all.some(flagGlob)) return `git ${sub} với cờ là glob`;
  if (all.some((v) => isLong(v, 'upload-pack', 'receive-pack', 'exec'))) return `git ${sub} --upload-pack / --receive-pack / --exec (chạy lệnh tuỳ ý)`;
  if (sub !== 'push') {
    if (all.some((v) => isLong(v, 'refmap'))) return `git ${sub} --refmap (đổi đích fetch)`;
    // Refspec đọc từ stdin (`echo x:remotes/origin/main | git fetch --stdin .`): lớp này không thấy đích (review #264).
    if (all.some((v) => isLong(v, 'stdin'))) return `git ${sub} --stdin (refspec từ stdin, không thấy đích)`;
    const dst = pos.slice(1).flat().map(refspecDst).find((d) => d !== null && d !== '' && isProtectedRef(fetchDst(d)));
    return dst === undefined ? null : `git ${sub} với refspec ghi ${fetchDst(dst ?? '')}`;
  }
  if (all.some((v) => isLong(v, 'mirror'))) return 'git push --mirror (ghi mọi ref của repo nhận)';
  const repoOpt = all.some((v) => isLong(v, 'repo'));
  const specs = (repoOpt ? pos : pos.slice(1)).flat();
  // Repo đích là chính repo (`.`, đường dẫn, symlink tới repo) thì đích viết tắt khớp ref nhóm; chỉ remote `origin` đã cấu
  // hình mới là repo khác chắc chắn (không có origin thì không có bản nhóm).
  const toOrigin = !repoOpt && pos[0]?.length === 1 && pos[0][0] === 'origin';
  const del = all.some((v) => isLong(v, 'delete') || isShort(v, 'd'));
  for (const s of specs) {
    const d = del ? s : refspecDst(s);
    if (d === null) continue;
    if (toOrigin ? isProtectedRef(d) : !safePushDst(d)) return `git push với đích ${d} (đích ngoài refs/heads|tags/ khớp được ref nhóm khi repo nhận là repo này; ghi đích đầy đủ dạng refs/heads/<nhánh>)`;
  }
  return null;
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
    if (action === undefined) return null;
    if (!REMOTE_SAFE.has(action)) return REMOTE_WRITE;
    if (action !== 'add') return null;
    if (all.some((v) => isLong(v, 'mirror') || flagGlob(v))) return 'git remote add --mirror (fetch ghi đè mọi ref)';
    // Tên remote mới thành thư mục `refs/remotes/<tên>/`: tên có `/` (`origin/release` ghi đè `origin/release/1.2`) hay chỉ
    // khác `origin` ở hoa thường / `.` / dấu cách cuối (cùng thư mục trên NTFS) chạm bản nhóm (review #264). Đúng tên
    // `origin`: git từ chối khi đã có; chưa có origin thì chưa có bản nhóm.
    const pos = positionals(rest, expand, REMOTE_ADD_VALUE);
    const name = pos?.[1];
    if (name === undefined) return null;
    return name.some((n) => /[\\/:]/.test(n) || (n !== 'origin' && n.replace(/[. ]+$/, '').toLowerCase() === 'origin') || hasGlob(n)) ? `git remote add tên ${name.join(' ')} trùng thư mục ref nhóm refs/remotes/origin/` : null;
  }
  if (sub === 'fetch' || sub === 'pull' || sub === 'push') {
    // fetch / pull: không khai cờ nhận giá trị (giá trị bị lấy làm repo thì refspec vẫn nằm sau, chỉ xét thừa).
    const pos = positionals(rest, expand, sub === 'push' ? pushValued : new Set());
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

/** Lý do không phân tích được của một lệnh git (đối số sau tên `git`), hoặc `null`. */
export function gitRisk(args: readonly string[], expand: ExpandArg): string | null {
  const g = globals(args, expand);
  if ('risk' in g) return g.risk;
  if (g.sub < 0) return null;
  const sub = expand(args[g.sub] ?? '')?.[0] ?? '';
  const rest = args.slice(g.sub + 1);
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
