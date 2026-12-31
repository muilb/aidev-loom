// Giấy phép của thư viện đi kèm bản cài (T-16-59): dùng chung cho app (`apps/desktop/build`) và trạm (`apps/station/build`).
import fs from 'node:fs';
import path from 'node:path';

/** Thư viện có file giấy phép ở `dir`; `name` khi giấy phép này là của một gói khác không kèm file. */
export interface LicenseSource {
  dir: string;
  name?: string;
}

const LICENSE_FILE = /^(licen[sc]es?|copying|notice)(\.(txt|md))?$/i;
/** Lần `node_modules/` cuối: pnpm để gói ở `node_modules/.pnpm/<id>/node_modules/<gói>`. */
const PACKAGE_DIR = /^\0?(.*node_modules\/(?:@[^/]+\/)?[^/?]+)/;

/** Thư mục các thư viện có trong danh sách file mà bundler đã đọc (esbuild: tương đối `base`; Vite: tuyệt đối). */
export function bundledPackages(inputs: Iterable<string>, base: string): LicenseSource[] {
  const dirs = new Set<string>();
  for (const file of inputs) {
    const dir = PACKAGE_DIR.exec(file.replaceAll('\\', '/'))?.[1];
    if (dir) dirs.add(path.resolve(base, dir));
  }
  return [...dirs].sort().map((dir) => ({ dir }));
}

/** `@a/b` → `a-b.txt`. */
export const licenseFileName = (name: string): string => `${name.replace(/^@/, '').replaceAll('/', '-')}.txt`;

interface Package {
  name: string;
  version?: string;
  license?: string;
  author?: unknown;
}

function readPackage({ dir, name }: LicenseSource): { pkg: Package; file: string; text: string } {
  const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')) as Package;
  const files = fs.readdirSync(dir).filter((f) => LICENSE_FILE.test(f)).sort();
  return { pkg, file: licenseFileName(name ?? pkg.name), text: files.map((f) => fs.readFileSync(path.join(dir, f), 'utf8').trim()).filter(Boolean).join('\n\n') };
}

/**
 * Ghi giấy phép của từng thư viện vào `outDir`, mỗi thư viện một file; hai phiên bản của một thư viện nằm chung file. Có thư viện
 * thiếu file giấy phép → ném lỗi nêu đủ tên, để bản build dừng. `siblings`: thư viện không kèm file → thư viện trong `sources` có
 * file dùng thay, chỉ nhận khi cùng tác giả và cùng loại giấy phép. Trả tên file đã ghi.
 */
export function copyLicenses(sources: readonly LicenseSource[], outDir: string, siblings: Readonly<Record<string, string>> = {}): string[] {
  const packages = sources.map(readPackage);
  const texts = new Map<string, Set<string>>();
  const missing: string[] = [];
  for (const { pkg, file, text: own } of packages) {
    const same = (o: Package): boolean => o.name === siblings[pkg.name] && o.license === pkg.license && JSON.stringify(o.author) === JSON.stringify(pkg.author);
    const text = own || packages.find((o) => same(o.pkg))?.text;
    if (text) texts.set(file, (texts.get(file) ?? new Set()).add(text));
    else missing.push(`${pkg.name} ${pkg.version ?? ''}`.trim());
  }
  if (missing.length > 0) throw new Error(`thư viện không có file giấy phép: ${missing.join(', ')}`);
  fs.mkdirSync(outDir, { recursive: true });
  for (const [file, parts] of texts) fs.writeFileSync(path.join(outDir, file), `${[...parts].join(`\n\n${'-'.repeat(72)}\n\n`)}\n`);
  return [...texts.keys()].sort();
}
