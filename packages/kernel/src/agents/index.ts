// kernel/agents — provider, agent, model (F12 R5–R8, R10; 01 §3.3, 02 §7.2).
import type { KernelRouter } from '../services.ts';
import { type AgentServices, isolationStatus, providersStatus } from './providers.ts';

export type { AgentServices } from './providers.ts';

/** Đăng ký query / command của module (README §5). Registry lấy từ `services.providers` (engine-host dựng). */
export function registerAgentsHandlers(router: KernelRouter): void {
  const services = router.services as AgentServices;
  router.handle('providers.status', () => providersStatus(services));
  router.handle('isolation.status', () => isolationStatus());
}
