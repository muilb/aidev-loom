// T-12-66 trên engine thật + git thật (F12 R6d, R2d; AC-12-48, AC-12-49; INV-21): file hướng dẫn của vai trò phải được tin cậy đúng nội
// dung, theo từng project, bất kể workflow là của repo hay của người dùng.
import path from 'node:path';
import { type ApiError, type WorkflowTrustInfo, workflowTrustFiles } from '@aidev/contracts';
import { describe, expect, it } from 'vitest';
import { boot, commit, DIR, flow, git, LOCAL } from './project-engine.ts';

const TIMEOUT = 120_000;
const ROLE = '.aidev/roles/db.md';
const roles = (file = 'roles/db.md') => ({ '.aidev/roles.yaml': `schema: aidev/roles@1\nroles:\n  db:\n    base: planner\n    label: CSDL\n    instructions: ${file}\n  thuong:\n    base: planner\n    label: Thường\n` });
const FILES = { ...roles(), [ROLE]: 'Xem kỹ {{x}}\n/plan', [`${DIR}fix.yaml`]: flow('fix', 'Sửa', { role: 'db' }), [`${DIR}khac.yaml`]: flow('khac', 'Khác', { role: 'thuong' }) };
type Boot = Awaited<ReturnType<typeof boot>>;
const why = (e: ApiError | undefined) => e?.trust?.workflow?.files.map((f) => [f.kind, f.path, f.reason]);
const info = (e: Boot, at: object = {}) => e.ok<WorkflowTrustInfo>('query', 'workflow.trustInfo', { projectId: e.projectId, id: 'fix', ...at });

describe('tin cậy file hướng dẫn của vai trò (T-12-66)', () => {
  it('AC-12-48, INV-21: chưa tin cậy → chặn, màn tin cậy có toàn văn; gửi thiếu file thì không nhận; đồng đội đổi file → tin cậy lại; vai trò không khai thì không có gì thêm', async () => {
    const e = await boot(FILES);
    const i = await info(e);
    expect(i.roles).toEqual([{ role: 'db', instructions: 'roles/db.md', status: 'complete', path: ROLE, text: FILES[ROLE], bytes: Buffer.byteLength(FILES[ROLE]), sha256: expect.any(String), trust: 'new', lastCommit: { sha: e.first, author: 'T <t@example.invalid>' } }]);
    expect(why(await e.blocked())).toEqual([['workflow', `${DIR}fix.yaml`, 'new'], ['role', ROLE, 'new']]);
    const files = workflowTrustFiles(i) ?? [];
    expect(await e.send('command', 'workflow.trust', { projectId: e.projectId, id: 'fix', configSha: i.configSha, files: files.slice(0, 1) })).toMatchObject({ ok: false, error: { reason: 'workflow_changed' } });
    await e.trust();
    expect([(await info(e)).state, (await e.preview()).trust]).toEqual(['trusted', 'trusted']);
    await e.create('fix', await e.seen());
    const granted = e.engine().services.db.prepare("SELECT payload_json AS p FROM events WHERE type = 'trust_granted' ORDER BY id DESC").get<{ p: string }>()?.p ?? '{}';
    expect(JSON.parse(granted)).toMatchObject({ workflow: { prompts: 0, roles: 1 } });

    expect(await info(e, { id: 'khac' })).not.toHaveProperty('roles');
    await e.trust('khac');
    e.push({ [ROLE]: 'Bản mới' });
    expect(why(await e.blocked())).toEqual([['role', ROLE, 'changed']]);
    await e.create('khac');
    // Base local đọc file ở đúng commit của base đó.
    commit(e.repo, { [ROLE]: 'Bản local' });
    expect((await info(e, { base: LOCAL })).roles).toMatchObject([{ text: 'Bản local', trust: 'changed' }]);
  }, TIMEOUT);

  it('AC-12-48: workflow của người dùng vừa Lưu trong app vẫn phải tin cậy file; hai project cùng tên file khác nội dung → mỗi project một lần, qua lại không hỏi lại', async () => {
    const e = await boot(FILES);
    const other = path.join(path.dirname(e.repo), 'hai');
    git(path.dirname(e.repo), 'clone', '-q', path.join(path.dirname(e.repo), 'r.git'), other);
    git(other, 'config', 'user.name', 'Dev');
    git(other, 'config', 'user.email', 'dev@example.invalid');
    commit(other, { [ROLE]: 'Nội dung khác' });
    git(other, 'remote', 'remove', 'origin');
    const second = (await e.ok<{ project: { id: string } }>('command', 'project.register', { path: other })).project.id;
    await e.ok('command', 'workflow.save', { yaml: flow('cua-toi', 'Của tôi', { role: 'db', none: true }), prompts: [], expectedHash: null });
    const own = async (projectId: string) => {
      const at = { source: 'user', projectId, id: 'cua-toi' };
      const i = await e.ok<WorkflowTrustInfo>('query', 'workflow.trustInfo', at);
      return { i, trust: () => e.ok('command', 'workflow.trust', { ...at, configSha: i.configSha, files: workflowTrustFiles(i) }) };
    };
    for (const projectId of [e.projectId, second]) {
      expect(why(await e.blocked('cua-toi', { projectId }))).toEqual([['role', ROLE, 'new']]);
      await (await own(projectId)).trust();
    }
    for (const projectId of [e.projectId, second, e.projectId]) {
      expect((await own(projectId)).i.state).toBe('trusted');
      await e.create('cua-toi', { projectId });
    }
  }, TIMEOUT);

  it('AC-12-49: file không có, không phải UTF-8, quá 64 KB → không có mã, không tin cậy được', async () => {
    const e = await boot({ ...FILES, ...roles('roles/khong-co.md') });
    expect(workflowTrustFiles(await info(e))).toBeNull();
    expect((await info(e)).roles).toMatchObject([{ status: 'unreadable', problem: 'missing', instructions: 'roles/khong-co.md' }]);
    expect(why(await e.blocked())).toContainEqual(['role', '.aidev/roles/khong-co.md', 'unreadable']);
    commit(e.repo, { ...roles(), [ROLE]: 'x'.repeat(65 * 1024) });
    expect((await info(e, { base: LOCAL })).roles).toMatchObject([{ status: 'truncated', bytes: 65 * 1024 }]);
    expect(why(await e.blocked('fix', { base: LOCAL }))).toContainEqual(['role', ROLE, 'unreadable']);
  }, TIMEOUT);
});
