// Cổng "thư mục rác tên ổ đĩa" (T-16-45, nối tiếp T-06-58): test dùng đường dẫn kiểu `C:\aidev` mà ghi file thật thì để lại rác.
// - Linux / macOS: `C:\aidev` là một tên thư mục bình thường nên rác nằm ngay trong cây repo. `.gitignore` có `C:*/` nên
//   `git status` không báo; lỡ commit thì checkout trên Windows lỗi (#656). Script duyệt cây thư mục, không hỏi git.
// - Windows: tên có `:` không tạo được, rác rơi vào gốc ổ đĩa thật. Script so gốc các ổ đĩa trước và sau khi chạy test.
// - Thư mục tạm của lượt test (T-16-64, `test-temp.ts`) phải mất hết sau khi test xong.
// Dùng: `pnpm stray` (chỉ cây repo) · `--save-roots <file>` (trước test) · `--roots <file>` (sau test, thêm gốc ổ đĩa và thư mục tạm).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { argValue } from './lib/files.ts';
import { deadTestTemps, removeTestTemp, TEST_TEMP_MARK } from './test-temp.ts';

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

/**
 * Thư mục tạm của test còn sót sau khi thử xoá lại một lần (tiến trình con có thể tắt chậm hơn lượt test): mỗi mục trong đó là một
 * thư mục mà tiến trình do test mở còn giữ. Bỏ qua lượt test đang chạy.
 */
export function leftTestTemps(tmp: string, remove: (dir: string) => boolean = removeTestTemp): string[] {
  return deadTestTemps(tmp).filter((dir) => !remove(dir)).flatMap((root) => {
    const inside = fs.readdirSync(root).filter((e) => e !== TEST_TEMP_MARK);
    return inside.length === 0 ? [root] : inside.map((e) => path.join(root, e));
  });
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
  const left = savedAt ? leftTestTemps(os.tmpdir()) : [];
  for (const s of [...stray, ...left]) console.error(`✘ ${s}`);
  if (left.length) console.error(`✘ stray-dirs: test xong còn ${left.length} mục trong thư mục tạm. Test phải đóng engine, trạm và tiến trình đã mở.`);
  if (stray.length) {
    console.error('✘ stray-dirs: có thư mục hoặc file rác tên ổ đĩa. Test ghi file thật phải dùng thư mục tạm (mkdtemp), không dùng đường dẫn cố định.');
  }
  if (stray.length + left.length) process.exit(1);
  console.log('✔ stray-dirs: không có thư mục rác tên ổ đĩa');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main(process.argv.slice(2));
