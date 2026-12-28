// Đọc ID (AC / INV) từ tên test bằng cây cú pháp TypeScript, kèm trạng thái của test — dùng cho trace-check (03 §2).
// - `off`: test không bao giờ chạy hoặc không chứng minh được gì: `.skip`, `.todo`, `.fixme`, `.fails`, `xit` / `xtest` /
//   `xdescribe`, tuỳ chọn `{ skip: true }`…, `it('tên')` không có thân, hoặc thân gọi `skip()` / `fixme()` không điều kiện.
// - `conditional`: chạy hay không tuỳ máy: `skipIf(…)`, `runIf(…)` (hệ điều hành, `AIDEV_REAL`…).
// - `on`: còn lại. `ctx.skip()` nằm trong nhánh `if` là quyết định lúc chạy, không đọc được từ mã nên vẫn tính `on`.
// Trạng thái của `describe` truyền xuống mọi test bên trong. Test bị chú thích (`// it(…)`) không có trong cây nên không tính.
import ts from 'typescript';

export type TestState = 'on' | 'conditional' | 'off';
export interface TestId {
  id: string;
  state: TestState;
}

const SUITE_NAMES = new Set(['describe', 'suite', 'xdescribe']);
const ROOT_NAMES = new Set([...SUITE_NAMES, 'it', 'test', 'xit', 'xtest']);
const OFF_NAMES = new Set(['skip', 'todo', 'fixme', 'fails', 'fail', 'xit', 'xtest', 'xdescribe']);
const CONDITIONAL_NAMES = new Set(['skipIf', 'runIf']);
/** Đuôi vẫn là khai báo test: `it.only('…')`, `test.describe.serial('…')`. Đuôi khác (`it.each([…])`, `test.info()`) thì không. */
const DEFINING_NAMES = new Set([...OFF_NAMES, ...SUITE_NAMES, 'only', 'concurrent', 'sequential', 'serial', 'parallel']);
const ID = /\b(?:AC-\d{2}-\d{2}|INV-\d{2})\b/g;
const RANK: Record<TestState, number> = { on: 0, conditional: 1, off: 2 };

const worse = (a: TestState, b: TestState): TestState => (RANK[a] >= RANK[b] ? a : b);
const isTrue = (n: ts.Node): boolean => n.kind === ts.SyntaxKind.TrueKeyword;
const isFunction = (n: ts.Node): n is ts.ArrowFunction | ts.FunctionExpression => ts.isArrowFunction(n) || ts.isFunctionExpression(n);

/** `it.skipIf(x)('…')` → ['it', 'skipIf']; `test.describe.skip('…')` → ['test', 'describe', 'skip']. */
function calleeNames(callee: ts.Expression): string[] {
  if (ts.isIdentifier(callee)) return [callee.text];
  if (ts.isPropertyAccessExpression(callee)) return [...calleeNames(callee.expression), callee.name.text];
  if (ts.isCallExpression(callee)) return calleeNames(callee.expression);
  if (ts.isTaggedTemplateExpression(callee)) return calleeNames(callee.tag);
  return [];
}

/** `{ skip: true }`, `{ todo: true }`… trong đối số của test. */
function hasOffOption(call: ts.CallExpression): boolean {
  return call.arguments
    .filter(ts.isObjectLiteralExpression)
    .flatMap((o) => [...o.properties])
    .some((p) => ts.isPropertyAssignment(p) && ts.isIdentifier(p.name) && OFF_NAMES.has(p.name.text) && isTrue(p.initializer));
}

/** Thân gọi thẳng (không nằm trong `if`) `ctx.skip()`, `test.fixme(true, 'lý do')`; trong test còn có `ctx.skip('lý do')`. */
function skipsAlways(body: ts.ConciseBody, inSuite: boolean): boolean {
  if (!ts.isBlock(body)) return false;
  return body.statements.some((s) => {
    const e = ts.isExpressionStatement(s) || ts.isReturnStatement(s) ? s.expression : undefined;
    if (!e || !ts.isCallExpression(e) || !ts.isPropertyAccessExpression(e.expression)) return false;
    if (!['skip', 'fixme'].includes(e.expression.name.text)) return false;
    const reason = e.arguments[0];
    // Trong `describe`, `it.skip('tên')` là khai báo một test khác, không phải lệnh tắt cả nhóm.
    return !reason || isTrue(reason) || (!inSuite && ts.isStringLiteralLike(reason));
  });
}

/** Trạng thái riêng của một khai báo test / describe; `null` nếu lời gọi không phải khai báo. */
function definitionState(call: ts.CallExpression): TestState | null {
  const names = calleeNames(call.expression);
  if (!ROOT_NAMES.has(names[0] ?? '')) return null;
  if (ts.isPropertyAccessExpression(call.expression) && !DEFINING_NAMES.has(call.expression.name.text)) return null;
  if (names.some((n) => OFF_NAMES.has(n)) || hasOffOption(call) || call.arguments.length < 2) return 'off';
  const body = call.arguments.find(isFunction)?.body;
  if (body && skipsAlways(body, names.some((n) => SUITE_NAMES.has(n)))) return 'off';
  return names.some((n) => CONDITIONAL_NAMES.has(n)) ? 'conditional' : 'on';
}

/** Mọi ID trong tên test / describe của một file, theo thứ tự xuất hiện. */
export function readTestIds(source: string, fileName = 'x.test.ts'): TestId[] {
  const out: TestId[] = [];
  const visit = (node: ts.Node, inherited: TestState): void => {
    const own = ts.isCallExpression(node) ? definitionState(node) : null;
    const state = own ? worse(inherited, own) : inherited;
    if (own) for (const m of ((node as ts.CallExpression).arguments[0]?.getText() ?? '').matchAll(ID)) out.push({ id: m[0], state });
    ts.forEachChild(node, (c) => visit(c, state));
  };
  visit(ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true), 'on');
  return out;
}
