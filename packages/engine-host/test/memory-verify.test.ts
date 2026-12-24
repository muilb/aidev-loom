// T-15-07 trên git thật (F15 R42, R45): cổng `VerifyGit` (commit mới nhất trong `sources[].sha`, tỉ lệ dòng đổi theo `paths`) và nhãn
// "cần xác minh" của mục kho nhóm đọc ở commit base. Không đổi file nào trong repo.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { listPathsAt } from '@aidev/adapter-git';
import { openStore } from '@aidev/adapter-store';
import type { MemorySelectRequest, ModelInfo } from '@aidev/contracts';
import { createTeamSource, createVerifyMarker } from '@aidev/service-memory';
import { describe, expect, it } from 'vitest';
import { defaultEngineGit, gitMemoryTree } from '../src/index.ts';
import { attachMemory } from '../src/memory-tree.ts';
import { globPathspec, gitVerify } from '../src/memory-verify.ts';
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
  return { root, client: g.git, port: gitVerify(g.git) };
}

describe('engine-host: cổng VerifyGit trên git thật (T-15-07)', () => {
  it('newest: commit có ngày commit mới nhất, nhận sha ngắn, bỏ sha không có ở repo và object không phải commit', async () => {
    const { root, port } = setup();
    const a = commit(root, { 'src/a.ts': lines(4) });
    const b = commit(root, { 'src/a.ts': lines(5) });
    const tree = git(root, ['rev-parse', `${a}:src`]);
    expect(await port.newest(root, [b.slice(0, 7), a])).toBe(b);
    expect(await port.newest(root, [a, 'f'.repeat(40), tree])).toBe(a);
    expect(await port.newest(root, ['f'.repeat(40), '--all', 'HEAD'])).toBeNull();
  });

  it('changedRatio: dòng đổi (lấy số lớn hơn giữa thêm và bớt) chia số dòng ở commit cũ, chỉ trong `paths`; nhị phân bỏ; tên file có [id] là chữ', async () => {
    const { root, port } = setup();
    const a = commit(root, { 'src/auth/token.ts': lines(10), 'src/auth/[id].ts': lines(10), 'src/khac.ts': lines(10), 'src/anh.bin': Buffer.from([0, 1, 2, 0]) });
    const b = commit(root, { 'src/auth/token.ts': lines(6, 'x') + lines(10).split('\n').slice(6).join('\n'), 'src/khac.ts': lines(30, 'y'), 'src/anh.bin': Buffer.from([0, 9, 9, 0, 7]) });
    expect(await port.changedRatio(root, a, b, ['src/auth/token.ts'])).toBeCloseTo(0.6);
    expect(await port.changedRatio(root, a, b, ['src/auth/**'])).toBeCloseTo(6 / 20);
    expect(await port.changedRatio(root, a, b, ['src/auth/[id].ts'])).toBe(0);
    expect(await port.changedRatio(root, a, b, ['src/*.bin'])).toBe(0);
    // Xoá cả file: đổi 100 %; phạm vi chưa có dòng nào ở commit cũ mà nay có: coi là đổi hết.
    const c = commit(root, { 'src/auth/token.ts': null, 'src/moi/a.ts': lines(3) });
    expect(await port.changedRatio(root, b, c, ['src/auth/token.ts'])).toBe(1);
    expect(await port.changedRatio(root, b, c, ['src/moi/**'])).toBe(1);
    await expect(port.changedRatio(root, 'HEAD', c, ['src/**'])).rejects.toThrow('sha đầy đủ');
    expect(globPathspec('./src/[id]/**')).toBe(':(glob)src/\\[id\\]/**');
  });

  it('không chạy lệnh do repo cấu hình: diff có --no-ext-diff, --no-textconv; textconv của repo không đổi kết quả', async () => {
    const { root, client, port } = setup();
    const a = commit(root, { '.gitattributes': '*.ts diff=same\n', 'src/a.ts': lines(10) });
    const b = commit(root, { 'src/a.ts': lines(6, 'x') + lines(10).split('\n').slice(6).join('\n') });
    // Driver biến mọi phiên bản file thành cùng một dòng: nếu được dùng thì không còn dòng nào đổi.
    git(root, ['config', 'diff.same.textconv', 'echo same; :']);
    const seen: (readonly string[])[] = [];
    const spy = gitVerify({ run: (cwd, args, o) => (seen.push(args), client.run(cwd, args, o)), out: (cwd, args, o) => (seen.push(args), client.out(cwd, args, o)) });
    expect(await spy.changedRatio(root, a, b, ['src/**'])).toBeCloseTo(0.6);
    expect(await port.changedRatio(root, a, b, ['src/**'])).toBeCloseTo(0.6);
    const diff = seen.find((x) => x[0] === 'diff') ?? [];
    expect(diff).toEqual(expect.arrayContaining(['--no-ext-diff', '--no-textconv']));
    expect(diff.slice(diff.indexOf('--'))).toEqual(['--', ':(glob)src/**']);
  });
});

describe('engine-host: nhãn cần xác minh của kho nhóm ở commit base (F15 R42, T-15-07)', () => {
  it('AC-15-22: xoá src/auth/token.ts ở base → auth-token-refresh cần xác minh; đổi > 50 % số dòng từ sha nguồn mới nhất; tài liệu nguồn mất', async () => {
    const { root, client, port } = setup();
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
    const mark = createVerifyMarker({ files: (r, s) => listPathsAt(client, r, s), git: port, onError: (e) => errors.push(e) });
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
