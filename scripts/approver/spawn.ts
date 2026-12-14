// Gọi lệnh Approver (vd. `codex`) đúng trên Windows. `npm install -g` trên Windows chỉ tạo shim `codex.cmd` / `codex.ps1`;
// execFileSync không qua shell không tìm thấy tệp .cmd (ENOENT) và Node ≥ 18.20 / 20.12 từ chối chạy .cmd trực tiếp
// (CVE-2024-27980). Vì vậy trên win32 lệnh tên trần được chạy qua `cmd.exe /d /s /c "…"`, mỗi đối số được bọc
// ngoặc kép; đối số có ký tự cmd vẫn diễn giải bên trong ngoặc kép (`"` `%` `!` xuống dòng) bị từ chối.

export interface SpawnSpec {
  file: string;
  args: string[];
  windowsVerbatimArguments?: boolean;
}

const SAFE_ARG = /^[\w./\\:=@+-]+$/;
const CMD_UNSAFE = /["%!\r\n]/;

function quoteForCmd(arg: string): string {
  if (CMD_UNSAFE.test(arg)) throw new Error(`đối số không chạy an toàn qua cmd.exe: ${JSON.stringify(arg)}`);
  return SAFE_ARG.test(arg) ? arg : `"${arg}"`;
}

/** Cách gọi `command` (lệnh + đối số) trên `platform`. Lệnh có đường dẫn hoặc đuôi .exe/.com được gọi trực tiếp. */
export function spawnSpec(
  command: readonly string[],
  platform: NodeJS.Platform = process.platform,
  comspec: string = process.env.ComSpec ?? 'cmd.exe',
): SpawnSpec {
  const [file, ...args] = command;
  if (!file) throw new Error('approver.command rỗng');
  const direct = /[\\/]/.test(file) || /\.(exe|com)$/i.test(file);
  if (platform !== 'win32' || direct) return { file, args };
  const line = [file, ...args].map(quoteForCmd).join(' ');
  return { file: comspec, args: ['/d', '/s', '/c', `"${line}"`], windowsVerbatimArguments: true };
}
