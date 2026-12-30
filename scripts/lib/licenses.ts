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

/**
 * Ghi giấy phép của từng thư viện vào `outDir`, mỗi thư viện một file; hai phiên bản của một thư viện nằm chung file. Có thư viện
 * thiếu file giấy phép → ném lỗi nêu đủ tên, để bản build dừng. Trả tên file đã ghi.
 */
export function copyLicenses(sources: readonly LicenseSource[], outDir: string): string[] {
  const texts = new Map<string, Set<string>>();
  const missing: string[] = [];
  for (const { dir, name: as } of sources) {
    const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')) as { name: string; version?: string };
    const files = fs.readdirSync(dir).filter((f) => LICENSE_FILE.test(f)).sort();
    const text = files.map((f) => fs.readFileSync(path.join(dir, f), 'utf8').trim()).filter(Boolean).join('\n\n');
    if (!text) missing.push(`${pkg.name} ${pkg.version ?? ''}`.trim());
    const file = licenseFileName(as ?? pkg.name);
    texts.set(file, (texts.get(file) ?? new Set()).add(text));
  }
  if (missing.length > 0) throw new Error(`thư viện không có file giấy phép: ${missing.join(', ')}`);
  fs.mkdirSync(outDir, { recursive: true });
  for (const [file, parts] of texts) fs.writeFileSync(path.join(outDir, file), `${[...parts].join(`\n\n${'-'.repeat(72)}\n\n`)}\n`);
  return [...texts.keys()].sort();
}
