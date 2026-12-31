// T-05-02 (F05 R1, R3; 02 §3.9, §3.9b): nguồn `project`, gộp built-in < project, file bị bỏ qua, cache theo commit cấu hình,
// `workflow.list / get / preview` theo nguồn. Git thật ở engine-host (`project-workflows.test.ts`).
import { ENGINE_QUERIES, type WorkflowSkipped } from '@aidev/contracts';
import { createProviderRegistry } from '@aidev/kernel';
import { claudeLike, kernelEnv, type KernelEnv } from '@aidev/kernel/testing';
import { registerSettingsHandlers } from '@aidev/service-settings';
import { overLimitSkips, SKIPPED_LIMITS } from '@aidev/service-workflow-catalog';
import { afterEach, describe, expect, it } from 'vitest';
import {
  createLayeredCatalog, createWorkflowCatalog, type PreviewPorts, type ProjectWorkflowSource, registerWorkflowCatalogHandlers,
  type WorkflowCatalogDeps, type WorkflowFile,
} from './catalog-handlers.ts';

const PID = '01JF0000000000000000000001';
const PID2 = '01JF0000000000000000000002';
const SHA_A = 'a'.repeat(40);
const SHA_B = 'b'.repeat(40);
const DIR = '.aidev/workflows/';

const step = (id: string, over: Record<string, unknown> = {}) => ({ id, uses: 'agent', with: { role: 'reviewer', profile: 'read-only', prompt: 'x', ...over } });
const wf = (id: string, title: string, over: Record<string, unknown> = {}) => ({ schema: 'aidev/workflow@1', id, title, steps: [step('s')], ...over });
const file = (name: string, data: unknown): WorkflowFile => ({ file: `${DIR}${name}`, data });
const BUILT_IN = [{ file: 'implement.yaml', data: wf('implement', 'Gốc') }, { file: 'review.yaml', data: wf('review', 'Review') }];

/** Nguồn giả: `commits` theo sha, `head` = commit cấu hình hiện tại, `fail` = git lỗi; ghi lại mọi lần đọc. */
function fakeSource(commits: Record<string, WorkflowFile[]>, skipped: WorkflowSkipped[] = []) {
  const s = { head: SHA_A as string | null, fail: false, reads: [] as string[] };
  const source: ProjectWorkflowSource = {
    configSha: async () => s.head,
    read: async (projectId, sha) => {
      s.reads.push(`${projectId === PID ? 1 : 2}@${sha[0]}`);
      if (s.fail) throw new Error('git hỏng');
      const files = commits[sha];
      return files ? { files, skipped } : null;
    },
  };
  return Object.assign(s, { source });
}

const layered = (project: ProjectWorkflowSource, invalid: string[] = []) =>
  createLayeredCatalog(createWorkflowCatalog({ source: { builtIns: () => BUILT_IN } }), { project, onInvalid: (f, r) => void invalid.push(`${f} ${r}`) });

let env: KernelEnv | undefined;
afterEach(() => {
  env?.close();
  env = undefined;
});

function setup(deps: Partial<WorkflowCatalogDeps>) {
  const providers = createProviderRegistry();
  providers.register(claudeLike());
  env?.close();
  const e = kernelEnv({ providers });
  env = e;
  registerSettingsHandlers(e.router, { systemLocales: ['vi-VN'] });
  registerWorkflowCatalogHandlers(e.router, { source: { builtIns: () => BUILT_IN }, ...deps });
  for (const id of [PID, PID2]) e.db.prepare('INSERT INTO projects (id, name, path, created_at) VALUES (?, ?, ?, 1)').run(id, id, `D:/${id}`);
  const rows = async (input: { projectId?: string; includeShadowed?: boolean }) =>
    (await e.call('workflow.list', input)).items.map((i) => [i.source, i.id, i.title, i.overridden, i.effective]);
  return { e, rows };
}

describe('gộp nguồn built-in < project (F05 R1, 02 §3.9)', () => {
  it('AC-05-15 (engine) F05 R1: trùng id → cả hai dòng overridden, built-in effective: false; dòng không trùng giữ nguyên', async () => {
    const src = fakeSource({ [SHA_A]: [file('implement.yaml', wf('implement', 'Bản nhóm')), file('fix.yaml', wf('fix', 'Sửa'))] });
    const { rows } = setup({ project: src.source });
    expect(await rows({ projectId: PID, includeShadowed: true })).toEqual([
      ['built-in', 'implement', 'Gốc', true, false],
      ['built-in', 'review', 'Review', false, true],
      ['project', 'implement', 'Bản nhóm', true, true],
      ['project', 'fix', 'Sửa', false, true],
    ]);
    // Không project → chỉ built-in, không đánh dấu ghi đè.
    expect(await rows({ includeShadowed: true })).toEqual([['built-in', 'implement', 'Gốc', false, true], ['built-in', 'review', 'Review', false, true]]);
  });

  it('F05 R5: get / preview theo source xem đúng dòng, kể cả dòng bị che; nguồn không có dòng đó → not_found', async () => {
    const src = fakeSource({ [SHA_A]: [file('implement.yaml', wf('implement', 'Bản nhóm', { steps: [step('a'), step('b')] }))] });
    const { e } = setup({ project: src.source });
    const at = { id: 'implement', projectId: PID } as const;
    expect(await e.call('workflow.get', { ...at, source: 'project' })).toMatchObject({ source: 'project', workflow: { title: 'Bản nhóm' } });
    expect(await e.call('workflow.get', { ...at, source: 'built-in' })).toMatchObject({ source: 'built-in', workflow: { title: 'Gốc' } });
    expect((await e.call('workflow.preview', { ...at, source: 'project' })).steps.map((s) => s.id)).toEqual(['a', 'b']);
    expect((await e.call('workflow.preview', { ...at, source: 'built-in' })).steps.map((s) => s.id)).toEqual(['s']);
    for (const bad of [{ ...at, id: 'review', source: 'project' }, { ...at, source: 'user' }, { id: 'implement', source: 'project' }] as const) {
      expect(await e.callError('workflow.get', bad), JSON.stringify(bad)).toMatchObject({ code: 'not_found', reason: 'workflow_not_found' });
    }
  });

  it('F05 R1, F02 R3: mặc định lời gọi của hộp thoại Session mới / CLI chỉ thấy built-in (bản session.create chạy), không đọc project', async () => {
    const src = fakeSource({ [SHA_A]: [file('implement.yaml', wf('implement', 'Bản nhóm', { steps: [step('a'), step('b')] })), file('fix.yaml', wf('fix', 'Sửa'))] });
    const { e, rows } = setup({ project: src.source });
    expect(await rows({ projectId: PID })).toEqual([['built-in', 'implement', 'Gốc', false, true], ['built-in', 'review', 'Review', false, true]]);
    expect((await e.call('workflow.get', { id: 'implement', projectId: PID })).source).toBe('built-in');
    expect((await e.call('workflow.preview', { id: 'implement', projectId: PID })).steps).toHaveLength(1);
    expect((await e.callError('workflow.get', { id: 'fix', projectId: PID })).code).toBe('not_found');
    expect(src.reads).toEqual([]);
  });

  it('F05 R1: bật projectInSessions → không includeShadowed / source thì thấy dòng có hiệu lực (bản project che built-in)', async () => {
    const src = fakeSource({ [SHA_A]: [file('implement.yaml', wf('implement', 'Bản nhóm'))] });
    const { e, rows } = setup({ project: src.source, projectInSessions: true });
    expect(await rows({ projectId: PID })).toEqual([['built-in', 'review', 'Review', false, true], ['project', 'implement', 'Bản nhóm', true, true]]);
    expect((await e.call('workflow.get', { id: 'implement', projectId: PID })).source).toBe('project');
    expect((await e.call('workflow.get', { id: 'review', projectId: PID })).source).toBe('built-in');
  });

  it('chưa nối nguồn project (không có git) → chỉ built-in, không lỗi', async () => {
    const { e, rows } = setup({});
    expect(await rows({ projectId: PID, includeShadowed: true })).toHaveLength(2);
    expect((await e.callError('workflow.get', { id: 'implement', projectId: PID, source: 'project' })).code).toBe('not_found');
  });
});

describe('file bị bỏ qua (02 §3.9b, Owner 2026-12-22)', () => {
  it('F05 R1: sai schema, major lạ, trùng id cùng nguồn, sai quy tắc, quá lớn → skipped { file, reason, message, major chỉ khi major lạ }; file tốt vẫn có', async () => {
    const src = fakeSource({
      [SHA_A]: [
        file('a.yaml', wf('fix', 'Sửa')),
        file('b.yaml', wf('fix', 'Sửa lần hai')),
        file('c.yaml', wf('la', 'Lạ', { khac: 1 })),
        file('d.yaml', wf('moi', 'Mới', { schema: 'aidev/workflow@2', truongMoi: true })),
        file('e.yaml', wf('ghi', 'Ghi', { workspace: 'none', steps: [step('s', { role: 'implementer', profile: 'workspace-write' })] })),
        file('f.yaml', wf('vai', 'Vai', { steps: [step('s', { profile: 'workspace-write' })] })),
        file('g.yaml', null),
        file('h.yaml', wf('checks', 'Sai loại', { schema: 'aidev/checks@2' })),
      ],
    }, [{ file: `${DIR}lon.yaml`, reason: 'too_large', message: 'File lớn hơn 64 KB' }]);
    const log: string[] = [];
    const { entries, skipped } = await layered(src.source, log).view(PID);
    expect(entries.filter((x) => x.source === 'project').map((x) => [x.workflow.id, x.workflow.title, x.configSha])).toEqual([['fix', 'Sửa', SHA_A]]);
    expect(skipped.map((s) => [s.file.slice(DIR.length), s.reason])).toEqual([
      ['lon.yaml', 'too_large'], ['b.yaml', 'duplicate_id'], ['c.yaml', 'invalid'], ['d.yaml', 'unsupported_major'],
      ['e.yaml', 'invalid'], ['f.yaml', 'invalid'], ['g.yaml', 'invalid'], ['h.yaml', 'invalid'],
    ]);
    // Đúng trường của contract (T-05-08, schema strict): `major` có và chỉ có ở `unsupported_major`.
    expect(skipped.flatMap((s) => ('major' in s ? [[s.reason, s.major]] : []))).toEqual([['unsupported_major', 2]]);
    expect(ENGINE_QUERIES['workflow.list'].output.safeParse({ items: [], skipped }).error).toBeUndefined();
    const message = (name: string) => skipped.find((s) => s.file === `${DIR}${name}`)?.message;
    expect(message('b.yaml')).toBe('trùng id fix');
    expect(message('d.yaml')).toBe('Cần aidev hỗ trợ workflow@2');
    expect(message('e.yaml')).toBe('workspace: write_needs_worktree');
    expect(message('f.yaml')).toContain('role_needs_implementer');
    expect(log).toEqual(skipped.map((s) => `${s.file} ${s.message}`));
  });

  it('F05 R1, 02 §3.9b: workflow.list trả skipped khi includeShadowed (kể cả []); lời gọi của hộp thoại Session mới không có trường này', async () => {
    const bad = [file('hong.yaml', null), file('moi.yaml', wf('moi', 'Mới', { schema: 'aidev/workflow@9999' }))];
    const src = fakeSource({ [SHA_A]: bad, [SHA_B]: [file('ok.yaml', wf('ok', 'Tốt'))] });
    const { e } = setup({ project: src.source });
    const all = { projectId: PID, includeShadowed: true } as const;
    expect((await e.call('workflow.list', all)).skipped).toEqual([
      { file: `${DIR}hong.yaml`, reason: 'invalid', message: expect.any(String) },
      { file: `${DIR}moi.yaml`, reason: 'unsupported_major', major: 9999, message: 'Cần aidev hỗ trợ workflow@9999' },
    ]);
    expect(await e.call('workflow.list', { projectId: PID })).not.toHaveProperty('skipped');
    expect((await e.call('workflow.list', { includeShadowed: true })).skipped).toEqual([]);
    src.head = SHA_B;
    expect((await e.call('workflow.list', all)).skipped).toEqual([]);
    // Bật `projectInSessions`: hộp thoại đọc nguồn project nhưng vẫn không nhận danh sách này.
    src.head = SHA_A;
    expect(await setup({ project: src.source, projectInSessions: true }).e.call('workflow.list', { projectId: PID })).not.toHaveProperty('skipped');
  });

  it('T-05-59: file không được đọc xếp sau file hỏng, tổng không quá trần, log cũng dừng ở trần; tên file quá dài bị cắt', async () => {
    const many = Array.from({ length: SKIPPED_LIMITS.items + 50 }, (_, i): WorkflowSkipped => ({ file: `${DIR}${i}.yml`, reason: 'yml_extension', message: 'đuôi .yml' }));
    const src = fakeSource({ [SHA_A]: [file('hong.yaml', null)] }, many);
    const invalid: string[] = [];
    const { skipped } = await layered(src.source, invalid).view(PID);
    expect(skipped).toHaveLength(SKIPPED_LIMITS.items);
    expect(skipped[0]).toMatchObject({ file: `${DIR}hong.yaml`, reason: 'invalid' });
    expect(invalid).toHaveLength(SKIPPED_LIMITS.items);
    expect(overLimitSkips(['x'.repeat(SKIPPED_LIMITS.file + 100)])[0]?.file.length).toBeLessThanOrEqual(SKIPPED_LIMITS.file);
  });

  it('F05 R1: bản project hỏng cùng id không che built-in; xem đúng dòng project → workflow_invalid kèm fieldErrors', async () => {
    const src = fakeSource({ [SHA_A]: [file('implement.yaml', wf('implement', 'Hỏng', { workspace: 'none', steps: [step('s', { role: 'implementer', profile: 'workspace-write' })] }))] });
    const { e, rows } = setup({ project: src.source, projectInSessions: true });
    expect((await rows({ projectId: PID, includeShadowed: true }))[0]).toEqual(['built-in', 'implement', 'Gốc', false, true]);
    expect((await e.call('workflow.get', { id: 'implement', projectId: PID })).source).toBe('built-in');
    expect(await e.callError('workflow.get', { id: 'implement', projectId: PID, source: 'project' })).toMatchObject({ reason: 'workflow_invalid', fieldErrors: { workspace: 'write_needs_worktree' } });
  });

  it('dữ liệu repo không tin cậy: tên file / lý do bỏ ký tự điều khiển, cắt ngắn, tối đa 500 mục; cấu trúc lặp vòng chỉ hỏng file đó', async () => {
    const loop: Record<string, unknown> = { type: 'object' };
    loop['properties'] = { x: loop };
    const src = fakeSource({
      [SHA_A]: [
        file(`x\u001b[31m\n\u202e${'d'.repeat(2000)}.yaml`, wf('dai', 'Dài', { [`a\n${'k'.repeat(5000)}`]: 1 })),
        file('loop.yaml', wf('loop', 'Vòng', { steps: [{ id: 's', uses: 'x', with: loop }] })),
        ...Array.from({ length: 510 }, (_, i) => file(`n${i}.yaml`, null)),
        file('ok.yaml', wf('ok', 'Tốt')),
      ],
    });
    const { entries, skipped } = await layered(src.source).view(PID);
    expect(entries.at(-1)?.workflow.id).toBe('ok');
    expect(skipped).toHaveLength(500);
    expect(skipped[0]).toMatchObject({ reason: 'invalid', file: expect.stringMatching(/^.{1023}…$/), message: expect.stringMatching(/^Unrecognized key: "a k{120,}…$/) });
    expect(skipped[0]?.message.length).toBeLessThanOrEqual(160);
    expect(skipped[1]).toEqual({ file: `${DIR}loop.yaml`, reason: 'invalid', message: 'cấu trúc lồng quá sâu hoặc lặp vòng' });
    expect(skipped.map((s) => s.file + s.message).join('')).not.toMatch(/[\p{Cc}\p{Cf}]/u);
    // Repo cố tình đặt tên dài, nhiều file: output vẫn qua schema, danh sách workflow không bị hỏng theo.
    expect(ENGINE_QUERIES['workflow.list'].output.safeParse({ items: [], skipped }).error).toBeUndefined();
  });
});

describe('cache theo (projectId, configSha) và lỗi đọc (T-05-02)', () => {
  it('F05 R3: cùng commit không đọc lại; commit cấu hình đổi → nạp lại; project khác đọc riêng', async () => {
    const src = fakeSource({ [SHA_A]: [file('a.yaml', wf('mot', 'Một'))], [SHA_B]: [file('a.yaml', wf('mot', 'Hai'))] });
    const cat = layered(src.source);
    const title = async (p = PID) => (await cat.view(p)).entries.at(-1)?.workflow.title;
    expect(await Promise.all([title(), title()])).toEqual(['Một', 'Một']);
    expect(await title()).toBe('Một');
    expect(src.reads).toEqual(['1@a']);
    src.head = SHA_B;
    expect(await title()).toBe('Hai');
    expect(await title(PID2)).toBe('Hai');
    expect(src.reads).toEqual(['1@a', '1@b', '2@b']);
  });

  it('cache có trần 16: commit cũ nhất bị đẩy ra thì đọc lại, commit mới vẫn giữ', async () => {
    const shas = Array.from({ length: 17 }, (_, i) => i.toString(16).padStart(2, '0').repeat(20));
    const src = fakeSource(Object.fromEntries(shas.map((s) => [s, [file('a.yaml', wf('mot', s))]])));
    const cat = layered(src.source);
    const find = (at: string | undefined) => cat.find('mot', { projectId: PID, source: 'project', ...(at ? { at } : {}) });
    for (const at of shas) await find(at);
    await find(shas[16]);
    expect(src.reads).toHaveLength(17);
    await find(shas[0]);
    expect(src.reads).toHaveLength(18);
  });

  it('AC-05-15 (engine): đọc project lỗi → chỉ lời gọi cần project lỗi, built-in vẫn đọc được như màn Workflows gọi lại; hết lỗi thì đọc lại', async () => {
    const src = fakeSource({ [SHA_A]: [file('a.yaml', wf('mot', 'Một'))] });
    const { e, rows } = setup({ project: src.source });
    const all = { projectId: PID, includeShadowed: true } as const;
    // Không có commit cấu hình; commit không đọc được.
    for (const head of [null, SHA_B]) {
      src.head = head;
      expect(await e.callError('workflow.list', all)).toMatchObject({ code: 'not_found', reason: 'config_commit_not_found' });
    }
    src.head = SHA_A;
    src.fail = true;
    await expect(e.call('workflow.list', all)).rejects.toThrow('git hỏng');
    expect(await rows({ includeShadowed: true })).toHaveLength(2);
    expect(await rows({ projectId: PID })).toHaveLength(2);
    expect((await e.call('workflow.get', { id: 'implement', projectId: PID, source: 'built-in' })).source).toBe('built-in');
    src.fail = false;
    expect(await rows(all)).toHaveLength(3);
  });
});

describe('workflow.preview của nguồn project: cùng commit với base (02 §3.9)', () => {
  const ports = (sha: string | null): PreviewPorts => ({
    project: async () => ({ base: sha === null ? null : { kind: 'local', ref: 'x', sha, fetchedAt: null, stale: false, configDiffersFromTeam: false }, warnings: [], teamRestrictions: null }),
  });
  const write = (title: string, id: string) => wf('fix', title, { steps: [step(id, { role: 'implementer', profile: 'workspace-write' })] });

  it('F05 R5: base khác commit cấu hình mặc định → bước đọc lại ở base; base không có workflow → not_found; chưa biết base → bản mặc định', async () => {
    const EMPTY = 'c'.repeat(40);
    const src = fakeSource({ [SHA_A]: [file('fix.yaml', write('Một', 'cu'))], [SHA_B]: [file('fix.yaml', write('Hai', 'moi'))], [EMPTY]: [] });
    const input = { id: 'fix', projectId: PID, source: 'project', params: {}, base: { kind: 'local', branch: 'x' } } as const;
    const steps = async (sha: string | null) => {
      const out = await setup({ project: src.source, preview: ports(sha) }).e.call('workflow.preview', input);
      expect(ENGINE_QUERIES['workflow.preview'].output.safeParse(out).success).toBe(true);
      return [out.steps.map((s) => s.id), out.base?.sha ?? null];
    };
    expect(await steps(SHA_B)).toEqual([['moi'], SHA_B]);
    expect(await steps(SHA_A)).toEqual([['cu'], SHA_A]);
    expect(await steps(null)).toEqual([['cu'], null]);
    expect((await setup({ project: src.source, preview: ports(EMPTY) }).e.callError('workflow.preview', input)).code).toBe('not_found');
  });
});

describe('bản mà session chạy: `effective`, `workflow.list / get / preview` ở base (T-05-12)', () => {
  const write = (title: string, id = 's') => wf('fix', title, { steps: [step(id, { role: 'implementer', profile: 'workspace-write' })] });
  const make = (src: ReturnType<typeof fakeSource>, projectInSessions = true) =>
    createLayeredCatalog(createWorkflowCatalog({ source: { builtIns: () => [...BUILT_IN, { file: 'chat.yaml', data: wf('chat', 'Chat') }, { file: 'ghi.yaml', data: { ...write('Ghi'), id: 'ghi' } }] } }), { project: src.source, projectInSessions });

  it('AC-05-16 (danh mục): bật cờ → bản project che built-in ở đúng commit hỏi; kết quả mang commit đã đọc, kể cả khi ra built-in; hash là mã của bản đó', async () => {
    const src = fakeSource({ [SHA_A]: [file('i.yaml', wf('implement', 'Bản A'))], [SHA_B]: [] });
    const cat = make(src);
    const at = async (id: string, sha?: string) => {
      const e = await cat.effective(id, { projectId: PID, at: sha });
      return [e.source, e.workflow.title, e.configSha];
    };
    expect(await at('implement')).toEqual(['project', 'Bản A', SHA_A]);
    expect(await at('implement', SHA_B)).toEqual(['built-in', 'Gốc', SHA_B]);
    expect(await at('review')).toEqual(['built-in', 'Review', SHA_A]);
    expect((await cat.effective('implement', { projectId: PID })).hash).not.toBe((await cat.effective('implement', { projectId: PID, at: SHA_B })).hash);
    await expect(at('khong')).rejects.toMatchObject({ error: { reason: 'workflow_not_found' } });
    // Không project: chỉ built-in, không đọc git.
    src.reads.length = 0;
    expect(await cat.effective('implement', {})).toMatchObject({ source: 'built-in' });
    expect(src.reads).toEqual([]);
  });

  it('AC-05-19 (danh mục): chat không đọc nguồn project, cả khi git lỗi', async () => {
    const src = fakeSource({ [SHA_A]: [file('chat.yaml', wf('chat', 'Của repo'))] });
    src.fail = true;
    const e = await make(src).effective('chat', { projectId: PID, at: SHA_A });
    expect([e.source, e.workflow.title, e.configSha, src.reads]).toEqual(['built-in', 'Chat', undefined, []]);
  });

  it('cờ tắt → `effective` chỉ thấy built-in, không đọc project, không có commit', async () => {
    const src = fakeSource({ [SHA_A]: [file('i.yaml', wf('implement', 'Bản A'))] });
    const e = await make(src, false).effective('implement', { projectId: PID, at: SHA_A });
    expect([e.source, e.workflow.title, e.configSha, src.reads]).toEqual(['built-in', 'Gốc', undefined, []]);
  });

  it('02 §3.9: đọc git lỗi → ném, không trả built-in cùng id; chưa có commit cấu hình → chỉ workflow có worktree đi tiếp (sẽ tra lại ở base sau khi fetch)', async () => {
    const src = fakeSource({ [SHA_A]: [] });
    src.fail = true;
    await expect(make(src).effective('implement', { projectId: PID })).rejects.toThrow('git hỏng');
    src.fail = false;
    src.head = null;
    expect(await make(src).effective('ghi', { projectId: PID })).toMatchObject({ source: 'built-in' });
    expect((await make(src).effective('ghi', { projectId: PID })).configSha).toBeUndefined();
    for (const id of ['implement', 'fix']) await expect(make(src).effective(id, { projectId: PID }), id).rejects.toMatchObject({ error: { reason: 'config_commit_not_found' } });
  });

  const info = (sha: string | null) => ({ base: sha === null ? null : { kind: 'remote' as const, ref: 'origin/x', sha, fetchedAt: null, stale: true, configDiffersFromTeam: false }, warnings: [], teamRestrictions: null });

  it('AC-02-06: Xem trước tra ở base bất kể nguồn (base thêm hoặc bỏ bản project); trả đúng bản và tin cậy của nó', async () => {
    const src = fakeSource({ [SHA_A]: [], [SHA_B]: [file('g.yaml', { ...write('Bản nhóm', 'moi'), id: 'ghi' })] });
    const builtIns = () => [{ file: 'ghi.yaml', data: { ...write('Ghi', 'cu'), id: 'ghi' } }];
    let base: string | null = SHA_B;
    let trusted = false;
    const asked: unknown[] = [];
    const layers: (string | undefined)[] = [];
    const { e } = setup({
      source: { builtIns }, project: src.source, projectInSessions: true,
      preview: { project: async () => info(base), trusted: async (r) => (asked.push([r.projectId, r.entry.workflow.title, r.sha]), trusted) },
      agents: { roleOverrides: () => ({}), projectRoles: async (_id, at) => (layers.push(at), null), restrictProviders: async (_id, at) => (layers.push(at), null), readScope: async (_id, at) => (layers.push(at), { readScope: 'worktree' }) },
    });
    const preview = async (over: object = {}) => {
      const p = await e.call('workflow.preview', { id: 'ghi', projectId: PID, params: {}, ...over });
      expect(ENGINE_QUERIES['workflow.preview'].output.safeParse(p).error).toBeUndefined();
      return [p.steps[0]?.id, p.workflow?.source, p.workflow?.configSha, p.trust];
    };
    expect(await preview()).toEqual(['moi', 'project', SHA_B, 'untrusted']);
    trusted = true;
    expect(await preview()).toEqual(['moi', 'project', SHA_B, 'trusted']);
    expect(asked[0]).toEqual([PID, 'Bản nhóm', SHA_B]);
    // Vai trò, ràng buộc đọc ở cùng commit.
    expect(new Set(layers)).toEqual(new Set([SHA_B]));
    src.head = SHA_B;
    base = SHA_A;
    expect(await preview()).toEqual(['cu', 'built-in', SHA_A, 'not_required']);
    expect(await preview({ source: 'built-in' })).toEqual(['cu', 'built-in', SHA_A, 'not_required']);
    // Mã trả về đúng là mã của `workflow.get`, để gửi lại ở `expectedWorkflow`.
    base = SHA_B;
    const { hash } = await e.call('workflow.get', { id: 'ghi', projectId: PID });
    expect((await e.call('workflow.preview', { id: 'ghi', projectId: PID, params: {} })).workflow?.hash).toBe(hash);
  });

  it('chọn base → biết base trước rồi mới tra: workflow chỉ có ở nhánh đó vẫn xem được, kể cả không có worktree; chưa nối phép kiểm → untrusted', async () => {
    const src = fakeSource({ [SHA_A]: [], [SHA_B]: [file('x.yaml', wf('xem', 'Chỉ ở nhánh'))] });
    const { e, rows } = setup({ project: src.source, projectInSessions: true, preview: { project: async (r) => info(r.base ? SHA_B : null), baseSha: async (_id, b) => (b.branch === 'dev' ? SHA_B : null) } });
    const base = { kind: 'remote', branch: 'dev' } as const;
    expect(await e.call('workflow.preview', { id: 'xem', projectId: PID, params: {}, base })).toMatchObject({ base: null, trust: 'untrusted', workflow: { source: 'project', configSha: SHA_B } });
    expect((await e.callError('workflow.preview', { id: 'xem', projectId: PID, params: {} })).code).toBe('not_found');
    // `workflow.list` nhận `base` như vậy.
    const ids = async (input: object) => (await rows({ projectId: PID, ...input } as never)).map((r) => r[1]);
    expect(await ids({})).toEqual(['implement', 'review']);
    expect(await ids({ base })).toEqual(['implement', 'review', 'xem']);
    expect(await e.callError('workflow.list', { projectId: PID, base: { ...base, branch: 'la' } })).toMatchObject({ reason: 'config_commit_not_found' });
  });

  it('cờ tắt: Xem trước của built-in không có worktree bỏ qua base như session; có worktree thì nhận base', async () => {
    const asked: unknown[] = [];
    const { e } = setup({
      source: { builtIns: () => [...BUILT_IN, { file: 'ghi.yaml', data: { ...write('Ghi'), id: 'ghi' } }] }, project: fakeSource({}).source,
      preview: { project: async (r) => (asked.push([r.workspace, r.base?.branch]), info(r.workspace ? SHA_B : null)) },
    });
    for (const id of ['implement', 'ghi']) await e.call('workflow.preview', { id, projectId: PID, params: {}, base: { kind: 'local', branch: 'dev' } });
    expect(asked).toEqual([[false, undefined], [true, 'dev']]);
  });

  it('cờ tắt: `base` không làm hộp thoại thấy bản project; Xem trước trả bản built-in, không cần tin cậy; màn Workflows vẫn xem được bản project', async () => {
    const src = fakeSource({ [SHA_A]: [file('i.yaml', wf('implement', 'Bản A'))], [SHA_B]: [file('i.yaml', wf('implement', 'Bản B'))] });
    const { e, rows } = setup({ project: src.source, preview: { project: async (r) => info(r.workspace ? SHA_B : null), baseSha: async () => SHA_B, trusted: async () => true } });
    const base = { kind: 'remote', branch: 'dev' } as const;
    expect((await rows({ projectId: PID, base } as never)).map((r) => r[2])).toEqual(['Gốc', 'Review']);
    expect(await e.call('workflow.preview', { id: 'implement', projectId: PID, params: {}, base })).toMatchObject({ trust: 'not_required', workflow: { source: 'built-in' } });
    expect(src.reads).toEqual([]);
    expect((await rows({ projectId: PID, includeShadowed: true, base } as never)).map((r) => r[2])).toEqual(['Gốc', 'Review', 'Bản B']);
    expect(await e.call('workflow.preview', { id: 'implement', projectId: PID, source: 'project', params: {}, base })).toMatchObject({ trust: 'trusted', workflow: { source: 'project', configSha: SHA_B } });
  });
});
