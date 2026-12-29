// Gói nhiều mục file của ảnh chụp cấu hình git vào vài mục (F10 R2b, T-10-18): ảnh chụp của một lượt mang theo config của
// mọi gitdir khác trong repo, có thể hàng trăm file, còn contracts chỉ cho 256 mục mỗi ảnh chụp. Mỗi mục gói chứa nhiều
// khoá, mỗi khoá là một mục file dạng JSON cắt khúc; không phải file cấu hình thật nên phần so / khôi phục bỏ qua nó.
import { GitConfigFileSnapshotSchema, type GitConfigFileSnapshot, type GitConfigSnapshot } from '@aidev/contracts';
import { LIMITS } from './config-result.ts';

const PREFIX = 'packed:';
/** Khoá đánh dấu ảnh chụp đã được dùng để ghi lại config một lần (`markApplied`). */
const APPLIED = `${PREFIX}applied`;
/** Trần tổng độ dài, để cột JSON của session không phình vô hạn. */
const MAX_CHARS = 1024 * 1024;

export const isPacked = (f: GitConfigFileSnapshot): boolean => Object.keys(f.entries).some((k) => k.startsWith(PREFIX));

/**
 * `files` thành các mục gói (`path` là `at`), tối đa `slots` mục. Không vừa → null: bên gọi so bằng `files` trong bộ nhớ.
 */
export function packFiles(files: readonly GitConfigFileSnapshot[], at: string, slots: number): GitConfigFileSnapshot[] | null {
  const packed: GitConfigFileSnapshot[] = [];
  let total = 0;
  for (const [i, f] of files.entries()) {
    const text = JSON.stringify(f);
    total += text.length;
    const chunks = Array.from({ length: Math.ceil(text.length / LIMITS.value) }, (_, k) => text.slice(k * LIMITS.value, (k + 1) * LIMITS.value));
    if (total > MAX_CHARS || chunks.length > LIMITS.values) return null;
    if (i % LIMITS.keys === 0) packed.push({ path: at, scope: 'repo', exists: false, entries: {} });
    if (packed.length > slots) return null;
    (packed.at(-1) as GitConfigFileSnapshot).entries[`${PREFIX}${i}`] = chunks;
  }
  return packed;
}

/** Các mục file đã gói trong `files` (mục không gói thì bỏ qua). */
export function unpackFiles(files: readonly GitConfigFileSnapshot[]): GitConfigFileSnapshot[] {
  return files.filter(isPacked).flatMap((f) => Object.entries(f.entries).filter(([k]) => k !== APPLIED).map(([, chunks]) => GitConfigFileSnapshotSchema.parse(JSON.parse(chunks.join('')))));
}

export const isApplied = (snap: GitConfigSnapshot): boolean => snap.files.some((f) => APPLIED in f.entries);

/**
 * Ảnh chụp kèm dấu "đã ghi lại config theo nó một lần": từ đó chỉ được dùng để đọc và báo. Lưu ngay trong ảnh chụp vì phải
 * sống qua nhiều lần mở engine, như chính ảnh chụp. Đã đủ số mục thì dấu thay mục cuối.
 */
export function markApplied(snap: GitConfigSnapshot): GitConfigSnapshot {
  if (isApplied(snap)) return snap;
  const mark: GitConfigFileSnapshot = { path: snap.worktree, scope: 'repo', exists: false, entries: { [APPLIED]: ['1'] } };
  return { ...snap, files: [...snap.files.slice(0, LIMITS.files - 1), mark] };
}
