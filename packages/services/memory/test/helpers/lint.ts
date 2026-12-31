// Kho memory giả, dùng chung cho `lint.test.ts` và `lint.perf.test.ts`.
import type { MemoryLintIssue } from '@aidev/contracts';
import { createTeamSource, type MemoryTree } from '../../src/index.ts';

export const DIR = '.aidev/memory/';
export const HASH = 'a'.repeat(40);
export const AT = { root: '/r', configSha: 'c'.repeat(40) };

export interface Seed { type?: string; title?: string; status?: string; paths?: string[]; related?: string[]; supersedes?: string[]; body?: string; dir?: string }
export const file = (id: string, o: Seed = {}) => ({
  path: `${DIR}${o.dir ?? ''}${id}.md`,
  text: `---\nid: ${id}\ntitle: ${JSON.stringify(o.title ?? `T ${id}`)}\nsummary: S\ntype: ${o.type ?? 'pitfall'}\nstatus: ${o.status ?? 'active'}\npaths: ${JSON.stringify(o.paths ?? [])}\nrelated: ${JSON.stringify(o.related ?? [])}\nsupersedes: ${JSON.stringify(o.supersedes ?? [])}\n${o.type === 'moc' ? '' : 'sources: [{ pr: 1 }]\n'}---\n${o.body ?? ''}\n`,
});
export const moc = (id: string, ids: string[], o: Seed = {}) => file(id, { type: 'moc', body: ids.map((i) => `- [[${i}]] — x`).join('\n'), ...o });

export const teamOf = (tree: MemoryTree) => createTeamSource({ reader: { treeHash: () => Promise.resolve(HASH), read: () => Promise.resolve(tree) } });

export const only = (issues: MemoryLintIssue[], code: MemoryLintIssue['code']) => issues.filter((i) => i.code === code);
