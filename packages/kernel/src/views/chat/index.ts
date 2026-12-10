// kernel/views/chat — command / query riêng của chat (F04 §6): `chat.setAgent`.
import { sessionEngine } from '../../runner/engine.ts';
import type { KernelRouter } from '../../services.ts';
import { runtimeOf } from '../../session/runtime.ts';
import { setChatAgent } from './set-agent.ts';

export { setChatAgent } from './set-agent.ts';

/** Đăng ký handler command / query của module (README §5). Chưa gắn runtime → không đăng ký gì. */
export function registerChatViewHandlers(router: KernelRouter): void {
  const rt = runtimeOf(router.services);
  const engine = sessionEngine(router);
  if (!rt || !engine) return;
  router.handle('chat.setAgent', (input) => setChatAgent(engine, router.services, rt, input));
}
