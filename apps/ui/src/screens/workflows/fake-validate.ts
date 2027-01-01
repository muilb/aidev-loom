// `workflow.validate` ở engine giả (F05 R4, R11; T-05-29). Không parse YAML: chỉ đọc các dòng viết theo kiểu của `yamlOf`, đủ để có vài
// lỗi thường gặp với đúng mã, mức và dòng của `workflow-library/src/validate.ts`, `project-check.ts`. Gợi ý lấy tên gần nhất theo chữ chung.
import {
  aiDraftProblems, ApiFailure, apiError, evalWhen, parseWhen, validateSessionInput, WORKFLOW_STEP_TYPES, type ApiOutput, type ApiParsedInput, type PreviewStep, type Workflow, type WorkflowDraftIssue,
} from '@aidev/contracts';
import { labelsOf, parseSteps } from './dry-run/fake-yaml.ts';
import { fileKey, readField } from './editor/yaml-text.ts';
import { paramsOf } from './fake-mine.ts';

type Issue = WorkflowDraftIssue;
type Output = ApiOutput<'workflow.validate'>;

export interface FakeValidateOptions {
  /** Tên check của project; null = không có `checks.yaml`; undefined = không có project này. */
  checks(projectId: string): readonly string[] | null | undefined;
  /** File prompt có trên đĩa. */
  hasPrompt(path: string): boolean;
}

const NO_CAP = { tokens: null, turns: null, minutes: null };

interface FakeLine {
  text: string;
  no: number;
}

const near = (name: string, names: readonly string[]) => names.find((n) => n !== name && Math.abs(n.length - name.length) <= 1 && [...name].filter((c) => n.includes(c)).length >= name.length - 1);

/** Các bước, mỗi bước là những dòng của nó. */
function blocks(lines: readonly FakeLine[]): FakeLine[][] {
  const out: FakeLine[][] = [];
  for (const l of lines.slice(lines.findIndex((x) => /^steps:/.test(x.text)) + 1)) {
    if (/^ {2}- /.test(l.text)) out.push([l]);
    else if (/^\S/.test(l.text)) break;
    else out.at(-1)?.push(l);
  }
  return out;
}

/** Giá trị của `key` trong một bước, và chỗ của nó. */
function valueOf(block: readonly FakeLine[], key: string) {
  for (const { text, no } of block) {
    const m = new RegExp(`(?:^|[\\s{,])(${key}: *)(\\[[^\\]]*\\]|[^,}\\n]+)`).exec(text);
    const raw = m?.[2]?.replace(/\s+#.*$/, '').trimEnd();
    if (!m || raw === undefined) continue;
    const from = m.index + m[0].indexOf(m[1] ?? '') + (m[1]?.length ?? 0) + 1;
    return { raw, at: { line: no, column: from, end: { line: no, column: from + raw.length } } };
  }
  return undefined;
}

function stepIssues(block: readonly FakeLine[], i: number, before: readonly string[], d: ApiParsedInput<'workflow.validate'>, o: FakeValidateOptions): Issue[] {
  const out: Issue[] = [];
  const add = (severity: Issue['severity'], code: string, path: string[], at: ReturnType<typeof valueOf>, message: string, suggestion?: string, fault?: Issue['fault']) => {
    if (at) out.push({ severity, code, path: ['steps', i, ...path], ...at.at, message, ...(suggestion === undefined ? {} : { suggestion }), ...(fault === undefined ? {} : { fault }) });
  };
  const [uses, goto, file, checks] = ['uses', 'goto', 'prompt_file', 'checks'].map((k) => valueOf(block, k));
  const types = WORKFLOW_STEP_TYPES.filter((t) => t !== 'policy');
  if (uses && !types.includes(uses.raw)) add('error', 'unknown_step_type', ['uses'], uses, `step type "${uses.raw}" chưa đăng ký`, near(uses.raw, types));
  if (goto && !before.includes(goto.raw)) add('error', 'goto_not_before', ['on_fail', 'goto'], goto, `goto "${goto.raw}" không phải bước đứng trước`, near(goto.raw, before));
  if (file && !d.prompts?.some((p) => fileKey(p.path) === fileKey(file.raw)) && !o.hasPrompt(file.raw)) add('error', 'prompt_not_found', ['with', 'prompt_file'], file, `không có file prompt "${file.raw}"`);
  if (uses?.raw !== 'check') return out;
  // Thiếu khoá: engine chỉ vào khoá cha gần nhất, tức là đầu bước.
  const start = { raw: '', at: { line: block[0]?.no ?? 1, column: 1, end: { line: block[0]?.no ?? 1, column: 1 } } };
  if (!checks) add('error', 'invalid_with', ['with', 'checks'], start, 'Invalid input: expected array, received undefined', undefined, { kind: 'missing' });
  if (d.projectId === undefined) add('warning', 'checks_need_project', ['with', 'checks'], checks ?? start, 'chọn project để kiểm tên check');
  else if (checks) {
    const names = o.checks(d.projectId) ?? null;
    if (names === null) add('error', 'checks_missing', ['with', 'checks'], checks, 'không dùng được .aidev/checks.yaml: không có file');
    else for (const n of checks.raw.replace(/[[\]]/g, '').split(/, */)) if (!names.includes(n)) add('error', 'check_unknown', ['with', 'checks', '0'], checks, `check "${n}" không có trong .aidev/checks.yaml`, near(n, names));
  }
  return out;
}

/** Như engine: `when` tính với tham số mặc định; đọc kết quả của bước khác thì chưa biết nên không tính là bỏ qua. */
function previewOf(yaml: string): PreviewStep[] {
  const defaults = validateSessionInput({ params: paramsOf(yaml), input: { request: 'none' } }, {});
  const params = defaults.ok ? defaults.value.params : {};
  const skipped = (when: string | null) => {
    const e = when === null ? null : parseWhen(when);
    return e !== null && !e.path.startsWith('steps.') && !evalWhen(e, { params });
  };
  return parseSteps(yaml).map(({ id, uses, auto, when, onFail }) => ({ id, uses, auto, when, onFail, skipped: skipped(when) }));
}

const whole = (line: number, code: string, message: string, path: string[] = []): Output => ({
  issues: [{ severity: 'error', code, path, line, column: 1, message, ...(code === 'schema' ? { fault: { kind: 'missing' as const } } : {}) }], steps: null,
});

export function fakeValidate(d: ApiParsedInput<'workflow.validate'>, o: FakeValidateOptions): Output {
  if (d.projectId !== undefined && o.checks(d.projectId) === undefined) throw new ApiFailure(apiError('not_found', 'fake: project', { reason: 'project_not_found' }));
  const lines = d.yaml.split(/\r?\n/).map((text, i) => ({ text, no: i + 1 }));
  // Ngoặc mở mà không đóng: lỗi YAML hay gặp nhất khi đang gõ.
  const open = lines.find(({ text }) => !text.trimStart().startsWith('#') && text.split(/[{[]/).length !== text.split(/[}\]]/).length);
  if (open) return whole(open.no, 'yaml_syntax', 'Flow map in block collection must be sufficiently indented and end with a }');
  const steps = blocks(lines);
  if (steps.length === 0) return whole(1, 'schema', 'Invalid input: expected array, received undefined', ['steps']);
  const ids = steps.map((b) => valueOf(b, 'id')?.raw ?? '');
  const bad = ids.findIndex((id) => !/^[a-z][a-z0-9-]{0,39}$/.test(id));
  if (bad >= 0) return whole(steps[bad]?.[0]?.no ?? 1, 'schema', 'Invalid input: expected string, received undefined', ['id']);
  const issues = steps.flatMap((b, i) => stepIssues(b, i, ids.slice(0, i), d, o));
  const id = lines.find(({ text }) => /^id:/.test(text));
  if (d.source !== 'built-in' && readField(d.yaml, 'id') === 'chat') issues.push({ severity: 'error', code: 'reserved_id', path: ['id'], line: id?.no ?? 1, column: 1, message: 'id "chat" dành riêng cho chat của app, hãy đặt id khác' });
  const rank = (i: Issue) => (i.severity === 'error' ? 0 : 1);
  if (d.source !== 'built-in' && lines.some(({ text }) => /^policy:/.test(text))) {
    issues.push({ severity: 'error', code: 'policy_unsupported', path: ['policy'], line: lines.find(({ text }) => /^policy:/.test(text))?.no ?? 1, column: 1, message: 'chưa hỗ trợ policy cấp workflow, hãy bỏ trường này' });
  }
  // Luật riêng cho bản do AI viết: dùng đúng hàm của engine trên những trường đọc được ở đây.
  const raws = steps.map((b, i) => ({ id: ids[i] ?? '', uses: valueOf(b, 'uses')?.raw ?? '', when: valueOf(b, 'when')?.raw, on_fail: valueOf(b, 'on_fail')?.raw, profile: valueOf(b, 'profile')?.raw, line: b[0]?.no ?? 1 }));
  if (d.author === 'ai') {
    const read = raws.map(({ id: step, uses, when, on_fail }) => ({ id: step, uses, with: {}, ...(when === undefined ? {} : { when }), ...(on_fail === 'continue' ? { on_fail } : {}) })) as Workflow['steps'];
    for (const p of aiDraftProblems({ steps: read }, NO_CAP)) issues.push({ severity: 'error', code: p.code, path: p.path, line: raws[Number(p.path[1])]?.line ?? 1, column: 1, message: p.code });
  }
  const having = (has: (r: (typeof raws)[number]) => boolean) => raws.filter(has).map((r) => r.id);
  const grants = {
    edits: having((r) => r.profile === 'workspace-write'), prs: having((r) => r.uses === 'git.pr'), approvals: having((r) => r.uses === 'approval'),
    promptFiles: [...new Set(steps.flatMap((b) => valueOf(b, 'prompt_file')?.raw ?? []))],
    checks: having((r) => r.uses === 'check' || r.uses === 'review'), commands: [], skills: [],
  };
  return {
    grants,
    issues: issues.sort((a, b) => rank(a) - rank(b) || a.line - b.line), steps: previewOf(d.yaml), params: paramsOf(d.yaml), labels: Object.fromEntries(parseSteps(d.yaml).flatMap((s) => (s.decide ? [[s.id, labelsOf(s)]] : []))),
  };
}
