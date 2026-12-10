// kernel/views/chat — command / query riêng của chat (F04 §6): `chat.setAgent`, `chat.list`, `project.files` (gợi ý `@`).
import { sessionEngine } from '../../runner/engine.ts';
import type { KernelRouter } from '../../services.ts';
import { runtimeOf } from '../../session/runtime.ts';
import { projectFiles } from './files.ts';
import { listChats } from './list.ts';
import { setChatAgent } from './set-agent.ts';

export { projectFiles, splitPrefix } from './files.ts';
export { CHAT_WORKFLOW_ID, listChats } from './list.ts';
export { setChatAgent } from './set-agent.ts';

/** Đăng ký handler command / query của module (README §5). `chat.list` chỉ cần DB; `chat.setAgent` cần runtime. */
export function registerChatViewHandlers(router: KernelRouter): void {
  router.handle('chat.list', (input) => listChats(router.services, input));
  const rt = runtimeOf(router.services);
  const engine = sessionEngine(router);
  if (!rt || !engine) return;
  router.handle('chat.setAgent', (input) => setChatAgent(engine, router.services, rt, input));
  router.handle('project.files', (input) => projectFiles(rt, input));
}
