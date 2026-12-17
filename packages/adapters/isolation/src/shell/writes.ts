/**
 * Lệnh ghi qua cờ / lệnh con riêng (review #211 lần 3): đích ghi không phải redirect, không phải đối số "ghi tất cả".
 *  - Cờ đích ghi theo lệnh (`curl -o`, `wget -O/-P`, `unzip -d`, `Invoke-WebRequest -OutFile`, `Expand-Archive
 *    -DestinationPath`…), cả dạng dính (`-o../x`, `-sSLo x`, `--output=x`, `-OutFile:x`).
 *  - Cờ đích ghi chung cho MỌI lệnh (`--output`, `--out-dir`, `--prefix`, `--dest`…): mặc định coi là ghi. Giá trị
 *    không phải đường dẫn (`--output json`) thành đường dẫn tương đối trong worktree nên không bị chặn nhầm.
 *  - Ghi cấu hình / cài đặt ở home: `git config --global`, `npm|pnpm|yarn config set`, cài toàn cục (`-g`, `--user`,
 *    `--install-extension`…) → ghi `~/…` (ngoài worktree → lõi chặn).
 *  - Đổi máy (registry, tác vụ hẹn giờ, dịch vụ, ổ ảo) → không phân tích được.
 * Bảng này không bao giờ đủ; đây là lớp phòng thêm (02 §7.3 best-effort), xem giới hạn trong JSDoc của `inspector.ts`.
 */
import type { ArgPlan } from './plan.ts';

/** Cờ dài / tham số PowerShell có tên chỉ đích ghi, dùng cho mọi lệnh. `=` / `:` dính → giá trị trong cùng từ. */
const GENERIC_OUT =
  /^-{1,2}(out|output|outfile|out-?file|out-?dir|output-?(dir|directory|document|file|path)|dest|destination|destination-?path|target-?dir(ectory)?|prefix|directory-prefix|install-?dir|log-?file|cache-?dir|store-?dir|global-?dir|save-?path)(?:[=:](?<v>.*))?$/is;

interface FlagSpec {
  /** Cờ ngắn nhận đích ghi (gộp cụm được: `-sSLo X`, dính: `-oX`). */
  short?: string;
  /** Cờ dài nhận đích ghi (`--output X`, `--output=X`). */
  long?: readonly string[];
  /** Tham số PowerShell nhận đích ghi; viết tắt ≥ 4 ký tự (`-OutF`) cũng khớp. */
  ps?: readonly string[];
}

const CC: FlagSpec = { short: 'o' };
const PS_WEB: FlagSpec = { ps: ['-outfile'] };
const WRITE_FLAGS: Record<string, FlagSpec> = {
  curl: {
    short: 'oDc',
    long: ['--output', '--output-dir', '--dump-header', '--cookie-jar', '--trace', '--trace-ascii', '--stderr', '--etag-save', '--hsts', '--alt-svc', '--libcurl'],
    ps: ['-outfile'],
  },
  wget: { short: 'OPoa', long: ['--output-document', '--directory-prefix', '--output-file', '--append-output', '--save-cookies'] },
  unzip: { short: 'd' },
  sort: { short: 'o', long: ['--output'] },
  gcc: CC, 'g++': CC, cc: CC, clang: CC, 'clang++': CC, ld: CC, go: CC, rustc: CC, pandoc: CC,
  javac: { long: ['-d'] },
  pip: { short: 'td', long: ['--target', '--root', '--src', '--dest', '--build'] },
  pip3: { short: 'td', long: ['--target', '--root', '--src', '--dest', '--build'] },
  pnpm: { short: 'C', long: ['--dir'] },
  yarn: { long: ['--cwd'] },
  'invoke-webrequest': PS_WEB, iwr: PS_WEB, 'invoke-restmethod': PS_WEB, irm: PS_WEB,
  'start-bitstransfer': { ps: ['-destination'] },
  'expand-archive': { ps: ['-destinationpath'] },
  'compress-archive': { ps: ['-destinationpath'] },
};

/**
 * Cmdlet có đích ghi ở đối số vị trí: mọi đối số không phải tham số là đích ghi, trừ giá trị của tham số nguồn (`src`)
 * và `srcPos` đối số vị trí đầu khi không có tham số nguồn. Giá trị của tham số khác cũng coi là đích (mặc định ghi:
 * `Export-Csv -NoTypeInformation ~/x.csv` không biết `-NoTypeInformation` là switch).
 */
const PS_DEST: Record<string, { src: readonly string[]; srcPos: number }> = {
  'expand-archive': { src: ['-path', '-literalpath'], srcPos: 1 },
  'compress-archive': { src: ['-path', '-literalpath'], srcPos: 1 },
  'start-bitstransfer': { src: ['-source'], srcPos: 1 },
  ...Object.fromEntries(
    ['export-csv', 'epcsv', 'export-clixml', 'export-alias', 'epal', 'export-formatdata', 'export-console', 'export-modulemember'].map((n) => [n, { src: ['-inputobject'], srcPos: 0 }]),
  ),
};

/** Đổi máy / tạo đường dẫn ảo: không phân tích được (lõi deny). Khoá: tên lệnh; giá trị: lý do, hoặc hàm theo đối số. */
const MACHINE: Record<string, string | ((args: readonly string[]) => string | null)> = {
  reg: (a) => (/^(add|delete|import|copy|restore|load|unload|save|export)$/i.test(sub(a)) ? `reg ${sub(a)} đổi registry` : null),
  schtasks: (a) => (a.some((x) => /^[/-](create|change|delete|run|end)$/i.test(x)) ? 'schtasks đổi tác vụ hẹn giờ' : null),
  sc: (a) => (/^(create|config|delete|failure|sdset|privs|start|stop)$/i.test(sub(a)) ? `sc ${sub(a)} đổi dịch vụ` : null),
  regedit: 'regedit đổi registry', regini: 'regini đổi registry', at: 'at hẹn giờ chạy lệnh', setx: 'setx đổi biến môi trường của người dùng',
  subst: 'subst tạo ổ ảo', net: (a) => (/^use$/i.test(sub(a)) ? 'net use tạo ổ mạng' : null), bcdedit: 'bcdedit đổi cấu hình khởi động',
  netsh: 'netsh đổi cấu hình mạng', wmic: 'wmic gọi WMI (có thể chạy tiến trình)', runas: 'runas chạy tiến trình bằng người khác',
  msiexec: 'msiexec cài phần mềm', winget: 'winget cài phần mềm', choco: 'choco cài phần mềm',
  'new-psdrive': 'New-PSDrive tạo ổ ảo', ndr: 'New-PSDrive tạo ổ ảo', mount: 'mount gắn file system',
  'register-scheduledtask': 'đổi tác vụ hẹn giờ', 'unregister-scheduledtask': 'đổi tác vụ hẹn giờ', 'set-scheduledtask': 'đổi tác vụ hẹn giờ',
  'new-service': 'đổi dịch vụ', 'set-service': 'đổi dịch vụ', 'remove-service': 'đổi dịch vụ',
  'set-executionpolicy': 'đổi chính sách thực thi PowerShell', 'set-mppreference': 'đổi cấu hình Defender', 'add-mppreference': 'đổi cấu hình Defender',
  'new-netfirewallrule': 'đổi tường lửa', 'set-netfirewallrule': 'đổi tường lửa',
  'set-itemproperty': 'Set-ItemProperty (registry)', sp: 'Set-ItemProperty (registry)', 'new-itemproperty': 'New-ItemProperty (registry)',
  'remove-itemproperty': 'Remove-ItemProperty (registry)', rp: 'Remove-ItemProperty (registry)', 'rename-itemproperty': 'Rename-ItemProperty (registry)',
};
/** Đường dẫn registry của PowerShell (`HKCU:\…`, `Registry::…`, `HKEY_…`). */
export const REGISTRY_PATH = /^(['"]?)(hk(cu|lm|cr|u|cc)\b|hkey_|registry::|microsoft\.powershell\.core\\registry::)/i;

function sub(args: readonly string[]): string {
  return (args.find((a) => !a.startsWith('-')) ?? '').replace(/^\//, '');
}

function markValue(args: readonly string[], i: number, attached: string | undefined, plan: ArgPlan): number {
  if (attached !== undefined && attached !== '') {
    plan.write.add(i);
    (plan.rewrite ??= new Map()).set(i, attached);
    return i;
  }
  if (i + 1 < args.length) plan.write.add(i + 1);
  return i + 1;
}

/** Cụm cờ ngắn: chữ trong `short` lấy phần còn lại của cụm (dính) hoặc từ kế làm đích ghi. */
function shortCluster(a: string, spec: FlagSpec): { at: number } | null {
  const short = spec.short ?? '';
  if (!/^-[A-Za-z]/.test(a) || a.startsWith('--')) return null;
  for (let k = 1; k < a.length; k++) {
    if (short.includes(a[k] ?? '')) return { at: k };
    if (!/[A-Za-z0-9]/.test(a[k] ?? '')) return null;
  }
  return null;
}

/** Đánh dấu đích ghi theo cờ (bảng theo lệnh + cờ chung). */
function flagWrites(name: string, args: readonly string[], plan: ArgPlan): void {
  const spec = WRITE_FLAGS[name] ?? {};
  for (let i = 0; i < args.length; i++) {
    const a = args[i] ?? '';
    const lower = a.toLowerCase();
    const sc = spec.short ? shortCluster(a, spec) : null;
    const eq = /^(--?[\w-]+)[=:](.*)$/s.exec(a);
    const key = (eq?.[1] ?? a).toLowerCase();
    const g = GENERIC_OUT.exec(a);
    if (sc) i = markValue(args, i, a.slice(sc.at + 1), plan);
    else if (spec.long?.includes(key)) i = markValue(args, i, eq?.[2] ?? '', plan);
    else if (key.length >= 4 && spec.ps?.some((p) => p.startsWith(key))) i = markValue(args, i, eq?.[2] ?? '', plan);
    else if (g && !lower.startsWith('---')) i = markValue(args, i, g.groups?.['v'] ?? '', plan);
  }
}

function psDest(name: string, args: readonly string[], plan: ArgPlan): void {
  const spec = PS_DEST[name];
  if (!spec) return;
  const named = args.some((a) => spec.src.includes(a.toLowerCase()));
  let pos = 0;
  for (let i = 0; i < args.length; i++) {
    const a = args[i] ?? '';
    if (spec.src.includes(a.toLowerCase())) {
      i++;
      continue;
    }
    if (a.startsWith('-') || plan.write.has(i)) continue;
    if (!named && pos++ < spec.srcPos) continue;
    plan.write.add(i);
  }
}

const GIT_CONFIG_WRITE = new Set(['--unset', '--unset-all', '--add', '--replace-all', '--rename-section', '--remove-section', '-e', '--edit']);
const GIT_CONFIG_SUB = new Set(['set', 'unset', 'rename-section', 'remove-section', 'edit']);
const GIT_CONFIG_VALUE = new Set(['--file', '-f', '--blob', '--type', '--default', '--comment', '--value', '--url']);

/** `git config`: có ghi (đặt / xoá / sửa, hoặc khoá + giá trị) → `--global` ghi `~/.gitconfig`, `--file X` ghi X. */
function gitConfig(args: readonly string[], at: number, plan: ArgPlan): void {
  const rest = args.slice(at + 1);
  const pos = rest.filter((a, i) => !a.startsWith('-') && !GIT_CONFIG_VALUE.has(rest[i - 1] ?? ''));
  const writes = rest.some((a) => GIT_CONFIG_WRITE.has(a)) || GIT_CONFIG_SUB.has(pos[0] ?? '') || (pos.length >= 2 && pos[0] !== 'get');
  if (!writes) return;
  if (rest.includes('--system')) plan.opaque = 'git config --system ghi cấu hình toàn máy';
  if (rest.includes('--global')) (plan.extraWrites ??= []).push('~/.gitconfig');
  for (let i = at + 1; i < args.length; i++) {
    const a = args[i] ?? '';
    if (a === '--file' || a === '-f') plan.write.add(i + 1);
    else if (a.startsWith('--file=')) {
      plan.write.add(i);
      (plan.rewrite ??= new Map()).set(i, a.slice('--file='.length));
    }
  }
}

/** `git worktree add|move|remove`: đường dẫn là đích ghi (trừ giá trị của `-b` / `-B` / `--reason`). */
function gitWorktree(args: readonly string[], at: number, plan: ArgPlan): void {
  const op = args.slice(at + 1).find((a) => !a.startsWith('-'));
  if (!op || !/^(add|move|remove)$/.test(op)) return;
  const from = args.indexOf(op, at + 1);
  for (let i = from + 1; i < args.length; i++) {
    const a = args[i] ?? '';
    if (/^(-b|-B|--reason)$/.test(a)) i++;
    else if (!a.startsWith('-')) plan.write.add(i);
  }
}

/** Lệnh con của git ghi ngoài cây làm việc. */
export function gitWrites(args: readonly string[], sub: number, plan: ArgPlan): void {
  if (args[sub] === 'config') gitConfig(args, sub, plan);
  else if (args[sub] === 'worktree') gitWorktree(args, sub, plan);
}

const PKG = new Set(['npm', 'pnpm', 'yarn', 'bun', 'cnpm']);
const PKG_MUTATE = /^(install|i|add|remove|rm|uninstall|un|r|update|up|upgrade|link|ln|unlink|isntall)$/;
const PIP = new Set(['pip', 'pip3', 'pipx', 'uv']);
const HOME_INSTALL: Record<string, RegExp> = {
  pipx: /^(install|inject|upgrade|upgrade-all|uninstall|reinstall|ensurepath)$/, cargo: /^(install|uninstall)$/, go: /^install$/,
  gem: /^(install|uninstall|update)$/, deno: /^(install|uninstall)$/, scoop: /^(install|uninstall|update)$/,
  'install-module': /^$/, 'install-script': /^$/, 'install-package': /^$/, 'update-module': /^$/, 'uninstall-module': /^$/,
};

/** Lệnh ghi vào thư mục hiện tại khi không có cờ đích (`wget URL`, `curl -O URL`, `unzip a.zip`). */
function cwdWrites(name: string, args: readonly string[], plan: ArgPlan): void {
  const dest = (re: RegExp): boolean => args.some((a) => re.test(a));
  const extra = (plan.extraWrites ??= []);
  if (name === 'wget' && !dest(/^(-[A-Za-z]*O|--output-document)/)) extra.push('.');
  if (name === 'curl' && dest(/^(-[A-Za-z]*[OJ][A-Za-z]*$|--remote-name(-all)?$|--remote-header-name$)/)) extra.push('.');
  if (name === 'unzip' && !dest(/^-[A-Za-z]*d/)) extra.push('.');
}

/** npm / pnpm / yarn / bun: `config set…` ghi `~/.npmrc`; cài / gỡ toàn cục ghi home. */
function pkgWrites(name: string, args: readonly string[], plan: ArgPlan): void {
  const pos = args.filter((a) => !a.startsWith('-'));
  const [s0, s1] = pos;
  const extra = (plan.extraWrites ??= []);
  if ((s0 === 'config' && /^(set|delete|rm|edit|fix)$/.test(s1 ?? '')) || (name === 'npm' && s0 === 'set')) {
    const project = args.some((a, i) => /^--location=project$/.test(a) || ((a === '--location' || a === '-L') && args[i + 1] === 'project'));
    extra.push(project ? '.npmrc' : '~/.npmrc');
  }
  const global = args.some((a) => a === '-g' || a === '--global' || a === '--location=global') || (name === 'yarn' && s0 === 'global');
  const verb = name === 'yarn' && s0 === 'global' ? s1 : s0;
  if ((global && PKG_MUTATE.test(verb ?? '')) || (name === 'npm' && /^(link|ln)$/.test(s0 ?? '') && pos.length === 1)) extra.push('~');
}

/** Ghi qua lệnh con / cờ của trình cài đặt và editor (`pip --user`, `code --install-extension`, `gh config set`…). */
function installWrites(name: string, args: readonly string[], plan: ArgPlan): void {
  const extra = (plan.extraWrites ??= []);
  const s0 = args.find((a) => !a.startsWith('-')) ?? '';
  if (PKG.has(name)) pkgWrites(name, args, plan);
  if (PIP.has(name) && args.includes('--user')) extra.push('~');
  if (name === 'dotnet' && s0 === 'tool' && args.some((a) => a === '-g' || a === '--global')) extra.push('~');
  if (HOME_INSTALL[name]?.test(name.includes('-') ? '' : s0)) extra.push('~');
  if (/^(code|code-insiders|cursor|codium|windsurf)$/.test(name)) {
    if (args.some((a) => /^--(un)?install-extension(=|$)/.test(a))) extra.push('~/.vscode');
    for (const [i, a] of args.entries()) if (a === '--user-data-dir' || a === '--extensions-dir') plan.write.add(i + 1);
  }
  if (name === 'gh') {
    const [g0, g1] = args.filter((a) => !a.startsWith('-'));
    if (g0 === 'auth') plan.opaque = 'gh auth đọc / đổi thông tin đăng nhập GitHub';
    else if ((g0 === 'config' && /^(set|clear-cache)$/.test(g1 ?? '')) || (/^(extension|ext|alias)$/.test(g0 ?? '') && !/^(list|ls|browse|search)$/.test(g1 ?? '')))
      extra.push('~/.config/gh');
  }
}

/** `chmod` / `chown` / `chgrp` (bỏ toán hạng đầu), `attrib`, `icacls`, `takeown /f`: đổi thuộc tính / quyền = ghi. */
function permWrites(name: string, args: readonly string[], plan: ArgPlan): void {
  const pos = [...args.keys()].filter((i) => !(args[i] ?? '').startsWith('-'));
  const targets =
    /^(chmod|chown|chgrp)$/.test(name) ? pos.slice(1)
    : name === 'attrib' ? [...args.keys()].filter((i) => !/^[+/-]/.test(args[i] ?? ''))
    : name === 'icacls' ? pos.slice(0, 1)
    : name === 'takeown' ? [...args.keys()].filter((i) => /^\/f$/i.test(args[i - 1] ?? ''))
    : [];
  for (const i of targets) plan.write.add(i);
}

/** Bổ sung đích ghi / chỗ không phân tích được cho `plan` (gọi sau bảng của `commands.ts`). */
export function extraPlan(name: string, args: readonly string[], plan: ArgPlan): void {
  const m = MACHINE[name];
  const why = typeof m === 'function' ? m(args) : m;
  if (why) return void (plan.opaque = why);
  if (/^(new|set|remove|rename|copy|move|clear)-item$|^(ni|si|ri|rni|cpi|mi|clc)$/.test(name) && args.some((a) => REGISTRY_PATH.test(a))) {
    return void (plan.opaque = 'lệnh item trên registry');
  }
  if ((name === 'python' || name === 'python3' || name === 'py') && args[0] === '-m' && /^pip3?$/.test(args[1] ?? '')) {
    const inner: ArgPlan = { write: new Set(), skip: new Set(), read: new Set(), hasPath: true };
    extraPlan('pip', args.slice(2), inner);
    for (const i of inner.write) plan.write.add(i + 2);
    for (const [i, v] of inner.rewrite ?? []) (plan.rewrite ??= new Map()).set(i + 2, v);
    if (inner.extraWrites?.length) (plan.extraWrites ??= []).push(...inner.extraWrites);
    return;
  }
  flagWrites(name, args, plan);
  psDest(name, args, plan);
  installWrites(name, args, plan);
  permWrites(name, args, plan);
  cwdWrites(name, args, plan);
}
