// Engine giả cho renderer (dev server trong trình duyệt + test component), README phase1 §4 làn 1:
// C1, C2, D làm trên engine giả tới M2. Cài đúng `EngineApi` của `@aidev/contracts`; KHÔNG khai báo API riêng ở `ui`.
//
// Giảm lệch engine giả / engine thật (README phase1 §6): mọi lời gọi đi qua schema zod của contracts ở cả hai chiều.
//   - Tên không có trong `EngineApi` → `not_found` (như router engine).
//   - Input sai schema → `invalid_input` + `fieldErrors`. Handler nhận input ĐÃ parse (có mặc định).
//   - Chưa có handler → `unsupported` (reason `fake_not_implemented`).
//   - Output handler sai schema → `internal` (reason `fake_output_schema`): lỗi của engine giả, test phải đỏ.
//   - `emit` validate từng event theo schema của topic; sai là lỗi lập trình (ném ngay).
// Luồng UI làn 1 đăng ký handler cho màn của mình trong test / dev (`engine.handle(...)`), không sửa file này
// trừ khi cần đổi hành vi chung.
import {
  API_VERSION,
  ApiFailure,
  DEFAULT_BOARD_SETTINGS,
  TopicSchema,
  apiEndpoint,
  apiError,
  topicEventSchema,
  zodFieldErrors,
  type ApiInput,
  type ApiName,
  type ApiOutput,
  type ApiParsedInput,
  type BoardSettings,
  type EngineConnection,
  type Topic,
  type TopicEvent,
} from '@aidev/contracts';
import type { EngineConnectionBridge, EngineTransport } from '../engine/transport.ts';
import { FAKE_CHAT_WORKFLOW, FAKE_FIX_TICKET_WORKFLOW, createFakeNewSession } from '../dialogs/new-session/fake.ts';
import { registerFakeAuditJobs } from '../screens/audit/fake-jobs.ts';
import { createFakeUsageReport } from '../screens/audit/fake-usage.ts';
import { createFakeAudit, defaultFakeAuditEvents } from '../screens/audit/fake.ts';
import { FAKE_JOINED } from '../screens/board/fake-data.ts';
import { FAKE_FINGERPRINT } from '../screens/board/fake-store.ts';
import { createFakeBoard } from '../screens/board/fake.ts';
import { createFakeMemory } from '../screens/memory/fake.ts';
import { createFakeNotes } from '../screens/memory/notes/fake.ts';
import { createFakeChecks } from '../screens/projects/fake-checks.ts';
import { createFakeCleanup } from '../screens/projects/fake-cleanup.ts';
import { fakeProjectConfig } from '../screens/projects/fake-config.ts';
import { createFakeMemoryConfig } from '../screens/projects/fake-memory-config.ts';
import { DEV_PROJECT_ROLES, createFakeRoles } from '../screens/projects/fake-roles.ts';
import { FAKE_PROJECT_IDS, createFakeProjects } from '../screens/projects/fake.ts';
import { createFakeDiagnostics } from '../screens/settings/fake-diagnostics.ts';
import { createFakeAgents } from '../screens/settings/fake-agents.ts';
import { createFakeGuards } from '../screens/settings/fake-guards.ts';
import { createFakeJev } from '../screens/settings/fake-jev.ts';
import { createFakeSettings, defaultFakeSettings } from '../screens/settings/fake.ts';
import { DEV_AUDIT_EVENTS, DEV_DECISIONS, registerDevSession } from '../screens/sessions/fake/dev-session.ts';
import { FAKE_BUILT_IN_IMPLEMENT, devFakeWorkflows } from '../screens/workflows/fake.ts';

export type FakeHandler<N extends ApiName> = (input: ApiParsedInput<N>) => ApiOutput<N> | Promise<ApiOutput<N>>;
export type FakeHandlers = { [N in ApiName]?: FakeHandler<N> };

export interface FakeCall {
  name: string;
  input: unknown;
}

export interface FakeEngineOptions {
  handlers?: FakeHandlers;
  /** Độ trễ giả lập mỗi lời gọi (ms); 0 = trả ở microtask kế tiếp. */
  latencyMs?: number;
  /**
   * Trạng thái hiện tại đẩy ngay cho subscriber mới của topic (như engine-host: khi kết nối đẩy một event `slots` +
   * một `approvals`, F16 R7). Chỉ subscriber mới nhận, subscriber cũ không.
   */
  snapshots?: FakeSnapshots;
}

export type FakeSnapshots = { [T in 'sessions' | 'slots' | 'approvals']?: () => TopicEvent<T>[] };

export interface FakeEngine extends EngineTransport {
  handle<N extends ApiName>(name: N, handler: FakeHandler<N>): void;
  /** Đẩy một batch event tới mọi subscriber của topic (bất đồng bộ, như engine thật). */
  emit<T extends Topic>(topic: T, events: TopicEvent<T>[]): void;
  readonly calls: readonly FakeCall[];
  subscriberCount(topic: Topic): number;
  /** Kết nối engine giả (như `window.aidev.engine`, F16 R29). */
  readonly engine: EngineConnectionBridge;
  /** Giả lập engine chết / chạy lại: báo mọi bên đang nghe `engine.onState`. */
  setConnection(c: EngineConnection): void;
  /** Số lần bấm "Thử lại". */
  restarts(): number;
}

/** Bridge kết nối giả: bắt đầu ở `ready` lần mở 1. */
function fakeConnection() {
  let current: EngineConnection = { state: 'ready', generation: 1 };
  let restarts = 0;
  const listeners = new Set<(c: unknown) => void>();
  const bridge: EngineConnectionBridge = {
    state: async () => current,
    onState: (cb) => (listeners.add(cb), () => void listeners.delete(cb)),
    restart: async () => (restarts++, current.state === 'down' && current.restarting === false),
  };
  const set = (c: EngineConnection): void => {
    current = c;
    for (const cb of [...listeners]) cb(c);
  };
  return { bridge, set, restarts: () => restarts };
}

type AnyHandler = (input: unknown) => unknown;
type AnyListener = (events: unknown[]) => void;

/** Batch push: 1…1000 event (`PushMessageSchema`). */
const MAX_PUSH_EVENTS = 1000;

function delay(ms: number): Promise<void> {
  return ms > 0 ? new Promise((r) => setTimeout(r, ms)) : Promise.resolve();
}

function fail(...args: Parameters<typeof apiError>): never {
  throw new ApiFailure(apiError(...args));
}

function checkPush(topic: Topic, events: readonly unknown[]): unknown[] {
  TopicSchema.parse(topic);
  if (events.length < 1 || events.length > MAX_PUSH_EVENTS) {
    throw new Error(`fake engine: push batch phải có 1…${MAX_PUSH_EVENTS} event, nhận ${events.length}`);
  }
  const schema = topicEventSchema(topic);
  return events.map((e) => schema.parse(e));
}

export function createFakeEngine(opts: FakeEngineOptions = {}): FakeEngine {
  const handlers = new Map<string, AnyHandler>(Object.entries(opts.handlers ?? {}) as [string, AnyHandler][]);
  const subs = new Map<string, Set<AnyListener>>();
  const calls: FakeCall[] = [];
  const latency = opts.latencyMs ?? 0;

  async function call<N extends ApiName>(name: N, input: ApiInput<N>): Promise<ApiOutput<N>> {
    calls.push({ name, input: structuredClone(input) });
    await delay(latency);
    const ep = apiEndpoint(name);
    if (!ep) fail('not_found', `fake engine: unknown API "${name}"`);
    const parsed = ep.input.safeParse(input);
    if (!parsed.success) fail('invalid_input', `fake engine: "${name}" input`, { fieldErrors: zodFieldErrors(parsed.error) });
    const handler = handlers.get(name);
    // 02 §13: lệnh engine không hỗ trợ → `unsupported`.
    if (!handler) fail('unsupported', `fake engine: no handler for "${name}"`, { reason: 'fake_not_implemented' });
    const out = await handler(structuredClone(parsed.data));
    const checked = ep.output.safeParse(out);
    if (!checked.success) {
      fail('internal', `fake engine: "${name}" output`, { reason: 'fake_output_schema', fieldErrors: zodFieldErrors(checked.error) });
    }
    return structuredClone(checked.data) as ApiOutput<N>;
  }

  const connection = fakeConnection();

  return {
    calls,
    call,
    engine: connection.bridge,
    setConnection: connection.set,
    restarts: connection.restarts,
    handle(name, handler) {
      handlers.set(name, handler as unknown as AnyHandler);
    },
    subscribe(topic, onEvents) {
      TopicSchema.parse(topic);
      const set = subs.get(topic) ?? new Set();
      subs.set(topic, set);
      const listener = onEvents as unknown as AnyListener;
      set.add(listener);
      const snapshot = (opts.snapshots as Record<string, (() => unknown[]) | undefined> | undefined)?.[topic];
      if (snapshot) {
        const batch = checkPush(topic, snapshot());
        queueMicrotask(() => {
          if (set.has(listener)) listener(structuredClone(batch));
        });
      }
      return () => {
        set.delete(listener);
        if (set.size === 0) subs.delete(topic);
      };
    },
    emit(topic, events) {
      const batch = checkPush(topic, events);
      const set = subs.get(topic);
      if (!set) return;
      queueMicrotask(() => {
        for (const cb of set) cb(structuredClone(batch));
      });
    },
    subscriberCount(topic) {
      return subs.get(topic)?.size ?? 0;
    },
  };
}

/** Máy đã nối trạm và đã xác nhận dấu (F17). */
const JOINED_BOARD: BoardSettings = { ...DEFAULT_BOARD_SETTINGS, address: 'https://tram.example:8443', cert: { pem: 'fake', fingerprint: FAKE_FINGERPRINT }, joined: FAKE_JOINED };

/** Engine giả cho `vite dev` (không có `window.aidev`). Handler mẫu thêm dần theo màn ở làn 1. */
export function createDevEngine(): FakeEngine {
  const settings = createFakeSettings({ ...defaultFakeSettings(), board: JOINED_BOARD });
  const projects = createFakeProjects();
  const engine: FakeEngine = createFakeEngine({
    latencyMs: 50,
    // C1 (F16 R7): như engine-host, đẩy trạng thái Slot / Cần bạn ngay khi subscribe.
    snapshots: {
      slots: () => [{ type: 'slots', running: 0, maxParallel: 2, queued: 0, providers: [] }],
      approvals: () => [{ type: 'approvals', pending: 0 }],
    },
    handlers: {
      // Mốc M0: cửa sổ UI trống nói chuyện được với engine.
      ping: () => ({ pong: true, apiVersion: API_VERSION }),
      // F16 R6: Phase 1 chưa có approval → luôn trang rỗng.
      'approvals.pending': () => ({ items: [], nextCursor: null }),
      // Luồng D (F12, F02): dữ liệu giả của Settings, Projects, hộp thoại Session mới.
      ...settings.handlers,
      ...createFakeGuards(() => settings.current().security.guards).handlers,
      ...createFakeJev(settings.current, {}, DEV_DECISIONS).handlers,
      ...projects.handlers,
      // web-shop có `.aidev/roles.yaml` với thay đổi chưa commit (F12 R6c, T-12-29).
      'project.config': ({ projectId }) => fakeProjectConfig(projectId === FAKE_PROJECT_IDS.webShop ? { pr: { host: 'auto', resolvedHost: 'github', method: 'gh' }, roles: { items: [...(DEV_PROJECT_ROLES.items ?? [])], errors: [] }, files: [{ path: '.aidev/roles.yaml', uncommitted: true }] } : { pr: { host: 'auto', resolvedHost: 'github', method: 'gh' } }),
      ...createFakeRoles({ settings: settings.current, setCustomRoles: settings.setCustomRoles, projects: projects.list, roles: { [FAKE_PROJECT_IDS.webShop]: DEV_PROJECT_ROLES } }).handlers,
      ...createFakeNewSession({ workflows: [FAKE_CHAT_WORKFLOW, FAKE_BUILT_IN_IMPLEMENT, FAKE_FIX_TICKET_WORKFLOW] }).handlers,
      ...createFakeCleanup().handlers,
      // Tab Checks của project (T-12-31): check ở commit cấu hình và Self-test giả.
      ...createFakeChecks().handlers,
      ...createFakeAgents().handlers,
      ...createFakeDiagnostics().handlers,
      ...createFakeUsageReport(),
      ...createFakeAudit([...defaultFakeAuditEvents(), ...DEV_AUDIT_EVENTS]).handlers,
      // F05 R1, R5 (T-05-04, T-05-05): màn Workflows — built-in + project, cặp ghi đè; thay `workflow.list`, `workflow.preview`
      // của hộp thoại Session mới.
      ...devFakeWorkflows().handlers,
      // F15 R55, R18 (T-15-17): màn Memory — kho của web-shop có mục cần xác minh và một file sai định dạng.
      ...createFakeMemory().handlers,
      ...createFakeNotes().handlers, // F15 R56 (T-15-39): tab "Ghi nhớ tạm".
      // F17 (T-17-18): đã nối trạm; web-shop có bảng, api chưa ghép.
      ...createFakeBoard({ planStepMs: 300, emit: (events) => engine.emit('board', events), onJoined: settings.setJoined, onPaused: settings.setPaused, onCert: settings.setCert }).handlers,
      // F12 R3b (T-12-33): tab Memory của project — web-shop có `.aidev/memory.yaml` đặt `lean` và CLAUDE.md > 8 KB.
      ...createFakeMemoryConfig(projects.list, {
        [FAKE_PROJECT_IDS.webShop]: { file: { schema: 'aidev/memory@1', level: 'lean' }, coreFiles: [{ path: 'CLAUDE.md', bytes: 9500 }, { path: 'AGENTS.md', bytes: 2100 }] },
      }).handlers,
    },
  });
  registerFakeAuditJobs(engine); // T-13-16: xác minh chuỗi, xuất JSONL (F13 R4, R6).
  registerDevSession(engine); // Luồng C, U1: một session mẫu trong cây, có dải bước, tab Sự kiện và quyết định Jev (F03 R2, R7, R11).
  return engine;
}
