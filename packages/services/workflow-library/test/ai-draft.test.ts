// T-05-43 (F05 R12; AC-05-21, AC-05-22): `workflow.validate` với `author: 'ai'` thêm luật riêng, chỉ siết; `grants` có ở mọi bản đọc được.
import { createProviderRegistry } from '@aidev/kernel';
import { claudeLike, kernelEnv } from '@aidev/kernel/testing';
import { registerSettingsHandlers } from '@aidev/service-settings';
import { afterEach, describe, expect, it } from 'vitest';
import { registerWorkflowLibraryHandlers } from '../src/index.ts';

let env: ReturnType<typeof kernelEnv> | undefined;
afterEach(() => {
  env?.close();
  env = undefined;
});

function setup() {
  const providers = createProviderRegistry();
  providers.register(claudeLike());
  env = kernelEnv({ providers });
  registerSettingsHandlers(env.router, { systemLocales: ['vi-VN'] });
  registerWorkflowLibraryHandlers(env.router, { promptText: () => Promise.resolve('x') });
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
