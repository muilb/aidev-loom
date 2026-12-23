// Engine headless chạy trong chính process CLI (01 §1 điểm 3): `AIDEV_HOME` riêng (bắt buộc), khoá audit từ
// `AIDEV_AUDIT_KEY_HEX` (02 §10.2; thiếu → không ghi event). Client nói Engine API qua cặp transport trong bộ nhớ,
// đúng đường message như app (envelope, validate input/output ở router).
import {
  AGENT_ROLES, createEngineClient, type AgentRunInput, type ClientMessage, type DecisionProvider, type EngineClient, type EngineTransport, type SettingsPatch,
} from '@aidev/contracts';
import {
  type DecisionEval, type Engine, type EngineGit, type FakeScriptSpec, type ServerTransport, createDecisionEval, createProviders, defaultEngineGit, fakeDecisionProvider, fakeScriptRunner,
  headlessKeyring, HeadlessError, runningAgentStep, startEngine,
} from '@aidev/engine-host';

export const AIDEV_HOME_ENV = 'AIDEV_HOME';

/**
 * `--fake-agent`: registry chỉ có provider giả và mọi vai trò dùng `fake/fake-large` (settings trong `AIDEV_HOME` riêng
 * của CLI) — chuỗi mặc định (claude, codex) không bao giờ chọn được agent thật.
 */
export const FAKE_AGENT_SETTINGS: SettingsPatch = {
  agents: { roles: Object.fromEntries(AGENT_ROLES.map((r) => [r, { chain: [{ provider: 'fake', model: 'fake-large' }] }])) },
};

export interface CliEngine {
  api: EngineClient;
  engine: Engine;
  /** `decide eval`: cùng provider quyết định với engine. */
  evaluator: DecisionEval;
  close(): Promise<void>;
}

function memoryTransports(): { server: ServerTransport; client: EngineTransport } {
  const toServer = new Set<(m: unknown) => void>();
  const toClient = new Set<(m: unknown) => void>();
  const post = (set: Set<(m: unknown) => void>, msg: unknown) => {
    const copy = structuredClone(msg);
    queueMicrotask(() => set.forEach((h) => h(copy)));
  };
  return {
    server: { send: (msg) => post(toClient, msg), onMessage: (h) => (toServer.add(h), () => void toServer.delete(h)) },
    client: { send: (msg: ClientMessage) => post(toServer, msg), onMessage: (h) => (toClient.add(h), () => void toClient.delete(h)) },
  };
}

export async function startCliEngine(opts: {
  env: Readonly<Record<string, string | undefined>>;
  fakeAgent: boolean;
  /** Kịch bản provider giả theo bước + attempt (`--fake-script`); có → `fakeAgent`. */
  fakeScript?: FakeScriptSpec;
  /**
   * Chỉ test (T-06-37): xem đầu vào mỗi lượt của provider giả theo kịch bản (prompt có khối feedback…) trước khi kịch
   * bản trả lời. Không đổi lượt; bản CLI (`main.ts`) không truyền.
   */
  onFakeTurn?: (input: AgentRunInput) => void;
  /** git của engine; vắng = git của máy (`defaultEngineGit`). Test truyền `gh` giả. */
  git?: EngineGit | null;
  /** Thay Jev (test); vắng = Jev theo cài đặt, `fakeAgent` thì provider giả. */
  decisionProvider?: DecisionProvider;
  onError?: (err: unknown) => void;
}): Promise<CliEngine> {
  const aidevHome = opts.env[AIDEV_HOME_ENV];
  if (!aidevHome) throw new HeadlessError('aidev_home_missing', `cần ${AIDEV_HOME_ENV} (thư mục riêng cho CLI, không dùng thư mục của app)`);
  const onError = opts.onError ?? (() => {});
  const keyring = headlessKeyring(aidevHome, opts.env);
  const fake = opts.fakeAgent || opts.fakeScript !== undefined;
  // Kịch bản cần DB của engine để biết bước / attempt đang chạy: engine dựng sau registry nên buộc muộn.
  const late: { engine?: Engine } = {};
  const scripted = opts.fakeScript
    ? fakeScriptRunner(opts.fakeScript, (cwd) => (late.engine ? runningAgentStep(late.engine.services.db, cwd) : null))
    : undefined;
  const watch = opts.onFakeTurn;
  const fakeScript = scripted && watch ? (input: AgentRunInput) => (watch(input), scripted(input)) : scripted;
  const providers = await createProviders({ e2e: fake, fakeOnly: fake, resourcesPath: '', isPackaged: false, aidevHome, ...(fakeScript ? { fakeScript } : {}) });
  const git = opts.git === undefined ? defaultEngineGit(aidevHome, onError) : opts.git;
  // `--fake-agent`: Jev cũng giả, máy có khoá thật vẫn không gửi gì (T-14-11).
  const decisionProvider = opts.decisionProvider ?? (fake ? await fakeDecisionProvider() : undefined);
  const started = startEngine({ aidevHome, keyring, providers, git, onError, ...(decisionProvider ? { decisionProvider } : {}) });
  late.engine = started;
  const t = memoryTransports();
  const disconnect = started.connect(t.server);
  const api = createEngineClient(t.client, { onError });
  if (fake) await api.call('settings.update', FAKE_AGENT_SETTINGS);
  return {
    api,
    engine: started,
    evaluator: createDecisionEval(started.services, decisionProvider),
    async close() {
      api.dispose();
      disconnect();
      await started.drain();
      started.close();
    },
  };
}
