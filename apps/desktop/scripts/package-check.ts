// Kiểm nội dung gói (dùng chung cho smoke bản phát hành và E2E): thư mục `workflows/` ở gốc repo được đóng vào
// `<resources>/workflows/` (electron-builder `extraResources`). Engine-host đọc `<resourcesPath>/workflows/*.yaml`
// ở bản đóng gói, đọc từ gốc repo khi dev; `prompt_file` của workflow built-in nằm trong `prompts/*.md` (F05 R6).
// Vendor Codex (T-06-31, ADR-001) nằm đủ trong app.asar.unpacked, đã bỏ `codex-resources/voice`.
// Prebuild koffi win32-x64 (T-16-37, ADR-006) nằm trong app.asar.unpacked: thiếu → engine không có Job Object.
import fs from 'node:fs';
import path from 'node:path';
import { RIPGREP_EXE_REL, RIPGREP_LICENSE, RUNTIME_LICENSES } from '../build/licenses.ts';
import { NATIVE_MODULES_REL, PACKAGE_PLATFORM } from '../build/native.ts';
import { CODEX_EXCLUDE, CODEX_VENDOR_REL, listVendorFiles } from '../build/vendor.ts';

/** File workflow engine đọc. */
export const WORKFLOW_FILE = /\.ya?ml$/i;
/** File prompt (`prompt_file`) của workflow built-in: `prompts/` (đuôi `.md`), đường dẫn tương đối, dấu `/`. */
export const PROMPT_FILE = /^prompts\/.+\.md$/i;

export interface WorkflowCheck {
  ok: boolean;
  /** File `*.yaml` và `prompts/` (đuôi `.md`) của repo có trong gói (tên tương đối, `/`). */
  packaged: string[];
  /** Có ở repo nhưng thiếu / khác nội dung trong gói. */
  problems: string[];
}

function packagedFiles(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  return (fs.readdirSync(dir, { recursive: true }) as string[])
    .map((f) => f.split(path.sep).join('/'))
    .filter((f) => (WORKFLOW_FILE.test(f) || PROMPT_FILE.test(f)) && fs.statSync(path.join(dir, f)).isFile())
    .sort();
}

/**
 * So `<repo>/workflows` với `<resourcesDir>/workflows`: thư mục phải có, mọi `*.yaml` và `prompts/` (đuôi `.md`) của repo có
 * mặt và giống byte.
 */
export function checkPackagedWorkflows(repoWorkflows: string, resourcesDir: string): WorkflowCheck {
  const target = path.join(resourcesDir, 'workflows');
  if (!fs.existsSync(target) || !fs.statSync(target).isDirectory()) {
    return { ok: false, packaged: [], problems: [`thiếu thư mục ${target}`] };
  }
  const problems: string[] = [];
  const packaged: string[] = [];
  for (const rel of packagedFiles(repoWorkflows)) {
    const inPkg = path.join(target, ...rel.split('/'));
    if (!fs.existsSync(inPkg)) problems.push(`thiếu ${rel}`);
    else if (!fs.readFileSync(inPkg).equals(fs.readFileSync(path.join(repoWorkflows, ...rel.split('/'))))) problems.push(`khác nội dung: ${rel}`);
    else packaged.push(rel);
  }
  return { ok: problems.length === 0, packaged, problems };
}

export interface VendorCheck {
  ok: boolean;
  /** File vendor Codex có trong gói (tương đối `<triple>`, `/`). */
  packaged: string[];
  /** Thiếu / khác kích thước so với nguồn, hoặc có mục đáng lẽ bị bỏ (`CODEX_EXCLUDE`). */
  problems: string[];
}

/**
 * T-06-31 (ADR-001): `<resources>/app.asar.unpacked/out/vendor/codex/<triple>` có đủ mọi file của `vendor/<triple>` nguồn
 * (cùng kích thước, so byte thì quá chậm với ~430 MB) trừ `CODEX_EXCLUDE`, có `bin/codex.exe` + `codex-path/`, và không có
 * mục bị bỏ (voice).
 */
export function checkPackagedCodex(srcVendorDir: string, resourcesDir: string): VendorCheck {
  const target = path.join(resourcesDir, 'app.asar.unpacked', CODEX_VENDOR_REL);
  if (!fs.existsSync(target)) return { ok: false, packaged: [], problems: [`thiếu thư mục ${target}`] };
  const problems: string[] = [];
  const packaged: string[] = [];
  for (const rel of listVendorFiles(srcVendorDir, CODEX_EXCLUDE)) {
    const inPkg = path.join(target, ...rel.split('/'));
    if (!fs.existsSync(inPkg)) problems.push(`thiếu ${rel}`);
    else if (fs.statSync(inPkg).size !== fs.statSync(path.join(srcVendorDir, ...rel.split('/'))).size) problems.push(`khác kích thước: ${rel}`);
    else packaged.push(rel);
  }
  for (const must of ['bin/codex.exe', 'codex-path/']) {
    if (!packaged.some((f) => f === must || f.startsWith(must))) problems.push(`thiếu ${must}`);
  }
  for (const e of CODEX_EXCLUDE) if (fs.existsSync(path.join(target, ...e.split('/')))) problems.push(`không được đóng gói: ${e}`);
  return { ok: problems.length === 0, packaged, problems };
}

/**
 * T-16-37 (ADR-006): `<resources>/app.asar.unpacked/out/node_modules/@koromix/koffi-win32-x64` có `koffi.node`. Thiếu thì
 * engine rơi về `taskkill` và Thoát ngay để sót cây tiến trình check (AC-16-14). Trả danh sách lỗi (rỗng = ok).
 */
export function checkPackagedKoffi(resourcesDir: string): string[] {
  const dir = path.join(resourcesDir, 'app.asar.unpacked', NATIVE_MODULES_REL, '@koromix', `koffi-${PACKAGE_PLATFORM}`);
  if (!fs.existsSync(dir)) return [`thiếu thư mục ${dir}`];
  const found = (fs.readdirSync(dir, { recursive: true }) as string[]).some((f) => path.basename(f) === 'koffi.node');
  return found ? [] : [`thiếu koffi.node trong ${dir}`];
}

/**
 * T-16-59: `<resources>/licenses` có đủ và đúng giấy phép mà lần build ghi ở `stagedDir` (`out/licenses`), cộng Electron và Chromium;
 * có `rg.exe` thì phải có giấy phép của ripgrep.
 * Trả danh sách lỗi (rỗng = ok).
 */
export function checkPackagedLicenses(stagedDir: string, resourcesDir: string): string[] {
  const staged = fs.existsSync(stagedDir) ? fs.readdirSync(stagedDir) : [];
  if (staged.length === 0) return [`không có giấy phép nào ở ${stagedDir}`];
  const target = (f: string): string => path.join(resourcesDir, 'licenses', f);
  const ripgrep = fs.existsSync(path.join(resourcesDir, 'app.asar.unpacked', RIPGREP_EXE_REL)) ? [RIPGREP_LICENSE] : [];
  const problems = [...Object.values(RUNTIME_LICENSES), ...ripgrep].filter((f) => !fs.existsSync(target(f)) || fs.statSync(target(f)).size === 0).map((f) => `thiếu ${f}`);
  for (const f of staged) {
    if (!fs.existsSync(target(f))) problems.push(`thiếu ${f}`);
    else if (!fs.readFileSync(target(f)).equals(fs.readFileSync(path.join(stagedDir, f)))) problems.push(`khác nội dung: ${f}`);
  }
  return [...new Set(problems)];
}
