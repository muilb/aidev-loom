// Luật so địa chỉ repo khi ghép project (F17 R3, R30): engine gợi ý và giao diện cảnh báo theo cùng một luật.

interface RemoteParts { scheme: 'https' | 'http' | 'ssh' | 'scp'; host: string; path: string }

/** `null` = không phải địa chỉ trên mạng (đường dẫn trên máy, `file://`): không so được và không được gửi đi. */
function parseRemote(remote: string): RemoteParts | null {
  const url = /^(https?|ssh):\/\/(?:[^/?#]*@)?([^/?#@]+)\/([^?#]+)/i.exec(remote);
  if (url) return { scheme: (url[1] ?? '').toLowerCase() as RemoteParts['scheme'], host: url[2] ?? '', path: url[3] ?? '' };
  // `máy:đường/dẫn` của git; một chữ cái trước dấu hai chấm là ổ đĩa Windows.
  const scp = /^(?:[^@/\\:]+@)?([^@/\\:]{2,}):(?!\/\/)([^\\]+)$/.exec(remote);
  return scp ? { scheme: 'scp', host: scp[1] ?? '', path: scp[2] ?? '' } : null;
}

/** Hai địa chỉ của cùng một repo (https, ssh, có hay không `.git`) cho cùng một khoá. */
export function repoKey(remote: string | null): string | null {
  const r = remote === null ? null : parseRemote(remote);
  if (!r) return null;
  return `${r.host.replace(/:\d+$/, '')}/${r.path.replace(/^\/+|\/+$/g, '').replace(/\.git$/i, '')}`.toLowerCase();
}

/** Địa chỉ gửi lên trạm: ghép lại từ máy và đường dẫn, nên tên, mật khẩu và phần sau `?` không đi theo. */
export function stationRepoUrl(remote: string | null): string | null {
  const r = remote === null ? null : parseRemote(remote);
  if (!r) return null;
  if (r.scheme === 'scp') return `git@${r.host}:${r.path}`;
  return `${r.scheme}://${r.scheme === 'ssh' ? 'git@' : ''}${r.host}/${r.path}`;
}
