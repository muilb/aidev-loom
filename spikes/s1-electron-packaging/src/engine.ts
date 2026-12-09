// Engine spike: chạy trong Electron utilityProcess (01 §2). Nhận init + MessagePort từ main, trả kết quả qua port.
// Không biết gì về UI. Bundle bằng esbuild thành out/engine.mjs (ESM vì SDK dùng import.meta.url ở top-level).
import type { MessagePortMain } from 'electron';
import { resolveBinaries, envWithPath } from './binaries.ts';
import type { EngineInit, EngineMessage } from './protocol.ts';
import { checkBinary, runClaudeTurn, runCodexTurn } from './sdk-turns.ts';

const CLAUDE_MODEL = process.env['AIDEV_SPIKE_CLAUDE_MODEL'] ?? 'haiku';
// "Fast and affordable" theo `codex debug models` (0.174.0). Đặt rỗng để dùng mặc định của ~/.codex/config.toml.
const CODEX_MODEL = process.env['AIDEV_SPIKE_CODEX_MODEL'] ?? 'gpt-6-luna';

async function run(init: EngineInit, port: MessagePortMain): Promise<void> {
  const send = (m: EngineMessage): void => port.postMessage(m);
  send({
    type: 'ready',
    pid: process.pid,
    startupMs: Date.now() - init.forkedAt,
    versions: { node: process.versions.node, electron: process.versions['electron'] ?? '?' },
  });
  try {
    const bins = resolveBinaries(init);
    const codexEnv = envWithPath(process.env, bins.codexPathDirs);
    const checks = await Promise.all([
      checkBinary('claude', bins.claudeExe, process.env),
      checkBinary('codex', bins.codexExe, codexEnv),
    ]);
    send({ type: 'binaries', checks });
    if (init.mode === 'real') {
      send({ type: 'turn', result: await runClaudeTurn(bins, CLAUDE_MODEL) });
      send({ type: 'turn', result: await runCodexTurn(bins, CODEX_MODEL || undefined) });
    }
  } catch (e) {
    send({ type: 'log', text: `engine lỗi: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}` });
  }
  send({ type: 'done' });
}

process.parentPort.once('message', (e) => {
  const init = e.data as EngineInit;
  const port = e.ports[0];
  if (!port) throw new Error('engine: thiếu MessagePort trong init');
  port.start();
  void run(init, port);
});
