// Điểm vào renderer (Vite). Desktop nạp `dist/index.html`; `vite dev` chạy trong trình duyệt với engine giả.
import './zod-jitless.ts'; // phải đứng đầu: tắt JIT của zod trước khi contracts nạp (CSP không cho eval)
import './theme/base.css'; // kiểu chung nạp trước App: kiểu riêng của khung và từng màn đứng sau nên ghi đè được
import './theme/controls.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { I18nextProvider } from 'react-i18next';
import { App } from './app/App.tsx';
import { Boot } from './app/Boot.tsx';
import { connectEngine } from './engine/connect.ts';
import type { EngineTransport } from './engine/transport.ts';
import { createQueryClient } from './engine/query-client.ts';
import { createI18n, pickLanguage } from './i18n/i18n.ts';
import { reportRenderError } from './shell/render-errors.ts';
import { applyGeneralSettings, applyThemeMode } from './screens/settings/apply.ts';

const rootEl = document.getElementById('root');
if (!rootEl) throw new Error('#root missing');

applyThemeMode('system');
const i18n = createI18n(pickLanguage(navigator.language));
const queryClient = createQueryClient();

async function connect(): Promise<EngineTransport> {
  const engine = await connectEngine();
  // F12 R13 (T-12-07): engine giữ ngôn ngữ / theme chuẩn; chưa đọc được thì giữ mặc định hệ thống ở trên.
  try {
    await applyGeneralSettings(i18n, (await engine.call('settings.get', {})).general);
  } catch {
    // engine chưa có `settings.get` (dev) — dùng mặc định
  }
  return engine;
}

// Vẽ khung chờ trước, rồi mới hỏi engine (T-12-72).
const ready = connect();
// Lỗi lọt qua mọi khung chặn thì trang trắng: vẫn ghi log, và main tải lại trang khi cửa sổ được mở lại.
createRoot(rootEl, { onUncaughtError: (err, info) => reportRenderError('window', err, info.componentStack ?? '') }).render(
  <StrictMode>
    <I18nextProvider i18n={i18n}>
      <Boot ready={ready}>{(engine) => <App engine={engine} i18n={i18n} queryClient={queryClient} />}</Boot>
    </I18nextProvider>
  </StrictMode>,
);
