// `workflow.validate` ở engine giả (F05 R4, R11; T-05-29). Không parse YAML: chỉ đọc các dòng viết theo kiểu của `yamlOf`, đủ để có vài
// lỗi thường gặp với đúng mã, mức và dòng của `workflow-library/src/validate.ts`, `project-check.ts`. Gợi ý lấy tên gần nhất theo chữ chung.
import { ApiFailure, apiError, WORKFLOW_STEP_TYPES, type ApiOutput, type ApiParsedInput, type PreviewStep, type WorkflowDraftIssue } from '@aidev/contracts';
import { fileKey } from './editor/yaml-text.ts';

type Issue = WorkflowDraftIssue;
type Output = ApiOutput<'workflow.validate'>;

export interface FakeValidateOptions {
  /** Tên check của project; null = không có `checks.yaml`; undefined = không có project này. */
  checks(projectId: string): readonly string[] | null | undefined;
  /** File prompt có trên đĩa. */
  hasPrompt(path: string): boolean;
}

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
  const add = (severity: Issue['severity'], code: string, path: string[], at: ReturnType<typeof valueOf>, message: string, suggestion?: string) => {
    if (at) out.push({ severity, code, path: ['steps', i, ...path], ...at.at, message, ...(suggestion === undefined ? {} : { suggestion }) });
  };
  const [uses, goto, file, checks] = ['uses', 'goto', 'prompt_file', 'checks'].map((k) => valueOf(block, k));
  const types = WORKFLOW_STEP_TYPES.filter((t) => t !== 'policy');
  if (uses && !types.includes(uses.raw)) add('error', 'unknown_step_type', ['uses'], uses, `step type "${uses.raw}" chưa đăng ký`, near(uses.raw, types));
  if (goto && !before.includes(goto.raw)) add('error', 'goto_not_before', ['on_fail', 'goto'], goto, `goto "${goto.raw}" không phải bước đứng trước`, near(goto.raw, before));
  if (file && !d.prompts?.some((p) => fileKey(p.path) === fileKey(file.raw)) && !o.hasPrompt(file.raw)) add('error', 'prompt_not_found', ['with', 'prompt_file'], file, `không có file prompt "${file.raw}"`);
  if (uses?.raw !== 'check') return out;
  if (!checks) add('error', 'invalid_with', ['with', 'checks'], uses, 'Invalid input: expected array, received undefined');
  if (!checks) return out;
  if (d.projectId === undefined) add('warning', 'checks_need_project', ['with', 'checks'], checks, 'chọn project để kiểm tên check');
  else {
    const names = o.checks(d.projectId) ?? null;
    if (names === null) add('error', 'checks_missing', ['with', 'checks'], checks, 'không dùng được .aidev/checks.yaml: không có file');
    else for (const n of checks.raw.replace(/[[\]]/g, '').split(/, */)) if (!names.includes(n)) add('error', 'check_unknown', ['with', 'checks', '0'], checks, `check "${n}" không có trong .aidev/checks.yaml`, near(n, names));
  }
  return out;
}

/** Như engine: bước `policy` tự chèn trước `git.pr`, cùng điều kiện. */
const previewOf = (block: readonly FakeLine[], id: string, policy: string): PreviewStep[] => {
  const goto = valueOf(block, 'goto')?.raw;
  const step: PreviewStep = {
    id, uses: valueOf(block, 'uses')?.raw ?? '', skipped: false, auto: false, when: valueOf(block, 'when')?.raw ?? null,
    onFail: goto === undefined ? 'stop' : { goto, maxAttempts: Number(valueOf(block, 'max_attempts')?.raw ?? 1), feedback: 'findings' },
  };
  return step.uses === 'git.pr' ? [{ ...step, id: policy, uses: 'policy', auto: true, onFail: 'stop' }, step] : [step];
};

const whole = (line: number, code: string, message: string, path: string[] = []): Output => ({ issues: [{ severity: 'error', code, path, line, column: 1, message }], steps: null });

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
  const rank = (i: Issue) => (i.severity === 'error' ? 0 : 1);
  const isPr = (b: readonly FakeLine[]) => valueOf(b, 'uses')?.raw === 'git.pr';
  const policy = (i: number) => {
    const n = steps.slice(0, i).filter(isPr).length + 1;
    return n === 1 ? 'policy' : `policy-${n}`;
  };
  return { issues: issues.sort((a, b) => rank(a) - rank(b) || a.line - b.line), steps: steps.flatMap((b, i) => previewOf(b, ids[i] ?? '', policy(i))) };
}
