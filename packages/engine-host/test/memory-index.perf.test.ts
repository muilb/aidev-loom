// Ca đo thời gian, chạy sau và một mình (project `perf` ở vitest.config.ts, T-15-30).
// Phần chức năng của index: `memory-index.test.ts`.
import path from 'node:path';
import { openStore } from '@aidev/adapter-store';
import type { Db } from '@aidev/contracts';
import { createTeamSource } from '@aidev/service-memory';
import { createMemoryIndexes } from '@aidev/service-memory-retrieval';
import { afterEach, describe, expect, it } from 'vitest';
import { tempHome } from './helpers.ts';

const closers: (() => void)[] = [];
afterEach(() => closers.splice(0).forEach((c) => c()));

const REF = { projectId: 'p1', root: '/khong-doc', configSha: 'c'.repeat(40) };

function openDb(file: string): Db {
  const db = openStore(file);
  closers.push(() => db.close());
  db.prepare('INSERT INTO projects (id, name, path, created_at) VALUES (?, ?, ?, 0)').run('p1', 'p1', '/p1');
  return db;
}
const count = (db: Db, table: string): number => db.prepare(`SELECT count(*) AS n FROM ${table}`).get<{ n: number }>()?.n ?? -1;

describe('service-memory — thời gian dựng index với nguồn thật (T-15-05)', () => {
  it('AC-15-26 (dựng lần đầu): 1 000 mục VI / JA / EN gần đầy 2 KB, tính cả đọc frontmatter → < 3 s; mở lại dùng cache', async () => {
    const langs = ['Không gọi thẳng đường refresh vì gây race khi hai tab cùng đăng nhập. ', '認証処理はトークンサービス経由で行う。直接呼び出すと競合が発生する。', 'Never call the refresh endpoint directly; TokenService owns the lock. '];
    const files = Array.from({ length: 1000 }, (_, i) => {
      const lang = langs[i % 3] ?? '';
      const body = `Mục ${i}. [[muc-${(i + 1) % 1000}]] ${lang.repeat(Math.floor(1950 / Buffer.byteLength(lang)))}`;
      return { path: `.aidev/memory/m${i % 20}/muc-${i}.md`, text: `---\nid: muc-${i}\ntitle: "${lang.slice(0, 40)} ${i}"\nsummary: "${lang.trim()}"\ntype: pitfall\npaths: [src/m${i % 50}/**, "src/**/f${i}.ts"]\ntags: [auth, t${i % 30}]\nsources: [{ pr: ${i + 1} }]\n---\n${body}\n` };
    });
    const reader = { treeHash: () => Promise.resolve('d'.repeat(40)), read: () => Promise.resolve({ files, skipped: [] }) };
    const db = openDb(path.join(tempHome(), 'aidev.db'));
    const ix = createMemoryIndexes({ db });
    const time = async <T>(run: () => Promise<T>): Promise<[number, T]> => {
      const start = performance.now();
      const out = await run();
      return [performance.now() - start, out];
    };
    const [build, n] = await time(() => ix.open({ ref: REF, sources: [createTeamSource({ reader })] }, () => count(db, 'memory_units')));
    const [query, hits] = await time(() => ix.open({ ref: REF, sources: [createTeamSource({ reader })] }, (v) => {
      expect(v.sources.team?.state).toBe('reused');
      return [
        ...v.indexes.fts.query({ text: 'Sửa lỗi refresh token khi hai tab cùng đăng nhập, xem TokenService và 認証処理 ở UI' }),
        ...v.indexes.paths.query({ paths: Array.from({ length: 50 }, (_, i) => `src/m${i}/a/f${i}.ts`) }), ...v.indexes.links.query({ unitIds: ['muc-1', 'muc-2'] }),
      ];
    }));
    console.info(`AC-15-26: dựng ${n} mục ${build.toFixed(0)} ms, mở lại và hỏi ${query.toFixed(0)} ms (${hits.length} kết quả)`);
    expect(n).toBe(1000);
    expect(build).toBeLessThan(3000);
    // Trần 100 ms là của T-15-06 trên máy rảnh; ở đây chỉ chặn chậm bất thường.
    expect(query).toBeLessThan(1000);
  }, 30_000);
});
