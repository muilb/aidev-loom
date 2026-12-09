// Điểm vào renderer (Vite). Desktop nạp `dist/index.html`; `vite dev` chạy trong trình duyệt với engine giả.
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './app/App.tsx';
import { connectEngine } from './engine/connect.ts';
import { createQueryClient } from './engine/query-client.ts';
import { createI18n, pickLanguage } from './i18n/i18n.ts';
import './theme/base.css';
import { applyTheme } from './theme/theme.ts';

async function bootstrap(): Promise<void> {
  // TODO(T-12-03 / T-12-07): lấy `ui.theme`, `ui.locale` từ `settings.get` thay cho mặc định hệ thống.
  applyTheme('system');
  const i18n = createI18n(pickLanguage(navigator.language));
  const engine = await connectEngine();
  const rootEl = document.getElementById('root');
  if (!rootEl) throw new Error('#root missing');
  createRoot(rootEl).render(
    <StrictMode>
      <App engine={engine} i18n={i18n} queryClient={createQueryClient()} />
    </StrictMode>,
  );
}

void bootstrap();
