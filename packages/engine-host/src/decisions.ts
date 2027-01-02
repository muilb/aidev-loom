// Nối Jev vào engine (F14, T-14-11): decision provider theo cài đặt → registry lõi, điều phối của `service-decisions` →
// `KernelRuntime.decide`, `recordHuman` → `service-review`, API `decisions.*` / `decision.test`, dọn file state mồ côi lúc
// khởi động. Khoá chỉ đọc từ biến môi trường ngay trước khi gọi, trong `decision-jev`; ở đây chỉ có tên biến (INV-12).
import {
  DecisionError, type DecisionProvider, type DecisionsAppSettings, DEFAULT_PROJECT_DECISIONS_SETTINGS, type StepGatewayAt,
} from '@aidev/contracts';
import type { FakeDecisionOptions } from '@aidev/decision-fake';
import { createJevProvider, LATEST_ALIAS, type JevDecisionProvider, type JevOptions } from '@aidev/decision-jev';
import { createDecisionProviderRegistry, decisionLedger, decisionsLeft, type HandlerRegistrar, type KernelRuntime, type KernelServices, readSnapshot, type SnapshotScope } from '@aidev/kernel';
import { createDecisionGateway, type DecisionPorts, decisionsOn, humanRecorder, registerDecisionsHandlers } from '@aidev/service-decisions';
import type { DiagnosticsOptions } from '@aidev/service-diagnostics';
import { createProjectStore } from '@aidev/service-project';
import { answeredBefore, decisionStore, readDecisionState, sweepDecisionStates } from './decision-store.ts';
import type { SuggestJev } from './workflow-suggest.ts';
import { addDecisionKeyEnv, decisionsSettingsReader, jevKeyEnv } from './decisions-settings.ts';

/** Hằng số build (desktop `build/bundle.ts`); không bundle thì không tồn tại. */
declare const __AIDEV_E2E__: boolean;

/** Decision provider giả cho test / chạy thử headless; bản phát hành không có (như `provider-fake`). */
export async function fakeDecisionProvider(opts: FakeDecisionOptions = {}): Promise<DecisionProvider> {
  if (typeof __AIDEV_E2E__ === 'undefined' || __AIDEV_E2E__) return (await import('@aidev/decision-fake')).createFakeDecisionProvider(opts);
  throw new Error('engine-host: bản phát hành không có decision provider giả');
}

export interface DecisionsDeps {
  services: KernelServices;
  aidevHome: string;
  /** Biến khoá Jev đang dùng cũng bị che trong gói chẩn đoán (AC-12-17). */
  diagnostics: DiagnosticsOptions;
  /** Thay Jev thật (test, chạy thử headless). */
  provider?: DecisionProvider | undefined;
  /** Thay `fetch` của Jev theo cài đặt (bản đóng gói E2E: máy chủ giả trên loopback); vắng = `fetch` toàn cục. */
  fetch?: JevOptions['fetch'] | undefined;
  onError(err: unknown): void;
}

export interface DecisionsWiring {
  /** Nối `ctx.decide` và khe `decisions` của snapshot vào runtime; gọi trước khi session đầu tiên được tạo. */
  attach(runtime: Pick<KernelRuntime, 'decide' | 'snapshotSlots'>): void;
  recorder: ReturnType<typeof humanRecorder>;
  /**
   * Lần hỏi sắp tới ở step run này có dùng được câu trả lời của Jev không. `false` thì nơi gọi không cần đọc dữ liệu để gửi; vẫn hỏi
   * để có bản ghi, và lần hỏi đó chắc chắn không gửi gì, kể cả khi người dùng vừa bật Jev, thêm lượt hay thêm khoá (T-08-38).
   */
  willAnswer(at: StepGatewayAt): Promise<boolean>;
  /** Câu trả lời của Jev có lên màn hình không: Jev đang bật và không ở chế độ chỉ ghi lại. */
  showsHint(at: StepGatewayAt): Promise<boolean>;
  register: HandlerRegistrar;
  /** Jev cho lần hỏi không có session (`workflow.suggest`, F14 R12). */
  suggest: SuggestJev;
  /** Dọn file state mồ côi có trước lúc engine khởi động, ở nền; trả hàm dừng (huỷ `decision.test` đang chạy). */
  start(): () => void;
}

/** Jev theo cài đặt đọc mỗi lần gọi: đổi profile, biến khoá, timeout có hiệu lực ngay. */
function jevBySettings(read: () => DecisionsAppSettings, fetch: JevOptions['fetch']): { provider: DecisionProvider; build(allowLatest?: boolean): JevDecisionProvider } {
  const build = (allowLatest = false) => {
    const s = read();
    return createJevProvider({ profile: s.profile, envKey: s.keyEnv, timeoutMs: s.timeoutMs, allowLatest, ...(fetch ? { fetch } : {}) });
  };
  return {
    build,
    provider: { get manifest() { return build().manifest; }, status: () => build().status(), ask: (req, signal) => build().ask(req, signal as AbortSignal) },
  };
}

export function createDecisions(d: DecisionsDeps): DecisionsWiring {
  const { services, aidevHome } = d;
  const startedAt = Date.now(); // cùng đồng hồ với mtime của file, không phải `services.now`
  const stored = decisionsSettingsReader(services);
  const settings = (): DecisionsAppSettings => {
    const s = stored();
    return { ...s, keyEnv: jevKeyEnv(s) };
  };
  addDecisionKeyEnv(d.diagnostics, stored);
  const jev = jevBySettings(settings, d.fetch);
  const provider = d.provider ?? jev.provider;
  const providers = createDecisionProviderRegistry();
  providers.register(provider);
  const projects = createProjectStore(services.db);
  const ofProject = (id: string) => projects.getActive(id)?.meta.settings.decisions ?? DEFAULT_PROJECT_DECISIONS_SETTINGS;
  const ports: DecisionPorts = {
    now: services.now, providers, ledger: decisionLedger(services), ...decisionStore(services, aidevHome),
    settings(at) {
      const { profile, model, maxStateChars } = settings();
      // Cài đặt project đọc mỗi lần hỏi: tắt Jev, bật shadow có hiệu lực cả với session đang chạy (INV-17). Tắt shadow thì
      // không: session tạo khi đang shadow giữ shadow tới hết (02 §3.10), Jev không bắt đầu tự quyết giữa chừng.
      const project = ofProject(at.projectId);
      return { project: { ...project, shadow: project.shadow || (project.mode === 'on' && createdInShadow(services, at)) }, provider: provider.manifest.id, profile, model, maxStateChars };
    },
    teamDenied: (at) => teamDenied(services, at),
  };
  const hasKey = (): boolean => d.provider !== undefined || jev.build().hasKey();
  const held = heldBack(ports, () => `Chưa đặt ${settings().keyEnv}`);
  const closing = new AbortController();
  return {
    attach(runtime) {
      runtime.decide = (at) => createDecisionGateway(held.ports(at), at);
      // Chỉ ghi khi đang shadow: snapshot khác giữ nguyên hash, snapshot cũ đọc như "không shadow".
      const build = ({ projectId: id }: SnapshotScope) => Promise.resolve(id !== null && ofProject(id).shadow ? { shadow: true } : null);
      runtime.snapshotSlots = [...(runtime.snapshotSlots ?? []), { key: 'decisions', build }];
    },
    recorder: humanRecorder(ports),
    async willAnswer(at) {
      held.set(at, 'failed'); // các bước đọc dưới đây mà lỗi thì giữ nguyên: nơi gọi cũng bỏ qua diff
      const why = !(await decisionsOn(ports, at)) ? 'disabled' : answeredBefore(services, at) ? null : !decisionsLeft(services, at.sessionId) ? 'budget' : hasKey() ? null : 'no_key';
      held.set(at, why);
      return why === null;
    },
    async showsHint(at) {
      const { projectId } = at;
      if (projectId === null) return false;
      const { project } = await ports.settings({ ...at, projectId });
      return project.mode === 'on' && !project.shadow;
    },
    register: (router) => registerDecisionsHandlers(router, {
      now: services.now, settings, provider, signal: closing.signal, readState: (at) => readDecisionState(aidevHome, at),
      playground(model) {
        if (model === 'pinned') return { provider, model: settings().model };
        const latest = jev.build(true);
        return { provider: d.provider ?? latest, model: d.provider ? LATEST_ALIAS : latest.profile.defaultModel };
      },
    }),
    suggest: { provider, settings, hasKey },
    start() {
      sweepDecisionStates(services, aidevHome, startedAt).catch((err: unknown) => {
        if (!closing.signal.aborted) d.onError(err);
      });
      return () => closing.abort(new Error('engine-host: engine đang tắt'));
    },
  };
}

/** `failed`: đọc cài đặt hay ràng buộc nhóm bị lỗi, khác với `disabled` là đã biết chắc đang tắt. */
type HeldBack = 'failed' | 'disabled' | 'budget' | 'no_key';

/**
 * Giữ kết quả `willAnswer` cho lần hỏi kế tiếp của cùng step run: nơi gọi đã bỏ phần dữ liệu, nên lần hỏi đó phải dừng đúng ở chỗ đã
 * thấy. Hết hiệu lực khi bản ghi của lần hỏi được gom.
 */
function heldBack(ports: DecisionPorts, noKey: () => string) {
  const held = new Map<string, HeldBack>();
  return {
    set: ({ stepRunId }: StepGatewayAt, why: HeldBack | null) => void (why === null ? held.delete(stepRunId) : held.set(stepRunId, why)),
    ports({ stepRunId }: StepGatewayAt): DecisionPorts {
      const is = (why: HeldBack): boolean => held.get(stepRunId) === why;
      return {
        ...ports,
        async settings(at) {
          if (is('failed')) throw new DecisionError('internal', 'không đọc được cài đặt hay ràng buộc nhóm');
          const s = await ports.settings(at);
          return is('disabled') ? { ...s, project: { ...s.project, mode: 'off' } } : s;
        },
        providers: {
          get(id) {
            const p = ports.providers.get(id);
            return p && is('no_key') ? { manifest: p.manifest, status: () => p.status(), ask: () => Promise.reject(new DecisionError('auth', noKey())) } : p;
          },
        },
        ledger: {
          reserve: (sessionId) => (is('budget') ? 'exhausted' : (ports.ledger.reserve?.(sessionId) ?? 'ok')),
          stage(rec) {
            held.delete(stepRunId);
            ports.ledger.stage(rec);
          },
        },
      };
    },
  };
}

const snapshotOf = (services: KernelServices, { sessionId }: StepGatewayAt) =>
  readSnapshot(services.db, services.db.prepare('SELECT workflow_snapshot AS h FROM sessions WHERE id = ?').get<{ h: string }>(sessionId)?.h ?? '');

/** Project bật `decisions.shadow` lúc tạo session (T-12-23). */
const createdInShadow = (services: KernelServices, at: StepGatewayAt): boolean =>
  (snapshotOf(services, at).slots.decisions as { shadow?: boolean } | undefined)?.shadow === true;

/** Ràng buộc nhóm theo snapshot của session (02 §12.1, INV-04). Không biết ràng buộc (chưa nối nguồn, snapshot cũ) → coi như cấm. */
function teamDenied(services: KernelServices, at: StepGatewayAt): boolean {
  const { team } = snapshotOf(services, at);
  return team === null || team.restrict.decisions === 'deny';
}
