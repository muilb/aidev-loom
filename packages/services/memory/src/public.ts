// Mặt ngoài của query memory (F15 R55, R57; INV-11, INV-12; T-15-16): che secret trước khi trả về, cursor, mã lỗi chung.
// Unit của nguồn `team` giữ nguyên chữ trong repo (`Packer` mới che lúc chèn), nên mọi chữ ra khỏi query phải đi qua đây.
import { ApiFailure, apiError, type ApiErrorCode, type MemoryScope, type MemoryUnit, redactSecrets, type SourceRef } from '@aidev/contracts';
import { safeLine, safeText } from './text.ts';

export const fail = (code: ApiErrorCode, reason: string, message: string) => new ApiFailure(apiError(code, message, { reason }));

/** `id` do người viết đặt: trông như khoá thì che (như `formatIssue`). Mục đó vẫn hiện trong danh sách nhưng không mở được. */
export const publicId = (id: string): string => redactSecrets(id).slice(0, 200);

function cited(s: SourceRef): SourceRef[] {
  const text = (k: 'session' | 'doc' | 'wiki', max: number) => {
    const v = safeLine(s[k] ?? '', max);
    return v === '' ? {} : { [k]: v };
  };
  const out: SourceRef = { ...(s.pr === undefined ? {} : { pr: s.pr }), ...(s.sha === undefined ? {} : { sha: s.sha }), ...text('session', 200), ...text('doc', 500), ...text('wiki', 200) };
  return Object.keys(out).length === 0 ? [] : [out];
}

/** Unit đúng `MemoryUnitSchema`, mọi chữ đã che secret và bỏ ký tự ẩn. */
export function publicUnit(u: MemoryUnit): MemoryUnit {
  const lines = (items: readonly string[], max: number) => items.map((s) => safeLine(s, max)).filter((s) => s !== '');
  const { source, version, path, sources } = u.provenance;
  const [id, file] = [publicId(u.id), safeLine(path ?? '', 500)];
  return {
    ...u, id, title: safeLine(u.title, 200) || id, summary: safeLine(u.summary, 1000), ...(u.body === undefined ? {} : { body: safeText(u.body) }),
    paths: lines(u.paths, 500), tags: lines(u.tags, 100), links: u.links.map(publicId),
    provenance: { source, version, ...(file === '' ? {} : { path: file }), ...(sources ? { sources: sources.flatMap(cited) } : {}) },
  };
}

/** Thứ tự của mọi danh sách: mục nhóm, cá nhân, wiki, episode; rồi theo `id`. Khoá dùng `id` đã che, vì cursor ra ngoài cùng kết quả. */
const RANK: Readonly<Record<MemoryScope, number>> = { team: 0, personal: 1, wiki: 2, local: 3 };
export const sortKey = (scope: MemoryScope, id: string): string => `${RANK[scope]}${publicId(id)}`;
export const byKey = (a: { key: string }, b: { key: string }): number => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0);

export const encodeCursor = (key: string): string => Buffer.from(key, 'utf8').toString('base64url');
/** Khoá của mục cuối trang trước; '' = từ đầu. */
export function decodeCursor(cursor: string | undefined): string {
  if (cursor === undefined) return '';
  const key = Buffer.from(cursor, 'base64url').toString('utf8');
  if (!/^[0-3]./su.test(key) || encodeCursor(key) !== cursor) throw fail('invalid_input', 'cursor', 'Cursor không hợp lệ');
  return key;
}
