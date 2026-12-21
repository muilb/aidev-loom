// Nối Jev vào engine (F14, T-14-11): decision provider theo cài đặt → registry lõi, điều phối của `service-decisions` →
// `KernelRuntime.decide`, `recordHuman` → `service-review`, API `decisions.*` / `decision.test`, dọn file state mồ côi lúc
// khởi động. Khoá chỉ đọc từ biến môi trường ngay trước khi gọi, trong `decision-jev`; ở đây chỉ có tên biến (INV-12).
import {
  type DecisionProvider, type DecisionsAppSettings, DEFAULT_PROJECT_DECISIONS_SETTINGS, type StepGatewayAt,
} from '@aidev/contracts';
import type { FakeDecisionOptions } from '@aidev/decision-fake';
import { createJevProvider, LATEST_ALIAS, type JevDecisionProvider } from '@aidev/decision-jev';
import { createDecisionProviderRegistry, decisionLedger, type HandlerRegistrar, type KernelRuntime, type KernelServices, readSnapshot } from '@aidev/kernel';
import { createDecisionGateway, type DecisionPorts, humanRecorder, registerDecisionsHandlers } from '@aidev/service-decisions';
import type { DiagnosticsOptions } from '@aidev/service-diagnostics';
import { createProjectStore } from '@aidev/service-project';
import { decisionStore, sweepDecisionStates } from './decision-store.ts';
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
  onError(err: unknown): void;
}

export interface DecisionsWiring {
  decide: NonNullable<KernelRuntime['decide']>;
  recorder: ReturnType<typeof humanRecorder>;
  register: HandlerRegistrar;
  /** Dọn file state mồ côi có trước lúc engine khởi động, ở nền; trả hàm dừng (huỷ `decision.test` đang chạy). */
  start(): () => void;
}

/** Jev theo cài đặt đọc mỗi lần gọi: đổi profile, biến khoá, timeout có hiệu lực ngay. */
function jevBySettings(read: () => DecisionsAppSettings): { provider: DecisionProvider; build(allowLatest?: boolean): JevDecisionProvider } {
  const build = (allowLatest = false) => {
    const s = read();
    return createJevProvider({ profile: s.profile, envKey: s.keyEnv, timeoutMs: s.timeoutMs, allowLatest });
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
  const jev = jevBySettings(settings);
  const provider = d.provider ?? jev.provider;
  const providers = createDecisionProviderRegistry();
  providers.register(provider);
  const projects = createProjectStore(services.db);
  const ports: DecisionPorts = {
    now: services.now, providers, ledger: decisionLedger(services), ...decisionStore(services, aidevHome),
    settings({ projectId }) {
      const { profile, model, maxStateChars } = settings();
      // Cài đặt project đọc mỗi lần hỏi, không theo snapshot: tắt Jev phải dừng cả session đang chạy (INV-17).
      const project = projects.getActive(projectId)?.meta.settings.decisions ?? DEFAULT_PROJECT_DECISIONS_SETTINGS;
      return { project, provider: provider.manifest.id, profile, model, maxStateChars };
    },
    teamDenied: (at) => teamDenied(services, at),
  };
  const closing = new AbortController();
  return {
    decide: (at) => createDecisionGateway(ports, at),
    recorder: humanRecorder(ports),
    register: (router) => registerDecisionsHandlers(router, {
      now: services.now, settings, provider, signal: closing.signal,
      playground(model) {
        if (model === 'pinned') return { provider, model: settings().model };
        const latest = jev.build(true);
        return { provider: d.provider ?? latest, model: d.provider ? LATEST_ALIAS : latest.profile.defaultModel };
      },
    }),
    start() {
      sweepDecisionStates(services, aidevHome, startedAt).catch((err: unknown) => {
        if (!closing.signal.aborted) d.onError(err);
      });
      return () => closing.abort(new Error('engine-host: engine đang tắt'));
    },
  };
}

/** Ràng buộc nhóm theo snapshot của session (02 §12.1, INV-04). Không biết ràng buộc (chưa nối nguồn, snapshot cũ) → coi như cấm. */
function teamDenied(services: KernelServices, at: StepGatewayAt): boolean {
  const hash = services.db.prepare('SELECT workflow_snapshot AS h FROM sessions WHERE id = ?').get<{ h: string }>(at.sessionId)?.h ?? '';
  const { team } = readSnapshot(services.db, hash);
  return team === null || team.restrict.decisions === 'deny';
}
