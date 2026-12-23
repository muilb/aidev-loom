// Kho git của project thiếu hay hỏng object của cấu hình ở commit đã chốt → không tạo session, báo cách sửa repo; không coi là
// không có file, không rơi về built-in hay mặc định (02 §3.9, INV-21; T-10-08). Engine thật, git thật.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import type { ProjectConfigOutput } from '@aidev/contracts';
import { describe, expect, it } from 'vitest';
import { boot, DIR, flow, git, LOCAL } from './project-engine.ts';

const looseFile = (repo: string, oid: string): string => path.join(repo, '.git/objects', oid.slice(0, 2), oid.slice(2));
function putObject(repo: string, oid: string, type: string, body: Buffer | null): void {
  const file = looseFile(repo, oid);
  // Git để object chỉ đọc; Windows không xoá được file chỉ đọc.
  if (fs.existsSync(file)) fs.chmodSync(file, 0o600);
  fs.rmSync(file, { force: true });
  if (body !== null) fs.writeFileSync(file, zlib.deflateSync(Buffer.concat([Buffer.from(`${type} ${body.length}\0`), body])));
}
const objectAt = (repo: string, rev: string) => {
  const oid = git(repo, 'rev-parse', rev);
  const type = git(repo, 'cat-file', '-t', oid);
  return { oid, type, body: execFileSync('git', ['cat-file', type, oid], { cwd: repo }) };
};

const BROKEN = { code: 'validation_failed', reason: 'base_unavailable', message: expect.stringMatching(/git fsck --full.*fetch lại.*clone lại/s) };
const ROLES = 'schema: aidev/roles@1\nroles:\n  soat:\n    base: planner\n    label: Soát\n';
/** Mỗi loại file cấu hình, và nội dung khác cũng hợp lệ của nó. */
const CONFIG: Record<string, [string, string]> = {
  '.aidev/project.yaml': ['schema: aidev/project@1\nrestrict:\n  providers: [fake]\n', 'schema: aidev/project@1\n'],
  '.aidev/policy.yaml': ['schema: aidev/policy@1\nprotected_paths: [secret/**]\n', 'schema: aidev/policy@1\n'],
  '.aidev/guards.yaml': ['schema: aidev/guards@1\nguards: []\n', 'schema: aidev/guards@1\nguards: [ ]\n'],
  '.aidev/checks.yaml': ['schema: aidev/checks@1\nchecks: {}\n', 'schema: aidev/checks@1\nchecks: { }\n'],
  '.aidev/roles.yaml': [ROLES, 'schema: aidev/roles@1\nroles: {}\n'],
  [`${DIR}fix.yaml`]: [flow('fix', 'Bản 1', { prompt: 'p.md' }), flow('fix', 'Bản khác', { prompt: 'p.md' })],
  'CLAUDE.md': ['hướng dẫn\n', 'khác\n'],
  '.claude/commands/lam.md': ['làm\n', 'khác\n'],
};
const NOT_PREVIEWED = new Set(['.aidev/policy.yaml', 'CLAUDE.md', '.claude/commands/lam.md']);
const FILES = { ...Object.fromEntries(Object.entries(CONFIG).map(([f, [body]]) => [f, body])), [`${DIR}p.md`]: 'nội dung 1\n', [`${DIR}demo.yaml`]: flow('demo', 'Bản nhóm') };

describe('kho git của project hỏng (T-10-08)', { timeout: 180_000 }, () => {
  it('INV-21: từng loại file cấu hình khác nội dung hay thiếu → session.create và Xem trước báo repo hỏng, không tạo gì; sửa repo xong thì tạo được', async () => {
    const e = await boot(FILES);
    await e.trust();
    await e.trust('demo');
    const good = e.snapshot(await e.create());
    for (const [file, [, other]] of Object.entries(CONFIG)) {
      const real = objectAt(e.repo, `HEAD:${file}`);
      for (const body of [Buffer.from(other), null]) {
        putObject(e.repo, real.oid, real.type, body);
        e.restart();
        const err = await e.blocked('fix', body === null ? { base: LOCAL } : {});
        expect(err, file).toMatchObject(file.startsWith('.aidev/') ? BROKEN : { ...BROKEN, reason: 'plugin_failed' });
      }
      // Xem trước chỉ đọc phần nó hiện; bản đang xem không cần plugin.
      if (!NOT_PREVIEWED.has(file)) expect((await e.send('query', 'workflow.preview', { id: 'fix', projectId: e.projectId, params: {} })).error, file).toMatchObject(BROKEN);
      putObject(e.repo, real.oid, real.type, real.body);
    }
    e.restart();
    expect(e.snapshot(await e.create())).toEqual(good);
  });

  it('INV-21: prompt của workflow khác nội dung hay thiếu → trust_required kèm file không đọc được, lỗi repo vào log', async () => {
    const e = await boot(FILES);
    await e.trust();
    const real = objectAt(e.repo, `HEAD:${DIR}p.md`);
    for (const body of [Buffer.from('khác\n'), null]) {
      putObject(e.repo, real.oid, real.type, body);
      e.restart();
      const err = await e.blocked();
      expect(err).toMatchObject({ code: 'trust_required', trust: { workflow: { files: [{ path: `${DIR}p.md`, reason: 'unreadable' }] } } });
      expect(e.errors.join('\n')).toContain('git fsck');
    }
  });

  it.each([['có remote', undefined], ['không remote', false]] as const)('INV-21: commit hay thư mục cấu hình khác nội dung, thiếu (%s) → không rơi về built-in cùng id, base mặc định, base local, fork đều bị chặn', async (_, remote) => {
    const e = await boot(FILES, remote === false ? { remote } : {});
    await e.trust('demo');
    const id = await e.create('demo');
    expect(e.snapshot(id)).toMatchObject({ source: 'project', title: 'Bản nhóm' });
    await e.cancel(id);
    // Commit không có `.aidev`: nội dung thay cho từng cấp.
    const empty = git(e.repo, 'commit-tree', '-m', 'x', git(e.repo, 'mktree', '--missing'));
    for (const at of ['', '^{tree}', ':.aidev', ':.aidev/workflows']) {
      const real = objectAt(e.repo, `${e.first}${at}`);
      const other = at === '' ? objectAt(e.repo, empty).body : Buffer.alloc(0);
      for (const body of [other, null]) {
        putObject(e.repo, real.oid, real.type, body);
        e.restart();
        for (const [name, extra, command] of [['mặc định', {}, undefined], ['local', { base: LOCAL }, undefined], ['fork', { sessionId: id }, 'session.fork']] as const) {
          const err = await e.blocked('demo', extra, command);
          expect(err, `${at} ${body === null ? 'thiếu' : 'khác'}: ${name}`).toMatchObject({ code: 'validation_failed', reason: 'base_unavailable' });
        }
      }
      putObject(e.repo, real.oid, real.type, real.body);
    }
    e.restart();
    expect(e.snapshot(await e.create('demo'))).toMatchObject({ source: 'project', title: 'Bản nhóm' });
  });

  it('INV-21: .gitattributes của base khác nội dung, file ref của branch base hỏng → báo repo hỏng, không tạo session', async () => {
    const e = await boot({ ...FILES, '.gitattributes': '*.bin filter=lfs\n' }, { remote: false });
    await e.trust('demo');
    const real = objectAt(e.repo, 'HEAD:.gitattributes');
    putObject(e.repo, real.oid, real.type, Buffer.from('# x\n'));
    e.restart();
    expect(await e.blocked('demo')).toMatchObject(BROKEN);
    putObject(e.repo, real.oid, real.type, real.body);
    const ref = path.join(e.repo, '.git/refs/heads/main');
    const text = fs.readFileSync(ref);
    fs.writeFileSync(ref, '');
    e.restart();
    for (const id of ['demo', 'xem']) expect(await e.blocked(id)).toMatchObject({ code: 'validation_failed', reason: 'base_unavailable' });
    fs.writeFileSync(ref, text);
  });

  it('INV-21: màn đọc cấu hình báo lỗi repo; danh sách vai trò của mọi project vẫn mở được', async () => {
    const e = await boot(FILES);
    const input = { projectId: e.projectId };
    expect((await e.ok<ProjectConfigOutput>('query', 'project.config', input)).roles.items).toHaveLength(1);
    const real = objectAt(e.repo, 'HEAD:.aidev/roles.yaml');
    putObject(e.repo, real.oid, real.type, Buffer.from(CONFIG['.aidev/roles.yaml']?.[1] ?? ''));
    e.restart();
    expect((await e.send('query', 'project.config', input)).error).toMatchObject(BROKEN);
    expect(await e.ok('query', 'roles.list', {})).toMatchObject({ items: expect.any(Array) });
    expect(await e.ok('query', 'roles.list', input)).toMatchObject({ errors: [{ file: '.aidev/roles.yaml', message: expect.stringContaining('git fsck') }] });
  });
});
