import { QueryClientProvider, type QueryClient } from '@tanstack/react-query';
import type { i18n as I18n } from 'i18next';
import { I18nextProvider } from 'react-i18next';
import { EngineProvider } from '../engine/EngineProvider.tsx';
import type { EngineTransport } from '../engine/transport.ts';
import type { ScreenId } from '../screens/registry.ts';
import { PersistedShell } from '../shell/PersistedShell.tsx';

export interface AppProps {
  engine: EngineTransport;
  i18n: I18n;
  queryClient: QueryClient;
  initialScreen?: ScreenId;
}

/** Gốc renderer: engine → cache truy vấn → i18n → khung. Test dựng App với engine giả và i18n riêng. */
export function App({ engine, i18n, queryClient, initialScreen }: AppProps) {
  return (
    <EngineProvider transport={engine}>
      <QueryClientProvider client={queryClient}>
        <I18nextProvider i18n={i18n}>
          <PersistedShell initialScreen={initialScreen} />
        </I18nextProvider>
      </QueryClientProvider>
    </EngineProvider>
  );
}
