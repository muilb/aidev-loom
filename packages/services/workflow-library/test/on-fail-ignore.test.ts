// T-15-31: dùng `on_fail: ignore` sai chỗ thì báo ngay lúc nạp và lúc soạn (02 §3.8 quy tắc 12). Mọi workflow ở đây do người dùng tự viết.
import type { WorkflowSource } from '@aidev/contracts';
import { describe, expect, it } from 'vitest';
import { loadCatalog } from '@aidev/service-workflow-catalog';
import { stringify } from 'yaml';
import { validateDraft } from '../src/validate.ts';

type Obj = Record<string, unknown>;
const agent = (id: string, over: Obj = {}, config: Obj = {}): Obj => ({ id, uses: 'agent', ...over, with: { role: 'planner', profile: 'read-only', prompt: 'x', ...config } });
const phu = (over: Obj = {}, config: Obj = {}) => agent('tom-tat', { on_fail: 'ignore', ...over }, config);

/** `fieldErrors` khi file bị bỏ; câu của luật khi chưa qua schema; null khi dùng được. */
function load(steps: Obj[], source: WorkflowSource = 'user') {
  let out: Record<string, string> | string | null = null;
  const data = { schema: 'aidev/workflow@1', id: 'tu-viet', title: 'Tự viết', workspace: 'worktree', steps };
  loadCatalog([{ file: 'f.yaml', data }], (_f, message, { rejected }) => { out = rejected?.fieldErrors ?? message; }, undefined, source);
  return out as Record<string, string> | string | null;
}

describe('on_fail: ignore', () => {
  it('bước agent không ghi file → dùng được ở mọi nguồn, ở giữa hay ở cuối', () => {
    for (const s of ['built-in', 'user', 'project'] as const) {
      expect(load([phu(), agent('sau')], s)).toBeNull();
      expect(load([agent('dau'), phu({ when: 'steps.dau.output.finalText' }, { profile: 'none', memory: 'off' })], s)).toBeNull();
    }
  });

  it.each<[string, Obj, string]>([
    ['bước check', { id: 'test', uses: 'check', on_fail: 'ignore', with: { checks: ['unit'] } }, 'ignore_agent_only'],
    ['bước chat', phu({ loop: 'input' }), 'ignore_agent_only'],
    ['bước ghi file', phu({}, { role: 'implementer', profile: 'workspace-write' }), 'ignore_no_writes'],
    ['bước có fail_when', phu({ fail_when: 'output.structured.ok == false' }, { output_schema: { type: 'object', properties: { ok: { type: 'boolean' } }, required: ['ok'], additionalProperties: false } }), 'ignore_no_fail_when'],
  ])('%s → lỗi ở đúng on_fail', (_n, step, code) => {
    expect(load([step])).toBe(`steps.0.on_fail: ${code}`);
  });

  it.each<[string, Obj]>([
    ['prompt', agent('sau', {}, { prompt: 'dựa vào {{ steps.tom-tat.output.finalText }}' })],
    ['when', agent('sau', { when: 'steps.tom-tat.output.finalText' })],
    ['chỗ sâu trong with', { id: 'hoi', uses: 'git.commit', with: { message: '{{steps.tom-tat.output.structured.x}}' } }],
  ])('bước sau lấy output ở %s → lỗi', (_n, later) => {
    expect(load([phu(), agent('giua'), later])).toEqual({ 'steps.0.on_fail': 'ignore_output_used' });
  });

  it('bước sau lấy output ở file prompt → màn soạn báo ở đúng dòng on_fail, nêu tên bước; đã báo vì YAML thì không báo lại', async () => {
    const check = (...later: Obj[]) => validateDraft(
      { yaml: stringify({ schema: 'aidev/workflow@1', id: 'tu-viet', title: 'Tự viết', steps: [phu(), ...later] }), prompts: [{ path: 'prompts/sau.md', text: 'dựa vào {{ steps.tom-tat.output.finalText }}' }] },
      { promptText: () => Promise.resolve(null) },
    );
    const sau = { id: 'sau', uses: 'agent', with: { role: 'planner', profile: 'read-only', prompt_file: 'prompts/sau.md' } };
    const loi = { severity: 'error', code: 'ignore_output_used', path: ['steps', 0, 'on_fail'], line: 7, message: 'bước tom-tat có on_fail ignore nhưng bước sau lấy output của nó: sau' };
    expect((await check(sau)).issues).toEqual([expect.objectContaining(loi)]);
    expect((await check({ ...sau, when: 'steps.tom-tat.output.finalText' })).issues).toEqual([expect.objectContaining(loi)]);
  });

  it('bước sau chỉ xem status → dùng được; bước tên gần giống không bị nhầm', () => {
    expect(load([phu(), agent('sau', { when: 'steps.tom-tat.status == passed' })])).toBeNull();
    expect(load([phu(), agent('tom-tat-2'), agent('sau', {}, { prompt: '{{ steps.tom-tat-2.output.finalText }}' })])).toBeNull();
  });
});
