// T-08-11: kịch bản bước `policy` và tin cậy lệnh trên engine thật + git thật + remote bare + `gh` giả (F08 §7, INV-08, INV-21).
// HEAD đổi sau policy (`head_mismatch`) và repo hỏng lúc policy chạy đã có ở `git-pr-flow.test.ts`.
import path from 'node:path';
import { readSnapshot } from '@aidev/kernel';
import { describe, expect, it } from 'vitest';
import { agentStep, checksYaml, checkStep, commit, commitStep, git, PR_STEP, PR_URL, readLog, scenario, type SessionView, tool } from './check-scenario.ts';

const T = 180_000;
const UNIT = checksYaml({ unit: { run: 'git --version', timeout: 60 } });
const FLOW = [agentStep(), commitStep(), checkStep(['unit']), PR_STEP];

type Scenario = Awaited<ReturnType<typeof scenario>>;
/** Chưa có gì ra ngoài: bước PR không chạy, branch không lên remote, không gọi `gh pr create`. */
function nothingOut(s: Scenario, x: SessionView): void {
  expect(x.states('pr')).toEqual([]);
  expect(s.remoteRef(x.workspace().branch)).toBe('');
  expect([x.events('pushed'), x.events('pr_created'), s.prCreates]).toEqual([[], [], []]);
}
const violations = (x: SessionView) => (JSON.parse(x.pending()?.p ?? '{}') as { violations?: { rule: string; file: string | null }[] }).violations?.map((v) => [v.rule, v.file]);
const decide = (s: Scenario, x: SessionView, decision: string, comment: string) => s.send('command', 'approval.decide', { approvalId: x.pending()?.id, decision, comment });

describe('policy trước git.pr (T-08-11)', () => {
  it('AC-08-02, INV-08: agent commit npm.cmd → vi phạm executables.deny_new, session chờ; Override phải có lý do ≥ 10 ký tự → PR đẩy đúng commit đã kiểm', { timeout: T }, async () => {
    const s = await scenario({ files: () => UNIT, workflows: { pr: FLOW }, agent: () => ({ 'npm.cmd': '@exit /b 0\r\n' }), remote: true });
    const x = await s.create('pr');
    expect(await x.settled()).toBe('waiting');
    expect(x.states('test')).toEqual(['1:passed']);
    expect(x.pending()?.kind).toBe('policy_override');
    expect(violations(x)).toEqual([['executables.deny_new', 'npm.cmd']]);
    expect(x.findings()).toEqual([expect.objectContaining({ source: 'policy', state: 'open' })]);
    nothingOut(s, x);
    expect(await decide(s, x, 'override', 'ngắn')).toMatchObject({ ok: false, error: { code: 'invalid_input' } });
    expect(await decide(s, x, 'approve', 'đồng ý với thay đổi này')).toMatchObject({ ok: false });
    expect(x.pending()?.kind).toBe('policy_override');
    nothingOut(s, x);
    expect(await decide(s, x, 'override', 'file này do nhóm yêu cầu')).toMatchObject({ ok: true });
    await expect.poll(() => x.session()?.state, { timeout: 90_000 }).toBe('succeeded');
    const head = git(x.workspace().path, 'rev-parse', 'HEAD');
    expect(x.runs('policy').map((r) => [r.state, r.out])).toEqual([['passed', expect.objectContaining({ checkedSha: head, overridden: true })]]);
    expect(s.remoteRef(x.workspace().branch)).toBe(head);
    expect(x.events('pr_created')).toEqual([expect.objectContaining({ url: PR_URL })]);
    expect(s.db.prepare("SELECT actor FROM events WHERE session_id = ? AND type = 'policy_override'").all(x.id)).toEqual([{ actor: 'user' }]);
  });

  it('AC-08-03, INV-08: agent thêm .github/workflows/x.yml → vi phạm protected_paths; Từ chối → failed: policy_violation, không push, không PR', { timeout: T }, async () => {
    const s = await scenario({ files: () => UNIT, workflows: { pr: FLOW }, agent: () => ({ '.github/workflows/x.yml': 'on: push\n' }), remote: true });
    const x = await s.create('pr');
    expect(await x.settled()).toBe('waiting');
    expect(violations(x)).toEqual([['protected_paths', '.github/workflows/x.yml']]);
    expect(await decide(s, x, 'reject', 'không sửa CI ở đây')).toMatchObject({ ok: true });
    expect(await x.settled()).toBe('failed:policy_violation');
    expect(x.states('policy')).toEqual(['1:failed:policy_violation']);
    expect(x.session()?.resumable).toBe(1);
    nothingOut(s, x);
    expect(x.events('policy_override')).toEqual([]);
  });

  it('AC-08-06, INV-08: có commit mới sau khi check pass → failed: unchecked_commit, không hỏi override, không push', { timeout: T }, async () => {
    const steps = [agentStep(), commitStep(), checkStep(['unit']), agentStep('them'), commitStep('commit-sau'), PR_STEP];
    const s = await scenario({ files: () => UNIT, workflows: { muon: steps }, agent: (t) => ({ [`${t.step}.ts`]: 'export {};\n' }), remote: true });
    const x = await s.create('muon');
    // Lý do của session là mã chung của bước; lý do thật nằm ở step run.
    expect(await x.settled()).toMatch(/^failed:/);
    expect(x.states('policy')).toEqual(['1:failed:unchecked_commit']);
    expect(x.runs('test')[0]?.out?.checkedSha).toBe(git(x.workspace().path, 'rev-parse', 'HEAD~1'));
    expect(s.db.prepare('SELECT COUNT(*) AS n FROM approvals WHERE session_id = ?').get(x.id)).toEqual({ n: 0 });
    nothingOut(s, x);
  });

  it('AC-08-09, INV-08: khai policy tay hoặc PR không có check trước → không tạo được session; workflow hợp lệ có hai PR → mỗi PR có policy riêng ngay trước nó', { timeout: T }, async () => {
    const s = await scenario({
      files: () => UNIT,
      workflows: {
        tay: [agentStep(), commitStep(), checkStep(['unit']), { id: 'pol', uses: 'policy' }, PR_STEP],
        thieu: [agentStep(), commitStep(), PR_STEP],
        'hai-pr': [agentStep(), commitStep(), checkStep(['unit']), { ...PR_STEP, id: 'pr-1' }, PR_STEP],
      },
      agent: () => ({ 'a.ts': 'export const a = 2;\n' }),
      remote: true,
    });
    for (const [id, fieldErrors] of [['tay', { 'steps.3.uses': 'policy_manual' }], ['thieu', { 'steps.2.uses': 'pr_without_check' }]] as const) {
      expect(await s.send('command', 'session.create', s.input(id)), id).toMatchObject({ ok: false, error: { code: 'validation_failed', fieldErrors } });
    }
    expect(s.db.prepare('SELECT COUNT(*) AS n FROM sessions').get()).toEqual({ n: 0 });
    const x = await s.create('hai-pr');
    expect(await x.settled()).toBe('succeeded');
    const hash = s.db.prepare('SELECT workflow_snapshot AS h FROM sessions WHERE id = ?').get<{ h: string }>(x.id)?.h ?? '';
    const uses = readSnapshot(s.db, hash).workflow.steps.map((st) => st.uses);
    expect(uses).toEqual(['agent', 'git.commit', 'check', 'policy', 'git.pr', 'policy', 'git.pr']);
    const order = s.db.prepare('SELECT step_id AS id, state FROM step_runs WHERE session_id = ? ORDER BY rowid').all<{ id: string; state: string }>(x.id).map((r) => `${r.id}:${r.state}`);
    expect(order).toEqual(['code', 'commit', 'test', 'policy', 'pr-1', 'policy-2', 'pr'].map((id) => `${id}:passed`));
  });
});

/** Script của check: ghi tên bản lệnh đã chạy. */
const MARK = "import fs from 'node:fs';\nconst [, , log, name] = process.argv;\nfs.appendFileSync(log, JSON.stringify(name) + '\\n');\n";

describe('tin cậy lệnh của .aidev/ (T-08-11, F12 R2b)', () => {
  const boot = async (steps: readonly object[]) => {
    let log = '';
    let unit = (_name: string) => UNIT;
    const s = await scenario({
      files: (root) => {
        log = path.join(root, 'chay.log');
        const mark = tool(root, 'mark', MARK);
        unit = (name) => checksYaml({ unit: { run: mark(log, name), timeout: 60 } });
        return unit('ban-1');
      },
      workflows: { kiem: steps },
      agent: (t) => ({ 'a.ts': `export const a = ${JSON.stringify(path.basename(t.cwd))};\n` }),
    });
    return { s, unit, ran: () => readLog<string>(log) };
  };

  it('INV-21: base local có lệnh khác tập đã tin cậy → trust_required kèm diff, không tạo session, không chạy lệnh; base đã tin cậy vẫn tạo được', { timeout: T }, async () => {
    const { s, unit, ran } = await boot([agentStep(), commitStep(), checkStep(['unit'])]);
    git(s.repo, 'checkout', '-q', '-b', 'thu');
    commit(s.repo, unit('ban-la'));
    git(s.repo, 'checkout', '-q', 'main');
    const r = await s.send('command', 'session.create', s.input('kiem', { base: { kind: 'local', branch: 'thu' } }));
    expect(r).toMatchObject({ ok: false, error: { code: 'trust_required' } });
    expect(JSON.stringify(r.error)).toContain('ban-la');
    expect([s.db.prepare('SELECT COUNT(*) AS n FROM sessions').get(), ran()]).toEqual([{ n: 0 }, []]);
    const x = await s.create('kiem');
    expect(await x.settled()).toBe('succeeded');
    expect(ran()).toEqual(['ban-1']);
  });

  it('INV-21, INV-04: lệnh đổi và được tin cậy lại khi session đang chờ duyệt → session đó vẫn chạy bản lệnh cũ của nó; session mới chạy bản mới', { timeout: T }, async () => {
    const { s, unit, ran } = await boot([agentStep(), commitStep(), { id: 'xem', uses: 'approval', with: { title: 'Xem' } }, checkStep(['unit'])]);
    const old = await s.create('kiem');
    expect(await old.settled()).toBe('waiting');
    commit(s.repo, unit('ban-2'));
    // Chưa tin cậy lại → session mới bị chặn.
    expect(await s.send('command', 'session.create', s.input('kiem'))).toMatchObject({ ok: false, error: { code: 'trust_required' } });
    await s.trust();
    expect(await decide(s, old, 'approve', 'ok')).toMatchObject({ ok: true });
    await expect.poll(() => old.session()?.state, { timeout: 90_000 }).toBe('succeeded');
    expect(ran()).toEqual(['ban-1']);
    const next = await s.create('kiem');
    expect(await next.settled()).toBe('waiting');
    expect(await decide(s, next, 'approve', 'ok')).toMatchObject({ ok: true });
    await expect.poll(() => next.session()?.state, { timeout: 90_000 }).toBe('succeeded');
    expect(ran()).toEqual(['ban-1', 'ban-2']);
  });
});
