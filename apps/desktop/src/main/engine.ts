// Mở engine (`@aidev/engine-host/utility-entry`, bundle thành out/engine.mjs) bằng Electron utilityProcess
// (01 §2, ADR-001), gửi `init` + MessagePort theo contracts/engine-wire.ts. Logic trạng thái / client: engine-link.ts.
import { redactSecrets } from '@aidev/contracts';
import { MessageChannelMain, utilityProcess } from 'electron';
import { engineEnv } from './engine-env.ts';
import { type EngineInitOptions, engineInit } from './engine-init.ts';
import { type EngineLink, type LinkOptions, linkEngine } from './engine-link.ts';
import type { Log } from './log.ts';

export interface StartEngineOptions extends EngineInitOptions {
  entry: string;
  log: Log;
  saveStationKey: LinkOptions['saveStationKey'];
}

export function startEngine(opts: StartEngineOptions): EngineLink {
  const forkedAt = Date.now();
  const child = utilityProcess.fork(opts.entry, [], {
    serviceName: 'aidev-engine',
    stdio: 'pipe',
    env: engineEnv(process.env),
  });
  try {
    const { port1, port2 } = new MessageChannelMain();
    const link = linkEngine(child, port1, opts.log, { saveStationKey: opts.saveStationKey });
    const text = (b: Buffer): string => redactSecrets(b.toString('utf8').trimEnd()).slice(0, 4000);
    child.stdout?.on('data', (b: Buffer) => opts.log('engine:stdout', { text: text(b) }));
    child.stderr?.on('data', (b: Buffer) => opts.log('engine:stderr', { text: text(b) }));
    child.on('spawn', () => opts.log('engine:spawn', { pid: child.pid, ms: Date.now() - forkedAt }));
    child.postMessage(engineInit(opts, forkedAt), [port2]);
    return link;
  } catch (err) {
    // Không gửi được init: tiến trình vừa fork không bao giờ thành engine dùng được → dừng nó, không để sót.
    child.kill();
    throw err;
  }
}
