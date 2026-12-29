// So địa chỉ repo khi ghép project (F17 R3): https, ssh, có hay không `.git` là một repo. Trùng với `repoKey` ở `service-board`; đưa
// vào `contracts` để dùng chung khi mở lại phần khai báo.
const URL_RE = /^(?:https?|ssh):\/\/(?:[^/?#]*@)?([^/?#@]+)\/([^?#]+)/i;
/** `máy:đường/dẫn` của git; một chữ cái trước dấu hai chấm là ổ đĩa Windows. */
const SCP_RE = /^(?:[^@/\\:]+@)?([^@/\\:]{2,}):(?!\/\/)([^\\]+)$/;

/** `null` = không phải địa chỉ trên mạng, không so được. */
export function repoKey(remote: string | null): string | null {
  const found = remote === null ? null : (URL_RE.exec(remote) ?? SCP_RE.exec(remote));
  if (!found) return null;
  return `${(found[1] ?? '').replace(/:\d+$/, '')}/${(found[2] ?? '').replace(/^\/+|\/+$/g, '').replace(/\.git$/i, '')}`.toLowerCase();
}

export function compareRepo(local: string | null, station: string | null): 'same' | 'different' | 'unknown' {
  const [a, b] = [repoKey(local), repoKey(station)];
  if (a === null || b === null) return 'unknown';
  return a === b ? 'same' : 'different';
}
