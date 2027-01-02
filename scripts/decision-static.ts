// Kiểm tĩnh INV-15 (F14 AC-14-10, AC-14-25; T-14-09): code quyết định Jev không chạm tới API có quyền, và kết quả
// `approval.scope_drift` chỉ tới thẻ duyệt. Luật import ở `.dependency-cruiser.cjs`; file này kiểm từng tham chiếu.
// Tham chiếu giải bằng type checker tới nơi KHAI BÁO, nên đổi tên lúc import, export lại dưới tên khác, `import * as` hay
// `x['tên']` không lách được. Danh sách là danh sách CHO PHÉP: API mới của lõi mặc định bị chặn. Chạy trong `pnpm test`
// (`scripts/test/decision-static.test.ts`), không phải lệnh riêng.
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { isTestFile, walk } from './lib/files.ts';

export interface Violation {
  file: string;
  line: number;
  rule: 'reference' | 'cast' | 'sql' | 'dynamic-import' | 'api-name' | 'surface' | 'caller' | 'scope-drift' | 'decisions-table';
  what: string;
}
/** File thay / thêm so với đĩa (đường dẫn tương đối): test dùng để dựng ca vi phạm mà không ghi vào repo. */
export type Overlay = ReadonlyMap<string, string>;

const C = 'packages/contracts/src';
const K = 'packages/kernel/src';
const D = 'packages/services/decisions/src';

/** Contracts chỉ có dữ liệu và hàm thuần về quyết định: được dùng cả file (`file#*`). */
const DECISION_DATA = [`${C}/decide.ts#*`, `${C}/decision.ts#*`, `${C}/api/decisions.ts#*`, `${C}/common.ts#*`, `${C}/redact.ts#*`, `${C}/frame-text.ts#*`];
const READ_DB = [`${C}/store.ts#Db`, `${C}/store.ts#Db.prepare`, `${C}/store.ts#DbStatement.get`, `${C}/store.ts#DbStatement.all`];

interface Group {
  name: string;
  files: RegExp;
  /** `file#Container.member` được tham chiếu ngoài chính nhóm này. */
  allow: readonly string[];
  /** Mọi câu SQL đưa vào `prepare` phải bắt đầu như vậy. */
  sql: RegExp;
  /** API được đăng ký; vắng = không được đăng ký API nào. */
  apis?: readonly string[];
}

export const GROUPS: readonly Group[] = [
  {
    name: 'kernel/decider',
    files: /^packages\/kernel\/src\/decider\//,
    allow: [
      ...DECISION_DATA, `${C}/store.ts#Db.prepare`, `${C}/store.ts#DbStatement.run`,
      // Hai hàm đếm lượt gọi / token của Jev; `raiseBudget`, `applyBudget` ở cùng file thì không.
      `${K}/budget/index.ts#addDecisionUsage`, `${K}/budget/index.ts#reserveDecision`,
      'packages/event-log/src/event-log.ts#Emit', `${K}/services.ts#KernelServices`, `${K}/services.ts#KernelServices.db`, `${K}/session/ids.ts#newId`,
    ],
    sql: /^(SELECT|INSERT INTO decisions)\s/,
  },
  {
    name: 'service-decisions',
    files: /^packages\/services\/decisions\/src\//,
    allow: [
      ...DECISION_DATA, ...READ_DB, `${C}/api/index.ts#ApiOutput`, `${C}/api/index.ts#ApiParsedInput`,
      // `decisions.get` không có bản ghi → `not_found` (T-03-17).
      `${C}/api/envelope.ts#ApiFailure`, `${C}/api/envelope.ts#apiError`,
      `${C}/step.ts#StepGatewayAt`, `${C}/step.ts#StepGatewayAt.sessionId`, `${C}/step.ts#StepGatewayAt.stepRunId`, `${C}/step.ts#StepGatewayAt.projectId`,
      `${K}/decider/index.ts#DecisionLedger`, `${K}/decider/index.ts#DecisionLedger.stage`, `${K}/decider/index.ts#DecisionLedger.reserve`,
      `${K}/decider/index.ts#DecisionProviderRegistry`, `${K}/decider/index.ts#DecisionProviderRegistry.get`,
      `${K}/services.ts#KernelRouter`, `${K}/services.ts#KernelRouter.handle`, `${K}/services.ts#KernelRouter.services`,
      `${K}/services.ts#KernelServices.db`, `${K}/session/ids.ts#newId`,
    ],
    sql: /^SELECT\s/,
    apis: ['decisions.list', 'decisions.get', 'decisions.status', 'decision.test'],
  },
  {
    // Gợi ý workflow khi chưa có session (F02 R10, ADR-045): chỉ đọc bảng `decisions` để đếm; ghi và hỏi qua port.
    name: 'service-workflow-suggest',
    files: /^packages\/services\/workflow-suggest\/src\//,
    allow: [
      ...DECISION_DATA, ...READ_DB, `${C}/api/index.ts#ApiParsedInput`, `${C}/api/envelope.ts#ApiFailure`, `${C}/api/envelope.ts#apiError`,
      `${C}/api/workflow-suggest.ts#*`, `${C}/session.ts#CHAT_WORKFLOW_ID`,
      // Phần thuần của `service-decisions`; không có cổng `ask` hay sổ của runner.
      `${D}/points.ts#*`, `${D}/question.ts#*`, `${D}/state.ts#*`, `${D}/gateway.ts#checkedAnswer`, `${D}/gateway.ts#probabilitiesOf`, `${D}/gateway.ts#recordError`,
      `${K}/services.ts#KernelRouter`, `${K}/services.ts#KernelRouter.handle`, `${K}/services.ts#KernelRouter.services`,
      `${K}/services.ts#KernelServices.db`, `${K}/session/ids.ts#newId`,
    ],
    sql: /^SELECT\s/,
    apis: ['workflow.suggest'],
  },
  {
    name: 'steps/decide',
    files: /^packages\/steps\/src\/decide\//,
    allow: [
      ...DECISION_DATA, `${C}/human.ts#decisionInputSpec`, `${C}/step.ts#StepResult`, `${C}/step.ts#HumanGateway.requestInput`,
      `${C}/step.ts#StepContextPorts.decide`, `${C}/step.ts#StepContextPorts.human`, `${C}/workflow.ts#envelope.id`,
      `${K}/runner/step-type.ts#StepContext`, `${K}/runner/step-type.ts#StepContext.config`, `${K}/runner/step-type.ts#StepContext.signal`,
      `${K}/runner/step-type.ts#StepContext.step`, `${K}/runner/step-type.ts#StepType`,
    ],
    sql: /^SELECT\s/,
  },
  {
    // Phần duy nhất của bước `review` được hỏi Jev (F07 R5, R9); phần còn lại của bước không gọi được cổng này.
    name: 'steps/review/ask-yes',
    files: /^packages\/steps\/src\/review\/ask-yes\.ts(#|$)/,
    allow: [
      ...DECISION_DATA, `${C}/step.ts#StepContextPorts.decide`,
      `${K}/runner/step-type.ts#StepContext`, `${K}/runner/step-type.ts#StepContext.signal`,
    ],
    sql: /(?!)/,
  },
];

/** Khe của các cổng quyết định: thêm khe = thêm việc Jev làm được, phải sửa danh sách này cùng PR. */
const SURFACES: Readonly<Record<string, readonly string[]>> = {
  [`${C}/decide.ts#DecisionGateway`]: ['ask', 'recordHuman'],
  [`${K}/decider/index.ts#DecisionLedger`]: ['stage', 'reserve'],
  'packages/services/decisions/src/gateway.ts#DecisionPorts': ['now', 'providers', 'ledger', 'settings', 'teamDenied', 'memo', 'escalated', 'saveState'],
  'packages/services/decisions/src/human.ts#HumanRecorderPorts': ['now', 'ledger', 'escalated'],
  'packages/services/decisions/src/handlers.ts#DecisionsApiPorts': ['now', 'settings', 'provider', 'playground', 'signal', 'readState'],
  'packages/services/workflow-suggest/src/index.ts#SuggestPorts': ['now', 'provider', 'hasKey', 'settings', 'project', 'workflows', 'assertWritable', 'record', 'onError'],
};

/** Nơi duy nhất gọi `DecisionGateway.ask`: bước `decide`, chỗ gọi `approval.scope_drift` của thẻ duyệt (F14 R13), và hai điểm `review.*` của bước `review` (F07 R5, R9). */
const ASK = `${C}/decide.ts#DecisionGateway.ask`;
const ASK_CALLERS = ['packages/steps/src/decide/index.ts', 'packages/steps/src/approval/index.ts', 'packages/steps/src/review/ask-yes.ts'];

const posix = (p: string): string => p.replaceAll('\\', '/');

export function createStaticProgram(root: string, overlay: Overlay = new Map(), old?: ts.Program): ts.Program {
  const base = posix(root);
  const files = ['packages/steps', 'packages/engine-host', 'packages/services/decisions', 'packages/services/workflow-suggest']
    .flatMap((d) => walk(root, `${d}/src`)).filter((f) => f.endsWith('.ts') && !isTestFile(f));
  const { config } = ts.readConfigFile(path.join(root, 'tsconfig.base.json'), (f) => fs.readFileSync(f, 'utf8')) as { config: { compilerOptions: object } };
  const { options } = ts.convertCompilerOptionsFromJson(config.compilerOptions, root);
  const host = ts.createCompilerHost(options, true);
  const text = (f: string): string | undefined => overlay.get(path.posix.relative(base, posix(f)));
  const { fileExists, readFile, getSourceFile } = host;
  host.fileExists = (f) => text(f) !== undefined || fileExists(f);
  host.readFile = (f) => text(f) ?? readFile(f);
  host.getSourceFile = (f, lang, ...rest) => {
    const t = text(f);
    return t !== undefined ? ts.createSourceFile(f, t, lang, true) : (old?.getSourceFile(f) ?? getSourceFile(f, lang, ...rest));
  };
  return ts.createProgram({ rootNames: [...new Set([...files, ...overlay.keys()])].filter((f) => f.endsWith('.ts')).map((f) => `${base}/${f}`), options, host, ...(old ? { oldProgram: old } : {}) });
}

class Scan {
  readonly checker: ts.TypeChecker;
  readonly found: Violation[] = [];
  readonly root: string;
  readonly program: ts.Program;
  constructor(root: string, program: ts.Program) {
    this.root = posix(root);
    this.program = program;
    this.checker = program.getTypeChecker();
  }
  rel(sf: ts.SourceFile): string {
    return path.posix.relative(this.root, posix(sf.fileName));
  }
  add(n: ts.Node, rule: Violation['rule'], what: string): void {
    const sf = n.getSourceFile();
    this.found.push({ file: this.rel(sf), line: sf.getLineAndCharacterOfPosition(n.getStart()).line + 1, rule, what });
  }
  /** Nơi khai báo trong repo (`file#Container.member`), sau khi đi hết chuỗi import / export lại. */
  targets(n: ts.Node): string[] {
    let s = this.checker.getSymbolAtLocation(n);
    if (s && s.flags & ts.SymbolFlags.Alias) s = this.checker.getAliasedSymbol(s);
    return [...new Set((s?.declarations ?? []).map((d) => this.keyOf(d, s?.name ?? '')).filter((k) => !k.startsWith('..') && !k.includes('node_modules/')))];
  }
  keyOf(d: ts.Node, symbol: string): string {
    const file = this.rel(d.getSourceFile());
    if (ts.isSourceFile(d)) return `${file}#(cả module)`;
    let name = symbol;
    for (let a: ts.Node = d.parent; !ts.isSourceFile(a); a = a.parent) {
      if ((ts.isInterfaceDeclaration(a) || ts.isTypeAliasDeclaration(a) || ts.isVariableDeclaration(a) || ts.isClassDeclaration(a)) && a.name) name = `${a.name.getText()}.${name}`;
    }
    return `${file}#${name}`;
  }
}

const each = (n: ts.Node, f: (n: ts.Node) => void): void => {
  f(n);
  ts.forEachChild(n, (c) => each(c, f));
};
const isName = (n: ts.Node): boolean => ts.isIdentifier(n) || (ts.isStringLiteralLike(n) && ts.isElementAccessExpression(n.parent));
const permits = (allow: readonly string[], key: string): boolean => allow.includes(key) || allow.includes(`${key.slice(0, key.indexOf('#'))}#*`);

/** Phần đầu cố định của một câu SQL: chuỗi, template, phép cộng, hoặc hằng trỏ tới chúng; không biết trước → ''. */
function sqlHead(s: Scan, e: ts.Expression): string {
  if (ts.isStringLiteralLike(e)) return e.text;
  if (ts.isTemplateExpression(e)) return e.head.text !== '' ? e.head.text : e.templateSpans[0] ? sqlHead(s, e.templateSpans[0].expression) : '';
  if (ts.isBinaryExpression(e)) return sqlHead(s, e.left);
  if (ts.isParenthesizedExpression(e)) return sqlHead(s, e.expression);
  if (!ts.isIdentifier(e)) return '';
  const d = s.checker.getSymbolAtLocation(e)?.valueDeclaration;
  const isConst = d && ts.isVariableDeclaration(d) && (ts.getCombinedNodeFlags(d) & ts.NodeFlags.Const) !== 0;
  return isConst && d.initializer ? sqlHead(s, d.initializer) : '';
}

function checkCall(s: Scan, g: Group, n: ts.CallExpression): void {
  if (n.expression.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(n.expression) && n.expression.text === 'require')) {
    s.add(n, 'dynamic-import', n.getText().slice(0, 80));
    return;
  }
  const e = n.expression;
  const callee = ts.isPropertyAccessExpression(e) ? e.name : ts.isElementAccessExpression(e) ? e.argumentExpression : e;
  const [arg] = n.arguments;
  const to = s.targets(callee);
  if (to.includes(`${C}/store.ts#Db.prepare`)) {
    const head = arg ? sqlHead(s, arg).trimStart() : '';
    if (!g.sql.test(head)) s.add(n, 'sql', head.slice(0, 60) || '(câu SQL không cố định)');
  }
  if (to.includes(`${K}/services.ts#KernelRouter.handle`) && !(arg && ts.isStringLiteralLike(arg) && (g.apis ?? []).includes(arg.text))) s.add(n, 'api-name', arg?.getText() ?? '');
}

/** Ép kiểu một đối tượng của lõi / cổng (vd. `ctx as unknown as {…}`) che mất nơi khai báo thành viên → cấm. */
function checkCast(s: Scan, g: Group, n: ts.AsExpression | ts.TypeAssertion): void {
  const t = s.checker.getTypeAtLocation(n.expression);
  for (const d of (t.aliasSymbol ?? t.getSymbol())?.declarations ?? []) {
    const key = s.keyOf(d, (t.aliasSymbol ?? t.getSymbol())?.name ?? '');
    if (/^packages\/(kernel\/|guard\/|event-log\/|contracts\/src\/(step|store)\.ts)/.test(key) && !g.files.test(key)) s.add(n, 'cast', key);
  }
}

function checkGroup(s: Scan, g: Group, sf: ts.SourceFile): void {
  each(sf, (n) => {
    if (isName(n)) for (const k of s.targets(n)) if (!g.files.test(k) && !permits(g.allow, k)) s.add(n, 'reference', k);
    if (ts.isExportDeclaration(n) && !n.exportClause && n.moduleSpecifier) for (const k of s.targets(n.moduleSpecifier)) if (!g.files.test(k)) s.add(n, 'reference', k);
    if (ts.isCallExpression(n)) checkCall(s, g, n);
    if (ts.isAsExpression(n) || ts.isTypeAssertionExpression(n)) checkCast(s, g, n);
  });
}

function checkSurfaces(s: Scan): void {
  for (const [key, members] of Object.entries(SURFACES)) {
    const [file = '', name] = key.split('#');
    const sf = s.program.getSourceFile(`${s.root}/${file}`);
    const d = sf?.statements.find((x): x is ts.InterfaceDeclaration => ts.isInterfaceDeclaration(x) && x.name.text === name);
    // Đọc qua type checker để tính cả thành viên thừa kế / khai gộp.
    const real = d ? s.checker.getTypeAtLocation(d).getProperties().map((p) => p.name) : [];
    for (const m of [...real.filter((x) => !members.includes(x)), ...members.filter((x) => !real.includes(x))]) {
      s.found.push({ file, line: 0, rule: 'surface', what: `${name}.${m}` });
    }
  }
}

/** AC-14-10: tham chiếu, SQL, API, khe cổng của code quyết định, và nơi được hỏi Jev. */
export function checkAuthority(root: string, program: ts.Program): Violation[] {
  const s = new Scan(root, program);
  for (const sf of program.getSourceFiles()) {
    const file = s.rel(sf);
    if (!/^packages\/.*\/src\//.test(file) || file.includes('node_modules/')) continue;
    for (const g of GROUPS) if (g.files.test(file)) checkGroup(s, g, sf);
    if (ASK_CALLERS.includes(file) || !/\bask\b/.test(sf.text)) continue;
    each(sf, (n) => {
      if (isName(n) && s.targets(n).includes(ASK) && n.parent.kind !== ts.SyntaxKind.MethodSignature) s.add(n, 'caller', ASK);
    });
  }
  checkSurfaces(s);
  return s.found;
}

// ───────────────────────── AC-14-25: ai được nhắc tới `scope_drift`, ai được đọc bảng `decisions` ─────────────────────────

const SCOPE_DRIFT = /scope[_-]?drift/i;
export const SCOPE_DRIFT_FILES: Readonly<Record<string, string>> = {
  'packages/contracts/src/decide.ts': 'tên điểm built-in',
  'packages/contracts/src/human.ts': 'schema payload thẻ duyệt',
  'packages/services/decisions/src/points.ts': 'bảng điểm và dải hiển thị',
  'packages/services/decisions/src/index.ts': 'export bảng điểm',
  'packages/steps/src/approval/index.ts': 'chỗ hỏi duy nhất, ghi vào payload',
  'packages/steps/src/index.ts': 'export của bước approval',
  'packages/providers/decision-testkit/src/cases.ts': 'bảng ca ngưỡng (chỉ test dùng)',
  'apps/ui/src/components/approval/blocks.tsx': 'thẻ duyệt',
  'apps/ui/src/components/approval/model.ts': 'thẻ duyệt',
  'apps/ui/src/components/approval/fake.ts': 'dữ liệu giả của thẻ duyệt',
  'apps/ui/src/screens/settings/jev-playground-model.ts': 'mẫu câu hỏi của "Thử câu hỏi" (F12 R20), chỉ dựng đầu vào `decision.test`, không đọc kết quả của điểm',
};

/** Kết quả còn đọc được qua bảng `decisions`: mỗi file có truy vấn phải nêu vì sao không lái được luồng nào. */
export const DECISIONS_TABLE_FILES: Readonly<Record<string, string>> = {
  'packages/kernel/src/decider/index.ts': 'chỉ INSERT',
  'packages/engine-host/src/decision-store.ts': 'memo của đúng câu hỏi đó, bản ghi leo thang theo id, dọn file state',
  'packages/engine-host/src/decide-outcome.ts': 'chỉ dòng `source: human` của thẻ `decision`',
  'packages/services/decisions/src/handlers.ts': 'API xem lịch sử / thống kê',
  'packages/services/workflow-suggest/src/index.ts': 'chỉ đếm số lần gợi ý trong ngày, không đọc nhãn',
  'packages/services/findings/src/query.ts': 'chỉ điểm `review.finding_resolved`, để hiển thị',
  'packages/services/session-views/src/steps.ts': 'chỉ bước `decide`, để hiển thị',
  'packages/services/views/src/usage-report.ts': 'đếm lượt và token, không đọc nhãn',
};
/**
 * File ghi dựa trên bảng `decisions`: chỉ đúng câu này, đổi một chữ (bỏ khoá điểm, thêm câu khác) là bị báo. Câu ở đây chỉ
 * đánh dấu tạm `marked_resolved` cho finding mà điểm `review.finding_resolved` trả "có" trong chính lần chạy đó (F07 R9).
 */
export const DECISIONS_TABLE_SQL: Readonly<Record<string, string>> = {
  'packages/services/findings/src/lifecycle.ts':
    "UPDATE findings SET state = 'marked_resolved', updated_at = ? WHERE session_id = ? AND state IN ('open', 'reopened') AND id IN ( "
    + "SELECT subject_id FROM decisions WHERE step_run_id = ? AND point = 'review.finding_resolved' AND subject_type = 'finding' AND label = 'yes' AND cause IS NULL)",
};
/** Đọc nhãn của MỌI điểm, gồm `scope_drift`, ngoài thẻ duyệt: trái chữ AC-14-25, nhưng F10 R6 bắt ghi "quyết định Jev đã dùng". */
export const AC_14_25_OPEN = ['packages/kernel/src/runner/git-provenance.ts'];

export const oneLine = (sql: string): string => sql.replace(/\s+/g, ' ').trim();
/** File có câu riêng thì chỉ câu đó được phép, kể cả khi nó lỡ nằm trong `DECISIONS_TABLE_FILES`. */
const mayRead = (file: string, sql: string): boolean =>
  Object.hasOwn(DECISIONS_TABLE_SQL, file) ? oneLine(sql) === DECISIONS_TABLE_SQL[file] : Object.hasOwn(DECISIONS_TABLE_FILES, file);

const DECISIONS_TABLE = /\b(from|join|into|update)\s+["`[]?decisions\b/i;

/** Quét token (bỏ comment) của mọi file nguồn, gồm app: đọc trường / điểm / bảng nào cũng phải viết tên nó ra. */
export function checkScopeDrift(root: string, overlay: Overlay = new Map()): Violation[] {
  const out: Violation[] = [];
  const files = [...walk(root, 'packages'), ...walk(root, 'apps')].filter((f) => /\/src\/.*\.tsx?$/.test(f) && !isTestFile(f));
  for (const file of new Set([...files, ...overlay.keys()])) {
    const text = overlay.get(file) ?? fs.readFileSync(path.join(root, file), 'utf8');
    if (!SCOPE_DRIFT.test(text) && !DECISIONS_TABLE.test(text)) continue;
    const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
    const add = (n: ts.Node, rule: Violation['rule'], what: string) => out.push({ file, line: sf.getLineAndCharacterOfPosition(n.getStart()).line + 1, rule, what });
    each(sf, (n) => {
      const s = ts.isIdentifier(n) || ts.isStringLiteralLike(n) || ts.isTemplateHead(n) || ts.isTemplateMiddleOrTemplateTail(n) ? n.text : ts.isJsxText(n) ? n.text : '';
      if (SCOPE_DRIFT.test(s) && !Object.hasOwn(SCOPE_DRIFT_FILES, file)) add(n, 'scope-drift', s.slice(0, 80));
      if (DECISIONS_TABLE.test(s) && !mayRead(file, s)) add(n, 'decisions-table', s.slice(0, 80));
      // File được phép không được export lại dưới tên khác: nơi dùng tên mới sẽ thoát khỏi phép quét này.
      if ((ts.isExportSpecifier(n) || ts.isImportSpecifier(n)) && n.propertyName && SCOPE_DRIFT.test(n.propertyName.text) && !SCOPE_DRIFT.test(n.name.text)) add(n, 'scope-drift', n.getText());
    });
  }
  return out;
}
