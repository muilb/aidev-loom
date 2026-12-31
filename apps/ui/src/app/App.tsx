import { QueryClientProvider, type QueryClient } from '@tanstack/react-query';
import type { i18n as I18n } from 'i18next';
import { useState } from 'react';
import { I18nextProvider, useTranslation } from 'react-i18next';
import { RenderGuard } from '../components/RenderGuard.tsx';
import { EngineProvider } from '../engine/EngineProvider.tsx';
import type { EngineTransport } from '../engine/transport.ts';
import type { ScreenId } from '../screens/ids.ts';
import { createDraftStore, DraftContext } from '../shell/drafts.ts';
import { PersistedShell } from '../shell/PersistedShell.tsx';
import { SessionWindow } from '../shell/SessionWindow.tsx';
import { useReportDrafts } from '../shell/window-bridge.ts';
import { CrossWindowSync } from './CrossWindowSync.tsx';
import { EngineRecovery } from './EngineRecovery.tsx';
import { parseWindowMode, type WindowMode } from './window-mode.ts';

export interface AppProps {
  engine: EngineTransport;
  i18n: I18n;
  queryClient: QueryClient;
  initialScreen?: ScreenId;
  /** Cửa sổ chính, cửa sổ phụ của một session (F16 R12) hay cửa sổ của một project (§4.9). Vắng = đọc từ query của trang. */
  windowMode?: WindowMode;
}

function WindowContent({ mode, initialScreen }: { mode: WindowMode; initialScreen: ScreenId | undefined }) {
  const { t } = useTranslation('f16');
  if (mode.kind === 'session') return <SessionWindow sessionId={mode.sessionId} />;
  if (mode.kind === 'main') return <PersistedShell initialScreen={initialScreen} />;
  if (mode.projectId === null) return <p role="alert">{t('projectWindow.invalid')}</p>;
  return <PersistedShell initialScreen={initialScreen} projectId={mode.projectId} />;
}

/** Gốc renderer: engine → cache truy vấn → i18n → khung. Test dựng App với engine giả và i18n riêng. */
export function App({ engine, i18n, queryClient, initialScreen, windowMode }: AppProps) {
  const [drafts] = useState(createDraftStore);
  useReportDrafts(drafts);
  const mode = windowMode ?? parseWindowMode(globalThis.location.search);
  return (
    <EngineProvider transport={engine}>
      <QueryClientProvider client={queryClient}>
        <I18nextProvider i18n={i18n}>
          <DraftContext.Provider value={drafts}>
            <RenderGuard area="window">
              <CrossWindowSync />
              <EngineRecovery />
              <WindowContent mode={mode} initialScreen={initialScreen} />
            </RenderGuard>
          </DraftContext.Provider>
        </I18nextProvider>
      </QueryClientProvider>
    </EngineProvider>
  );
}
