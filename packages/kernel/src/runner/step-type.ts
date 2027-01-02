// Contract step type (02 §4) — tập con Phase 1 (F06 plan §2): đủ cho bước `agent` của chat.
// Kernel khai báo; `@aidev/steps` cài đặt; engine-host đăng ký vào `StepRegistry` (kernel không import steps, 01 §3.1).
import type {
  AgentChoice, AgentImage, AgentErrorCode, AgentHandoffPayload, AgentSkills, Effort, Finding, JSONSchema, ModelInfo, Params, StepContextPorts, StepResult, ToolProfile, WorkflowStep, WorkspaceHandle,
} from '@aidev/contracts';
import type { StepAttachments } from './attachment-port.ts';

/** Vì sao bước `review` không có gì để xem (F07 R1e): không có thay đổi nào, hoặc có mà chưa commit. */
export type NothingToReview = 'no_changes' | 'dirty_tree';

/** `ctx.workspace` (F10, T-10-08): đường dẫn, branch, `baseSha`, HEAD, file đổi so với `baseSha` đã chốt. */
export interface SessionWorkspace extends WorkspaceHandle {
  baseSha: string;
  head(): Promise<string>;
  /**
   * Đường dẫn → băm nội dung (`null` = đã xoá) của file đổi so với `baseSha` (T-06-19): so trước / sau lượt agent ra file
   * đổi trong lượt. Port không cài `fileStates` → băm rỗng (chỉ so danh sách đường dẫn).
   */
  fileStates?(): Promise<Readonly<Record<string, string | null>>>;
  /**
   * Việc dở (F06 R7; T-06-56, T-06-59): file chưa commit (so với commit cuối engine đã ghi nhận, 02 §2.5) do chính các lần chạy
   * trước của bước này để lại. File của bước ghi khác không tính; bước không chạy tiếp lần nào → rỗng.
   */
  pendingFiles?(): Promise<readonly string[]>;
  /** File đổi so với commit `sha`, gồm cả file mới chưa commit (`changes`, F06 R19). */
  changedSince?(sha: string): Promise<readonly string[]>;
}

/** Type gateway và `StepResult` khai ở `contracts/step.ts` (Q2-F06-2); lõi chỉ re-export. */
export type {
  ArtifactStore, CheckRunner, Finding, GitGateway, HumanGateway, HumanOutcome, StepContextPorts, StepGatewayAt, StepGateways,
  StepResult, WorkspaceHandle,
} from '@aidev/contracts';
/** Project của session (cùng hình dạng `ProjectInfo` của session/runtime.ts). */
export interface StepProject {
  id: string;
  name: string;
  path: string;
}

export type StepRunCause = 'start' | 'goto' | 'request_changes' | 'resume' | 'retry_transient';

/** Yêu cầu một lượt agent (F06 §6 `AgentGateway.run(role, input)`): kernel resolve agent, áp budget, guard, ghi transcript. */
export interface AgentTurnRequest {
  role: string;
  /** Profile tầng vai trò; kernel đổi `chat` thành `read-only` / `none` (F06 R9b). */
  profile: ToolProfile;
  prompt: string;
  systemAppend?: string;
  effort?: Effort;
  maxTurns: number;
  timeoutMin: number;
  /** Bước nhiều lượt (chat): tiếp tục phiên SDK của lượt trước (F04 R3). */
  continueSession: boolean;
  /** Tin nhắn người dùng của lượt (ghi transcript dạng `user`). */
  userText?: string;
  /** Lời báo của app về đầu vào của lượt, ghi ở mục mở lượt của transcript (F07 R1b). */
  notes?: readonly string[];
  /** JSON Schema tập con strict của `output_schema` (F06 R7, ADR-003) → provider trả `structured`. */
  outputSchema?: JSONSchema;
  /**
   * Tiếp tục phiên SDK của một lượt trước trong CÙNG step run (thử lại `output_invalid`, F06 R7) hoặc phiên `previous()` trả
   * (`continue_session`, R15); kernel trừ mốc usage của phiên đó. Phiên khác hai loại này / khác provider → lượt chạy ở phiên mới. Bỏ qua khi `continueSession`.
   */
  resumeSessionId?: string;
  /**
   * Prompt dùng khi KHÔNG resume được `resumeSessionId` (không thuộc step run, khác provider, phiên mất): lượt chạy ở
   * phiên mới nên cần đủ đề bài (prompt gốc kèm lỗi), không chỉ lời nhắc ngắn. Không có → dùng `prompt`.
   */
  freshPrompt?: string;
  /** Giữ phiên SDK sau lượt để lần chạy sau của bước tiếp được (`continue_session`, F06 R17). Vắng = chỉ giữ khi lõi cần. */
  persistSession?: boolean;
  /** Ảnh gửi kèm lượt (F18 R15). Bước không phải chat mà tiếp được phiên cũ thì lõi không gửi lại (R16). Chuyển dự phòng thì bỏ qua model không nhận ảnh (R11). */
  attachments?: readonly AgentImage[];
  /**
   * Bước chọn mở phiên mới thay vì tiếp phiên cũ (F06 R15): lõi ghi event `agent_handoff` khi lượt mở. Phiên tiếp dở mà provider
   * báo mất thì lõi tự ghi `session_not_found`.
   */
  handoff?: Omit<AgentHandoffPayload, 'stepRunId'>;
  /** Tên lệnh của repo mà prompt gọi, prompt đã viết lại `/<plugin>:<lệnh>` (F06 R2b): lượt nạp plugin có đúng file lệnh đó. */
  slashCommand?: string;
  /** Skill của repo được dùng (F06 R2b); vắng = `off`. */
  skills?: AgentSkills;
  /** CLAUDE.md của snapshot vào `systemAppend`; repo không có CLAUDE.md → không thêm gì. */
  projectInstructions?: boolean;
  /** Nội dung cần giữ khi SDK tự nén giữa lượt (F06 R16), đọc lúc nén; lõi chuyển nguyên cho provider. */
  compactNote?: () => Promise<string>;
  /** Dừng riêng lượt này khi bước chạy nhiều lượt cùng lúc (T-07-21); huỷ session vẫn dừng mọi lượt. */
  signal?: AbortSignal;
}

export type AgentTurnResult =
  | { ok: true; finalText: string; sdkSessionId: string; structured?: unknown; agent: AgentChoice; contextTokens?: number }
  | {
      ok: false;
      /** `budget_exceeded`: kernel dừng lượt vì chạm trần (02 §14.2); `aborted`: Dừng lượt / huỷ. */
      code: AgentErrorCode | 'budget_exceeded';
      message: string;
      retryAfterMs?: number;
      /** Tiến trình AI chết khi lượt đã bắt đầu (`AgentEvent` `error`, F07 R3b). */
      died?: true;
      agent: AgentChoice | null;
    };

/** Plugin snapshot đã mở (F06 R2b, ADR-004): thư mục đã làm sạch và những gì gọi được trong đó. */
export interface SessionPlugin {
  path: string;
  /** Tên plugin: slash command gọi bằng `/<name>:<lệnh>`. */
  name: string;
  /** Lệnh mà session gọi được (`a/b.md` → `a:b`); thư mục `path` chỉ có file của lệnh đã nêu lúc mở. */
  commands: readonly string[];
  /** Tên thư mục ở `skills/`. */
  skills: readonly string[];
  /** CLAUDE.md đã làm sạch; null = repo không có. */
  projectInstructions: string | null;
}

/** Lần chạy trước của CÙNG bước, đủ để quyết định tiếp phiên hay bàn giao (F06 R15). */
export interface PreviousRun {
  sdkSessionId: string;
  /** false: phiên của provider khác provider lượt này sẽ dùng → không tiếp được. */
  sameProvider: boolean;
  /** Token context cuối phiên đó; vắng = provider không báo, hoặc phiên đã chạy thêm mà lõi không biết tới đâu. */
  contextTokens?: number;
  /** Cửa sổ của model lượt này; vắng = provider không cho biết. */
  contextWindow?: number;
  finalText: string | null;
  filesChanged: string[];
  /** Finding `open` / `reopened` của session, nặng trước. */
  findings: Finding[];
}

export interface AgentGateway {
  run(req: AgentTurnRequest): Promise<AgentTurnResult>;
  /** Phiên của lần chạy trước cùng bước (F06 R15); gọi trước `run` thì `run` tiếp được phiên đó. Chưa có → null. */
  previous?(role: string): Promise<PreviousRun | null>;
  /**
   * Model mà bước (không phải chat) sẽ chạy với vai trò này, theo snapshot (F15 R46, T-15-23). Provider không liệt kê được model đó
   * → chỉ có id, không có `contextTokens`. Snapshot không có agent cho vai trò → null.
   */
  model?(role: string): Promise<ModelInfo | null>;
  /** Plugin snapshot của session (F06 R2b): null = repo không có gì để chép; không mở được / sai nội dung → ném. */
  plugin?(command?: string): Promise<SessionPlugin | null>;
  /**
   * Dự phòng lúc chạy (02 §7.2, F06 R5b): chuyển vai trò sang mục kế tiếp trong chuỗi đã snapshot, ghi `agent_fallback`; lượt sau của
   * vai trò dùng agent mới. Không bật `onUnavailable: next` hoặc không còn mục dùng được → null. `images`: lượt có gửi ảnh → bỏ qua
   * model khai không nhận ảnh, ghi vào `skipped` của event; chỉ còn những model như vậy → `no_image` (F18 R11).
   */
  fallback?(role: string, reason: 'quota' | 'model_unavailable', images?: boolean): Promise<AgentChoice | 'no_image' | null>;
  /** Ghi event `agent_rate_limited {provider, model, waitMs, retryAt}` (retryAt = epoch ms, `providers.status` đọc) (02 §5) trước khi bước chờ. */
  noteRateLimited(agent: AgentChoice, waitMs: number): void;
}

export interface StepSession {
  id: string;
  seq: number;
  title: string;
  request: string | null;
  params: Params;
  iteration: number;
  projectId: string | null;
}

export interface StepContext<C = unknown> extends StepContextPorts {
  /** Worktree của session (F10, T-10-08): `WorkspaceHandle` kèm `baseSha`, HEAD; vắng = session không có worktree. */
  workspace?: SessionWorkspace;
  /** `with` đã render template (02 §3.5). */
  config: C;
  step: WorkflowStep;
  /** Nội dung gốc của `prompt_file` trong snapshot, trước khi thay template (`config.prompt` là bản đã thay); vắng = bước không dùng. */
  promptText?: string | undefined;
  /** Nội dung `criteria_file` của bước `review` trong snapshot, đã thay template (F07 R1); vắng = bước không khai hoặc snapshot thiếu file. */
  criteria?: string;
  session: StepSession;
  project: StepProject | null;
  stepRunId: string;
  attempt: number;
  iteration: number;
  cause: StepRunCause;
  /** Bước `review` cho chạy lại bước này vì không có gì để review (F07 R1e): message đầu nói rõ là không có thay đổi, hay có mà chưa commit. */
  nothingToReview?: NothingToReview;
  /** Ghi chú của `session.resume({note})` (02 §2.5) cho bước agent kế tiếp; message đầu đặt nó trước prompt (F06 R1). */
  resumeNote?: string;
  /** Đính kèm của yêu cầu (F18 R12); vắng = bước không đọc yêu cầu, hoặc không có đính kèm. */
  attachments?: StepAttachments;
  /** Bước `loop: input`: lượt thứ mấy của hội thoại và tin nhắn người dùng (lượt 1 = yêu cầu của session). */
  turn: { index: number; input: string | null };
  agents: AgentGateway;
  signal: AbortSignal;
  /** Chờ có huỷ (thử lại, rate limit) — test thay bằng đồng hồ giả. */
  sleep(ms: number, signal: AbortSignal): Promise<void>;
}

export interface StepType<C = unknown, O = unknown> {
  id: string;
  /** Kiểm `with` (02 §3.8 quy tắc 2). */
  parseConfig(raw: unknown): C;
  /** `recordHead`: lõi ghi HEAD worktree trước / sau bước vào `step_runs.head_before` / `head_after` (02 §10.1). */
  defaults: { timeoutMin: number; resumable: boolean; writes: boolean; recordHead?: boolean };
  run(ctx: StepContext<C>): Promise<StepResult<O>>;
}

export interface StepRegistry {
  get(id: string): StepType | undefined;
}

/** Registry từ danh sách step type (engine-host dựng từ `@aidev/steps`). */
export function stepRegistry(types: readonly StepType[]): StepRegistry {
  const map = new Map<string, StepType>();
  for (const t of types) {
    if (map.has(t.id)) throw new Error(`step type ${t.id} đã đăng ký`);
    map.set(t.id, t);
  }
  return { get: (id) => map.get(id) };
}
