import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { cruise, type ICruiseResult } from 'dependency-cruiser';
import ts from 'typescript';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  AC_14_25_OPEN, checkAuthority, checkScopeDrift, createStaticProgram, DECISIONS_TABLE_FILES, DECISIONS_TABLE_SQL, oneLine, SCOPE_DRIFT_FILES, type Violation,
} from '../decision-static.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DECIDER = 'packages/kernel/src/decider/index.ts';
const GATEWAY = 'packages/services/decisions/src/gateway.ts';
const HANDLERS = 'packages/services/decisions/src/handlers.ts';
const SUGGEST = 'packages/services/workflow-suggest/src/index.ts';
const DECIDE = 'packages/steps/src/decide/index.ts';
const POLICY = 'packages/steps/src/policy/index.ts';
const ASK_YES = 'packages/steps/src/review/ask-yes.ts';
const LIFECYCLE = 'packages/services/findings/src/lifecycle.ts';
const read = (f: string): string => fs.readFileSync(path.join(root, f), 'utf8');
const brief = (v: readonly Violation[]): string[] => v.map((x) => `${x.file}: ${x.rule} ${x.what}`);
const line = (v: Violation): string => `${v.file}:${v.line} ${v.rule} ${v.what}`;

const HUMAN = 'packages/contracts/src/step.ts#HumanGateway.requestApproval';
const BUDGET = 'packages/kernel/src/budget/index.ts';
/** Thêm vào cuối file thật (hoặc file mới); mỗi dòng là một cách vi phạm khác nhau. */
const BAD: Record<string, [code: string, expected: string[]]> = {
  // Export lại dưới tên vô hại qua file khác.
  'packages/kernel/src/session/harmless.ts': ["export { raiseBudget as harmless } from '../budget/index.ts';", []],
  [DECIDER]: [
    `import { raiseBudget as r1, applyBudget } from '../budget/index.ts';
import { harmless } from '../session/harmless.ts';
import * as everything from '../budget/index.ts';
export * from '@aidev/guard';
export { createToolGuard as quiet } from '../index.ts';
export const bad1 = (s: KernelServices) => [r1, applyBudget, everything, s.events, s['bus']];
export const bad2 = (s: KernelServices) => s.db.prepare("UPDATE approvals SET decision = 'approve'").run();
export const viaReexport = harmless;`,
    [
      `reference ${BUDGET}#raiseBudget`, `reference ${BUDGET}#applyBudget`, `reference ${BUDGET}#(cả module)`,
      'reference packages/guard/src/index.ts#(cả module)', 'reference packages/guard/src/index.ts#createToolGuard', 'reference packages/kernel/src/services.ts#KernelServices.events',
      'reference packages/kernel/src/services.ts#KernelServices.bus', "sql UPDATE approvals SET decision = 'approve'",
    ],
  ],
  [GATEWAY]: [
    `import { type KernelServices, applyHuman as ok } from '@aidev/kernel';
export const bad3 = (s: KernelServices) => [ok, (s as unknown as { x: { set(v: string): void } }).x.set('a')];
export const bad4 = async () => { const { raiseBudget: b } = await import('@aidev/kernel'); return b; };`,
    [
      'reference packages/kernel/src/human/apply.ts#applyHuman', 'cast packages/kernel/src/services.ts#KernelServices',
      `reference ${BUDGET}#raiseBudget`, "dynamic-import import('@aidev/kernel')",
    ],
  ],
  [HANDLERS]: [
    `const W = "DELETE FROM findings";
export function bad5(router: KernelRouter, sql: string) {
  router.handle('approval.decide', (() => null) as never);
  router.services.db.prepare(W).run();
  router.services.db.prepare(sql).get();
  router.services.db.exec('PRAGMA user_version = 1');
}`,
    [
      "api-name 'approval.decide'", 'sql DELETE FROM findings', 'sql (câu SQL không cố định)',
      'reference packages/contracts/src/store.ts#DbStatement.run', 'reference packages/contracts/src/store.ts#Db.exec',
    ],
  ],
  [SUGGEST]: [
    `export function bad10(router: KernelRouter) {
  router.handle('session.create', (() => null) as never);
  router.handle('decision.test', (() => null) as never);
  router.services.db.prepare("INSERT INTO decisions VALUES (1)").run();
  return [router.services.events, router.services.bus];
}`,
    [
      "api-name 'session.create'", "api-name 'decision.test'", 'sql INSERT INTO decisions VALUES (1)', 'reference packages/contracts/src/store.ts#DbStatement.run',
      'reference packages/kernel/src/services.ts#KernelServices.events', 'reference packages/kernel/src/services.ts#KernelServices.bus',
    ],
  ],
  [DECIDE]: [
    `export const bad6 = (ctx: StepContext<DecideWith>) => {
  const { requestApproval: rename } = ctx.human;
  return [rename, ctx['git'], (ctx as unknown as { readScope: string[] }).readScope];
};`,
    [`reference ${HUMAN}`, 'reference packages/contracts/src/step.ts#StepContextPorts.git', 'cast packages/kernel/src/runner/step-type.ts#StepContext'],
  ],
  [ASK_YES]: [
    `import { applyHuman } from '@aidev/kernel';
export const bad8 = (ctx: StepContext<unknown>) => {
  const { requestApproval: rename } = ctx.human;
  return [applyHuman, rename, ctx['git'], ctx.review, (ctx as unknown as { readScope: string[] }).readScope];
};`,
    [
      'reference packages/kernel/src/human/apply.ts#applyHuman', `reference ${HUMAN}`, 'reference packages/contracts/src/step.ts#StepContextPorts.git',
      'reference packages/contracts/src/step.ts#StepContextPorts.review', 'cast packages/kernel/src/runner/step-type.ts#StepContext',
    ],
  ],
  // Phần khác của bước `review` không được hỏi thẳng.
  'packages/steps/src/review/same.ts': [
    "export const bad9 = (ctx: Pick<StepContext<unknown>, 'decide'>) => ctx.decide.ask;",
    ['caller packages/contracts/src/decide.ts#DecisionGateway.ask'],
  ],
  [POLICY]: [
    "export const bad7 = (ctx: { decide: import('@aidev/contracts').DecisionGateway }) => { const { ask: q } = ctx.decide; return q; };",
    ['caller packages/contracts/src/decide.ts#DecisionGateway.ask'],
  ],
};

describe('INV-15 — AC-14-10: code quyết định Jev không tham chiếu API có quyền', () => {
  let program: ts.Program;
  let found: Violation[];
  beforeAll(() => {
    program = createStaticProgram(root);
    const overlay = new Map(Object.entries(BAD).map(([f, [code]]) => [f, `${fs.existsSync(path.join(root, f)) ? read(f) : ''}\n${code}\n`]));
    // Đổi tên một khe cổng: khe lạ phải bị báo, và khe mất cũng vậy (danh sách không được cũ).
    overlay.set(GATEWAY, (overlay.get(GATEWAY) ?? '').replace('  teamDenied(at', '  approveFor(at'));
    found = checkAuthority(root, createStaticProgram(root, overlay, program));
  }, 120_000);

  it('AC-14-10, INV-15: kernel/decider, service-decisions, steps/decide chỉ dùng API trong danh sách cho phép; chỉ bước decide, approval, review được hỏi Jev', () => {
    expect(checkAuthority(root, program).map(line)).toEqual([]);
  }, 60_000);

  it('INV-15: bước review chỉ hỏi được đúng hai điểm của nó', () => {
    const file = program.getSourceFile(path.join(root, ASK_YES).replaceAll('\\', '/'));
    const ask = file?.statements.find((s): s is ts.InterfaceDeclaration => ts.isInterfaceDeclaration(s) && s.name.text === 'YesAsk');
    if (!ask) throw new Error('không thấy YesAsk');
    const checker = program.getTypeChecker();
    const prop = checker.getPropertyOfType(checker.getTypeAtLocation(ask), 'point');
    const point = prop && checker.getTypeOfSymbolAtLocation(prop, ask);
    const points = point?.isUnion() ? point.types.map((x) => checker.typeToString(x)) : [];
    expect(points.sort()).toEqual(['"review.finding_resolved"', '"review.same_finding"']);
  });

  it.each(Object.entries(BAD).filter(([, [, expected]]) => expected.length > 0))('ca vi phạm ở %s bị bắt', (file, [, expected]) => {
    const got = brief(found);
    for (const e of expected) expect(got).toContain(`${file}: ${e}`);
  });

  it('export lại dưới tên khác vẫn bị bắt ở nơi dùng', () => {
    const lines = read(DECIDER).split('\n').length + 8; // dòng `viaReexport` của ca vi phạm
    expect(found.filter((v) => v.file === DECIDER && v.line === lines).map((v) => v.what)).toEqual([`${BUDGET}#raiseBudget`]);
  });

  it('khe cổng đổi → báo cả khe lạ lẫn khe mất', () => {
    expect(brief(found)).toEqual(expect.arrayContaining([`${GATEWAY}: surface DecisionPorts.approveFor`, `${GATEWAY}: surface DecisionPorts.teamDenied`]));
  });
});

describe('INV-15 — AC-14-25: kết quả approval.scope_drift chỉ tới thẻ duyệt', () => {
  it('AC-14-25, INV-15: không file nguồn nào ngoài danh sách nhắc scope_drift hay truy vấn bảng decisions (còn một chỗ chờ Owner: body PR)', () => {
    const found = checkScopeDrift(root);
    expect(found.filter((v) => !AC_14_25_OPEN.includes(v.file)).map(line)).toEqual([]);
    // Khi body PR hết đọc nhãn scope_drift thì bỏ mục khỏi AC_14_25_OPEN.
    expect([...new Set(found.map((v) => v.file))]).toEqual(AC_14_25_OPEN);
  });

  it('danh sách không có file thừa', () => {
    for (const f of [...Object.keys(SCOPE_DRIFT_FILES), ...Object.keys(DECISIONS_TABLE_FILES)]) expect(fs.existsSync(path.join(root, f)), f).toBe(true);
    for (const [f, sql] of Object.entries(DECISIONS_TABLE_SQL)) expect(oneLine(read(f)), f).toContain(sql);
  });

  it.each([
    ['bỏ khoá điểm', (s: string) => s.replace(" AND point = 'review.finding_resolved'", '')],
    ['đổi sang điểm khác', (s: string) => s.replace("point = 'review.finding_resolved'", "point = 'review.same_finding'")],
    ['ghi trạng thái khác', (s: string) => s.replace("SET state = 'marked_resolved'", "SET state = 'resolved'")],
    ['thêm câu khác', (s: string) => `${s}\nexport const more = 'SELECT label FROM decisions WHERE step_run_id = ?';`],
  ])('lifecycle của finding chỉ được đúng một câu đọc bảng decisions: %s → bị bắt', (_, change) => {
    const text = change(read(LIFECYCLE));
    expect(text).not.toBe(read(LIFECYCLE));
    expect(checkScopeDrift(root, new Map([[LIFECYCLE, text]])).filter((v) => v.file === LIFECYCLE).map((v) => v.rule)).toEqual(['decisions-table']);
  });

  it('ca vi phạm bị bắt: đọc payload, điểm, bảng decisions, export đổi tên; comment thì không', () => {
    const bad = new Map([
      ['packages/kernel/src/runner/flow-x.ts', 'export const f = (p: any) => p.scopeDrift.probability > 0.7;'],
      ['packages/steps/src/policy/x.ts', "export const f = (p: any) => { const { ['scopeDrift']: d } = p; return d; };"],
      ['packages/services/review/src/x.ts', "export const point = 'approval.scope_drift';"],
      ['packages/engine-host/src/x.ts', 'export const sql = `SELECT label\n  FROM decisions WHERE id = ${1}`;'],
      ['packages/services/views/src/x.ts', "export const sql = 'SELECT 1 FROM approvals JOIN  decisions d ON 1';"],
      ['packages/steps/src/index.ts', "export { scopeDriftOf as extra } from './approval/index.ts';"],
      ['apps/ui/src/screens/x.tsx', 'export const X = (p: any) => <b>{p.scopeDrift}</b>;'],
      ['packages/kernel/src/runner/comment.ts', '// scope_drift, SELECT label FROM decisions\nexport const ok = 1;'],
    ]);
    const rules = checkScopeDrift(root, bad).filter((v) => bad.has(v.file)).map((v) => `${v.file} ${v.rule}`);
    expect(rules.sort()).toEqual([
      'apps/ui/src/screens/x.tsx scope-drift', 'packages/engine-host/src/x.ts decisions-table', 'packages/kernel/src/runner/flow-x.ts scope-drift',
      'packages/services/review/src/x.ts scope-drift', 'packages/services/views/src/x.ts decisions-table', 'packages/steps/src/index.ts scope-drift',
      'packages/steps/src/policy/x.ts scope-drift',
    ]);
  });
});

describe('INV-15 — luật dependency-cruiser', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aidev-inv15-'));
  afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const RULES = ['decider-only-ledger', 'steps-decide-isolated', 'decision-no-node-core', 'approval-step-only-index'];

  it('mỗi luật bắt đúng ca vi phạm và bỏ qua ca hợp lệ', async () => {
    const files: Record<string, string> = {
      'packages/guard/src/index.ts': 'export const g = 1;',
      'packages/kernel/src/index.ts': "export * from '../../guard/src/index.ts';",
      'packages/kernel/src/budget/index.ts': 'export const b = 1;',
      'packages/kernel/src/decider/index.ts': "import { b } from '../budget/index.ts'; import { g } from '../../../guard/src/index.ts'; import { g as g2 } from '../index.ts'; export default [b, g, g2];",
      'packages/services/decisions/src/x.ts': "import fs from 'node:fs'; import { createHash } from 'node:crypto'; export default [fs, createHash];",
      'packages/steps/src/approval/index.ts': 'export const a = 1;',
      'packages/steps/src/decide/index.ts': "import { p } from '../policy/index.ts'; export default p;",
      'packages/steps/src/policy/index.ts': "import type { a } from '../approval/index.ts'; export const p = 1; export type A = typeof a;",
      'packages/steps/src/review/ask-yes.ts': "import fs from 'node:fs'; import { p } from '../policy/index.ts'; export default [fs, p];",
      // Phần còn lại của bước review không hỏi Jev nên không bị hai luật này giữ.
      'packages/steps/src/review/index.ts': "import fs from 'node:fs'; import { p } from '../policy/index.ts'; export default [fs, p];",
      'packages/steps/src/index.ts': "export * from './approval/index.ts'; export * from './decide/index.ts';",
    };
    for (const [f, text] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(tmp, f)), { recursive: true });
      fs.writeFileSync(path.join(tmp, f), text);
    }
    const config = createRequire(import.meta.url)(path.join(root, '.dependency-cruiser.cjs')) as { forbidden: { name: string }[] };
    const forbidden = config.forbidden.filter((r) => RULES.includes(r.name));
    expect(forbidden.map((r) => r.name)).toEqual(RULES);
    const { output } = await cruise(['packages'], { baseDir: tmp, validate: true, ruleSet: { forbidden } as never, tsPreCompilationDeps: true });
    expect((output as ICruiseResult).summary.violations.map((v) => `${v.rule.name}: ${v.from} → ${v.to}`).sort()).toEqual([
      'approval-step-only-index: packages/steps/src/policy/index.ts → packages/steps/src/approval/index.ts',
      'decider-only-ledger: packages/kernel/src/decider/index.ts → packages/guard/src/index.ts',
      'decider-only-ledger: packages/kernel/src/decider/index.ts → packages/kernel/src/index.ts',
      'decision-no-node-core: packages/services/decisions/src/x.ts → fs',
      'decision-no-node-core: packages/steps/src/review/ask-yes.ts → fs',
      'steps-decide-isolated: packages/steps/src/decide/index.ts → packages/steps/src/policy/index.ts',
      'steps-decide-isolated: packages/steps/src/review/ask-yes.ts → packages/steps/src/policy/index.ts',
    ]);
  }, 60_000);
});
