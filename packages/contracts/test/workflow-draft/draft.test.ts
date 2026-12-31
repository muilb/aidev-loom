// T-05-43: khối bản nháp, luật riêng của bản AI viết, khung quyền và giá trị chạy thử (F05 R12; AC-05-21, AC-05-22, AC-05-35).
import { describe, expect, it } from 'vitest';
import {
  aiDraftProblems, lostGuards, type BudgetCap, dryRunParams, dryRunScenarios, readWorkflowBlock, validateWorkflow, WORKFLOW_FENCE, type Workflow,
  workflowGrants, WorkflowSchema, type WorkflowStep, workflowStepConfig,
} from '../../src/index.ts';

const DRAFT = { yaml: 'schema: aidev/workflow@1', prompts: [], why: [{ step: 'code', reason: 'viết' }], map: [{ from: 'Duyệt', to: ['duyet'], note: '' }], missing: [] };
const block = (v: unknown, fence = WORKFLOW_FENCE) => `Đây là bản nháp.\n\n\`\`\`${fence}\n${typeof v === 'string' ? v : JSON.stringify(v)}\n\`\`\`\n`;

describe('readWorkflowBlock', () => {
  it('một khối đúng khuôn → bản nháp; không có khối, hay chỉ có khối tên khác → none', () => {
    expect(readWorkflowBlock(block(DRAFT))).toEqual({ state: 'ready', draft: DRAFT });
    expect(readWorkflowBlock('Anh muốn chạy check nào?')).toEqual({ state: 'none' });
    expect(readWorkflowBlock(block(DRAFT, 'aidev-cards'))).toEqual({ state: 'none' });
  });

  it('AC-04-18: hai khối, khối viết dở, JSON hỏng → sai khuôn', () => {
    for (const reply of [block(DRAFT) + block(DRAFT), block(DRAFT).replace(/```\n$/, ''), block('{"yaml": "a')]) expect(readWorkflowBlock(reply).state).toBe('broken');
  });

  it('thiếu khoá, khoá lạ, đường dẫn prompt ra ngoài → chỉ đúng chỗ, đếm từ 1', () => {
    const { missing: _, ...short } = DRAFT;
    const bad = { ...short, model: 'x', prompts: [{ path: 'prompts/a/b.md', text: '' }, { path: '../b.md', text: '' }] };
    const r = readWorkflowBlock(block(bad));
    expect(r.state === 'broken' && r.problems).toEqual(expect.arrayContaining(['missing', 'model', 'prompts.2.path'].map((field) => ({ reason: 'field', field }))));
  });
});

const CAP: BudgetCap = { tokens: 2_000_000, turns: 200, minutes: null };
const code = (o: object = {}) => ({ id: 'code', uses: 'agent', with: { role: 'implementer', profile: 'workspace-write', prompt_file: 'prompts/w/code.md' }, ...o });
const [check, approval, pr] = [{ id: 'test', uses: 'check', with: { checks: ['unit'] } }, { id: 'duyet', uses: 'approval', with: { title: 'Duyệt' } }, { id: 'pr', uses: 'git.pr' }];
const flow = (steps: object[], o: object = {}): Workflow => WorkflowSchema.parse({ schema: 'aidev/workflow@1', id: 'wf', title: 'W', workspace: 'worktree', steps, ...o });
const codes = (w: Workflow, cap = CAP) => aiDraftProblems(w, cap).map((p) => [p.code, p.path.join('.')]);

describe('aiDraftProblems', () => {
  it('có check và approval chắc chắn chạy trước git.pr → không lỗi; `review` thay được `check`', () => {
    expect(codes(flow([code(), check, approval, pr]))).toEqual([]);
    expect(codes(flow([code(), { id: 'soat', uses: 'review' }, approval, pr]))).toEqual([]);
  });

  it('AC-05-21: chọn model ở bước agent hay ở một reviewer, ghi `policy` → lỗi ở đúng chỗ', () => {
    const agent = 'claude/opus';
    const w = flow([{ ...code(), with: { ...code().with, agent } }, { id: 'soat', uses: 'review', with: { reviewers: [{}, { agent }] } }], { policy: 'none' });
    expect(codes(w)).toEqual([['ai_model', 'steps.0.with.agent'], ['ai_model', 'steps.1.with.reviewers.1.agent'], ['ai_policy', 'policy']]);
  });

  it('AC-05-21: budget vượt trần trong Settings → lỗi; bằng trần, hay phút khi không giới hạn phút → không', () => {
    const w = (budget: object) => flow([code()], { budget });
    expect(codes(w({ tokens: 2_000_001, turns: 201, minutes: 200 }))).toEqual([['ai_budget', 'budget.tokens'], ['ai_budget', 'budget.turns']]);
    expect(codes(w({ tokens: 2_000_000, minutes: 200 }))).toEqual([]);
    expect(codes(w({ minutes: 61 }), { ...CAP, minutes: 60 })).toEqual([['ai_budget', 'budget.minutes']]);
  });

  it('AC-05-22: git.pr thiếu check, thiếu approval, hay chúng đứng sau → hai lỗi riêng', () => {
    const [noCheck, noApproval] = [['ai_pr_without_check', 'steps.2.uses'], ['ai_pr_without_approval', 'steps.2.uses']];
    expect(codes(flow([code(), approval, pr]))).toEqual([noCheck]);
    expect(codes(flow([code(), check, pr]))).toEqual([noApproval]);
    expect(codes(flow([code(), { ...code(), id: 'more' }, pr, check, approval]))).toEqual([noCheck, noApproval]);
  });

  it.each<[string, object, object, boolean]>([
    ['check chỉ chạy khi có tham số', { when: 'params.kiem' }, {}, false],
    ['check và git.pr cùng điều kiện theo tham số', { when: 'params.kiem' }, { when: 'params.kiem' }, true],
    ['cùng điều kiện nhưng theo kết quả bước, có thể đổi giữa chừng', { when: 'steps.code.status == passed' }, { when: 'steps.code.status == passed' }, false],
    ['check trượt vẫn đi tiếp', { on_fail: 'continue' }, {}, false],
    ['check trượt vẫn đi tiếp nhưng git.pr đòi nó đạt', { on_fail: 'continue' }, { when: 'steps.test.status == passed' }, true],
    ['check chỉ chạy khi có tham số nhưng git.pr đòi nó đạt', { when: 'params.kiem' }, { when: 'steps.test.status == passed' }, true],
    ['check trượt thì quay lại sửa', { on_fail: { goto: 'code', max_attempts: 2, feedback: 'findings' } }, {}, true],
  ])('AC-05-22: %s → chắc đã đạt: %4$s', (_, onCheck, onPr, sure) => {
    const w = flow([code(), { ...check, ...onCheck }, { ...approval, ...(sure ? onPr : {}) }, { ...pr, ...onPr }], { params: { kiem: { type: 'boolean', default: true } } });
    expect(codes(w).some(([c]) => c === 'ai_pr_without_check')).toBe(!sure);
  });

  it.each<[string, object, object, boolean]>([
    ['bước duyệt chỉ chạy khi có tham số', { when: 'params.kiem' }, {}, false],
    ['bước duyệt chỉ chạy theo kết quả bước khác', { when: 'steps.test.status == failed' }, {}, false],
    ['bước duyệt bị từ chối vẫn đi tiếp', { on_fail: 'continue' }, {}, false],
    ['git.pr tự đòi bước duyệt đạt', { when: 'params.kiem', on_fail: 'continue' }, { when: 'steps.duyet.status == passed' }, true],
  ])('AC-05-21: %s → chắc đã được duyệt: %4$s', (_, onApproval, onPr, sure) => {
    const w = flow([code(), check, { ...approval, ...onApproval }, { ...pr, ...onPr }], { params: { kiem: { type: 'boolean', default: true } } });
    expect(codes(w)).toEqual(sure ? [] : [['ai_pr_without_approval', 'steps.3.uses']]);
  });
});

describe('aiDraftProblems, bản sửa của workflow đang lưu (AC-05-22)', () => {
  const agent = 'claude/opus';
  const own = (o: object = {}) => ({ ...code(), with: { ...code().with, agent, ...o } });
  const maybe = { ...approval, when: 'params.hoi' };
  const saved = flow([own(), { id: 'soat', uses: 'review', on_fail: 'continue', with: { reviewers: [{ role: 'reviewer', agent }] } }, maybe, pr], {
    policy: 'chat-che', budget: { turns: 300 }, params: { hoi: { type: 'boolean', default: true } },
  });
  /** Mã của chỗ bị chặn và chỗ chỉ nhắc, sau khi `edit` sửa bản đang lưu. */
  const after = (edit: (w: Workflow) => void) => {
    const w = JSON.parse(JSON.stringify(saved)) as Workflow;
    edit(w);
    const all = aiDraftProblems(w, CAP, saved);
    return { blocked: all.filter((p) => !p.existing).map((p) => `${p.code} ${p.path.join('.')}`), kept: all.filter((p) => p.existing).length };
  };
  const step = (w: Workflow, id: string) => w.steps.find((s) => s.id === id) as WorkflowStep & { with: Record<string, unknown> };

  it('sửa một dòng, bớt đi, hạ ngân sách, chèn hay chuyển bước: chỗ có sẵn không bị chặn', () => {
    expect(after((w) => (w.title = 'Tên mới'))).toEqual({ blocked: [], kept: 6 });
    expect(after((w) => w.steps.unshift(step(flow([{ ...code(), id: 'moi' }]), 'moi')))).toEqual({ blocked: [], kept: 6 });
    expect(after((w) => (w.budget = { turns: 250 }))).toEqual({ blocked: [], kept: 6 });
    expect(after((w) => { delete step(w, 'code').with['agent']; delete w.policy; delete w.budget; })).toEqual({ blocked: [], kept: 3 });
    expect(after((w) => (step(w, 'pr').when = 'params.hoi')).blocked).toEqual([]);
  });

  it.each<[string, (w: Workflow) => void, string[]]>([
    ['đổi model', (w) => (step(w, 'code').with['agent'] = 'claude/sonnet'), ['ai_model steps.0.with.agent']],
    ['chọn model ở bước khác', (w) => w.steps.unshift(step(flow([{ ...own(), id: 'moi' }]), 'moi')), ['ai_model steps.0.with.agent']],
    ['thêm một reviewer giống hệt', (w) => (step(w, 'soat').with['reviewers'] = [0, 1].map(() => ({ role: 'reviewer', agent }))), ['ai_model steps.1.with.reviewers.1.agent']],
    ['đổi policy', (w) => (w.policy = 'khac'), ['ai_policy policy']],
    ['nâng ngân sách', (w) => (w.budget = { turns: 301 }), ['ai_budget budget.turns']],
    ['thêm một loại ngân sách trên trần', (w) => (w.budget = { turns: 300, tokens: 2_000_001 }), ['ai_budget budget.tokens']],
    ['thêm bước tạo PR', (w) => w.steps.push(step(flow([code(), { ...pr, id: 'pr2' }]), 'pr2')), ['ai_pr_without_check steps.4.uses', 'ai_pr_without_approval steps.4.uses']],
    ['bỏ bước duyệt', (w) => w.steps.splice(2, 1), ['ai_pr_without_approval steps.2.uses']],
    ['duyệt trượt vẫn đi tiếp', (w) => (step(w, 'duyet').on_fail = 'continue'), ['ai_pr_without_approval steps.3.uses']],
    ['đổi điều kiện của bước duyệt', (w) => (step(w, 'duyet').when = 'not params.hoi'), ['ai_pr_without_approval steps.3.uses']],
  ])('%s → chặn', (_, edit, blocked) => {
    expect(after(edit).blocked).toEqual(blocked);
  });

  it('bớt điều kiện của bước tạo PR → chặn; bỏ bước kiểm tra đang chắc chắn đạt → chặn', () => {
    const was = flow([code(), check, { ...pr, when: 'params.hoi' }], { params: { hoi: { type: 'boolean', default: true } } });
    const blocked = (steps: WorkflowStep[]) => aiDraftProblems({ ...was, steps }, CAP, was).filter((p) => !p.existing).map((p) => p.code);
    expect(blocked(was.steps)).toEqual([]);
    expect(blocked(was.steps.map(({ when: _, ...s }) => s))).toEqual(['ai_pr_without_approval']);
    expect(blocked(was.steps.filter((s) => s.id !== 'test'))).toEqual(['ai_pr_without_check']);
  });

  it.each([['check', 'test', 'ai_pr_without_check'], ['review', 'soat', 'ai_pr_without_check'], ['approval', 'duyet', 'ai_pr_without_approval']] as const)(
    'bước %s đang luôn chạy mà thành có lúc không chạy → chặn, dù `on_fail` là gì', (_, id, code) => {
      const review = { id: 'soat', uses: 'review', with: { reviewers: [{ role: 'reviewer' }] } };
      const params = { hoi: { type: 'boolean', default: true }, ky: { type: 'boolean', default: true } };
      const others = [check, approval].filter((s) => s.id !== id && (id !== 'soat' || s.id !== 'test'));
      const guard = [check, review, approval].find((s) => s.id === id) as object;
      const build = (o: object) => flow([...others, { ...guard, ...o }, pr], { params });
      const blocked = (was: object, now: object) => aiDraftProblems(build(now), CAP, build(was)).filter((p) => !p.existing).map((p) => p.code);
      const [go, hoi] = [{ on_fail: 'continue' }, { when: 'params.hoi' }];
      expect(blocked(go, { ...go, ...hoi })).toEqual([code]);
      expect(blocked(go, hoi)).toEqual([code]);
      expect(blocked({}, hoi)).toEqual([code]);
      expect(blocked({ ...go, ...hoi }, { ...go, when: 'params.ky' })).toEqual([code]);
      expect(blocked(go, go)).toEqual([]);
      expect(blocked({ ...go, ...hoi }, { ...go, ...hoi })).toEqual([]);
    });
});

it('lostGuards: bước kiểm tra hay duyệt vốn luôn chạy mà bị bỏ, đổi loại, hoặc có thêm `when` → nêu tên bước; bước khác thì không', () => {
  const soat = { id: 'soat', uses: 'review', with: { reviewers: [{ role: 'reviewer' }] } };
  const params = { hoi: { type: 'boolean', default: true } };
  const lost = (was: object[], now: object[]) => lostGuards(flow(now, { params }), flow(was, { params })).map(({ code: c, stepId, path }) => [c, stepId, path.join('.')]);
  const when = { when: 'params.hoi' };
  expect(lost([code(), check, soat, approval], [code()])).toEqual([check, soat, approval].map((s) => ['guard_removed', s.id, 'steps']));
  // Vẫn còn một bước chắn khác, hay trượt thì đi tiếp, cũng nhắc.
  expect(lost([check, soat, { ...approval, on_fail: 'continue' }], [check, { ...soat, ...when }, { ...approval, on_fail: 'continue', ...when }])).toEqual([['guard_sometimes', 'soat', 'steps.1.when'], ['guard_sometimes', 'duyet', 'steps.2.when']]);
  expect(lost([check], [{ ...code(), id: 'test' }])).toEqual([['guard_removed', 'test', 'steps']]);
  expect(lost([code(), check, { ...approval, ...when }], [{ ...soat, id: 'test' }, approval])).toEqual([]);
  expect(lost([code(), check], [check, { ...approval, ...when }])).toEqual([]);
  // Bỏ hẳn bước vốn có `when`: trước đây nó cũng có lúc không chạy.
  expect(lost([check, { ...approval, ...when }], [check])).toEqual([]);
  // Dời ra sau lúc tạo PR, hay không đạt mà vẫn đi tiếp: cả với bước vốn có `when`.
  const go = { on_fail: 'continue' };
  expect(lost([check, approval, pr], [check, pr, approval])).toEqual([['guard_after_pr', 'duyet', 'steps.2.uses']]);
  expect(lost([check, { ...approval, ...when }, pr], [{ ...check, ...go }, pr, { ...approval, ...when, ...go }])).toEqual([['guard_continues', 'test', 'steps.0.on_fail'], ['guard_after_pr', 'duyet', 'steps.2.uses'], ['guard_continues', 'duyet', 'steps.2.on_fail']]);
  expect(lost([check, soat], [{ ...pr, id: 'pr-moi' }, check, soat]).map(([c]) => c)).toEqual(['guard_after_pr', 'guard_after_pr']);
  // Vốn đã đứng sau, vốn đã đi tiếp, đổi chỗ mà vẫn trước lúc tạo PR, hay bớt bước tạo PR thì không nhắc.
  expect([lost([pr, { ...check, ...go }], [pr, { ...check, ...go }]), lost([check, approval, pr], [approval, check, pr]), lost([check, pr], [check])]).toEqual([[], [], []]);
});

describe('aiDraftProblems, bản sửa của workflow đang lưu (AC-05-22)', () => {
  const agent = 'claude/opus';
  const own = (o: object = {}) => ({ ...code(), with: { ...code().with, agent, ...o } });
  const maybe = { ...approval, when: 'params.hoi' };
  const saved = flow([own(), { id: 'soat', uses: 'review', on_fail: 'continue', with: { reviewers: [{ role: 'reviewer', agent }] } }, maybe, pr], {
    policy: 'chat-che', budget: { turns: 300 }, params: { hoi: { type: 'boolean', default: true } },
  });
  /** Mã của chỗ bị chặn và chỗ chỉ nhắc, sau khi `edit` sửa bản đang lưu. */
  const after = (edit: (w: Workflow) => void) => {
    const w = JSON.parse(JSON.stringify(saved)) as Workflow;
    edit(w);
    const all = aiDraftProblems(w, CAP, saved);
    return { blocked: all.filter((p) => !p.existing).map((p) => `${p.code} ${p.path.join('.')}`), kept: all.filter((p) => p.existing).length };
  };
  const step = (w: Workflow, id: string) => w.steps.find((s) => s.id === id) as WorkflowStep & { with: Record<string, unknown> };

  it('sửa một dòng, bớt đi, hạ ngân sách, chèn hay chuyển bước: chỗ có sẵn không bị chặn', () => {
    expect(after((w) => (w.title = 'Tên mới'))).toEqual({ blocked: [], kept: 6 });
    expect(after((w) => w.steps.unshift(step(flow([{ ...code(), id: 'moi' }]), 'moi')))).toEqual({ blocked: [], kept: 6 });
    expect(after((w) => (w.budget = { turns: 250 }))).toEqual({ blocked: [], kept: 6 });
    expect(after((w) => { delete step(w, 'code').with['agent']; delete w.policy; delete w.budget; })).toEqual({ blocked: [], kept: 3 });
    expect(after((w) => (step(w, 'pr').when = 'params.hoi')).blocked).toEqual([]);
  });

  it.each<[string, (w: Workflow) => void, string[]]>([
    ['đổi model', (w) => (step(w, 'code').with['agent'] = 'claude/sonnet'), ['ai_model steps.0.with.agent']],
    ['chọn model ở bước khác', (w) => w.steps.unshift(step(flow([{ ...own(), id: 'moi' }]), 'moi')), ['ai_model steps.0.with.agent']],
    ['thêm một reviewer giống hệt', (w) => (step(w, 'soat').with['reviewers'] = [0, 1].map(() => ({ role: 'reviewer', agent }))), ['ai_model steps.1.with.reviewers.1.agent']],
    ['đổi policy', (w) => (w.policy = 'khac'), ['ai_policy policy']],
    ['nâng ngân sách', (w) => (w.budget = { turns: 301 }), ['ai_budget budget.turns']],
    ['thêm một loại ngân sách trên trần', (w) => (w.budget = { turns: 300, tokens: 2_000_001 }), ['ai_budget budget.tokens']],
    ['thêm bước tạo PR', (w) => w.steps.push(step(flow([code(), { ...pr, id: 'pr2' }]), 'pr2')), ['ai_pr_without_check steps.4.uses', 'ai_pr_without_approval steps.4.uses']],
    ['bỏ bước duyệt', (w) => w.steps.splice(2, 1), ['ai_pr_without_approval steps.2.uses']],
    ['duyệt trượt vẫn đi tiếp', (w) => (step(w, 'duyet').on_fail = 'continue'), ['ai_pr_without_approval steps.3.uses']],
    ['đổi điều kiện của bước duyệt', (w) => (step(w, 'duyet').when = 'not params.hoi'), ['ai_pr_without_approval steps.3.uses']],
  ])('%s → chặn', (_, edit, blocked) => {
    expect(after(edit).blocked).toEqual(blocked);
  });

  it('bớt điều kiện của bước tạo PR → chặn; bỏ bước kiểm tra đang chắc chắn đạt → chặn', () => {
    const was = flow([code(), check, { ...pr, when: 'params.hoi' }], { params: { hoi: { type: 'boolean', default: true } } });
    const blocked = (steps: WorkflowStep[]) => aiDraftProblems({ ...was, steps }, CAP, was).filter((p) => !p.existing).map((p) => p.code);
    expect(blocked(was.steps)).toEqual([]);
    expect(blocked(was.steps.map(({ when: _, ...s }) => s))).toEqual(['ai_pr_without_approval']);
    expect(blocked(was.steps.filter((s) => s.id !== 'test'))).toEqual(['ai_pr_without_check']);
  });

  it.each([['check', 'test', 'ai_pr_without_check'], ['review', 'soat', 'ai_pr_without_check'], ['approval', 'duyet', 'ai_pr_without_approval']] as const)(
    'bước %s đang luôn chạy mà thành có lúc không chạy → chặn, dù `on_fail` là gì', (_, id, code) => {
      const review = { id: 'soat', uses: 'review', with: { reviewers: [{ role: 'reviewer' }] } };
      const params = { hoi: { type: 'boolean', default: true }, ky: { type: 'boolean', default: true } };
      const others = [check, approval].filter((s) => s.id !== id && (id !== 'soat' || s.id !== 'test'));
      const guard = [check, review, approval].find((s) => s.id === id) as object;
      const build = (o: object) => flow([...others, { ...guard, ...o }, pr], { params });
      const blocked = (was: object, now: object) => aiDraftProblems(build(now), CAP, build(was)).filter((p) => !p.existing).map((p) => p.code);
      const [go, hoi] = [{ on_fail: 'continue' }, { when: 'params.hoi' }];
      expect(blocked(go, { ...go, ...hoi })).toEqual([code]);
      expect(blocked(go, hoi)).toEqual([code]);
      expect(blocked({}, hoi)).toEqual([code]);
      expect(blocked({ ...go, ...hoi }, { ...go, when: 'params.ky' })).toEqual([code]);
      expect(blocked(go, go)).toEqual([]);
      expect(blocked({ ...go, ...hoi }, { ...go, ...hoi })).toEqual([]);
    });
});

it('lostGuards: bước kiểm tra hay duyệt vốn luôn chạy mà bị bỏ, đổi loại, hoặc có thêm `when` → nêu tên bước; bước khác thì không', () => {
  const soat = { id: 'soat', uses: 'review', with: { reviewers: [{ role: 'reviewer' }] } };
  const params = { hoi: { type: 'boolean', default: true } };
  const lost = (was: object[], now: object[]) => lostGuards(flow(now, { params }), flow(was, { params })).map(({ code: c, stepId, path }) => [c, stepId, path.join('.')]);
  const when = { when: 'params.hoi' };
  expect(lost([code(), check, soat, approval], [code()])).toEqual([check, soat, approval].map((s) => ['guard_removed', s.id, 'steps']));
  // Vẫn còn một bước chắn khác, hay trượt thì đi tiếp, cũng nhắc.
  expect(lost([check, soat, { ...approval, on_fail: 'continue' }], [check, { ...soat, ...when }, { ...approval, on_fail: 'continue', ...when }])).toEqual([['guard_sometimes', 'soat', 'steps.1.when'], ['guard_sometimes', 'duyet', 'steps.2.when']]);
  expect(lost([check], [{ ...code(), id: 'test' }])).toEqual([['guard_removed', 'test', 'steps']]);
  expect(lost([code(), check, { ...approval, ...when }], [{ ...soat, id: 'test' }, approval])).toEqual([]);
  expect(lost([code(), check], [check, { ...approval, ...when }])).toEqual([]);
  // Bỏ hẳn bước vốn có `when`: trước đây nó cũng có lúc không chạy.
  expect(lost([check, { ...approval, ...when }], [check])).toEqual([]);
  // Dời ra sau lúc tạo PR, hay không đạt mà vẫn đi tiếp: cả với bước vốn có `when`.
  const go = { on_fail: 'continue' };
  expect(lost([check, approval, pr], [check, pr, approval])).toEqual([['guard_after_pr', 'duyet', 'steps.2.uses']]);
  expect(lost([check, { ...approval, ...when }, pr], [{ ...check, ...go }, pr, { ...approval, ...when, ...go }])).toEqual([['guard_continues', 'test', 'steps.0.on_fail'], ['guard_after_pr', 'duyet', 'steps.2.uses'], ['guard_continues', 'duyet', 'steps.2.on_fail']]);
  expect(lost([check, soat], [{ ...pr, id: 'pr-moi' }, check, soat]).map(([c]) => c)).toEqual(['guard_after_pr', 'guard_after_pr']);
  // Vốn đã đứng sau, vốn đã đi tiếp, đổi chỗ mà vẫn trước lúc tạo PR, hay bớt bước tạo PR thì không nhắc.
  expect([lost([pr, { ...check, ...go }], [pr, { ...check, ...go }]), lost([check, approval, pr], [approval, check, pr]), lost([check, pr], [check])]).toEqual([[], [], []]);
});

it('workflowGrants: đọc từ YAML bước nào sửa code, tạo PR, dừng chờ người, và mỗi file prompt một lần', () => {
  const plan = { id: 'plan', uses: 'agent', with: { role: 'planner', profile: 'read-only', prompt_file: 'prompts/w/code.md' } };
  const w = flow([plan, code(), check, { id: 'soat', uses: 'review', with: { criteria_file: 'prompts/w/soat.md' } }, approval, pr]);
  expect(workflowGrants(w)).toEqual({
    edits: ['code'], prs: ['pr'], approvals: ['duyet'], promptFiles: ['prompts/w/code.md', 'prompts/w/soat.md'], checks: ['test', 'soat'], skills: [],
  });
});

it('T-05-65: workflowGrants nêu lệnh "/…" và skill; file prompt chưa đọc được → chưa biết lệnh; có bước dùng mọi skill → `all`', () => {
  const step = (id: string, w: object) => ({ id, uses: 'agent', with: { role: 'planner', profile: 'read-only', ...w } });
  const some = flow([step('a', { prompt: '/kiem-tra src', skills: ['tom-tat', 'dich'] }), step('b', { prompt_file: 'prompts/w/b.md', skills: ['dich'] }), step('c', { prompt: 'Đọc /etc/hosts', skills: 'off' })]);
  const text = (path: string) => (path === 'prompts/w/b.md' ? '/{{params.lenh}} x' : undefined);
  expect(workflowGrants(some, text)).toMatchObject({ commands: ['kiem-tra', '{{params.lenh}}'], skills: ['tom-tat', 'dich'] });
  expect(workflowGrants(some)).not.toHaveProperty('commands');
  expect(workflowGrants(flow([step('a', { prompt: 'x', skills: ['dich'] }), step('b', { prompt: 'x', skills: 'all' })]))).toMatchObject({ commands: [], skills: 'all' });
});

describe('AC-05-35: chạy thử bản nháp có tham số', () => {
  const params = WorkflowSchema.parse({ schema: 'aidev/workflow@1', id: 'wf', title: 'W', steps: [check], params: {
    chu: { type: 'string', required: true }, so: { type: 'integer', required: true }, bat: { type: 'boolean', required: true },
    muc: { type: 'enum', values: ['thap', 'cao'], required: true }, ds: { type: 'list', items: 'string', required: true },
    ma: { type: 'string', required: true, pattern: '^KH-\\d+$' }, san: { type: 'string', required: true, default: 'x' }, tuy: { type: 'string' },
  } }).params;

  it('app tự điền tham số bắt buộc; chỉ hỏi tham số chữ có `pattern`; có mặc định hay không bắt buộc thì để engine', () => {
    const auto = { chu: 'sample', so: 1, bat: false, muc: 'thap', ds: ['sample'] };
    expect(dryRunParams(params)).toEqual({ params: auto, ask: ['ma'] });
    expect(dryRunParams(params, { ma: 'KH-1', tuy: 'có', chu: 'của tôi' })).toEqual({ params: { ...auto, chu: 'của tôi', ma: 'KH-1', tuy: 'có' }, ask: [] });
    expect(dryRunParams(params, { ma: '' }).ask).toEqual(['ma']);
    expect(dryRunParams(undefined)).toEqual({ params: {}, ask: [] });
  });

  it('kịch bản: mọi bước đạt, rồi mỗi bước có `on_fail` trượt một lần; bước app tự chèn hay bị bỏ qua thì không', () => {
    const step = (id: string, onFail: string, o: object = {}) => ({ id, uses: 'check', onFail, auto: false, skipped: false, ...o });
    const steps = [step('a', 'stop'), step('b', 'goto:a'), step('c', 'continue'), step('d', 'goto:a', { auto: true }), step('e', 'goto:a', { skipped: true })];
    const p = { chu: 'x' };
    expect(dryRunScenarios(steps as unknown as Parameters<typeof dryRunScenarios>[0], p)).toEqual([{}, { b: 1 }, { c: 1 }].map((fail) => ({ params: p, fail, labels: {} })));
  });

  it('`pattern` sai cú pháp → lỗi ở đúng dòng, cả với workflow viết tay', () => {
    const check1 = (pattern: string) => validateWorkflow({ schema: 'aidev/workflow@1', id: 'wf', title: 'W', params: { ma: { type: 'string', pattern } }, steps: [check] as unknown as WorkflowStep[] }, { stepConfig: workflowStepConfig });
    expect(check1('^KH-\\d+$').ok).toBe(true);
    expect(check1('^KH-(\\d+$')).toMatchObject({ ok: false, issues: [{ rule: 1, code: 'bad_pattern', path: ['params', 'ma', 'pattern'] }] });
  });
});
