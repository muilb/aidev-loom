// T-05-43 (F05 R12; AC-05-21, AC-05-22): `workflow.validate` với `author: 'ai'` thêm luật riêng, chỉ siết; `grants` có ở mọi bản đọc được.
import { type Workflow, WorkflowSchema } from '@aidev/contracts';
import { createProviderRegistry } from '@aidev/kernel';
import { claudeLike, kernelEnv } from '@aidev/kernel/testing';
import { registerSettingsHandlers } from '@aidev/service-settings';
import { afterEach, describe, expect, it } from 'vitest';
import { registerWorkflowLibraryHandlers } from '../src/index.ts';
import { readYaml } from '../src/parse.ts';

let env: ReturnType<typeof kernelEnv> | undefined;
afterEach(() => {
  env?.close();
  env = undefined;
});

function setup(saved?: Workflow) {
  const providers = createProviderRegistry();
  providers.register(claudeLike());
  env = kernelEnv({ providers });
  registerSettingsHandlers(env.router, { systemLocales: ['vi-VN'] });
  registerWorkflowLibraryHandlers(env.router, { promptText: () => Promise.resolve('x'), saved: (id) => Promise.resolve(saved?.id === id ? saved : null) });
  return env;
}

const DRAFT = `schema: aidev/workflow@1
id: thu
title: Thử
budget: { turns: 50 }
steps:
  - id: sua
    uses: agent
    with:
      role: implementer
      profile: workspace-write
      agent: claude/opus
      prompt_file: prompts/a.md
  - id: pr
    uses: git.pr
`;

describe('bản nháp do AI viết (T-05-43)', () => {
  it('AC-05-22: author ai → lỗi ở đúng dòng; vắng author → không có lỗi nào trong số đó', async () => {
    const e = setup();
    const { session } = (await e.call('settings.get', {})).budget;
    await e.call('settings.update', { budget: { session: { ...session, turns: 40 } } });
    const ai = (await e.call('workflow.validate', { yaml: DRAFT, author: 'ai' })).issues.filter((i) => i.code.startsWith('ai_'));
    expect(ai.map((i) => [i.line, i.severity, i.code])).toEqual([
      [4, 'error', 'ai_budget'], [11, 'error', 'ai_model'], [14, 'error', 'ai_pr_without_check'], [14, 'error', 'ai_pr_without_approval'],
    ]);
    expect((await e.call('workflow.validate', { yaml: DRAFT })).issues.filter((i) => i.code.startsWith('ai_'))).toEqual([]);
  });

  it('AC-05-22: bản sửa của workflow đang lưu → chỗ đã có sẵn chỉ là cảnh báo, chỗ mới vẫn là lỗi; `id` khác thì chịu đủ luật', async () => {
    const doc = readYaml(DRAFT);
    const e = setup(WorkflowSchema.parse('data' in doc && doc.data));
    const of = async (yaml: string) => (await e.call('workflow.validate', { yaml, author: 'ai' })).issues.filter((i) => i.code.startsWith('ai_')).map((i) => [i.line, i.severity, i.code]);
    expect(await of(DRAFT.replace('Thử', 'Tên khác'))).toEqual([[11, 'warning', 'ai_model'], [14, 'warning', 'ai_pr_without_check']]);
    expect(await of(DRAFT.replace('opus', 'sonnet'))).toEqual([[11, 'error', 'ai_model'], [14, 'warning', 'ai_pr_without_check']]);
    expect((await of(DRAFT.replace('id: thu', 'id: khac'))).map(([, severity]) => severity)).toEqual(['error', 'error', 'error']);
    expect((await e.call('workflow.validate', { yaml: DRAFT, author: 'ai' })).issues.map((i) => i.code)).toContain('pr_without_approval');
  });

  it('F05 R12: bản sửa bỏ một bước duyệt vốn luôn chạy, hay thêm `when` → cảnh báo nêu tên bước, kể cả khi không có gì bị chặn', async () => {
    const [head = ''] = DRAFT.split('  - id: pr');
    const duyet = '  - id: duyet\n    uses: approval\n';
    const doc = readYaml(`${head}${duyet}`);
    const e = setup(WorkflowSchema.parse('data' in doc && doc.data));
    const of = async (yaml: string, author?: 'ai') => (await e.call('workflow.validate', { yaml, ...(author ? { author } : {}) })).issues.filter((i) => i.code.startsWith('guard_')).map((i) => [i.line, i.severity, i.code, i.message]);
    expect(await of(head, 'ai')).toEqual([[5, 'warning', 'guard_removed', 'bản sửa bỏ một bước vốn luôn chạy: duyet']]);
    expect(await of(`${head}${duyet}    when: steps.sua.status == passed\n`, 'ai')).toEqual([[15, 'warning', 'guard_sometimes', 'bản sửa làm bước vốn luôn chạy có lúc không chạy: duyet']]);
    expect(await of(`${head}  - id: pr\n    uses: git.pr\n${duyet}    on_fail: continue\n`, 'ai')).toEqual([
      [16, 'warning', 'guard_after_pr', 'bản sửa tạo PR trước khi chạy bước: duyet'], [17, 'warning', 'guard_continues', 'bản sửa cho workflow chạy tiếp khi bước này không đạt: duyet'],
    ]);
    expect([await of(`${head}${duyet}`, 'ai'), await of(head), await of(head.replace('id: thu', 'id: khac'), 'ai')]).toEqual([[], [], []]);
  });

  it('AC-05-22: author ai chỉ thêm lỗi, mọi lỗi và cảnh báo của bản thường vẫn còn', async () => {
    const e = setup();
    const yaml = DRAFT.replace('uses: git.pr', 'uses: git.prr');
    const codes = async (author?: 'ai') => (await e.call('workflow.validate', { yaml, ...(author ? { author } : {}) })).issues.map((i) => i.code);
    expect(await codes()).toContain('unknown_step_type');
    expect(await codes('ai')).toEqual(expect.arrayContaining(await codes()));
  });

  it('AC-05-21: grants nói đúng bước sửa file, mở PR, chờ duyệt và file prompt; bản chưa đọc được thì không có', async () => {
    const e = setup();
    expect((await e.call('workflow.validate', { yaml: DRAFT })).grants).toEqual({ edits: ['sua'], prs: ['pr'], approvals: [], promptFiles: ['prompts/a.md'], checks: [], commands: [], skills: [] });
    const prompts = [{ path: 'prompts/a.md', text: '/sua-loi {{params.x}}' }];
    expect((await e.call('workflow.validate', { yaml: DRAFT, prompts })).grants?.commands).toEqual(['sua-loi']);
    expect(await e.call('workflow.validate', { yaml: 'a: [', author: 'ai' })).not.toHaveProperty('grants');
  });
});
