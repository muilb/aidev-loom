// T-15-07 trên git thật (F15 R42, R45): cổng `VerifyGit` (commit mới nhất trong `sources[].sha`, tỉ lệ dòng đổi theo `paths`) và nhãn
// "cần xác minh" của mục kho nhóm đọc ở commit base. Không đổi file nào trong repo.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { type GitClient, listPathsAt } from '@aidev/adapter-git';
import { openStore } from '@aidev/adapter-store';
import type { MemorySelectRequest, ModelInfo } from '@aidev/contracts';
import { createTeamSource } from '@aidev/service-memory';
import { describe, expect, it } from 'vitest';
import { createVerifyMarker } from '@aidev/service-memory-retrieval';
import { defaultEngineGit, gitMemoryTree } from '../src/index.ts';
import { attachMemory } from '../src/memory-tree.ts';
import { BATCH_FROM, gitVerify, globPathspec, newestOf, ratioOf } from '../src/memory-verify.ts';
import { UNSUPPORTED_STEP_GATEWAYS } from '../src/step-gateways.ts';
import { tempHome } from './helpers.ts';

let clock = Date.parse('2026-01-01T00:00:00Z') / 1000;
const git = (cwd: string, args: string[]) => {
  const date = `${clock} +0000`;
  return execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args], {
    cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date },
  }).trim();
};

/** Ghi file (null = xoá) rồi commit; mỗi commit muộn hơn commit trước một giờ. */
function commit(root: string, files: Record<string, string | Buffer | null>): string {
  for (const [f, body] of Object.entries(files)) {
    const p = path.join(root, f);
    if (body === null) fs.rmSync(p);
    else {
      fs.mkdirSync(path.dirname(p), { recursive: true });
      fs.writeFileSync(p, body);
    }
  }
  clock += 3600;
  git(root, ['add', '-A']);
  git(root, ['commit', '-q', '--allow-empty', '-m', 'c']);
  return git(root, ['rev-parse', 'HEAD']);
}

const lines = (n: number, tag = 'l') => Array.from({ length: n }, (_, i) => `${tag}${i}`).join('\n') + '\n';

function setup() {
  const root = path.join(tempHome('aidev verify '), 'dự án');
  fs.mkdirSync(root);
  git(root, ['init', '-q', '-b', 'main']);
  const g = defaultEngineGit(tempHome(), () => {});
  if (!g) throw new Error('không có git');
  return { root, client: g.git };
}

describe('engine-host: cổng VerifyGit trên git thật (T-15-07)', () => {
  it('newest: commit có ngày commit mới nhất, nhận sha ngắn, bỏ sha không có ở repo và object không phải commit', async () => {
    const { root, client } = setup();
    const a = commit(root, { 'src/a.ts': lines(4) });
    const b = commit(root, { 'src/a.ts': lines(5) });
    const tree = git(root, ['rev-parse', `${a}:src`]);
    expect(await newestOf(client, root, [b.slice(0, 7), a])).toBe(b);
    expect(await newestOf(client, root, [a, 'f'.repeat(40), tree])).toBe(a);
    expect(await newestOf(client, root, ['f'.repeat(40), '--all', 'HEAD'])).toBeNull();
  });

  it('changedRatio: dòng đổi (lấy số lớn hơn giữa thêm và bớt) chia số dòng ở commit cũ, chỉ trong `paths`; nhị phân bỏ; tên file có [id] là chữ', async () => {
    const { root, client } = setup();
    const a = commit(root, { 'src/auth/token.ts': lines(10), 'src/auth/[id].ts': lines(10), 'src/khac.ts': lines(10), 'src/anh.bin': Buffer.from([0, 1, 2, 0]) });
    const b = commit(root, { 'src/auth/token.ts': lines(6, 'x') + lines(10).split('\n').slice(6).join('\n'), 'src/khac.ts': lines(30, 'y'), 'src/anh.bin': Buffer.from([0, 9, 9, 0, 7]) });
    expect(await ratioOf(client, root, a, b, ['src/auth/token.ts'])).toBeCloseTo(0.6);
    expect(await ratioOf(client, root, a, b, ['src/auth/**'])).toBeCloseTo(6 / 20);
    expect(await ratioOf(client, root, a, b, ['src/auth/[id].ts'])).toBe(0);
    expect(await ratioOf(client, root, a, b, ['src/*.bin'])).toBe(0);
    const doi = commit(root, { 'src/auth/[id].ts': lines(4) + lines(6, 'z') });
    expect(await ratioOf(client, root, b, doi, ['src/auth/[id].ts'])).toBeCloseTo(0.6);
    // Xoá cả file: đổi 100 %; phạm vi chưa có dòng nào ở commit cũ mà nay có: coi là đổi hết.
    const c = commit(root, { 'src/auth/token.ts': null, 'src/moi/a.ts': lines(3) });
    expect(await ratioOf(client, root, b, c, ['src/auth/token.ts'])).toBe(1);
    expect(await ratioOf(client, root, b, c, ['src/moi/**'])).toBe(1);
    await expect(ratioOf(client, root, 'HEAD', c, ['src/**'])).rejects.toThrow('sha đầy đủ');
    expect(globPathspec('./src/[id]/**')).toBe(':(glob)src/[[]id]/**');
  });

  it('không chạy lệnh do repo cấu hình: diff có --no-ext-diff, --no-textconv; textconv của repo không đổi kết quả', async () => {
    const { root, client } = setup();
    const a = commit(root, { '.gitattributes': '*.ts diff=same\n', 'src/a.ts': lines(10) });
    const b = commit(root, { 'src/a.ts': lines(6, 'x') + lines(10).split('\n').slice(6).join('\n') });
    // Driver biến mọi phiên bản file thành cùng một dòng: nếu được dùng thì không còn dòng nào đổi.
    git(root, ['config', 'diff.same.textconv', 'echo same; :']);
    const seen: (readonly string[])[] = [];
    const spy: GitClient = { run: (cwd, args, o) => (seen.push(args), client.run(cwd, args, o)), out: (cwd, args, o) => (seen.push(args), client.out(cwd, args, o)) };
    expect(await ratioOf(spy, root, a, b, ['src/**'])).toBeCloseTo(0.6);
    expect(await ratioOf(client, root, a, b, ['src/**'])).toBeCloseTo(0.6);
    const diff = seen.find((x) => x[0] === 'diff') ?? [];
    expect(diff).toEqual(expect.arrayContaining(['--no-ext-diff', '--no-textconv']));
    expect(diff.slice(diff.indexOf('--'))).toEqual(['--', ':(glob)src/**']);
  });
});

/** Đếm số lệnh git mà `git` chạy. */
function counted(git: GitClient): { git: GitClient; count: () => number } {
  let n = 0;
  return { git: { run: (cwd, args, o) => (n++, git.run(cwd, args, o)), out: (cwd, args, o) => (n++, git.out(cwd, args, o)) }, count: () => n };
}

/** Số giả ngẫu nhiên lặp lại được theo `seed`. */
function dice(seed: number) {
  let s = seed;
  const roll = (n: number): number => {
    s = (Math.imul(s, 1103515245) + 12345) & 0x7fffffff;
    return (s >> 8) % n;
  };
  return { roll, pick: <T>(all: readonly T[]): T => all[roll(all.length)] as T };
}

/** Tạo mọi commit của `script` bằng một lệnh git, không ghi ra thư mục làm việc; trả sha theo thứ tự `mark`. */
function fastImport(root: string, script: string): string[] {
  const marks = path.join(root, '.git', 'marks');
  execFileSync('git', ['fast-import', '--quiet', `--export-marks=${marks}`], { cwd: root, input: script, stdio: ['pipe', 'ignore', 'pipe'] });
  const at = fs.readFileSync(marks, 'utf8').trim().split('\n').map((l) => l.split(' ') as [string, string]);
  return at.sort(([a], [b]) => Number(a.slice(1)) - Number(b.slice(1))).map(([, sha]) => sha);
}

/** Như gọi `commit` lần lượt cho từng phần tử (mỗi commit muộn hơn một giờ), nhưng chỉ một lệnh git, vì trên Windows lúc máy bận mỗi lệnh có thể mất nửa giây. */
function commits(root: string, all: readonly Record<string, string>[]): string[] {
  return fastImport(root, all.map((files, i) => {
    const ops = Object.entries(files).map(([f, body]) => `M 100644 inline "${f}"\ndata ${Buffer.byteLength(body)}\n${body}\n`).join('');
    return `commit refs/heads/main\nmark :${i + 1}\ncommitter t <t@example.invalid> ${(clock += 3600)} +0000\ndata 1\nc\n${ops}\n`;
  }).join(''));
}

/** Lịch sử 14 commit bằng `fast-import`: file, thư mục đổi thành file và ngược lại, symlink, submodule, file nhị phân, rỗng, CRLF. */
function history(root: string, { roll, pick }: ReturnType<typeof dice>): { shas: string[]; paths: string[] } {
  const names = ['a', 'b', 'ab', '[id]', 'x y', 'é', 'e\u0301', '日本', '🙂', 'a.ts', 'b.ts', 'c.bin', 'k-', 'a]', '(x)'];
  const live = new Set<string>();
  const paths = new Set<string>();
  const quoted = (p: string) => `"${p}"`;
  const text = () => {
    const kind = roll(12);
    const body = Array.from({ length: pick([0, 1, 3, 8, 20]) }, () => `l${roll(9)}`).join(kind === 0 ? '\r\n' : '\n');
    return (kind === 1 ? '\0' : '') + body + (roll(2) ? '\n' : '');
  };
  let [time, script] = [1e9, ''];
  for (let c = 1; c <= 14; c++) {
    let ops = '';
    for (let i = 0; i <= roll(8); i++) {
      const p = roll(4) === 0 && live.size > 0 ? null : Array.from({ length: 1 + roll(4) }, () => pick(names)).join('/');
      const dead = p === null ? [pick([...live])] : [...live].filter((o) => o.startsWith(`${p}/`) || p.startsWith(`${o}/`));
      for (const o of dead) ops += `D ${quoted(o)}\n`;
      dead.forEach((o) => live.delete(o));
      if (p === null) continue;
      live.add(p);
      paths.add(p);
      const kind = roll(12);
      const body = text();
      ops += kind === 0 ? `M 160000 ${String(roll(1e6)).padStart(root.endsWith('sha256') ? 64 : 40, 'a')} ${quoted(p)}\n`
        : `M ${kind === 1 ? '120000' : kind === 2 ? '100755' : '100644'} inline ${quoted(p)}\ndata ${Buffer.byteLength(body)}\n${body}\n`;
    }
    // Có commit cùng ngày, có commit ngày lùi.
    time += pick([0, 0, -50, 100]);
    script += `commit refs/heads/main\nmark :${c}\ncommitter t <t@example.invalid> ${time} +0000\ndata 1\nc\n${ops}\n`;
  }
  return { shas: fastImport(root, script), paths: [...paths] };
}

const GLOBS = ['**', '**/*.ts', '*', '**/a/**', 'a/**/b.ts', '?', '**/?', '*/*', 'a*', '**/**/b*', '**/[id]/**', './a/**', 'x]',
  // Dạng git hiểu theo cách riêng: hỏi riêng từng mục.
  'a**', 'a//b', 'a/', 'a**/b', '***'];

describe('engine-host: hỏi git chung cho nhiều mục (F15 R42, T-15-24)', () => {
  it.each([[1, 'sha1', {}], [2, 'sha256', { 'diff.algorithm': 'patience', 'diff.ignoreSubmodules': 'all' }], [3, 'sha1', { 'grep.lineNumber': 'true', 'diff.noprefix': 'true' }]] as const)(
    'lịch sử ngẫu nhiên %i (%s): từng mục giống hệt `git diff --numstat` / `git grep -c` chạy riêng cho mục đó', async (seed, format, config) => {
      const { client } = setup();
      const root = path.join(tempHome('aidev verify '), `kho ; é ${format}`);
      fs.mkdirSync(root);
      git(root, ['init', '-q', '-b', 'main', `--object-format=${format}`]);
      for (const [k, v] of Object.entries(config)) git(root, ['config', k, v]);
      fs.writeFileSync(path.join(root, '.gitattributes'), '*.bin binary\n*.ts text eol=crlf\nk- -diff\nb/** diff=foo\n');
      const d = dice(seed);
      const { shas, paths } = history(root, d);
      const to = shas.at(-1) as string;
      git(root, ['tag', '-a', '-m', 't', 'nhan', shas[2] as string]);
      const known = [...shas, ...shas.map((s) => s.slice(0, 9)), git(root, ['rev-parse', 'nhan']), git(root, ['rev-parse', 'main^{tree}']), 'f'.repeat(to.length)];
      const glob = () => (d.roll(5) === 0 ? d.pick(GLOBS) : d.pick(paths).split('/').map((x) => d.pick([x, x, x, '*', '**', `${[...x][0]}*`, `?${[...x].slice(1).join('')}`])).join('/'));
      const items = Array.from({ length: 40 }, () => ({ shas: Array.from({ length: 1 + d.roll(3) }, () => d.pick(known)), globs: Array.from({ length: 1 + d.roll(3) }, glob) }));

      const objects = git(root, ['count-objects', '-v']);
      const problems: unknown[] = [];
      const got = await gitVerify(client, (e) => problems.push(e)).changedSince(root, to, items);
      const want = await Promise.all(items.map(async ({ shas: from, globs }) => {
        const at = await newestOf(client, root, from);
        return at === null ? null : { from: at, ratio: at === to ? 0 : await ratioOf(client, root, at, to, globs) };
      }));
      expect(got).toEqual(want);
      expect(problems).toEqual([]);
      // Phép so có nghĩa: có mục đổi, có mục không đổi.
      expect(want.filter((w) => (w?.ratio ?? 0) > 0).length).toBeGreaterThan(8);
      expect(want.filter((w) => w?.ratio === 0).length).toBeGreaterThan(2);
      expect(git(root, ['count-objects', '-v'])).toBe(objects);
    }, 60_000);

  it('số lệnh git không tăng theo số mục: 60 mục, 12 commit nguồn khác nhau dưới 20 lệnh; ít mục thì hỏi riêng', async () => {
    const { root, client } = setup();
    const shas = commits(root, [
      ...Array.from({ length: 12 }, (_, i) => ({ [`src/m${i}/a.ts`]: lines(10), 'src/chung.ts': lines(5, `v${i}-`) })),
      { 'src/m0/a.ts': lines(10, 'x'), 'src/chung.ts': lines(5, 'cuoi-') },
    ]);
    const to = shas.at(-1) ?? '';
    const items = Array.from({ length: 60 }, (_, i) => ({ shas: [shas[i % 12] as string], globs: [`src/m${i % 12}/**`, ...(i % 2 ? ['src/chung.ts'] : [])] }));
    const c = counted(client);
    const got = await gitVerify(c.git).changedSince(root, to, items);
    expect(got[0]).toEqual({ from: shas[0], ratio: 1 });
    expect(got[1]).toEqual({ from: shas[1], ratio: 5 / 15 });
    expect(got[2]).toEqual({ from: shas[2], ratio: 0 });
    expect(c.count()).toBeLessThan(20);
    const few = counted(client);
    expect(await gitVerify(few.git).changedSince(root, to, items.slice(0, BATCH_FROM - 1))).toEqual(got.slice(0, BATCH_FROM - 1));
    expect(few.count()).toBeLessThanOrEqual(3 * (BATCH_FROM - 1));
  });

  it('kho hỏng một file cũ: lượt chung không trả số sai mà hỏi riêng; chỉ mục cần file đó lỗi, mục khác vẫn đúng; thư mục tạm được xoá', async () => {
    const { root, client } = setup();
    const a = commit(root, { 'src/hong.ts': lines(10, 'h'), 'src/tot.ts': lines(10) });
    const to = commit(root, { 'src/hong.ts': lines(10, 'x'), 'src/tot.ts': lines(10, 'x') });
    const oid = git(root, ['rev-parse', `${a}:src/hong.ts`]);
    fs.rmSync(path.join(root, '.git/objects', oid.slice(0, 2), oid.slice(2)), { force: true });
    const left = () => fs.readdirSync(os.tmpdir()).filter((n) => n.startsWith('aidev-diff-'));
    const before = new Set(left());
    const problems: unknown[] = [];
    const got = await gitVerify(client, (e) => problems.push(e)).changedSince(root, to, [...Array.from({ length: BATCH_FROM }, () => ({ shas: [a], globs: ['src/tot.ts'] })), { shas: [a], globs: ['src/hong.ts'] }]);
    expect(got.slice(0, BATCH_FROM)).toEqual(Array.from({ length: BATCH_FROM }, () => ({ from: a, ratio: 1 })));
    expect(got.at(-1)).toBeInstanceOf(Error);
    expect(problems.map(String)).toEqual([expect.stringContaining('hỏi git riêng từng mục')]);
    // Test khác chạy cùng lúc cũng tạo thư mục tạm, nên chỉ xét thư mục có pack của lượt này.
    expect(left().filter((n) => !before.has(n) && fs.existsSync(path.join(os.tmpdir(), n, 'objects', 'pack', 'pack-0.pack')))).toEqual([]);
  });
});

describe('engine-host: nhãn cần xác minh của kho nhóm ở commit base (F15 R42, T-15-07)', () => {
  it('AC-15-22: xoá src/auth/token.ts ở base → auth-token-refresh cần xác minh; đổi > 50 % số dòng từ sha nguồn mới nhất; tài liệu nguồn mất', async () => {
    const { root, client } = setup();
    const entry = (id: string, paths: string, sources: string) =>
      `---\nid: ${id}\ntitle: T ${id}\nsummary: s\ntype: pitfall\npaths: [${paths}]\nsources: [${sources}]\n---\nthân\n`;
    const a = commit(root, { 'src/auth/token.ts': lines(10), 'src/api/client.ts': lines(10), 'docs/auth.md': 'x\n' });
    const files = {
      '.aidev/memory/auth-token-refresh.md': entry('auth-token-refresh', 'src/auth/token.ts, src/api/client.ts', '{ pr: 812 }'),
      '.aidev/memory/api-client.md': entry('api-client', 'src/api/**', `{ sha: ${a.slice(0, 7)} }, { pr: 3 }`),
      '.aidev/memory/auth-doc.md': entry('auth-doc', 'src/api/**', '{ doc: docs/auth.md }'),
      '.aidev/memory/on-dinh.md': entry('on-dinh', 'src/api/client.ts', `{ sha: ${a} }, { doc: docs/auth.md }`),
    };
    const b = commit(root, files);
    const base = commit(root, { 'src/auth/token.ts': null, 'docs/auth.md': null, 'src/api/client.ts': lines(4) + lines(10, 'z').split('\n').slice(4).join('\n') });

    const errors: unknown[] = [];
    const units = await createTeamSource({ reader: gitMemoryTree(client) }).load({ projectId: 'p', root, configSha: base });
    const mark = createVerifyMarker({ files: (r, s) => listPathsAt(client, r, s), git: gitVerify(client), onError: (e) => errors.push(e) });
    const reasons = Object.fromEntries([...(await mark({ root, configSha: base }, units))].map(([id, m]) => [id, m.reason]));
    expect(reasons).toEqual({
      'auth-token-refresh': 'Không còn file nào khớp `paths` ở commit base: src/auth/token.ts',
      'api-client': `File trong \`paths\` đổi 60 % số dòng từ ${a.slice(0, 7)}`,
      'auth-doc': 'Tài liệu nguồn không còn ở commit base: docs/auth.md',
      'on-dinh': 'Tài liệu nguồn không còn ở commit base: docs/auth.md',
    });
    // Commit trước khi xoá: không mục nào cần xác minh. Repo không đổi gì (R45).
    expect((await mark({ root, configSha: b }, units)).size).toBe(0);
    expect(errors).toEqual([]);
    expect(git(root, ['status', '--porcelain'])).toBe('');
  });
});

describe('engine-host: bước chọn memory gắn nhãn cần xác minh (F15 R42, R24, R26; T-15-07)', () => {
  it('AC-15-22: cổng ctx.memory của engine đọc kho ở commit base đã xoá src/auth/token.ts → khối có "(pitfall, cần xác minh)", điểm bị trừ', async () => {
    const { root, client } = setup();
    const md = '---\nid: auth-token-refresh\ntitle: Refresh token\nsummary: Không gọi /oauth/refresh trực tiếp\ntype: pitfall\n'
      + 'paths: [src/auth/token.ts, src/auth/client.ts]\ntags: [refresh]\nsources: [{ pr: 812 }]\n---\nthân\n';
    commit(root, { 'src/auth/token.ts': lines(5), 'src/auth/client.ts': lines(5), '.aidev/memory/auth-token-refresh.md': md });
    const base = commit(root, { 'src/auth/token.ts': null });
    const treeHash = git(root, ['rev-parse', `${base}:.aidev/memory`]);

    const db = openStore(':memory:');
    db.prepare('INSERT INTO projects (id, name, path, created_at) VALUES (?, ?, ?, 0)').run('p1', 'p1', root);
    const config = { level: 'standard', retrieval: { active: 'score@1', shadow: [] }, consolidate: 'off', types: [], sources: { episodes: false }, holdout: 0, enabled: true, configSha: base, memoryHoldout: false };
    db.prepare('INSERT INTO workflow_snapshots (hash, workflow_json, memory_config_json, memory_versions_json, created_at) VALUES (?, ?, ?, ?, 0)')
      .run('h1', JSON.stringify({ workflow: { id: 'implement', title: 'Implement', steps: [{ id: 'code', uses: 'agent' }] } }), JSON.stringify(config), JSON.stringify({ team: treeHash }));
    db.prepare(`INSERT INTO sessions (id, seq, project_id, workflow_snapshot, title, request, params_json, state, created_at, updated_at) VALUES ('s1', 1, 'p1', 'h1', 'Sửa lỗi', 'Sửa lỗi refresh token', '{}', 'running', 0, 0)`).run();
    db.prepare("INSERT INTO step_runs (id, session_id, step_id, attempt, iteration, state, output_json) VALUES ('r0', 's1', 'code', 1, 1, 'passed', ?)").run(JSON.stringify({ filesChanged: ['src/auth/client.ts'] }));
    db.prepare("INSERT INTO step_runs (id, session_id, step_id, attempt, iteration, state, output_json) VALUES ('r1', 's1', 'code', 1, 2, 'running', NULL)").run();

    const errors: unknown[] = [];
    const runtime = { snapshotSlots: undefined as undefined | unknown[], stepGateways: (_at: unknown) => UNSUPPORTED_STEP_GATEWAYS };
    attachMemory(runtime as never, { git: client, db, aidevHome: tempHome(), onError: (e) => errors.push(e) });
    const model: ModelInfo = { id: 'fake', family: 'fake', capabilities: { structuredOutput: true, effort: [], contextTokens: 200_000 }, costTier: 'mid' };
    const req: MemorySelectRequest = { stepRunId: 'r1', stepId: 'code', role: 'implementer', profile: 'workspace-write' as MemorySelectRequest['profile'], model, config: undefined };
    const r = await runtime.stepGateways({ sessionId: 's1', stepRunId: 'r1', projectId: 'p1' }).memory.select(req);
    db.close();
    expect(r.block).toContain('- [auth-token-refresh] (pitfall, cần xác minh) Không gọi /oauth/refresh trực tiếp');
    expect(errors).toEqual([]);
  });
});
