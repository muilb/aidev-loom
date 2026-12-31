// Điểm vào renderer (Vite). Desktop nạp `dist/index.html`; `vite dev` chạy trong trình duyệt với engine giả.
import './zod-jitless.ts'; // phải đứng đầu: tắt JIT của zod trước khi contracts nạp (CSP không cho eval)
import './theme/base.css'; // kiểu chung nạp trước App: kiểu riêng của khung và từng màn đứng sau nên ghi đè được
import './theme/controls.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import type { i18n as I18n } from 'i18next';
import { I18nextProvider } from 'react-i18next';
import { App } from './app/App.tsx';
import { Boot } from './app/Boot.tsx';
import { connectEngine } from './engine/connect.ts';
import type { EngineTransport } from './engine/transport.ts';
import { createQueryClient } from './engine/query-client.ts';
import { openI18n } from './i18n/i18n.ts';
import { startLanguage } from './i18n/start-language.ts';
import { reportRenderError } from './shell/render-errors.ts';
import { applyGeneralSettings, applyThemeMode } from './screens/settings/apply.ts';

const rootEl = document.getElementById('root');
if (!rootEl) throw new Error('#root missing');

applyThemeMode('system');
const queryClient = createQueryClient();

async function connect(i18n: I18n): Promise<EngineTransport> {
  const engine = await connectEngine();
  // F12 R13 (T-12-07): engine giữ ngôn ngữ / theme chuẩn; chưa đọc được thì giữ mặc định ở trên.
  try {
    await applyGeneralSettings(i18n, (await engine.call('settings.get', {})).general);
  } catch {
    // engine chưa có `settings.get` (dev) — dùng mặc định
  }
  return engine;
}

/** Lỗi lọt qua mọi khung chặn thì trang trắng: vẫn ghi log, và main tải lại trang khi cửa sổ được mở lại. */
const reportBlank = (err: unknown, componentStack = ''): void => reportRenderError('blank', err, componentStack);

// Nạp chữ của một ngôn ngữ, vẽ khung chờ, rồi mới hỏi engine (T-12-72, T-05-64).
async function start(root: HTMLElement): Promise<void> {
  const i18n = await openI18n(startLanguage());
  const ready = connect(i18n);
  createRoot(root, { onUncaughtError: (err, info) => reportBlank(err, info.componentStack ?? '') }).render(
    <StrictMode>
      <I18nextProvider i18n={i18n}>
        <Boot ready={ready}>{(engine) => <App engine={engine} i18n={i18n} queryClient={queryClient} />}</Boot>
      </I18nextProvider>
    </StrictMode>,
  );
}

start(rootEl).catch(reportBlank);
