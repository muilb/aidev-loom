import { createContext, useContext, useMemo, type ReactNode } from 'react';
import { EngineConnectionProvider } from './connection.tsx';
import { connectionBridge, type EngineTransport } from './transport.ts';

const EngineContext = createContext<EngineTransport | null>(null);

/** Transport tới engine và trạng thái kết nối của nó (F16 R29): mọi cây có engine đều đọc được `useEngineConnection()`. */
export function EngineProvider({ transport, children }: { transport: EngineTransport; children: ReactNode }) {
  const bridge = useMemo(() => connectionBridge(transport), [transport]);
  return (
    <EngineContext.Provider value={transport}>
      <EngineConnectionProvider bridge={bridge}>{children}</EngineConnectionProvider>
    </EngineContext.Provider>
  );
}

/** Như `useEngine()`, ngoài `EngineProvider` thì null: cho phần phải hiện được cả khi khung app hỏng. */
export const useMaybeEngine = (): EngineTransport | null => useContext(EngineContext);

/** Transport tới engine (thật hoặc giả). Gọi ngoài `EngineProvider` là lỗi lập trình. */
export function useEngine(): EngineTransport {
  const engine = useContext(EngineContext);
  if (!engine) throw new Error('useEngine() outside <EngineProvider>');
  return engine;
}
