// Điểm vào renderer (Vite). Desktop nạp `dist/index.html`; `vite dev` chạy trong trình duyệt với engine giả.
import './zod-jitless.ts'; // phải đứng đầu: tắt JIT của zod trước khi contracts nạp (CSP không cho eval)
import './theme/base.css'; // kiểu chung nạp trước App: kiểu riêng của khung và từng màn đứng sau nên ghi đè được
import './theme/controls.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './app/App.tsx';
import { connectEngine } from './engine/connect.ts';
import { createQueryClient } from './engine/query-client.ts';
import { createI18n, pickLanguage } from './i18n/i18n.ts';
import { applyGeneralSettings, applyThemeMode } from './screens/settings/apply.ts';

async function bootstrap(): Promise<void> {
  applyThemeMode('system');
  const i18n = createI18n(pickLanguage(navigator.language));
  const engine = await connectEngine();
  // F12 R13 (T-12-07): engine giữ ngôn ngữ / theme chuẩn; chưa đọc được thì giữ mặc định hệ thống ở trên.
  try {
    await applyGeneralSettings(i18n, (await engine.call('settings.get', {})).general);
  } catch {
    // engine chưa có `settings.get` (dev) — dùng mặc định
  }
  const rootEl = document.getElementById('root');
  if (!rootEl) throw new Error('#root missing');
  createRoot(rootEl).render(
    <StrictMode>
      <App engine={engine} i18n={i18n} queryClient={createQueryClient()} />
    </StrictMode>,
  );
}

void bootstrap();
