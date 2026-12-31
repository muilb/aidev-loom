// So địa chỉ repo khi ghép project (F17 R3) theo luật chung của `contracts`: https, ssh, có hay không `.git` là một repo.
import { repoKey } from '@aidev/contracts';

/** `unknown` = có bên không phải địa chỉ trên mạng, không so được. */
export function compareRepo(local: string | null, station: string | null): 'same' | 'different' | 'unknown' {
  const [a, b] = [repoKey(local), repoKey(station)];
  if (a === null || b === null) return 'unknown';
  return a === b ? 'same' : 'different';
}
