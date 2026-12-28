// Cổng "thư mục rác tên ổ đĩa" (T-16-45, nối tiếp T-06-58): test dùng đường dẫn kiểu `C:\aidev` mà ghi file thật thì để lại rác.
// - Linux / macOS: `C:\aidev` là một tên thư mục bình thường nên rác nằm ngay trong cây repo. `.gitignore` có `C:*/` nên
//   `git status` không báo; lỡ commit thì checkout trên Windows lỗi (#656). Script duyệt cây thư mục, không hỏi git.
// - Windows: tên có `:` không tạo được, rác rơi vào gốc ổ đĩa thật. Script so gốc các ổ đĩa trước và sau khi chạy test.
// Dùng: `pnpm stray` (chỉ cây repo) · `--save-roots <file>` (trước test) · `--roots <file>` (sau test, thêm phần so gốc ổ đĩa).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { argValue } from './lib/files.ts';

/** Không duyệt vào: thư viện và kho git, vừa lớn vừa không phải nơi test ghi. */
const SKIPPED = new Set(['node_modules', '.git']);
const DRIVE_NAME = /^[A-Za-z]:/;

/** Mục có tên bắt đầu bằng ổ đĩa (`C:\aidev`, `D:`…) trong cây `root`, đường dẫn tương đối. */
export function driveNamedEntries(root: string, dir = ''): string[] {
  return fs.readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap((e) => {
    const rel = dir ? `${dir}/${e.name}` : e.name;
    if (DRIVE_NAME.test(e.name)) return [rel];
    return e.isDirectory() && !SKIPPED.has(e.name) ? driveNamedEntries(root, rel) : [];
  });
}

/** Mọi mục ở gốc các ổ đĩa của máy, ví dụ `C:\Users`; rỗng trên hệ không có ổ đĩa. */
export function driveRootEntries(platform: NodeJS.Platform = process.platform): string[] {
  if (platform !== 'win32') return [];
  const drives = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'].map((c) => `${c}:\\`).filter((d) => fs.existsSync(d));
  return drives.flatMap((d) => fs.readdirSync(d).map((name) => d + name));
}

export function addedEntries(before: readonly string[], after: readonly string[]): string[] {
  const known = new Set(before);
  return after.filter((e) => !known.has(e));
}

function main(argv: string[]): void {
  const saveTo = argValue(argv, '--save-roots');
  if (saveTo) {
    const roots = driveRootEntries();
    fs.writeFileSync(saveTo, JSON.stringify(roots));
    console.log(`stray-dirs: đã ghi ${roots.length} mục ở gốc ổ đĩa`);
    return;
  }
  const savedAt = argValue(argv, '--roots');
  const stray = [
    ...driveNamedEntries(process.cwd()),
    ...(savedAt ? addedEntries(JSON.parse(fs.readFileSync(savedAt, 'utf8')) as string[], driveRootEntries()) : []),
  ];
  for (const s of stray) console.error(`✘ ${s}`);
  if (stray.length) {
    console.error('✘ stray-dirs: có thư mục hoặc file rác tên ổ đĩa. Test ghi file thật phải dùng thư mục tạm (mkdtemp), không dùng đường dẫn cố định.');
    process.exit(1);
  }
  console.log('✔ stray-dirs: không có thư mục rác tên ổ đĩa');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main(process.argv.slice(2));
