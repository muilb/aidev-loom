// T-05-19 (F05 R1, AC-05-08): tầng `user` giữa built-in và project; session chỉ dùng khi bật `userInSessions`.
import { describe, expect, it } from 'vitest';
import {
  createLayeredCatalog, createWorkflowCatalog, type LayeredCatalogDeps, type ProjectWorkflowSource, type SourceFiles, type WorkflowFile,
} from '../src/index.ts';

const PID = '01JF0000000000000000000001';
const SHA = 'a'.repeat(40);
const wf = (id: string, title: string, over: Record<string, unknown> = {}) => ({
  schema: 'aidev/workflow@1', id, title, steps: [{ id: 's', uses: 'agent', with: { role: 'reviewer', profile: 'read-only', prompt: 'x' } }], ...over,
});
const file = (name: string, data: unknown): WorkflowFile => ({ file: `workflows/${name}`, data });
const of = (...files: WorkflowFile[]): SourceFiles => ({ files, skipped: [] });

function setup(initial: SourceFiles, over: Partial<LayeredCatalogDeps> = {}, projectFiles: WorkflowFile[] = [file('p.yaml', wf('implement', 'Project'))]) {
  const s = { raw: initial, log: [] as string[] };
  const project: ProjectWorkflowSource = { configSha: async () => SHA, read: async () => of(...projectFiles) };
  const base = createWorkflowCatalog({ source: { builtIns: () => [file('chat.yaml', wf('chat', 'Chat')), file('implement.yaml', wf('implement', 'Gốc')), file('review.yaml', wf('review', 'Gốc'))] } });
  const catalog = createLayeredCatalog(base, { project, projectInSessions: true, user: { read: async () => s.raw }, onInvalid: (f, r) => void s.log.push(`${f} ${r}`), ...over });
  const rows = async (...a: Parameters<typeof catalog.view>) =>
    (await catalog.view(...a)).entries.map((e) => `${e.source}:${e.workflow.id}${e.overridden ? '*' : ''}${e.effective ? '' : '-'}`);
  return Object.assign(s, { catalog, rows });
}

const MINE = of(file('i.yaml', wf('implement', 'Của tôi')), file('r.yaml', wf('review', 'Của tôi')), file('m.yaml', wf('mine', 'Của tôi')));

describe('service-workflow-catalog: nguồn user (T-05-19)', () => {
  it('AC-05-08: trùng id thì project che user, user che built-in; nhãn ở cả hai dòng', async () => {
    const { rows } = setup(MINE);
    expect(await rows(PID)).toEqual([
      'built-in:chat', 'built-in:implement*-', 'built-in:review*-', 'user:implement*-', 'user:review*', 'user:mine', 'project:implement*',
    ]);
    expect(await rows()).toEqual(['built-in:chat', 'built-in:implement*-', 'built-in:review*-', 'user:implement*', 'user:review*', 'user:mine']);
  });

  it('chưa bật cho session: danh sách của hộp thoại và bản sẽ chạy không có dòng user; hỏi đúng nguồn thì vẫn đọc được', async () => {
    const { catalog, rows } = setup(MINE);
    expect(await rows(PID, undefined, true)).toEqual(['built-in:chat', 'built-in:implement*-', 'built-in:review', 'project:implement*']);
    for (const projectId of [PID, undefined]) {
      expect((await catalog.effective('review', { projectId })).source).toBe('built-in');
      await expect(catalog.effective('mine', { projectId })).rejects.toMatchObject({ error: { code: 'not_found', reason: 'workflow_not_found' } });
    }
    expect((await catalog.find('mine', { source: 'user' })).workflow.title).toBe('Của tôi');
    await expect(catalog.find('khong-co', { source: 'user' })).rejects.toMatchObject({ error: { reason: 'workflow_not_found' } });
  });

  it('bật cho session: project → user → built-in, có project hay không; hỏi built-in vẫn ra built-in', async () => {
    const { catalog } = setup(MINE, { userInSessions: true });
    const at = async (id: string, projectId?: string) => (await catalog.effective(id, { projectId })).source;
    expect([await at('implement', PID), await at('review', PID), await at('mine', PID), await at('chat', PID)]).toEqual(['project', 'user', 'user', 'built-in']);
    expect([await at('implement'), await at('mine'), await at('chat')]).toEqual(['user', 'user', 'built-in']);
    expect((await catalog.find('review', { source: 'built-in' })).source).toBe('built-in');
  });

  it('bật cho session, chưa có commit cấu hình: workflow user có worktree chờ fetch, không worktree thì báo lỗi như built-in', async () => {
    const write = { steps: [{ id: 's', uses: 'agent', with: { role: 'implementer', profile: 'workspace-write', prompt: 'x' } }] };
    const { catalog } = setup(of(file('w.yaml', wf('ghi', 'Của tôi', write)), file('m.yaml', wf('mine', 'Của tôi'))), {
      userInSessions: true, project: { configSha: async () => null, read: async () => null },
    });
    expect(await catalog.effective('ghi', { projectId: PID })).toMatchObject({ source: 'user' });
    await expect(catalog.effective('mine', { projectId: PID })).rejects.toMatchObject({ error: { reason: 'config_commit_not_found' } });
  });

  it('file hỏng, id chat, policy: bỏ qua kèm lý do và `source: user`; không che bản built-in cùng id', async () => {
    const { catalog, rows } = setup({
      files: [file('c.yaml', wf('chat', 'Giả')), file('p.yaml', wf('co-policy', 'P', { policy: 'x' })), file('s.yaml', { schema: 'aidev/workflow@1', id: 'review' }), file('m.yaml', wf('mine', 'M')), file('m2.yaml', wf('mine', 'M'))],
      skipped: [{ file: 'workflows/hong.yaml', reason: 'invalid', message: 'YAML không đọc được (dòng 2)' }],
    }, {}, []);
    const { skipped } = await catalog.view();
    expect(skipped.map((s) => [s.file, s.reason, s.source])).toEqual(
      ['hong', 'c', 'p', 's', 'm2'].map((f) => [`workflows/${f}.yaml`, f === 'm2' ? 'duplicate_id' : 'invalid', 'user']),
    );
    expect(await rows()).toEqual(['built-in:chat', 'built-in:implement', 'built-in:review', 'user:mine']);
    await expect(catalog.find('chat', { source: 'user' })).rejects.toMatchObject({ error: { reason: 'workflow_invalid', fieldErrors: { id: 'reserved_id' } } });
  });

  it('nội dung chưa đổi → không kiểm lại, không ghi log lại; đổi thì thấy ngay', async () => {
    const s = setup({ files: [file('x.yaml', { id: 'xem' })], skipped: [] });
    await s.catalog.view();
    await s.catalog.view(PID);
    expect(s.log).toHaveLength(1);
    s.raw = of(file('x.yaml', wf('xem', 'Đã sửa')));
    expect(await s.rows()).toContain('user:xem');
  });
});
