// Địa chỉ remote app lưu và hiện chỉ gồm máy và đường dẫn, không bao giờ mang thông tin đăng nhập (INV-12). git đọc địa chỉ thật từ cấu hình của repo.
import { keepsProfile } from '@aidev/contracts';
import type { OriginRecord } from './repo-port.ts';

const SCHEME = /^((?:[a-z][\w+.-]*::)?([a-z][a-z0-9+.-]*):\/\/)(.*)$/is;
/**
 * Địa chỉ viết đúng, đã bỏ phần đăng nhập đứng trước `/` đầu tiên: máy và đường dẫn (nhóm 1). `@` sau tên máy chỉ được có ở thư mục riêng
 * (`/~an@example.com/`) và ở tham số `?tên=`; chỗ khác là mật khẩu có `/`, `?` hay `#` chưa mã hoá, vì các ký tự đó đã kết thúc tên máy.
 */
const PLAIN = /^([^\s:@/?#]+(?::\d+)?(?:\/(?:~[^/?#]*|[^@/?#]*))*)(?:[?#](?:[^@]*$|[\w.%-]+=)|$)/i;
/** `tên@máy:đường/dẫn` của git, đăng nhập lấy tới `@` cuối trước máy. Đường dẫn trên máy không phải dạng này: Windows không cho `:` trong tên. */
const SCP = /^(?![\\/.~]).*@((?:[^@/\\:[\]]+|\[[\da-f:.]+\]):[^?]*)/is;

const afterLastAt = (s: string): string => s.slice(s.lastIndexOf('@') + 1).replace(/[?#].*$/s, '');

/** Bỏ tên, mật khẩu và phần sau `?`. Không rõ mật khẩu hết ở đâu thì chỉ giữ phần sau dấu `@` cuối. Đường dẫn trên máy giữ nguyên. */
export function redactRemote(url: string | null): string | null {
  if (url === null) return null;
  const [, head = '', scheme = '', rest = ''] = SCHEME.exec(url) ?? [];
  if (scheme.toLowerCase() === 'file') return `${head}${rest.replace(/^[^@/]*@/, '')}`;
  if (head !== '') {
    // Trước `/` đầu tiên không có đường dẫn, nên mọi thứ tới `@` cuối ở đó là đăng nhập, kể cả khi có `?tên=`.
    const place = rest.replace(/^[^/]*@/, '');
    return `${head}${PLAIN.exec(place)?.[1] ?? afterLastAt(place)}`;
  }
  const scp = SCP.exec(url)?.[1];
  return scp === undefined ? url : `git@${scp}`;
}

/** Nơi lấy về và nơi đẩy lên đã ghi nhận của `origin` (F10 R5), đưa về dạng gọn như `remote`, trừ tên profile của CodeCommit. Dữ liệu sai dạng (sửa tay) → null, coi như chưa ghi nhận. */
export function redactOrigin(v: unknown): OriginRecord | null {
  const o = (typeof v === 'object' && v !== null ? v : {}) as { fetch?: unknown; push?: unknown };
  const list = (a: unknown): string[] | null =>
    Array.isArray(a) && a.length > 0 && a.every((x) => typeof x === 'string') ? [...new Set(a.map((x: string) => (keepsProfile(x) ? x : (redactRemote(x) ?? x))))] : null;
  const [fetch, push] = [list(o.fetch), list(o.push)];
  return fetch && push ? { fetch, push } : null;
}
