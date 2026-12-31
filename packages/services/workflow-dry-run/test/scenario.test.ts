// Kịch bản và nguồn của chạy thử, xét trước khi chạy bước nào (F05 R7; AC-05-11). Luồng chạy thật ở `engine-host/test/dry-run.test.ts`.
import type { ApiFailure, DryRunScenario } from '@aidev/contracts';
import { expect, it, vi } from 'vitest';
import type { DryRunPort } from '../src/index.ts';
import { dryRunDraft } from '../src/scenario.ts';

const yaml = (head = 'id: thu') => `schema: aidev/workflow@1\n${head}\ntitle: Thử\nsteps:
  - id: loai
    uses: decide
    with: { state: x, question: { type: choice, instructions: x, options: { docs: a, code: b } }, on_uncertain: human }
  - id: duyet
    uses: approval
    with: { title: Duyệt }
`;

function run(text: string, scenario: Partial<DryRunScenario> = {}) {
  const dryRun = vi.fn<DryRunPort>(() => Promise.resolve({ runs: [], end: { state: 'succeeded', reason: null } }));
  const out = dryRunDraft({ yaml: text }, { params: {}, fail: {}, labels: {}, ...scenario }, { promptText: () => Promise.resolve(null), dryRun });
  return { dryRun, failed: () => out.then(() => null, (err: ApiFailure) => err.error), out };
}

it('AC-05-11: nhãn lạ, nhãn hay số lần trượt của bước không có → báo đúng ô, chưa chạy bước nào', async () => {
  const t = run(yaml(), { labels: { loai: 'la', duyet: 'docs', 'khong-co': null }, fail: { 'khong-co': 1 } });
  expect(await t.failed()).toMatchObject({
    code: 'validation_failed', fieldErrors: { 'labels.loai': 'enum', 'labels.duyet': 'unknown', 'labels.khong-co': 'unknown', 'fail.khong-co': 'unknown' },
  });
  expect(t.dryRun).not.toHaveBeenCalled();
});

it.each(['code', null])('AC-05-11: nhãn có trong danh sách, hay "chưa quyết được" (%s) → chạy', async (label) => {
  const t = run(yaml(), { labels: { loai: label } });
  expect(await t.out).toMatchObject({ end: { state: 'succeeded' } });
  expect(t.dryRun).toHaveBeenCalledTimes(1);
});

it.each([['id: chat', 'dành riêng'], ['id: thu\npolicy: nghiem', 'policy']])('F05 R7: bản của người dùng có `%s` → từ chối như lúc Lưu, không chạy', async (head, said) => {
  const t = run(yaml(head));
  expect(await t.failed()).toMatchObject({ code: 'validation_failed', reason: 'workflow_invalid', message: expect.stringContaining(said) as string });
  expect(t.dryRun).not.toHaveBeenCalled();
});
