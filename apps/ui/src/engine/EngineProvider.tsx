import { createContext, useContext, type ReactNode } from 'react';
import type { EngineTransport } from './transport.ts';

const EngineContext = createContext<EngineTransport | null>(null);

export function EngineProvider({ transport, children }: { transport: EngineTransport; children: ReactNode }) {
  return <EngineContext.Provider value={transport}>{children}</EngineContext.Provider>;
}

/** Transport tới engine (thật hoặc giả). Gọi ngoài `EngineProvider` là lỗi lập trình. */
export function useEngine(): EngineTransport {
  const engine = useContext(EngineContext);
  if (!engine) throw new Error('useEngine() outside <EngineProvider>');
  return engine;
}
