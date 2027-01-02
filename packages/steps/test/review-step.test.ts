// T-07-09: bước `review` (F07 R2, R3, R5, R8). Phép gộp thật: service-findings/test/merge; đọc git thật: engine-host/test/review-source.
import { FindingSchema, REVIEW_LIMITS, REVIEWER_REPLY_JSON_SCHEMA, ReviewStepOutputSchema, type DecisionAsk, type DecisionOutcome, type EscalateCause, type Finding, type ReviewGateway, type ReviewReport } from '@aidev/contracts';
import type { AgentTurnRequest, AgentTurnResult, StepContext } from '@aidev/kernel';
import { describe, expect, it } from 'vitest';
import { reviewStep } from '../src/index.ts';
import { NO_GATEWAYS } from './helpers/gateways.ts';

const HEAD = 'b'.repeat(40);
const BASE = 'a'.repeat(40);
const PREV = 'c'.repeat(40);
const PASS = { verdict: 'pass', findings: [] };
const BUG = { ref: null, file: 'src/a.ts', line: 3, severity: 'major', message: 'thiếu kiểm null' } as const;
const FAIL = { verdict: 'fail', findings: [BUG] };
const ok = (structured: unknown, o: { sdk?: string; model?: string; text?: string } = {}): AgentTurnResult =>
  ({ ok: true, finalText: o.text ?? '', sdkSessionId: o.sdk ?? 'sdk-1', agent: { provider: 'claude', model: o.model ?? 'm' }, ...(structured === undefined ? {} : { structured }) });
const err = (code: Extract<AgentTurnResult, { ok: false }>['code']): AgentTurnResult => ({ ok: false, code, message: `lỗi ${code}`, agent: null });

interface Opts {
  config?: object;
  results?: AgentTurnResult[];
  review?: Partial<ReviewGateway>;
  ctx?: Partial<StepContext<never>>;
}

function setup(o: Opts = {}) {
  const calls: AgentTurnRequest[] = [];
  const merged: { reports: readonly ReviewReport[]; threshold: unknown }[] = [];
  const diffs: unknown[][] = [];
  const waits: number[] = [];
  const fallbacks: string[] = [];
  const results = [...(o.results ?? [ok(PASS)])];
  const review: ReviewGateway = {
    target: () => Promise.resolve({ checkedSha: HEAD, baseSha: BASE, changed: true, round: null }),
    seen: () => null,
    diff: (from, to, max) => (diffs.push([from, to, max]), Promise.resolve({ text: `diff ${from[0]}..${to[0]}`, truncated: false })),
    files: () => Promise.resolve({ files: [], dropped: [] }),
    open: () => [],
    merge(reports, threshold) {
      merged.push({ reports, threshold });
      const findings = reports.flatMap((r) => r.findings.map(({ ref: _ref, ...f }): Finding => ({ ...f, source: 'review', reporter: r.reporter })));
      return { findings, verdict: findings.length ? 'fail' : 'pass', unsure: [] };
    },
    ...o.review,
  };
  const ctx = {
    ...NO_GATEWAYS, review, config: reviewStep.parseConfig(o.config),
    step: { id: 'soat', uses: 'review' }, session: { id: 'S', seq: 1, title: 'Nút Gửi', request: 'Sửa lề', params: {}, iteration: 1, projectId: 'P' },
    project: { id: 'P', name: 'p', path: '/p' }, workspace: {}, stepRunId: 'R', attempt: 1, iteration: 1, cause: 'start', turn: { index: 1, input: null },
    agents: {
      run: (req: AgentTurnRequest) => (calls.push(req), Promise.resolve(results.shift() ?? ok(PASS))),
      noteRateLimited: () => {}, fallback: (role: string) => (fallbacks.push(role), Promise.resolve({ provider: 'codex', model: 'x' })),
    },
    signal: new AbortController().signal, sleep: (ms: number) => (waits.push(ms), Promise.resolve()), ...o.ctx,
  } as unknown as StepContext<ReturnType<typeof reviewStep.parseConfig>>;
  return { ctx, run: () => reviewStep.run(ctx), calls, merged, diffs, waits, fallbacks };
}

describe('bước review (T-07-09)', () => {
  it('AC-07-21: không file nào đổi → no_changes, không đọc diff, không mở lượt nào, không finding, không output', async () => {
    const s = setup({ review: { target: () => Promise.resolve({ checkedSha: HEAD, baseSha: BASE, changed: false, round: null }) } });
    const r = await s.run();
    expect(r).toMatchObject({ status: 'failed', reason: 'no_changes', findings: [] });
    expect([r, s.calls, s.diffs]).toEqual([expect.not.objectContaining({ output: expect.anything() as unknown }), [], []]);
  });

  it('AC-07-24: HEAD không khác base mà còn thay đổi chưa commit → dirty_tree, không mở lượt nào', async () => {
    const asked: string[] = [];
    const s = setup({
      review: { target: () => Promise.resolve({ checkedSha: HEAD, baseSha: BASE, changed: false, round: null }) },
      ctx: { workspace: { changedSince: (sha: string) => (asked.push(sha), Promise.resolve(['src/a.ts'])) } as never },
    });
    expect(await s.run()).toMatchObject({ status: 'failed', reason: 'dirty_tree', findings: [] });
    expect([asked, s.calls]).toEqual([[HEAD], []]);
  });

  it('T-07-28: project_instructions → mọi reviewer được báo kèm quy tắc của nhóm, prompt không đổi; vắng hoặc false → không', async () => {
    const run = async (config: object) => {
      const t = setup({ config: { reviewers: [{}, { role: 'security-reviewer' }], ...config } });
      await t.run();
      return t.calls;
    };
    const [on, off, none] = [await run({ project_instructions: true }), await run({ project_instructions: false }), await run({})];
    expect(on.map((c) => c.projectInstructions)).toEqual([true, true]);
    for (const c of [...off, ...none]) expect(c).not.toHaveProperty('projectInstructions');
    expect(on.map((c) => c.prompt)).toEqual(none.map((c) => c.prompt));
  });

  it('AC-07-01: một reviewer đạt → passed, output đủ; lượt chỉ đọc có schema, phiên mới, prompt có yêu cầu và diff', async () => {
    const t = setup();
    const r = await t.run();
    expect(r).toEqual({ status: 'passed', findings: [], output: { checkedSha: HEAD, verdict: 'pass', reviews: [{ reporter: 'soat#1', provider: 'claude', model: 'm', verdict: 'pass' }], context: [] } });
    expect(ReviewStepOutputSchema.safeParse((r as { output: unknown }).output).success).toBe(true);
    expect(t.calls).toEqual([expect.objectContaining({ role: 'soat#1', profile: 'read-only', continueSession: false, outputSchema: REVIEWER_REPLY_JSON_SCHEMA, timeoutMin: 60 })]);
    expect(t.calls[0]?.systemAppend).toContain('Role: reviewer.');
    expect(t.calls[0]?.prompt).toMatch(/Sửa lề[\s\S]*diff a\.\.b/);
    expect(t.calls[0]).not.toHaveProperty('notes');
    expect(t.diffs).toEqual([[BASE, HEAD, REVIEW_LIMITS.diff]]);
  });

  it('R5, R8: reviewer chạy lần lượt theo khoá, cùng prompt; mọi báo cáo và ngưỡng vào phép gộp; trượt ngưỡng → failed kèm finding và output', async () => {
    const t = setup({ config: { reviewers: [{}, { role: 'sec' }], threshold: { max_major: 0, max_minor: 2 } }, results: [ok(PASS), ok(FAIL, { model: 'n' })] });
    const r = await t.run();
    expect(t.calls.map((c) => c.role)).toEqual(['soat#1', 'soat#2']);
    expect(t.calls[1]?.prompt).toBe(t.calls[0]?.prompt);
    expect(t.calls[1]?.systemAppend).toContain('Role: sec.');
    expect(t.merged).toEqual([{ reports: [{ reporter: 'soat#1', ...PASS }, { reporter: 'soat#2', ...FAIL }], threshold: { max_critical: 0, max_major: 0, max_minor: 2 } }]);
    expect(r).toMatchObject({ status: 'failed', reason: 'step_failed', findings: [{ reporter: 'soat#2', message: BUG.message }], output: { verdict: 'fail', reviews: [{ verdict: 'pass' }, { model: 'n', verdict: 'fail' }] } });
  });

  it('F10 R20: diff bị cắt → output ghi file chưa đưa trọn; đủ thì không có khoá đó', async () => {
    const unseen = { count: 1, total: 3, files: ['src/lon.ts'] };
    const r = await setup({ review: { diff: () => Promise.resolve({ text: 'diff', truncated: true, unseen }) } }).run();
    expect(ReviewStepOutputSchema.parse((r as { output: unknown }).output).unseen).toEqual(unseen);
  });

  it('F18 R12: mọi reviewer nhận khối đính kèm ngay sau yêu cầu, trước diff, và đủ ảnh; không có ảnh hay đính kèm thì không có trường ảnh', async () => {
    const images = [{ kind: 'image' as const, mediaType: 'image/png' as const, path: '/x' }];
    const t = setup({ config: { reviewers: [{}, { role: 'sec' }] }, results: [ok(PASS), ok(PASS)], ctx: { attachments: { block: 'KHỐI ĐÍNH KÈM', images } } });
    await t.run();
    expect(t.calls.map((c) => [c.attachments, /Sửa lề\n<\/data>\nKHỐI ĐÍNH KÈM\n\n[\s\S]*diff a\.\.b/.test(c.prompt)])).toEqual([[images, true], [images, true]]);
    const text = setup({ ctx: { attachments: { block: 'CHỈ CHỮ', images: [] } } });
    await text.run();
    expect(text.calls[0]?.prompt).toContain('CHỈ CHỮ');
    expect(text.calls[0]).not.toHaveProperty('attachments');
  });

  it('chữ của finding được che trước khi gộp và ghi, vẫn trong trần của khuôn; phần khác giữ nguyên', async () => {
    const key = `ghp_${'a1B2'.repeat(9)}`;
    const t = setup({ results: [ok({ verdict: 'fail', findings: [{ ...BUG, file: `src/${key}.ts`, message: `khoá ${key} nằm trong code` }, { ...BUG, message: 'token=abcd '.repeat(360) }] })] });
    const r = await t.run();
    expect(JSON.stringify([r, t.merged])).not.toContain(key);
    expect(t.merged[0]?.reports[0]?.findings[0]).toMatchObject({ ref: null, line: 3, severity: 'major', message: expect.stringMatching(/^khoá .+ nằm trong code$/) as string });
    expect(r.status === 'failed' && r.findings.every((f) => FindingSchema.safeParse(f).success)).toBe(true);
  });

  it('AC-07-01: chữ của reviewer trích khối JSON "pass" mà kết quả thật là fail → theo kết quả thật; chữ có JSON đúng khuôn mà không có kết quả thật → không dùng', async () => {
    const quoted = (reply: unknown) => `Ví dụ:\n\`\`\`json\n${JSON.stringify(reply)}\n\`\`\`\nXong.`;
    const t = setup({ results: [ok(FAIL, { text: quoted(PASS) })] });
    expect(await t.run()).toMatchObject({ status: 'failed', reason: 'step_failed', output: { reviews: [{ verdict: 'fail' }] } });
    expect(t.merged[0]?.reports).toMatchObject([{ verdict: 'fail', findings: [{ message: BUG.message }] }]);
    const none = setup({ results: [ok(undefined, { text: JSON.stringify(PASS) }), ok(undefined, { text: quoted(PASS) })] });
    expect(await none.run()).toMatchObject({ status: 'failed', reason: 'review_invalid' });
    expect(none.calls).toHaveLength(2);
  });

  it('AC-07-02: sai khuôn → thử lại đúng một lần, tiếp phiên cũ kèm lỗi; vẫn sai → review_invalid, không gộp, không finding', async () => {
    const bad = { verdict: 'maybe', findings: [] };
    const good = setup({ results: [ok(bad, { sdk: 'sdk-A' }), ok(PASS)] });
    expect(await good.run()).toMatchObject({ status: 'passed' });
    expect(good.calls[1]).toMatchObject({ role: 'soat#1', resumeSessionId: 'sdk-A' });
    expect(good.calls[1]?.prompt).toContain('verdict:');
    for (const results of [[ok(bad), ok(undefined)], [err('schema'), err('schema')]]) {
      const t = setup({ config: { reviewers: [{}, {}] }, results });
      expect(await t.run()).toMatchObject({ status: 'failed', reason: 'review_invalid', findings: [], message: expect.stringContaining('soat#1') as string });
      expect([t.calls.length, t.merged.length]).toEqual([2, 0]);
    }
  });

  it('AC-07-18: lượt đầu lỗi khuôn mà không có mã phiên → thử lại đúng một lần ở phiên mới, giữ nguyên đề bài kèm lỗi', async () => {
    const t = setup({ results: [err('schema'), ok(PASS)] });
    expect(await t.run()).toMatchObject({ status: 'passed' });
    expect(t.calls).toHaveLength(2);
    expect(t.calls[1]?.resumeSessionId).toBeUndefined();
    expect(t.calls[1]?.prompt).toContain(t.calls[0]?.prompt ?? '?');
    expect(t.calls[1]?.prompt).toContain('lỗi schema');
  });

  it('R3: vendor từ chối schema → config_error, không thử lại; lỗi thoáng qua thử lại một lần; hết hạn mức → dự phòng của đúng reviewer', async () => {
    const refused = setup({ results: [err('internal')] });
    expect(await refused.run()).toMatchObject({ reason: 'config_error' });
    expect(refused.calls).toHaveLength(1);
    const flaky = setup({ results: [err('transient'), err('transient'), ok(PASS)] });
    expect(await flaky.run()).toMatchObject({ status: 'failed', reason: 'step_failed' });
    expect([flaky.calls.length, flaky.waits]).toEqual([2, [30_000]]);
    const quota = setup({ config: { reviewers: [{}, {}] }, results: [ok(PASS), err('quota'), ok(PASS)] });
    expect(await quota.run()).toMatchObject({ status: 'passed' });
    expect(quota.fallbacks).toEqual(['soat#2']);
  });

  it('AC-07-29: hết giờ, mất mạng, tiến trình AI chết giữa lượt → chạy lại được chính bước review; không khởi động được → `config_error`, dù cùng câu lỗi', async () => {
    const say = 'Claude Code process exited with code 1';
    const lost: AgentTurnResult = { ok: false, code: 'internal', message: say, agent: null };
    const at = async (...results: AgentTurnResult[]) => {
      const r = await setup({ results }).run();
      return r.status === 'failed' ? [r.reason, r.cutOff ?? false] : [r.status];
    };
    expect(await at(err('timeout'))).toEqual(['step_failed', 'timeout']);
    expect(await at(err('transient'), err('transient'))).toEqual(['step_failed', 'network']);
    expect(await at({ ...lost, died: true })).toEqual(['step_failed', 'died']);
    expect(await at(lost)).toEqual(['config_error', false]);
    expect(await at(err('aborted'))).toEqual(['step_failed', false]);
    expect(await at(err('auth'))).toEqual(['provider_auth', false]);
    expect(await at(err('budget_exceeded'))).toEqual(['budget_exceeded', false]);
    expect(await at(err('max_turns'))).toEqual(['max_turns', false]);
    expect(await at(err('schema'), err('schema'))).toEqual(['review_invalid', false]);
  });

  it('AC-07-16: cảnh báo ngữ cảnh ghi ở lượt đầu của reviewer đầu, có trần; output ghi ngữ cảnh đã dùng', async () => {
    const files = (dropped: string[]) => ({ files: () => Promise.resolve({ files: [{ path: 'config/a.yaml', text: 'a', chars: 1 }], dropped }) });
    const config = { reviewers: [{}, {}], context: [{ files: ['config/**'] }] };
    const t = setup({ config, review: files(['config/key.pem']), results: [err('transient'), ok(PASS), ok(PASS)] });
    expect(await t.run()).toMatchObject({ output: { context: [{ kind: 'file', path: 'config/a.yaml', chars: 1, inlined: true }] } });
    expect(t.calls.map((c) => c.notes)).toEqual([['context: bỏ config/key.pem vì là file nhạy cảm'], undefined, undefined]);
    const many = setup({ config, review: files(Array.from({ length: 30 }, (_, i) => `config/${i}.pem`)) });
    await many.run();
    expect(many.calls[0]?.notes).toHaveLength(20);
    expect(many.calls[0]?.notes?.at(-1)).toBe('context: … và 11 cảnh báo khác');
  });

  it('R1b, INV-12: khoá trong chữ của ngữ cảnh đã che trước khi vào prompt, kể cả khoá nằm ngay chỗ bị cắt', async () => {
    const key = `ghp_${'a1B2'.repeat(9)}`;
    const t = setup({ config: { context: [{ text: `dùng ${key} để thử` }] } });
    await t.run();
    expect(t.calls[0]?.prompt).toContain('dùng [REDACTED] để thử');
    const edge = setup({ config: { context: [{ text: `${'x '.repeat(REVIEW_LIMITS.context / 2 - 10)}${key} hết` }] } });
    await edge.run();
    expect(edge.calls[0]?.prompt).not.toMatch(/ghp_/);
  });

  it('AC-07-02, INV-12: chữ đã che dài quá trần → cắt về trần, bước không sai khuôn; dài quá trần mà không có chỗ che → vẫn hỏi lại', async () => {
    const said = (message: string, file = 'src/a.ts') => ok({ verdict: 'fail', findings: [{ ...BUG, file, message }] });
    const masked = setup({ results: [said(`password: [REDACTED] ${'x'.repeat(4000)}`, `[REDACTED]/${'d'.repeat(1024)}`)] });
    const r = await masked.run();
    expect(r).toMatchObject({ status: 'failed', reason: 'step_failed' });
    const [found] = r.status === 'failed' ? r.findings : [];
    expect([masked.calls.length, found?.message.length, found?.file?.length]).toEqual([1, 4000, 1024]);
    const long = setup({ results: [said('x'.repeat(4001)), ok(PASS)] });
    expect(await long.run()).toMatchObject({ status: 'passed' });
    expect(long.calls).toHaveLength(2);
  });

  it('R5: finding còn mở chốt ở đầu vòng: reviewer chạy sau không thấy finding reviewer trước vừa báo', async () => {
    const open: Finding[] = [{ id: 'F1', source: 'review', file: 'src/a.ts', line: 3, severity: 'major', message: 'lỗi cũ' }];
    const t = setup({ config: { reviewers: [{}, {}] }, results: [ok({ verdict: 'fail', findings: [{ ...BUG, message: 'lỗi vừa báo' }] }), ok(PASS)], review: { open: () => [...open] } });
    const agents = (t.ctx as unknown as { agents: { run: (r: AgentTurnRequest) => Promise<AgentTurnResult> } }).agents;
    const run = agents.run;
    agents.run = (req) => {
      const res = run(req);
      open.push({ ...open[0], id: 'F2', message: 'lỗi vừa báo' } as Finding);
      return res;
    };
    await t.run();
    expect(t.calls).toHaveLength(2);
    for (const c of t.calls) expect([c.prompt.includes('lỗi cũ'), c.prompt.includes('lỗi vừa báo')]).toEqual([true, false]);
  });

  it('R1: vòng sau có finding còn mở và diff của vòng; tiêu chí vào prompt; snapshot thiếu file tiêu chí → config_error', async () => {
    const t = setup({
      config: { criteria_file: 'prompts/c.md' }, ctx: { criteria: 'Kiểm tên biến' },
      review: { target: () => Promise.resolve({ checkedSha: HEAD, baseSha: BASE, changed: true, round: { from: PREV, to: HEAD } }), open: () => [{ id: 'F1', source: 'review', file: 'src/a.ts', line: 3, severity: 'major', message: 'cũ' }] },
    });
    await t.run();
    expect(t.calls[0]?.prompt).toMatch(/Kiểm tên biến[\s\S]*F1 src\/a\.ts:3[\s\S]*diff a\.\.b[\s\S]*diff c\.\.b/);
    expect(t.diffs[1]).toEqual([PREV, HEAD, REVIEW_LIMITS.roundDiff]);
    expect(await setup({ config: { criteria_file: 'prompts/c.md' } }).run()).toMatchObject({ reason: 'config_error', message: expect.stringContaining('prompts/c.md') as string });
  });

  it('không có worktree → config_error; không đọc được git → workspace_error; cả hai không gọi agent', async () => {
    const none = setup({ ctx: { project: null } });
    expect(await none.run()).toMatchObject({ reason: 'config_error' });
    const broken = setup({ review: { target: () => Promise.reject(new Error('hỏng object')) } });
    expect(await broken.run()).toMatchObject({ reason: 'workspace_error', message: expect.stringContaining('hỏng object') as string });
    expect(none.calls.length + broken.calls.length).toBe(0);
  });

  describe('Q-F07-3: hai loại câu hỏi Jev dùng chung 10 câu mỗi vòng', () => {
    /** `open` finding còn mở, reviewer báo `unsure + 1` finding cạnh nhau: `unsure` cặp chưa chắc. */
    async function asked(open: number, unsure: number, reply: (i: number) => DecisionOutcome) {
      const points: string[] = [];
      const bug = (i: number) => ({ ...BUG, message: `lỗi ${i}` });
      const said = Array.from({ length: unsure + 1 }, (_, i): Finding => ({ ...bug(i), source: 'review', reporter: 'soat#1' }));
      const t = setup({
        review: {
          target: () => Promise.resolve({ checkedSha: HEAD, baseSha: BASE, changed: true, round: { from: PREV, to: HEAD } }),
          open: () => Array.from({ length: open }, (_, i): Finding => ({ id: `F${i}`, source: 'review', file: 'src/a.ts', line: i, severity: 'major', message: `cũ ${i}` })),
          diff: () => Promise.resolve({ text: 'diff --git a/src/a.ts b/src/a.ts\n--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1 +1 @@\n-x\n+y\n', truncated: false }),
          merge: () => ({ findings: said, verdict: 'fail', unsure: Array.from({ length: unsure }, (_, i): [number, number] => [i, i + 1]) }),
        },
        ctx: { decide: { ask: (a: DecisionAsk) => Promise.resolve(reply(points.push(a.point) - 1)) } } as never,
      });
      expect(await t.run()).toMatchObject({ reason: 'step_failed' });
      return [points.filter((p) => p === 'review.finding_resolved').length, points.filter((p) => p === 'review.same_finding').length];
    }
    const no = (cause: EscalateCause): DecisionOutcome => ({ kind: 'decided', label: 'no', source: 'default', decisionId: 'D', cause });

    it.each([[7, 5, [7, 3]], [12, 5, [10, 0]], [0, 12, [0, 10]]] as const)('%i finding đang mở, %i cặp chưa chắc → hỏi %j', async (open, unsure, expected) => {
      expect(await asked(open, unsure, () => no('shadow'))).toEqual(expected);
    });

    it.each(['disabled', 'budget', 'error', 'timeout'] as const)('Jev %s ngay câu đầu, hay giữa chừng ở phần hỏi finding → không hỏi cặp nào', async (cause) => {
      expect(await asked(3, 5, () => no(cause))).toEqual([1, 0]);
      expect(await asked(3, 5, (i) => no(i === 2 ? cause : 'shadow'))).toEqual([3, 0]);
    });
  });

  it('F15 R14: memory của bước chọn một lần, theo vai trò và model của reviewer đầu', async () => {
    const asked: unknown[] = [];
    const seen: string[] = [];
    const model = { id: 'm', family: 'm' };
    const memory = { select: (r: unknown) => (asked.push(r), Promise.resolve({ block: '<project-memory>M</project-memory>', blockHash: 'h' })) };
    const agents = { run: (req: AgentTurnRequest) => (seen.push(req.prompt), Promise.resolve(ok(PASS))), noteRateLimited: () => {}, model: (k: string) => Promise.resolve(k === 'soat#1' ? model : null) };
    await setup({ config: { reviewers: [{ role: 'sec' }, {}], memory: 'off' }, ctx: { memory, agents } as never }).run();
    expect(asked).toEqual([{ stepRunId: 'R', stepId: 'soat', role: 'sec', profile: 'read-only', model, config: 'off' }]);
    expect(seen.map((p) => p.includes('<project-memory>M</project-memory>'))).toEqual([true, true]);
  });
});
