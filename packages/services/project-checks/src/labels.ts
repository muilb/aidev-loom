// Nhãn "chạy file của repo" / "chạy script của repo" của một lệnh (F08 R15; T-08-28). Chỉ để người dùng biết trước khi xác nhận, không
// phải hàng rào: lệnh không nhận ra thì không có nhãn, và câu chung "kiểm tra nào cũng chạy code của repo" luôn hiện.
import { type ApiOutput, CHECKS_DRAFT_LIMITS } from '@aidev/contracts';
import type { RepoRootPort } from './propose.ts';

type Command = ApiOutput<'project.checkDraft'>['commands'][number];
export type CommandLabel = Pick<Command, 'repoFile' | 'repoScript'>;
type Scripts = ReadonlyMap<string, string>;

const MAX_READ_BYTES = 256 * 1024;
const NODE = 'package.json';
const PHP = 'composer.json';
/** Chương trình nhận một file để chạy ở tham số đầu tiên. */
const RUNNERS = new Set(['node', 'python', 'python3', 'py', 'php', 'ruby', 'perl', 'bash', 'sh', 'pwsh', 'powershell', 'tsx', 'ts-node', 'bun', 'deno', 'dotnet-script']);
/** Tham số sau các cờ này là chữ hay tên module, không phải file. */
const INLINE = /^(-c|-e|-m|-p|-r|--eval|--print|-command|--command)$/i;
/** Lệnh gọi script ở thư mục hay package khác: script ở gốc không phải thứ sẽ chạy. */
const ELSEWHERE = /^(-C|-F|-r|-w|-ws|--(prefix|dir|cwd|recursive|filter|workspaces?|working-dir))(=|$)/;
/** Script gọi thẳng, không cần `run`; tên khác thì phải có `run`. */
const NPM_DIRECT: Readonly<Record<string, string>> = { test: 'test', t: 'test', tst: 'test', start: 'start', stop: 'stop', restart: 'restart' };
/** Lệnh chỉ để gọi một lệnh khác: nhãn tính theo lệnh bên trong. */
const EXEC = new Set(['npx', 'pnpx', 'bunx']);
const MAKE = new Set(['make', 'gmake', 'nmake', 'mingw32-make']);
const EXTENSIONS = ['', '.com', '.exe', '.bat', '.cmd'];

/** Tách lệnh theo cách của `cmd.exe`: `&`, `|` ngoài dấu nháy ngăn hai lệnh; dấu nháy chỉ gộp chữ. */
function segments(command: string): string[][] {
  const out: string[][] = [[]];
  for (const [token] of command.matchAll(/(?:"[^"]*"?|[^\s"&|()])+|[&|]+/g)) {
    if (/^[&|]/.test(token)) out.push([]);
    else out.at(-1)?.push(token.replaceAll('"', ''));
  }
  return out.filter((s) => s.length > 0);
}

/** Đường dẫn trong repo, dấu `/`; tuyệt đối, ra ngoài repo, có biến môi trường, hay nằm trong gói cài thêm → undefined. */
function repoPath(token: string): string | undefined {
  if (/^([\\/]|[a-z]:|[a-z]+:\/\/)|%/i.test(token)) return undefined;
  const parts: string[] = [];
  for (const p of token.split(/[\\/]+/)) {
    if (p === '..' && parts.pop() === undefined) return undefined;
    if (p !== '..' && p !== '.' && p !== '') parts.push(p);
  }
  const path = parts.join('/');
  return path === '' || path.length > 260 || /^(node_modules|vendor)\//i.test(path) ? undefined : path;
}

const bare = (program: string): string => program.toLowerCase().replace(/\.(cmd|bat|exe)$/, '');

/** Bỏ lớp gọi hộ: `call x`, `cmd /c "x && y"`, `npx x`, `pnpm exec x`. */
function unwrap(words: readonly string[], depth = 0): string[][] {
  const [program = '', ...args] = words;
  const name = bare(program);
  if (depth > 3) return [[...words]];
  if (name === 'call') return unwrap(args, depth + 1);
  if (name === 'cmd') {
    const at = args.findIndex((a) => /^\/[ck]$/i.test(a));
    return at < 0 ? [[...words]] : segments(args.slice(at + 1).join(' ')).flatMap((s) => unwrap(s, depth + 1));
  }
  const exec = ['npm', 'pnpm', 'yarn'].includes(name) && args[0] === 'exec' ? args.slice(1) : EXEC.has(name) ? args : null;
  const inner = exec?.slice(Math.max(0, exec.findIndex((a) => !a.startsWith('-'))));
  return inner?.length ? unwrap(inner, depth + 1) : [[...words]];
}

/** `make` đọc `Makefile` ở gốc, hoặc file sau `-f`. Có `-C` thì chạy ở thư mục khác. */
function makefileOf(args: readonly string[], root: ReadonlyMap<string, string>): string | undefined {
  if (args.some((a) => /^(-C|--directory)/.test(a))) return undefined;
  const at = args.findIndex((a) => /^[-/]f$/i.test(a));
  if (at >= 0) return repoPath(args[at + 1] ?? '');
  return root.get('gnumakefile') ?? root.get('makefile');
}

function fileOf([program = '', ...args]: readonly string[], root: ReadonlyMap<string, string>): string | undefined {
  if (/[\\/]/.test(program)) return repoPath(program);
  // `cmd.exe` tìm ở thư mục đang đứng trước `PATH`, nên `gradlew` cũng là file của repo.
  for (const ext of EXTENSIONS) {
    const own = root.get(`${program}${ext}`.toLowerCase());
    if (own !== undefined && /\.(com|exe|bat|cmd)$/i.test(own)) return own;
  }
  if (MAKE.has(bare(program))) return makefileOf(args, root);
  if (!RUNNERS.has(program.toLowerCase().replace(/\.exe$/, ''))) return undefined;
  // `python -m x` chạy `x.py` ở gốc repo nếu có; không có thì là module cài thêm.
  const module = args.indexOf('-m');
  if (module >= 0 && /^py(thon3?)?$/.test(bare(program))) return root.get(`${args[module + 1] ?? ''}.py`.toLowerCase());
  const at = args.findIndex((a) => !a.startsWith('-'));
  if (at < 0 || args.slice(0, at).some((a) => INLINE.test(a))) return undefined;
  const target = args[at] ?? '';
  return /[\\/]|\.\w+$/.test(target) ? repoPath(target) : undefined;
}

function scriptOf([program = '', ...args]: readonly string[], scripts: Readonly<Record<string, Scripts>>): CommandLabel['repoScript'] {
  const manager = bare(program);
  const file = manager === 'composer' ? PHP : NODE;
  if (!['npm', 'pnpm', 'yarn', 'bun', 'composer'].includes(manager)) return undefined;
  const end = args.indexOf('--');
  const own = end < 0 ? args : args.slice(0, end);
  if (own.some((a) => ELSEWHERE.test(a))) return undefined;
  const [first, second] = own.filter((a) => !a.startsWith('-'));
  const viaRun = first === 'run' || first === 'run-script';
  const name = viaRun ? second : manager === 'npm' ? NPM_DIRECT[first ?? ''] : manager === 'pnpm' && first === 't' ? 'test' : first;
  const all = scripts[file];
  const text = name === undefined ? undefined : all?.get(name);
  if (name === undefined || text === undefined) return undefined;
  // npm tự chạy `pre<tên>` trước và `post<tên>` sau, nên người dùng cần thấy cả ba.
  const around = file === NODE ? [`pre${name}`, name, `post${name}`].flatMap((n) => (all?.has(n) ? [`${n}: ${all.get(n) ?? ''}`] : [])) : [];
  return { file, name, text: (around.length > 1 ? around.join('\n') : text).slice(0, CHECKS_DRAFT_LIMITS.maxScript) };
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** `scripts` của `package.json` / `composer.json`; script của Composer có thể là danh sách lệnh. */
function scriptsIn(text: string | null): Scripts {
  try {
    const data: unknown = JSON.parse((text ?? '').replace(/^\uFEFF/, ''));
    const scripts = isRecord(data) && isRecord(data['scripts']) ? data['scripts'] : {};
    return new Map(Object.entries(scripts).flatMap(([name, v]) => {
      const lines = (Array.isArray(v) ? v : [v]).filter((l): l is string => typeof l === 'string');
      return lines.length > 0 && name !== '' && name.length <= 200 ? [[name, lines.join('\n')] as const] : [];
    }));
  } catch {
    return new Map();
  }
}

/** Đọc file ở commit một lần, trả hàm gắn nhãn từng lệnh. Lệnh ghép nhiều phần thì lấy phần đầu tiên nhận ra được của mỗi loại. */
export async function labelsOf(port: RepoRootPort, repo: string, sha: string): Promise<(command: string) => CommandLabel> {
  const names = await port.rootFiles(repo, sha);
  const root = new Map(names.map((n) => [n.toLowerCase(), n]));
  const read = async (file: string) => scriptsIn(names.includes(file) ? await port.readText(repo, sha, file, MAX_READ_BYTES) : null);
  const scripts = { [NODE]: await read(NODE), [PHP]: await read(PHP) };
  return (command) => {
    const label: CommandLabel = {};
    for (const parts of segments(command).flatMap((words) => unwrap(words))) {
      // Sau khi đổi thư mục thì đường dẫn và script không còn tính từ gốc repo.
      if (/^(cd|chdir|pushd)$/i.test(parts[0] ?? '')) break;
      label.repoFile ??= fileOf(parts, root);
      label.repoScript ??= scriptOf(parts, scripts);
    }
    return { ...(label.repoFile === undefined ? {} : { repoFile: label.repoFile }), ...(label.repoScript === undefined ? {} : { repoScript: label.repoScript }) };
  };
}
