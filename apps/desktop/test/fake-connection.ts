// Kết nối engine giả cho test của bridge (01 §4, F16 R29): luôn `ready`, không đổi, "Thử lại" không làm gì.
import type { EngineConnection } from '@aidev/contracts';
import type { EngineSupervisor } from '../src/main/engine-supervisor.ts';

export const readyConnection: Pick<EngineSupervisor, 'connection' | 'onConnection' | 'restart'> = {
  connection: (): EngineConnection => ({ state: 'ready', generation: 1 }),
  onConnection: () => () => undefined,
  restart: () => false,
};
