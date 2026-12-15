// kernel/chat — command / query chat ghi trạng thái hoặc cần runtime (F04 §6, ADR-013 §1): `chat.setAgent`, `project.files`
// (gợi ý `@`). `chat.list` (read model) đăng ký ở `@aidev/service-views`.
import { sessionEngine } from '../runner/engine.ts';
import type { KernelRouter } from '../services.ts';
import { runtimeOf } from '../session/runtime.ts';
import { projectFiles } from './files.ts';
import { setChatAgent } from './set-agent.ts';

export { projectFiles, splitPrefix } from './files.ts';
export { setChatAgent } from './set-agent.ts';

/** Đăng ký handler command / query của module (README §5). Cần runtime; chưa gắn runtime → không đăng ký gì. */
export function registerChatHandlers(router: KernelRouter): void {
  const rt = runtimeOf(router.services);
  const engine = sessionEngine(router);
  if (!rt || !engine) return;
  router.handle('chat.setAgent', (input) => setChatAgent(engine, router.services, rt, input));
  router.handle('project.files', (input) => projectFiles(rt, input));
}
