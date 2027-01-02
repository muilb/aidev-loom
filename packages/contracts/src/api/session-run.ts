// Query / command Phase 2 của màn session (F03 §6, plan F03 Phase 2 §2): dải bước, tab Kiểm tra, tab Thay đổi, dòng
// Memory mỗi lượt agent, Tạm dừng.
// Chỉ đọc dữ liệu feature khác đã ghi (F06 snapshot, F08 check / policy, F10 git, F14 decide); UI hiển thị nguyên văn.
import { z } from 'zod';
import { CHECK_LIMITS, CheckRunResultSchema, PolicyStepOutputSchema } from '../checks.ts';
import { CursorSchema, IdSchema, TimestampSchema, limitSchema, pageSchema } from '../common.ts';
import { DecisionLabelSchema } from '../decide.ts';
import { GIT_CONFIG_FAILURE_VIEW_LIMITS, GitConfigFailureOutputSchema } from '../git-config-snapshot.ts';
import { MemoryLevelSchema, MemoryUsageRecordSchema, utf8Bytes } from '../memory.ts';
import { JUDGE_NOTE, StepRunStateSchema, STEP_RUN_STATES } from '../session.ts';
import { StepIdSchema, StepUsesSchema, WORKFLOW_LIMITS } from '../workflow.ts';
import { endpoint, SessionRefSchema } from './endpoint.ts';
import { SessionOutputSchema } from './session.ts';
import { PauseReasonSchema } from './session-views.ts';
import { CommitShaSchema } from './trust.ts';

const count = z.number().int().nonnegative();
const utf8Max = (max: number) => z.string().max(max).refine((s) => utf8Bytes(s) <= max, { message: 'too_large' });

// ───────────────────────── session.steps (F03 R2) ─────────────────────────

/**
 * Trạng thái một bước ở dải bước: `not_started` = chưa có step run; còn lại = trạng thái step run mới nhất (02 §2.3).
 * `skipped` (`when` sai) có thể không có step run (`lastStepRunId` null).
 */
export const STEP_VIEW_STATES = ['not_started', ...STEP_RUN_STATES] as const;
export const StepViewStateSchema = z.enum(STEP_VIEW_STATES);
export type StepViewState = z.infer<typeof StepViewStateSchema>;

/**
 * Vì sao ghi nhớ của bước không được lưu (F15 R34, R36): bước `skipped`, hoặc bước vẫn chạy mà app không lưu.
 * `team`: nhóm tắt, hoặc app không đọc được ràng buộc của nhóm. `save_failed`: app gặp lỗi lúc lưu, bước vẫn đạt.
 */
export const NOTES_OFF_REASONS = ['no_project', 'team', 'project', 'from_pr', 'budget', 'save_failed'] as const;
/** Chỉ có khi cần nói với người dùng: ghi nhớ không được lưu, hoặc lưu không hết vì session đã đủ ghi nhớ. */
const StepNotesSchema = z.union([z.strictObject({ off: z.enum(NOTES_OFF_REASONS) }), z.strictObject({ saved: count, extra: count.positive() })]);

/**
 * Một dòng của dải bước, theo thứ tự snapshot (gồm bước `policy` kernel chèn, `auto: true`, 02 §3.8 quy tắc 6).
 * `loop`: bộ đếm `loop_counters` của cạnh `on_fail.goto` về bước này (`↺ n/max`). `decision`: nhãn và xác suất của bản
 * ghi `decisions` mới nhất của bước `decide` (AC-03-09, hiển thị nguyên giá trị; `probability` null khi người / mặc định
 * quyết).
 */
export const StepViewSchema = z
  .strictObject({
    stepId: StepIdSchema,
    uses: StepUsesSchema,
    auto: z.boolean(),
    state: StepViewStateSchema,
    attempts: count,
    durationMs: count.nullable(),
    lastStepRunId: IdSchema.nullable(),
    loop: z.strictObject({ count, max: z.number().int().positive() }).nullable(),
    decision: z.strictObject({ label: DecisionLabelSchema, probability: z.number().min(0).max(1).nullable() }).nullable(),
    notes: StepNotesSchema.optional(),
    /** Bước bị bỏ qua vì chưa có agent cho vai trò này (`no_agent`). */
    noAgent: z.string().min(1).max(100).optional(),
    /** Bước phụ (`on_fail: ignore`) chưa chạy xong vì app đóng, sau khi mọi bước chính đã xong (02 §3.7). Session vẫn `succeeded`. */
    cutShort: z.literal(true).optional(),
    ...JUDGE_NOTE,
  })
  .refine((s) => s.state !== 'not_started' || (s.lastStepRunId === null && s.attempts === 0), { message: 'not_started_has_run', path: ['lastStepRunId'] })
  .refine((s) => s.lastStepRunId !== null || s.state === 'not_started' || s.state === 'skipped', { message: 'run_required', path: ['lastStepRunId'] });
export type StepView = z.infer<typeof StepViewSchema>;

/**
 * Trần số bước của snapshot: ≤ 30 bước khai báo (02 §3.8 quy tắc 7) + một bước `policy` kernel chèn trước **mỗi**
 * `git.pr` (02 §3.8 quy tắc 6), nên tối đa gấp đôi.
 */
export const SESSION_STEPS_MAX = 2 * WORKFLOW_LIMITS.maxSteps;
export const SessionStepsOutputSchema = z.strictObject({ items: z.array(StepViewSchema).max(SESSION_STEPS_MAX) });

// ───────────────────────── session.checks (F03 R6, F08 §6) ─────────────────────────

/**
 * Trần đuôi output mỗi check trả qua API (đã che secret khi ghi, INV-12). Trang mặc định 20 lần chạy, tối đa 50 (thấp
 * hơn trần chung 500 của INV-11): mỗi lần chạy có tới 20 check × 16 KB đuôi output, 500 lần sẽ quá lớn cho một trang.
 */
export const CHECK_OUTPUT_TAIL_MAX_BYTES = 16 * 1024;
export const SESSION_CHECKS_PAGE_DEFAULT = 20;
export const SESSION_CHECKS_PAGE_MAX = 50;

/**
 * Kết quả một check ở tab Kiểm tra: `CheckRunResult` (F08 §6) bỏ `outputPath` (đường dẫn nội bộ của engine), thêm
 * `outputTail` (≤ 16 KB cuối của file output; null = file không còn / chưa có) và `outputTruncated`.
 */
export const CheckResultViewSchema = CheckRunResultSchema.omit({ outputPath: true }).extend({
  outputTail: utf8Max(CHECK_OUTPUT_TAIL_MAX_BYTES).nullable(),
  outputTruncated: z.boolean(),
});
export type CheckResultView = z.infer<typeof CheckResultViewSchema>;

const checkRunCommon = {
  stepRunId: IdSchema,
  stepId: StepIdSchema,
  /** Lần thử thứ mấy của bước (`step_runs.attempt`). */
  attempt: z.number().int().positive(),
  state: StepRunStateSchema,
  /** Bước `policy` kernel chèn. */
  auto: z.boolean(),
  startedAt: TimestampSchema.nullable(),
  endedAt: TimestampSchema.nullable(),
};

/** Một lần chạy check / policy (một step run). `output` null khi step run chưa xong hoặc lỗi trước khi có kết quả. */
export const CheckRunViewSchema = z.discriminatedUnion('uses', [
  z.strictObject({
    ...checkRunCommon,
    uses: z.literal('check'),
    output: z.strictObject({ checkedSha: CommitShaSchema, results: z.array(CheckResultViewSchema).max(CHECK_LIMITS.maxPerStep) }).nullable(),
  }),
  z.strictObject({ ...checkRunCommon, uses: z.literal('policy'), output: PolicyStepOutputSchema.nullable() }),
]);
export type CheckRunView = z.infer<typeof CheckRunViewSchema>;

/** Mới nhất trước; `stepRunId` = chỉ lần chạy đó (lọc theo bước ở dải bước). */
export const SessionChecksInputSchema = z.strictObject({
  sessionId: IdSchema,
  stepRunId: IdSchema.optional(),
  cursor: CursorSchema.optional(),
  limit: limitSchema(SESSION_CHECKS_PAGE_MAX, SESSION_CHECKS_PAGE_DEFAULT),
});

// ───────────────────────── session.remoteChanged (F10 R5) ─────────────────────────

/** Lần chạy `git.pr` mới nhất của session dừng vì `origin` đã đổi (`remote_changed`), không đẩy gì; null = session không dừng vì lý do này. */
export const SessionRemoteChangedSchema = z.strictObject({ stepRunId: IdSchema, stepId: StepIdSchema });
export type SessionRemoteChanged = z.infer<typeof SessionRemoteChangedSchema>;

// ───────────────────────── session.gitConfigFailure (F10 R2b, T-10-17) ─────────────────────────

/** `stepRunId` vắng = lần chạy bước mới nhất của session. `stepRunId` không thuộc session → `not_found`. */
export const SessionGitConfigFailureInputSchema = z.strictObject({ sessionId: IdSchema, stepRunId: IdSchema.optional() });

/**
 * Vì sao một bước dừng vì cấu hình git, để dev xem trước khi chạy tiếp hay huỷ. Engine dựng từ `step_runs.output_json`
 * bằng `gitConfigFailureView` (che secret, cắt về trần). Query trả null khi lần chạy đó không dừng vì cấu hình git.
 */
export const SessionGitConfigFailureSchema = z.strictObject({
  stepRunId: IdSchema,
  stepId: StepIdSchema,
  failure: GitConfigFailureOutputSchema.refine(
    ({ gitConfig }) => {
      const values = gitConfig?.changes.flatMap((c) => c.values ?? []) ?? [];
      const L = GIT_CONFIG_FAILURE_VIEW_LIMITS;
      return (gitConfig?.changes.length ?? 0) <= L.changes && values.every((v) => v.length <= L.valueChars) && values.reduce((n, v) => n + v.length, 0) <= L.totalValueChars;
    },
    { message: 'too_large', path: ['gitConfig'] },
  ),
  /** Có giá trị bị cắt ngắn hoặc bị bỏ. Số thay đổi bị cắt thì xem `failure.gitConfig.truncated`. */
  valuesTruncated: z.boolean(),
});
export type SessionGitConfigFailure = z.infer<typeof SessionGitConfigFailureSchema>;

// ───────────────────────── session.diff (F03 R5) ─────────────────────────

/** Trần: số file mỗi lần (INV-11) và kích thước hunk của một file. */
export const DIFF_FILES_MAX = 500;
export const DIFF_FILE_MAX_BYTES = 256 * 1024;

const DiffPathSchema = z.string().min(1).max(1000);
export const DIFF_FILE_STATUSES = ['added', 'modified', 'deleted', 'renamed', 'copied', 'type_changed'] as const;

/**
 * Một file của diff `base..HEAD` (theo `--numstat`). `protected` / `runnerConfig`: khớp `protected_paths` /
 * `runner_config` của policy trong snapshot (02 §8). File nhị phân: `added` / `deleted` null.
 */
export const DiffFileViewSchema = z
  .strictObject({
    path: DiffPathSchema,
    oldPath: DiffPathSchema.optional(),
    status: z.enum(DIFF_FILE_STATUSES),
    added: count.nullable(),
    deleted: count.nullable(),
    protected: z.boolean(),
    runnerConfig: z.boolean(),
    binary: z.boolean(),
  })
  .refine((f) => f.binary === (f.added === null && f.deleted === null), { message: 'binary_iff_no_counts', path: ['binary'] })
  .refine((f) => (f.status === 'renamed' || f.status === 'copied') === (f.oldPath !== undefined), { message: 'old_path_iff_rename', path: ['oldPath'] });
export type DiffFileView = z.infer<typeof DiffFileViewSchema>;

/**
 * `file` vắng → danh sách file (≤ 500, `moreFiles` = số file còn lại); có `file` → hunk của file đó (tải khi bung).
 * `from` / `to` (Phase 3, so vòng R12) đi cùng nhau; vắng = `baseSha..HEAD` của worktree. Session không có workspace →
 * `not_found`.
 */
export const SessionDiffInputSchema = z
  .strictObject({ sessionId: IdSchema, file: DiffPathSchema.optional(), from: CommitShaSchema.optional(), to: CommitShaSchema.optional() })
  .refine((i) => (i.from === undefined) === (i.to === undefined), { message: 'from_and_to', path: ['to'] });

export const SessionDiffOutputSchema = z.union([
  z.strictObject({ files: z.array(DiffFileViewSchema).max(DIFF_FILES_MAX), moreFiles: count }),
  z.strictObject({
    file: z.strictObject({
      path: DiffPathSchema,
      /** Unified diff của file; rỗng khi nhị phân. */
      hunks: utf8Max(DIFF_FILE_MAX_BYTES),
      truncated: z.boolean(),
      binary: z.boolean(),
    }),
  }),
]);
export type SessionDiffOutput = z.infer<typeof SessionDiffOutputSchema>;

// ───────────────────────── session.memoryUsage (F03 R14, F15 R31) ─────────────────────────

/** Trần: số step run mỗi trang và số bản ghi `memory_usage` mỗi step run (INV-11). */
export const SESSION_MEMORY_USAGE_PAGE_DEFAULT = 20;
export const SESSION_MEMORY_USAGE_PAGE_MAX = 50;
export const SESSION_MEMORY_RECORDS_MAX = 500;

/**
 * Bản ghi `memory_usage` của một step run agent (dòng Memory mỗi lượt, R14): mục được chèn (cả shadow, cả mục cắt vì
 * hết trần) và mục agent tự đọc, nguyên văn như F15 ghi (UI không tính lại, AC-03-13). `level` = mức memory hiệu lực
 * của bước (F15 R46: cấu hình bước, vắng → project); null khi không xác định được. Bản ghi vượt trần: `moreRecords`.
 */
export const SessionMemoryUsageGroupSchema = z.strictObject({
  stepRunId: IdSchema,
  level: MemoryLevelSchema.nullable(),
  /** Thời điểm bản ghi đầu tiên của step run. */
  createdAt: TimestampSchema,
  records: z.array(MemoryUsageRecordSchema).max(SESSION_MEMORY_RECORDS_MAX),
  moreRecords: count,
});
export type SessionMemoryUsageGroup = z.infer<typeof SessionMemoryUsageGroupSchema>;

/** Mới nhất trước; `stepRunId` = chỉ step run đó. Step run không có bản ghi nào không xuất hiện. */
export const SessionMemoryUsageInputSchema = z.strictObject({
  sessionId: IdSchema,
  stepRunId: IdSchema.optional(),
  cursor: CursorSchema.optional(),
  limit: limitSchema(SESSION_MEMORY_USAGE_PAGE_MAX, SESSION_MEMORY_USAGE_PAGE_DEFAULT),
});

// ───────────────────────── session.pause (F03 R1, F16 R18) ─────────────────────────

/**
 * `running` → `paused` ở ranh giới bước (nhả slot, INV-05). `queued` → `paused` ngay chỉ với `reason: 'app_quit'`
 * (02 §2.2, Q2-F03-2); `queued` với `user` / không lý do, `waiting`, `paused` và trạng thái cuối → `conflict`.
 */
export const SessionPauseInputSchema = z.strictObject({ sessionId: IdSchema, reason: PauseReasonSchema.optional() });

export const sessionRunCommands = {
  'session.pause': endpoint(SessionPauseInputSchema, SessionOutputSchema),
} as const;

export const sessionRunQueries = {
  'session.steps': endpoint(SessionRefSchema, SessionStepsOutputSchema),
  'session.checks': endpoint(SessionChecksInputSchema, pageSchema(CheckRunViewSchema, SESSION_CHECKS_PAGE_MAX)),
  'session.gitConfigFailure': endpoint(SessionGitConfigFailureInputSchema, SessionGitConfigFailureSchema.nullable()),
  'session.remoteChanged': endpoint(SessionRefSchema, SessionRemoteChangedSchema.nullable()),
  'session.diff': endpoint(SessionDiffInputSchema, SessionDiffOutputSchema),
  'session.memoryUsage': endpoint(SessionMemoryUsageInputSchema, pageSchema(SessionMemoryUsageGroupSchema, SESSION_MEMORY_USAGE_PAGE_MAX)),
} as const;
