// Đọc khoá nguy hiểm của file cấu hình git, bằng chính git (`git config --file … --list`, không theo include, không chạy
// chương trình nào), và dạng lưu của chúng trong ảnh chụp. Kết quả chỉ phụ thuộc nội dung file nên nhớ theo băm nội dung:
// mỗi lượt agent phải so config của mọi gitdir trong repo, phần lớn không đổi, và mỗi process git tốn ~10 ms.
import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import { GIT_CONFIG_URL_SECTIONS, isSecretGitConfigKey, type AbortSignalLike, type GitConfigValue } from '@aidev/contracts';
import { saltedHash as hash } from './config-result.ts';
import type { GitClient } from './git.ts';
import { isRiskyConfigKey } from './risky-keys.ts';

/** Khoá nguy hiểm của một file → các giá trị nguyên văn (đúng thứ tự). Khoá `''` = file không đọc được. */
export type RiskyEntries = Record<string, string[]>;

/** Số nội dung nhớ lại (dùng gần nhất), và trần kích thước file được nhớ. */
const CACHE_MAX = 4000;
const CACHE_FILE_BYTES = 256 * 1024;
const cache = new Map<string, RiskyEntries>();

function remember(id: string, entries: RiskyEntries): RiskyEntries {
  cache.delete(id);
  cache.set(id, entries);
  if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value as string);
  return entries;
}

/** Nội dung nhớ được của `file` và khoá nhớ của nó; không phải file thường, quá lớn, không đọc được → null (đọc thẳng bằng git). */
function cacheable(file: string): { id: string; text: string } | null {
  try {
    const st = fs.statSync(file);
    if (!st.isFile() || st.size > CACHE_FILE_BYTES) return null;
    const data = fs.readFileSync(file);
    return { id: createHash('sha256').update(data).digest('hex'), text: data.toString('utf8') };
  } catch {
    return null;
  }
}

/** Đọc từ stdin thì git mặc định đi theo include (khác `--file <đường dẫn>`): tắt hẳn. */
const LIST = ['--no-includes', '--list', '-z'];
/** Bản ghi của `--list -z` → [khoá, giá trị]. */
function records(stdout: string): [string, string][] {
  return stdout.split('\0').filter((rec) => rec !== '').map((rec) => {
    const nl = rec.indexOf('\n');
    return nl < 0 ? [rec, ''] : [rec.slice(0, nl), rec.slice(nl + 1)];
  });
}
function risky(list: readonly [string, string][]): RiskyEntries {
  const out: RiskyEntries = {};
  for (const [key, value] of list) if (isRiskyConfigKey(key)) (out[key] ??= []).push(value);
  return out;
}

const UNREADABLE = '(không đọc được)';

/** File cấu hình git đọc được mà không treo: file thường (kể cả qua link), hay `/dev/null` (cách tắt config toàn cục). */
export function isConfigFile(file: string): boolean {
  try {
    return fs.statSync(file).isFile() || file === os.devNull;
  } catch {
    return false;
  }
}

/** Khoá nguy hiểm của `file`; không có file → null. */
export async function readRisky(git: GitClient, file: string, signal?: AbortSignalLike): Promise<RiskyEntries | null> {
  if (!fs.existsSync(file)) return null;
  if (!isConfigFile(file)) return { '': [UNREADABLE] };
  const known = cacheable(file);
  const hit = known && cache.get(known.id);
  if (known && hit) return remember(known.id, hit);
  // Nhớ được thì git đọc đúng nội dung đã băm (qua stdin), không mở lại file.
  const res = await git.run(os.tmpdir(), ['config', '--file', known ? '-' : file, ...LIST], { signal, okCodes: [0, 1, 3, 128], ...(known ? { stdin: known.text } : {}) });
  if (res.exitCode !== 0) return { '': [UNREADABLE] };
  const entries = risky(records(res.stdout));
  return known ? remember(known.id, entries) : entries;
}

/**
 * Đọc trước nhiều file bằng một process git, để các lần `readRisky` sau lấy từ bộ nhớ. Các nội dung nối lại, sau mỗi file một
 * section ngăn có tên ngẫu nhiên và số thứ tự. Chỉ dùng kết quả khi mỗi dấu ngăn xuất hiện đúng một lần, đúng thứ tự: file
 * cú pháp hỏng, dòng cuối nối tiếp (nuốt dấu ngăn), khoá đứng trước mọi section (rơi vào section ngăn của file trước) đều
 * làm lệch → bỏ cả lô, từng file được đọc riêng như thường.
 */
export async function warmRisky(git: GitClient, files: readonly string[], signal?: AbortSignalLike): Promise<void> {
  const fresh = new Map(files.flatMap((f) => cacheable(f) ?? []).filter((c) => !cache.has(c.id)).map((c) => [c.id, c.text]));
  if (fresh.size < 2) return;
  const mark = `aidev-${randomBytes(16).toString('hex')}-`;
  const ids = [...fresh.keys()];
  const stdin = ids.map((id, i) => `${fresh.get(id) ?? ''}\n[${mark}${i}]\n\tend\n`).join('');
  const res = await git.run(os.tmpdir(), ['config', '--file', '-', ...LIST], { signal, okCodes: [0, 1, 3, 128], stdin });
  if (res.exitCode !== 0 || res.truncated) return;
  const parts: [string, string][][] = [];
  let part: [string, string][] = [];
  for (const rec of records(res.stdout)) {
    if (!rec[0].startsWith(mark)) {
      part.push(rec);
      continue;
    }
    if (rec[0] !== `${mark}${parts.length}.end`) return;
    parts.push(part);
    part = [];
  }
  if (parts.length !== ids.length) return;
  for (const [i, id] of ids.entries()) remember(id, risky(parts[i] ?? []));
}

const URL_SECTIONS = new Set(GIT_CONFIG_URL_SECTIONS);

/** Khoá như lưu trong ảnh chụp: subsection của `http.<url>.*`, `credential.<url>.*`, `url.<base>.*` → `sha256:<hex>`. */
function storedKey(salt: string, key: string): string {
  const first = key.indexOf('.');
  const last = key.lastIndexOf('.');
  if (first < 0 || first === last || !URL_SECTIONS.has(key.slice(0, first))) return key;
  return `${key.slice(0, first)}.sha256:${hash(salt, key.slice(first + 1, last))}${key.slice(last)}`;
}

/** Đổi các khoá đọc được sang dạng lưu: khoá đã che subsection → giá trị (bí mật thì băm), kèm khoá thật để gỡ khi khôi phục. */
export function toStored(salt: string, entries: RiskyEntries): { stored: Record<string, GitConfigValue[]>; realKey: Map<string, string> } {
  const stored: Record<string, GitConfigValue[]> = {};
  const realKey = new Map<string, string>();
  for (const [key, values] of Object.entries(entries)) {
    const k = storedKey(salt, key);
    realKey.set(k, key);
    stored[k] = isSecretGitConfigKey(key) ? values.map((v) => ({ sha256: hash(salt, v) })) : [...values];
  }
  return { stored, realKey };
}
