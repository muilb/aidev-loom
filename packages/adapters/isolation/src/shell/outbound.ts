/**
 * Lệnh dùng đăng nhập trên máy để đổi thứ ngoài máy (T-06-52): đẩy lên remote, đọc đăng nhập git, `gh`. Không phân tích được ở
 * mọi `readScope`: PR phải qua các bước duyệt, chỉ bước `git.pr` của workflow đẩy nhánh và mở PR (bằng git / `gh` của engine,
 * không qua bộ kiểm này). Như cả bộ kiểm, đây là best-effort: chương trình do lệnh gọi tiếp thì không thấy.
 */
import { toolGlob } from './callee.ts';
import { progName } from './commands.ts';
import type { Dialect } from './lex.ts';
import { type ExpandArg, hasGlob } from './words.ts';

const PUSHES = 'không được đẩy lên remote: app tự đẩy nhánh và tạo PR sau bước duyệt';
const GH = 'không được dùng gh: app tự đẩy nhánh và tạo PR sau bước duyệt';
/** Lệnh con đẩy lên remote. */
const PUSH_SUBS = new Set(['push', 'send-pack', 'http-push', 'svn', 'p4', 'cvsexportcommit']);
/** Lệnh con có lệnh `push` riêng (`git subtree push`, `git lfs push`). */
const PUSH_NESTED = new Set(['subtree', 'lfs']);

/** Lệnh con git (chữ thường) đẩy lên remote, hay dùng đăng nhập git lưu trên máy (`credential`, `credential-*`, `remote-https`…). */
export function outboundGit(sub: string, rest: readonly string[], expand: ExpandArg): string | null {
  if (PUSH_SUBS.has(sub)) return PUSHES;
  if (/^(credential(-|$)|ask(pass|yesno)$)/.test(sub)) return 'không được đọc / đổi đăng nhập git trên máy: app tự đẩy nhánh và tạo PR sau bước duyệt';
  if (/^remote-/.test(sub)) return `git ${sub}: gọi thẳng transport của remote`;
  // Đối số không tĩnh hay là glob có thể thành `push`.
  if (PUSH_NESTED.has(sub) && rest.some((a) => expand(a)?.every((v) => v !== 'push' && !hasGlob(v)) !== true)) return PUSHES;
  return null;
}

/** Đối số chỉ là chữ để in / tìm: `echo git push`, `grep git push`. */
const TEXT = new Set([
  'echo', 'printf', 'write', 'write-output', 'write-host', 'write-verbose', 'write-error', 'write-warning',
  'grep', 'egrep', 'fgrep', 'rg', 'ag', 'ack', 'findstr', 'select-string', 'sls', 'sed', 'awk', 'gawk', 'mawk',
]);
const GH_NEXT =
  /^(-.*|pr|api|repo|auth|release|issue|run|workflow|secret|variable|gist|codespace|cs|extensions?|ext|search|ssh-key|gpg-key|label|ruleset|org|project|cache|config|alias|browse|status|attestation|co|copilot|agent-task|preview)$/i;

/**
 * git / `gh` đứng sau lệnh khác: lệnh bọc chưa biết (`setsid git …`, `npx git …`), thân hàm, scriptblock PowerShell
 * (`% { git … }`). `git`: hàm xét một lệnh git (đối số sau tên `git`).
 */
export function wrappedRisk(words: readonly string[], dialect: Dialect, expand: ExpandArg, git: (args: readonly string[]) => string | null): string | null {
  const name = progName(words[0] ?? '');
  if (name === 'git' || TEXT.has(name)) return null;
  // `script -c 'git …'`: lệnh nằm gọn trong một đối số.
  const parts = words.flatMap((w) => {
    const v = expand(w)?.join(' ') ?? w;
    return /\b(git|gh)\b.*\s/i.test(v) ? v.split(/\s+/) : [w];
  });
  const ws = dialect === 'powershell' ? parts.flatMap((w) => w.split(/[{}()=,]/).filter(Boolean)) : parts;
  for (const [i, w] of ws.entries()) {
    const rest = ws.slice(i + 1);
    const vs = expand(w);
    // Từ không tĩnh hay glob có thể là `git`: chỉ xét lệnh con đứng ngay sau.
    if ((vs === null || vs.some(toolGlob)) && rest[0] !== undefined && outboundGit(rest[0].toLowerCase(), rest.slice(1), expand)) return PUSHES;
    for (const p of (vs ?? []).map(progName)) {
      const why = p === 'git' ? git(rest) : p.startsWith('git-') ? git([p.slice(4), ...rest]) : p === 'gh' && GH_NEXT.test(rest[0] ?? '') ? GH : null;
      if (why) return why;
    }
  }
  return null;
}

const COPY = new Set(['cp', 'mv', 'ln', 'install', 'copy', 'copy-item', 'cpi', 'move', 'move-item', 'mi', 'new-item', 'ni', 'mklink', 'xcopy', 'robocopy', 'rsync', 'cat', 'dd']);
/** File chương trình git / gh (đường dẫn tuyệt đối, hay có `.exe`). */
const TOOL_FILE = /(^|=)(\/|~|[a-z]:).*[\\/](git|gh)(-[\w-]+)?(\.exe)?$|(^|[\\/=])(git|gh)(-[\w-]+)?\.exe$/i;

/** `gh`; đặt tên khác cho lệnh (`Set-Item alias:p git`), hay chạy nội dung của substitution (`source <(…)`, `bash <(…)`). */
export function commandRisk(name: string, args: readonly string[]): string | null {
  if (args.some((a) => /(^|[:=\\])(alias|function):/i.test(a))) return 'đặt alias / hàm qua ổ alias: / function:';
  if (COPY.has(name) && args.some((a) => TOOL_FILE.test(a))) return `${name}: tạo bản sao / tên khác của git hay gh`;
  if (/^(declare|local|typeset)$/.test(name) && args.some((a) => /^-[a-zA-Z]*n/.test(a))) return `${name} -n: tên khác của biến`;
  if (name === 'hash' && args.some((a) => /^-[a-z]*p/.test(a))) return 'hash -p đặt tên khác cho lệnh';
  if (name === 'gh') return GH;
  const runs = /^(source|\.|(ba|z|da|k|fi)?sh|node|nodejs|python[\d.]*|perl|ruby)$/.test(name);
  return runs && args.some((a) => a.startsWith('\u0000')) ? `${name} chạy nội dung của substitution` : null;
}

/** Code inline của trình thông dịch gọi git push / git credential / gh. */
export function inlineOutbound(code: string): boolean {
  return /exec|spawn|system|popen|subprocess|process|qx|%x|`/i.test(code) && /\bgit\b[^\n]*\b(push|send-pack|credential)|(^|['"`\s\\/([])gh(\.exe)?['"`\s]/i.test(code);
}
