// Quy tắc thuần của Settings › Jev › "Thử câu hỏi" (F12 R20, F14 R21) và danh sách điểm built-in (F12 R21; T-12-40).
// Đầu vào cuối cùng kiểm bằng `DecisionTestInputSchema` của contracts; engine kiểm lại khi nhận.
import {
  DECIDE_LIMITS,
  DECIDE_THRESHOLD_RANGE,
  DECISION_STATE_CHARS,
  DEFAULT_MIN_CONFIDENCE,
  DEFAULT_THRESHOLD,
  DecisionLabelSchema,
  DecisionTestInputSchema,
  OTHER_LABEL,
  type ApiInput,
  type ApiOutput,
  type BuiltinDecisionPoint,
  type DecideQuestion,
  type DecisionPointStatus,
} from '@aidev/contracts';

export type QuestionKind = DecideQuestion['type'];
export const QUESTION_KINDS: readonly QuestionKind[] = ['noul', 'choice', 'score'];

export interface OptionRow {
  label: string;
  description: string;
}

/** Nháp của form, đúng như người dùng gõ. Ô của loại câu hỏi khác vẫn giữ khi đổi loại (đổi lại không mất). */
export interface PlaygroundDraft {
  /** Mẫu đang dùng; `custom` = tự soạn. */
  template: TemplatePoint | 'custom';
  kind: QuestionKind;
  instructions: string;
  /** Tiêu chí `yes` / `no` của `noul`: điền cả hai hoặc bỏ trống cả hai. */
  yes: string;
  no: string;
  options: OptionRow[];
  /** `choice`: còn phương án `other` (F14 R6). */
  other: boolean;
  levels: string[];
  state: string;
  /** '' = ngưỡng mặc định (02 §5b). */
  threshold: string;
  /** '' = mặc định; chỉ cho `score`. */
  minConfidence: string;
  model: 'pinned' | 'latest';
}

export const EMPTY_DRAFT: PlaygroundDraft = {
  template: 'custom',
  kind: 'noul',
  instructions: '',
  yes: '',
  no: '',
  options: [
    { label: '', description: '' },
    { label: '', description: '' },
  ],
  other: true,
  levels: ['', ''],
  state: '',
  threshold: '',
  minConfidence: '',
  model: 'pinned',
};

interface Template {
  kind: QuestionKind;
  instructions: string;
  yes?: string;
  no?: string;
  options?: OptionRow[];
  state: string;
}

/**
 * Mẫu sẵn cho các điểm built-in đã có câu hỏi: câu hỏi chép đúng từ `EVAL_POINTS` của `service-decisions` (câu đã đo ở spike S10,
 * ngưỡng ADR-010 chỉ có nghĩa với câu này); UI chỉ được import contracts nên phải chép. State là ví dụ ngắn, tiếng Anh như câu hỏi.
 * Điểm `memory.*` chưa có câu hỏi (Phase 3) nên chưa có mẫu.
 */
export const TEMPLATES = {
  'approval.scope_drift': {
    kind: 'noul',
    instructions: 'Does this diff make changes that go beyond the scope of the task?',
    yes: 'At least one change in the diff is unrelated to the task or goes beyond what the task asks for',
    no: 'Every change in the diff is needed for the task (tests and docs for the change count as in scope)',
    state: [
      '### Task',
      'Fix the typo in the README title.',
      '',
      '### Diff',
      '--- a/README.md',
      '+++ b/README.md',
      '@@ -1 +1 @@',
      '-# aidev lom',
      '+# aidev loom',
      '--- a/package.json',
      '+++ b/package.json',
      '@@ -3 +3 @@',
      '-  "version": "1.2.0",',
      '+  "version": "2.0.0",',
    ].join('\n'),
  },
  'review.finding_resolved': {
    kind: 'noul',
    instructions: 'Does the new diff resolve this review finding?',
    yes: 'The problem described by the finding is fixed by the diff',
    no: 'The problem is still present: the diff does not touch it, or the fix is wrong or incomplete',
    state: [
      '### Task',
      'Add a page size limit to the list endpoint.',
      '',
      '### Finding',
      'listItems() accepts any limit; a request with limit=1000000 loads the whole table.',
      '',
      '### Diff',
      '--- a/src/list.ts',
      '+++ b/src/list.ts',
      '@@ -10 +10 @@',
      '-  const rows = db.all(limit);',
      '+  const rows = db.all(Math.min(limit, 500));',
    ].join('\n'),
  },
  'review.same_finding': {
    kind: 'noul',
    instructions: 'Do these two review findings describe the same underlying problem?',
    yes: 'Both findings point at the same defect, even if wording, severity or suggested fix differ',
    no: 'The findings are about different problems, even if they are in the same file or nearby lines',
    state: [
      '### Finding A',
      'src/list.ts:10 has no upper bound on limit, so one request can read the whole table.',
      '',
      '### Finding B',
      'listItems() should cap the page size; large limits cause very slow responses.',
    ].join('\n'),
  },
  'workflow.route': {
    kind: 'choice',
    instructions: 'Which workflow best fits this request?',
    options: [
      { label: 'chat', description: 'Ask questions or discuss the codebase; answers only, no code changes and no PR' },
      { label: 'implement', description: 'Make one code change (feature, bug fix, refactor, tests) in this repository: plan, code, checks, review, then open a PR' },
      {
        label: 'implement-each',
        description: 'Apply the same kind of change separately to several listed targets (modules, packages, files), one child session per target, in parallel',
      },
      { label: 'review', description: 'Review an existing branch or pull request and report findings without changing code' },
      { label: 'docs', description: 'Change documentation only (README, guides, docs/ folder), no source code changes' },
    ],
    state: ['### Request', 'Rename the config option `maxRetry` to `maxRetries` in every package and update the docs.'].join('\n'),
  },
} as const satisfies Partial<Record<BuiltinDecisionPoint, Template>>;
export type TemplatePoint = keyof typeof TEMPLATES;
export const TEMPLATE_POINTS = Object.keys(TEMPLATES) as TemplatePoint[];

/** Ngưỡng hiện ra trong ô: "0.7" (không thêm số 0 thừa). */
export const formatThreshold = (n: number): string => String(Math.round(n * 100) / 100);

/**
 * Nháp từ mẫu: ngưỡng = ngưỡng hiện hành của điểm đó (`decisions.status`) để kết quả giống lúc workflow hỏi thật; chưa biết
 * thì để trống (mặc định). Giữ model và các ô của loại khác.
 */
export function fromTemplate(draft: PlaygroundDraft, point: TemplatePoint, threshold: number | null | undefined): PlaygroundDraft {
  const tpl: Template = TEMPLATES[point];
  const next: PlaygroundDraft = {
    ...draft,
    template: point,
    kind: tpl.kind,
    instructions: tpl.instructions,
    state: tpl.state,
    threshold: threshold == null ? '' : formatThreshold(threshold),
    minConfidence: '',
  };
  if (tpl.kind === 'noul') return { ...next, yes: tpl.yes ?? '', no: tpl.no ?? '' };
  return { ...next, options: (tpl.options ?? []).map((o) => ({ ...o })), other: true };
}

export type PlaygroundError =
  | 'instructions'
  | 'criteria'
  | 'optionsCount'
  | 'optionLabel'
  | 'optionOther'
  | 'optionDuplicate'
  | 'levelsCount'
  | 'levelEmpty'
  | 'state'
  | 'threshold'
  | 'minConfidence';

/** Số thập phân, nhận cả dấu phẩy (bàn phím VI); ngoài khoảng / không phải số → null. */
function decimalIn(v: string, min: number, max: number): number | null {
  const s = v.trim().replace(',', '.');
  if (!/^\d+(\.\d+)?$/.test(s)) return null;
  const n = Number(s);
  return n >= min && n <= max ? n : null;
}

const tooLong = (s: string) => s.length > DECIDE_LIMITS.maxInstructions;

function buildQuestion(d: PlaygroundDraft, errors: Set<PlaygroundError>): DecideQuestion | null {
  const instructions = d.instructions.trim();
  if (instructions === '' || tooLong(instructions)) errors.add('instructions');
  if (d.kind === 'noul') {
    const yes = d.yes.trim();
    const no = d.no.trim();
    if ((yes === '') !== (no === '') || tooLong(yes) || tooLong(no)) errors.add('criteria');
    return yes && no ? { type: 'noul', instructions, criteria: { true: yes, false: no } } : { type: 'noul', instructions };
  }
  if (d.kind === 'choice') {
    // Dòng trống hẳn (không nhãn, không mô tả) bỏ qua, để thêm dòng thừa không chặn form.
    const rows = d.options.map((o) => ({ label: o.label.trim(), description: o.description.trim() })).filter((o) => o.label || o.description);
    if (rows.length < DECIDE_LIMITS.minOptions || rows.length > DECIDE_LIMITS.maxOptions) errors.add('optionsCount');
    const options: Record<string, string | null> = {};
    for (const o of rows) {
      if (o.label === OTHER_LABEL) errors.add('optionOther');
      else if (!DecisionLabelSchema.safeParse(o.label).success || tooLong(o.description)) errors.add('optionLabel');
      else if (Object.hasOwn(options, o.label)) errors.add('optionDuplicate');
      else options[o.label] = o.description || null;
    }
    return { type: 'choice', instructions, options, ...(d.other ? {} : { other: false }) };
  }
  const levels = d.levels.map((l) => l.trim());
  if (levels.length < DECIDE_LIMITS.minLevels || levels.length > DECIDE_LIMITS.maxLevels) errors.add('levelsCount');
  if (levels.some((l) => l === '' || tooLong(l))) errors.add('levelEmpty');
  return { type: 'score', instructions, levels };
}

/**
 * Nháp → đầu vào `decision.test`. `score` dùng độ tin cậy tối thiểu, `noul` / `choice` dùng ngưỡng (như step `decide`, F14 R5):
 * ô của loại kia không gửi. Có lỗi → `input: null`.
 */
export function buildTest(d: PlaygroundDraft): { input: ApiInput<'decision.test'> | null; errors: ReadonlySet<PlaygroundError> } {
  const errors = new Set<PlaygroundError>();
  const question = buildQuestion(d, errors);
  if (d.state.trim() === '' || d.state.length > DECISION_STATE_CHARS.max) errors.add('state');
  const input: ApiInput<'decision.test'> = { state: d.state, question: question as DecideQuestion, model: d.model };
  if (d.kind === 'score') {
    if (d.minConfidence.trim() !== '') {
      const n = decimalIn(d.minConfidence, 0, 1);
      if (n === null) errors.add('minConfidence');
      else input.minConfidence = n;
    }
  } else if (d.threshold.trim() !== '') {
    const n = decimalIn(d.threshold, DECIDE_THRESHOLD_RANGE.min, DECIDE_THRESHOLD_RANGE.max);
    if (n === null) errors.add('threshold');
    else input.threshold = n;
  }
  if (errors.size > 0) return { input: null, errors };
  // Lưới cuối: contracts là nguồn đúng; lọt qua các kiểm ở trên mà vẫn sai thì không gửi.
  return DecisionTestInputSchema.safeParse(input).success ? { input, errors } : { input: null, errors: new Set(['instructions']) };
}

/** Quy tắc đã áp cho một lần thử, để hiện cạnh kết quả: ngưỡng (và mức dưới của `noul`) hoặc độ tin cậy tối thiểu. */
export type AppliedRule = { kind: 'threshold'; value: number; lower: number | null } | { kind: 'minConfidence'; value: number };
export function appliedRule(input: ApiInput<'decision.test'>): AppliedRule {
  if (input.question.type === 'score') return { kind: 'minConfidence', value: input.minConfidence ?? DEFAULT_MIN_CONFIDENCE };
  const value = input.threshold ?? DEFAULT_THRESHOLD;
  return { kind: 'threshold', value, lower: input.question.type === 'noul' ? Math.round((1 - value) * 100) / 100 : null };
}

type Answered = Extract<ApiOutput<'decision.test'>, { status: 'answered' }>;
/** Xác suất từng phương án, lớn trước; bằng nhau giữ thứ tự engine trả. */
export const sortedProbabilities = (r: Answered): [string, number][] => Object.entries(r.probabilities).sort((a, b) => b[1] - a[1]);

/** Tỉ lệ tự quyết / lên người trong 30 ngày (F12 R21); chưa có lần nào → null. Phần trăm làm tròn, hai số cộng lại 100. */
export function pointRates(p: Pick<DecisionPointStatus, 'auto30d' | 'escalated30d'>): { total: number; auto: number; escalated: number } | null {
  const total = p.auto30d + p.escalated30d;
  if (total === 0) return null;
  const auto = Math.round((p.auto30d / total) * 100);
  return { total, auto, escalated: 100 - auto };
}
