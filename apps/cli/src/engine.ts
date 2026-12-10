// Engine headless chạy trong chính process CLI (01 §1 điểm 3): `AIDEV_HOME` riêng (bắt buộc), khoá audit từ
// `AIDEV_AUDIT_KEY_HEX` (02 §10.2; thiếu → không ghi event). Client nói Engine API qua cặp transport trong bộ nhớ,
// đúng đường message như app (envelope, validate input/output ở router).
import {
  AGENT_ROLES, createEngineClient, type ClientMessage, type EngineClient, type EngineTransport, type SettingsPatch,
} from '@aidev/contracts';
import {
  type Engine, type ServerTransport, createProviders, defaultEngineGit, headlessKeyring, HeadlessError, startEngine,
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
  onError?: (err: unknown) => void;
}): Promise<CliEngine> {
  const aidevHome = opts.env[AIDEV_HOME_ENV];
  if (!aidevHome) throw new HeadlessError('aidev_home_missing', `cần ${AIDEV_HOME_ENV} (thư mục riêng cho CLI, không dùng thư mục của app)`);
  const onError = opts.onError ?? (() => {});
  const keyring = headlessKeyring(aidevHome, opts.env);
  const providers = await createProviders({ e2e: opts.fakeAgent, fakeOnly: opts.fakeAgent, resourcesPath: '', isPackaged: false });
  const engine = startEngine({ aidevHome, keyring, providers, git: defaultEngineGit(aidevHome, onError), onError });
  const t = memoryTransports();
  const disconnect = engine.connect(t.server);
  const api = createEngineClient(t.client, { onError });
  if (opts.fakeAgent) await api.call('settings.update', FAKE_AGENT_SETTINGS);
  return {
    api,
    engine,
    async close() {
      api.dispose();
      disconnect();
      await engine.drain();
      engine.close();
    },
  };
}
