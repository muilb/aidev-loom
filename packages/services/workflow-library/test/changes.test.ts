// T-06-63: `changes` lúc nạp, ở màn soạn và Xem trước (02 §3.8 quy tắc 11; F06 R19). Mọi workflow ở đây do người dùng tự viết.
import fs from 'node:fs';
import { WorkflowSchema, type WorkflowSource } from '@aidev/contracts';
import { describe, expect, it } from 'vitest';
import { loadCatalog, staticNotices } from '@aidev/service-workflow-catalog';
import { validateDraft } from '../src/validate.ts';

type Obj = Record<string, unknown>;
const code = (id = 'code'): Obj => ({ id, uses: 'agent', with: { role: 'implementer', profile: 'workspace-write', prompt: 'x' } });
const soat = (changes: string | undefined = 'session', over: Obj = {}): Obj => ({ id: 'soat', uses: 'agent', with: { role: 'reviewer', profile: 'read-only', prompt: 'x', ...(changes ? { changes } : {}) }, ...over });
const commit: Obj = { id: 'commit', uses: 'git.commit', with: { message: 'x' } };
const flow = (steps: Obj[], over: Obj = {}): Obj => ({ schema: 'aidev/workflow@1', id: 'tu-viet', title: 'Tự viết', ...over, steps });
function load(data: Obj, source: WorkflowSource = 'user') {
  let out: Record<string, string> | string | null = null;
  loadCatalog([{ file: 'f.yaml', data }], (_f, message, { rejected }) => { out = rejected?.fieldErrors ?? message; }, undefined, source);
  return out as Record<string, string> | string | null;
}

describe('quy tắc 11', () => {
  it('có worktree → dùng được ở mọi nguồn, mọi kiểu', () => {
    for (const s of ['built-in', 'user', 'project'] as const) for (const c of ['off', 'session', 'round', 'both']) expect(load(flow([code(), commit, soat(c)]), s)).toBeNull();
    expect(load(flow([soat()], { workspace: 'worktree' }))).toBeNull();
  });

  it('AC-06-51: workspace none, hoặc không khai mà không có bước ghi file → lỗi; `off` thì không', () => {
    expect(load(flow([soat()], { workspace: 'none' }))).toEqual({ 'steps.0.with.changes': 'changes_needs_worktree' });
    expect(load(flow([soat()]))).toEqual({ 'steps.0.with.changes': 'changes_needs_worktree' });
    expect(load(flow([soat('off')], { workspace: 'none' }))).toBeNull();
  });

  it('bước chat, giá trị lạ, bước loại khác → lỗi', () => {
    const issues = (s: Obj) => WorkflowSchema.safeParse(flow([s], { workspace: 'worktree' })).error?.issues.map((i) => [i.path.join('.'), i.message]);
    expect(issues(soat('session', { loop: 'input' }))).toEqual([['steps.0.with.changes', 'changes_no_loop']]);
    expect(issues(soat('off', { loop: 'input' }))).toBeUndefined();
    expect(issues(soat('tatca'))?.[0]?.[0]).toBe('steps.0.with.changes');
    expect(load(flow([code(), { id: 'k', uses: 'check', with: { checks: ['unit'], changes: 'session' } }]))).not.toBeNull();
  });
});

describe('AC-06-54: lưu ý changes_not_committed', () => {
  const notes = (...steps: Obj[]) => staticNotices(WorkflowSchema.parse(flow(steps, { workspace: 'worktree' }))).filter((n) => n.code === 'changes_not_committed');
  it('nêu bước ghi file gần nhất; có git.commit ở giữa thì hết', () => {
    expect(notes(code('a'), code('b'), soat())).toEqual([{ code: 'changes_not_committed', stepId: 'soat', after: 'b' }]);
    expect(notes(code(), commit, soat())).toEqual([]);
    expect(notes(code(), commit, code('sua'), soat())).toEqual([{ code: 'changes_not_committed', stepId: 'soat', after: 'sua' }]);
    expect(notes(code(), soat('off'))).toEqual([]);
    expect(notes(soat(), code())).toEqual([]);
  });

  it('không chặn; màn soạn hiện ở dòng changes', async () => {
    expect(load(flow([code(), soat()]))).toBeNull();
    const yaml = `schema: aidev/workflow@1
id: tu-viet
title: T
steps:
  - id: code
    uses: agent
    with: { role: implementer, profile: workspace-write, prompt: x }
  - id: soat
    uses: agent
    with:
      role: reviewer
      profile: read-only
      prompt: x
      changes: round
`;
    const { issues } = await validateDraft({ yaml }, { promptText: () => Promise.resolve(null) });
    expect(issues.map((i) => [i.line, i.severity, i.code])).toEqual([[14, 'warning', 'changes_not_committed']]);
  });
});

it('file mẫu của tài liệu hướng dẫn nạp được ở repo, không có lỗi hay lưu ý nào', async () => {
  const yaml = fs.readFileSync(new URL('../../../../docs/mau/soat-theo-luat-chung.yaml', import.meta.url), 'utf8');
  const { issues } = await validateDraft({ yaml }, { promptText: () => Promise.resolve(null) });
  expect(issues).toEqual([]);
});
